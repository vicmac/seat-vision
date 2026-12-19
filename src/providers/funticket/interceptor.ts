/**
 * Funticket MAIN-World Passive Interceptor (`funticket-interceptor.js`).
 *
 * Strictly isolated from `src/providers/superboletos/*` and `src/providers/boletomovil/*`.
 * Captures:
 *   1. `CompraAjax.getProductosSesion.dwr` via native `dwr.engine._remoteHandleCallback` hook
 *      and zero-eval `fetch`/`XMLHttpRequest` line parsing (`dwrParser.ts`)
 *   2. `PlanoSala-*.js` (master zones + numbered seat definitions) and
 *      `JsonButacasOcupadas-*.js` (occupied `idButaca` list) via `fetch`/`XHR` hooks,
 *      top-frame same-origin frame traversal (`window`, `iframe.contentWindow`, `window.frames`),
 *      child-frame `FT_CHILD_FRAME_SYNC` push relay (`window.top.postMessage`), and
 *      `<script src>` / `<iframe>` `MutationObserver` & `PerformanceObserver` (`resource`)
 *      with safe balanced-bracket `JSON.parse` extraction (never `eval`).
 */

import {
  BRIDGE_MESSAGE_SOURCE_MAIN,
  makeSectionKey,
  type MainToIsolatedMessagePayload,
  type SectionAvailability,
} from '../../core/types';
import {
  extractFromHydratedProductosSesion,
  normalizeFunticketZoneName,
  parseFunticketDwrResponse,
} from './dwrParser';
import type {
  FunticketButacasOcupadasPayload,
  FunticketDwrParsedPayload,
  FunticketDwrZoneSummary,
  FunticketPlanoSalaPayload,
  FunticketZonaRaw,
} from './types';

declare global {
  interface Window {
    __FT_SEAT_GURU_MAIN_INSTALLED__?: boolean;
    butacasOcupadas?: unknown;
    [key: string]: unknown;
  }
}

const IS_TOP_FRAME = window === window.top;
const CHILD_FRAME_SYNC_SOURCE = 'FT_CHILD_FRAME_SYNC';

const PLANO_SALA_REGEX = /PlanoSala[^/?#]*\.js/i;
const BUTACAS_OCUPADAS_REGEX = /JsonButacasOcupadas[^/?#]*\.js/i;
const CHART_RENDERER_REGEX = /chartRenderer/i;
const DWR_PRODUCTOS_SESION_REGEX = /CompraAjax\.getProductosSesion\.dwr/i;

let planoSalaZones: FunticketZonaRaw[] = [];
let occupiedSeatIds = new Set<number>();
let hasLoadedOccupied = false;
let dwrZones: FunticketDwrZoneSummary[] = [];

let activeChartSessionId: string | null = null;
let lastAnnouncedEventId: string | null = null;
let lastPlanoSalaSignature = '';
let lastOccupiedSignature = '';
let lastDwrSignature = '';
let lastPushedPlanoSalaSignature = '';
let lastPushedOccupiedSignature = '';
let lastPushedDwrSignature = '';

const fetchedScriptUrls = new Set<string>();
const inFlightScriptUrls = new Set<string>();
const boundIframes = new WeakSet<HTMLIFrameElement>();
const boundScripts = new WeakSet<HTMLScriptElement>();
const wrappedDwrCallbacks = new WeakSet<Function>();

const originalFetch: typeof window.fetch | undefined =
  typeof window.fetch === 'function' ? window.fetch.bind(window) : undefined;

function postToSharedUiBridge(payload: MainToIsolatedMessagePayload): void {
  if (!IS_TOP_FRAME) {
    return;
  }

  try {
    const targetOrigin =
      window.location.origin && window.location.origin !== 'null'
        ? window.location.origin
        : '*';

    const message = {
      ...payload,
      source: BRIDGE_MESSAGE_SOURCE_MAIN,
      payload,
      timestamp: Date.now(),
    };

    window.postMessage(message, targetOrigin);
  } catch (err) {
    console.warn('[SeatGuru Funticket] Failed posting to shared UI bridge:', err);
  }
}

function pushToTopFrame(
  type: 'OCCUPIED_SEATS' | 'PLANO_SALA' | 'DWR_ZONES',
  data:
    | FunticketButacasOcupadasPayload
    | FunticketPlanoSalaPayload
    | FunticketDwrZoneSummary[],
  explicitSessionId?: string | null
): void {
  if (IS_TOP_FRAME) {
    return;
  }

  try {
    const origin = window.location.origin;
    if (!origin || origin === 'null') {
      return;
    }

    const sessionId =
      explicitSessionId !== undefined
        ? explicitSessionId
        : extractChartRendererSessionId(window.location.href);

    window.top?.postMessage(
      {
        source: CHILD_FRAME_SYNC_SOURCE,
        type,
        data,
        sessionId,
      },
      origin
    );
  } catch {
    // Ignore postMessage errors if top frame is cross-origin or detached
  }
}

/**
 * Extracts `idSesion` from a `chartRenderer` URL (case-insensitive).
 */
export function extractChartRendererSessionId(urlStr?: string | null): string | null {
  if (!urlStr || typeof urlStr !== 'string' || !CHART_RENDERER_REGEX.test(urlStr)) {
    return null;
  }

  try {
    const parsed = new URL(urlStr, window.location.origin);
    if (!CHART_RENDERER_REGEX.test(parsed.href)) {
      return null;
    }
    const idSesion = parsed.searchParams.get('idSesion');
    if (idSesion && idSesion.trim().length > 0) {
      return idSesion.trim();
    }
  } catch {
    const match = /[?&]idSesion=([^&#]+)/i.exec(urlStr);
    if (match && match[1]) {
      try {
        const decoded = decodeURIComponent(match[1]).trim();
        return decoded.length > 0 ? decoded : null;
      } catch {
        const raw = match[1].trim();
        return raw.length > 0 ? raw : null;
      }
    }
  }

  return null;
}

/**
 * Resets occupied seat state when the `chartRenderer` iframe switches to a new `idSesion`
 * on the same `comprarEvento` page (e.g., switching showtimes/dates).
 */
function handleSessionIdChange(nextSessionId: string | null): void {
  if (!nextSessionId || typeof nextSessionId !== 'string') {
    return;
  }
  const normalized = nextSessionId.trim();
  if (normalized.length === 0) {
    return;
  }

  if (activeChartSessionId === null) {
    activeChartSessionId = normalized;
    return;
  }

  if (activeChartSessionId !== normalized) {
    occupiedSeatIds = new Set<number>();
    hasLoadedOccupied = false;
    lastOccupiedSignature = '';
    dwrZones = [];
    lastDwrSignature = '';
    activeChartSessionId = normalized;
  }
}

/**
 * Extracts `event_id` from the `idEvento` query parameter (or pathname fallback).
 */
function extractFunticketEventId(urlStr?: string | null): string | null {
  try {
    const targetUrl = urlStr
      ? new URL(urlStr, window.location.origin)
      : new URL(window.location.href);
    const idEvento = targetUrl.searchParams.get('idEvento');
    if (idEvento && idEvento.trim().length > 0) {
      return idEvento.trim();
    }
  } catch {
    // Fallback to window.location.search below
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const idEvento = params.get('idEvento');
    if (idEvento && idEvento.trim().length > 0) {
      return idEvento.trim();
    }
  } catch {
    // Ignore malformed query string
  }

  return null;
}

/**
 * Extracts a human-readable `presentation_name` from the page DOM/title or subdomain prefix.
 */
function extractFunticketPresentationName(): string | null {
  try {
    const headingSelectors = [
      'h1',
      '.evento-titulo',
      '.event-title',
      '.nombre-evento',
      '.title-event',
    ];
    for (const selector of headingSelectors) {
      const el = document.querySelector(selector);
      const text = el?.textContent?.trim();
      if (text && text.length > 2 && text.length < 140) {
        return text;
      }
    }

    if (typeof document.title === 'string' && document.title.trim().length > 0) {
      const cleanTitle = document.title.trim();
      if (cleanTitle.toLowerCase() !== 'funticket') {
        return cleanTitle;
      }
    }

    const host = window.location.hostname.toLowerCase();
    if (host.endsWith('.funticket.mx')) {
      const sub = host.slice(0, -'.funticket.mx'.length);
      if (sub && sub !== 'www' && sub !== 'onsale') {
        return sub.toUpperCase();
      }
    }
  } catch {
    // Ignore DOM access errors at document_start
  }

  return null;
}

function checkAndEmitEventPageEntered(): void {
  if (!IS_TOP_FRAME) {
    return;
  }

  const eventId = extractFunticketEventId();
  if (!eventId || eventId === lastAnnouncedEventId) {
    return;
  }

  // If navigating to a different event in the same SPA session, reset previous state
  if (lastAnnouncedEventId !== null && lastAnnouncedEventId !== eventId) {
    planoSalaZones = [];
    occupiedSeatIds = new Set<number>();
    hasLoadedOccupied = false;
    dwrZones = [];
    activeChartSessionId = null;
    lastPlanoSalaSignature = '';
    lastOccupiedSignature = '';
    lastDwrSignature = '';
    fetchedScriptUrls.clear();
  }

  lastAnnouncedEventId = eventId;

  postToSharedUiBridge({
    type: 'EVENT_PAGE_ENTERED',
    payload: {
      event_id: eventId,
      provider: 'funticket',
      url: window.location.href,
    },
  });
}

/**
 * Finds the matching `]` for an opening `[` at `openIdx` by tracking bracket depth,
 * single/double-quoted string literals, escape sequences, and JS comments.
 */
function findMatchingClosingBracket(text: string, openIdx: number): number {
  if (openIdx < 0 || openIdx >= text.length || text[openIdx] !== '[') {
    return -1;
  }

  let depth = 0;
  let inString: '"' | "'" | null = null;
  let escaped = false;

  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];

    if (inString !== null) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === inString) {
        inString = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }

    if (ch === '/' && i + 1 < text.length) {
      const next = text[i + 1];
      if (next === '/') {
        i += 2;
        while (i < text.length && text[i] !== '\n' && text[i] !== '\r') {
          i++;
        }
        continue;
      }
      if (next === '*') {
        i += 2;
        while (i + 1 < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
          i++;
        }
        i++;
        continue;
      }
    }

    if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }

  return -1;
}

/**
 * Safely extracts a JSON array from a JavaScript assignment string (such as
 * `var PlanoSala_123 = [ ... ];` or `var butacasOcupadas = [21270, 21271];`)
 * without ever using `eval()`.
 */
export function extractJsonArrayFromJsText(jsText: string): unknown[] | null {
  if (typeof jsText !== 'string' || jsText.length === 0) {
    return null;
  }

  let openBracketIdx = -1;
  const namedAssignmentMatch = /(?:PlanoSala[^\s=;]*|butacasOcupadas)\s*=\s*\[/i.exec(
    jsText
  );
  if (namedAssignmentMatch && typeof namedAssignmentMatch.index === 'number') {
    openBracketIdx = jsText.indexOf('[', namedAssignmentMatch.index);
  }

  if (openBracketIdx < 0) {
    const eqIdx = jsText.indexOf('=');
    openBracketIdx = eqIdx >= 0 ? jsText.indexOf('[', eqIdx) : -1;
  }
  if (openBracketIdx < 0) {
    openBracketIdx = jsText.indexOf('[');
  }

  if (openBracketIdx < 0) {
    return null;
  }

  const closeBracketIdx = findMatchingClosingBracket(jsText, openBracketIdx);
  if (closeBracketIdx < openBracketIdx) {
    return null;
  }

  const rawSlice = jsText.slice(openBracketIdx, closeBracketIdx + 1);

  // Attempt 1: Direct strict JSON.parse
  try {
    const parsed = JSON.parse(rawSlice);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Proceed to sanitized fallback
  }

  // Attempt 2: Strip trailing commas before `]` or `}` and retry JSON.parse
  try {
    const withoutTrailingCommas = rawSlice.replace(/,\s*([\]}])/g, '$1');
    const parsed = JSON.parse(withoutTrailingCommas);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Proceed to comment-stripping fallback
  }

  // Attempt 3: Strip block comments and line comments outside string literals, then strip trailing commas
  try {
    const cleaned = rawSlice
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/,\s*([\]}])/g, '$1');
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Ignore parse error
  }

  return null;
}

function isValidPlanoSalaArray(arr: unknown): arr is FunticketPlanoSalaPayload {
  if (!Array.isArray(arr) || arr.length === 0) {
    return false;
  }
  return arr.some(
    (item) =>
      Boolean(item) &&
      typeof item === 'object' &&
      'idZona' in (item as Record<string, unknown>) &&
      'litZona' in (item as Record<string, unknown>)
  );
}

function isValidOccupiedSeatsArray(arr: unknown): arr is FunticketButacasOcupadasPayload {
  if (!Array.isArray(arr)) {
    return false;
  }
  if (arr.length === 0) {
    return true;
  }
  const first = arr[0];
  return (
    (typeof first === 'number' && Number.isFinite(first)) ||
    (typeof first === 'string' && /^\d+$/.test(first.trim()))
  );
}

function ingestPlanoSalaZones(rawZones: FunticketPlanoSalaPayload): boolean {
  const validZones = rawZones.filter(
    (z): z is FunticketZonaRaw =>
      Boolean(z) &&
      typeof z === 'object' &&
      z.idZona !== undefined &&
      typeof z.litZona === 'string'
  );
  if (validZones.length === 0) {
    return false;
  }

  const signature = `${validZones.length}:${validZones
    .map((z) => `${z.idZona}_${Array.isArray(z.butacas) ? z.butacas.length : z.aforo ?? 0}`)
    .join(',')}`;

  if (!IS_TOP_FRAME) {
    const sessionId = extractChartRendererSessionId(window.location.href) ?? '';
    const pushSignature = `${sessionId}|${signature}`;
    if (pushSignature === lastPushedPlanoSalaSignature) {
      return true;
    }
    lastPushedPlanoSalaSignature = pushSignature;
    lastPlanoSalaSignature = signature;
    planoSalaZones = validZones;
    pushToTopFrame('PLANO_SALA', validZones);
    return true;
  }

  if (signature === lastPlanoSalaSignature && planoSalaZones.length > 0) {
    return true;
  }

  lastPlanoSalaSignature = signature;
  planoSalaZones = validZones;
  recomputeAndPublish();
  return true;
}

function ingestOccupiedSeats(rawOccupied: FunticketButacasOcupadasPayload): boolean {
  const nextSet = new Set<number>();
  let checksum = 0;

  for (let i = 0; i < rawOccupied.length; i++) {
    const num = Number(rawOccupied[i]);
    if (Number.isFinite(num) && !nextSet.has(num)) {
      nextSet.add(num);
      checksum = (checksum + num) % 1000000007;
    }
  }

  const signature = `loaded:${nextSet.size}:${checksum}`;

  if (!IS_TOP_FRAME) {
    const sessionId = extractChartRendererSessionId(window.location.href) ?? '';
    const pushSignature = `${sessionId}|${signature}`;
    if (pushSignature === lastPushedOccupiedSignature) {
      return true;
    }
    lastPushedOccupiedSignature = pushSignature;
    lastOccupiedSignature = signature;
    occupiedSeatIds = nextSet;
    hasLoadedOccupied = true;
    pushToTopFrame('OCCUPIED_SEATS', Array.from(nextSet));
    return true;
  }

  if (hasLoadedOccupied && signature === lastOccupiedSignature) {
    return true;
  }

  lastOccupiedSignature = signature;
  occupiedSeatIds = nextSet;
  hasLoadedOccupied = true;

  if (planoSalaZones.length > 0) {
    recomputeAndPublish();
  }
  return true;
}

function isValidDwrZonesArray(arr: unknown): arr is FunticketDwrZoneSummary[] {
  if (!Array.isArray(arr) || arr.length === 0) {
    return false;
  }
  return arr.every(
    (item) =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as Record<string, unknown>).idZona === 'number' &&
      typeof (item as Record<string, unknown>).litZona === 'string'
  );
}

function ingestDwrPayload(parsed: FunticketDwrParsedPayload): void {
  if (!parsed || !Array.isArray(parsed.zones) || parsed.zones.length === 0) {
    return;
  }

  let totalCapacity = 0;
  let totalSold = 0;
  let totalReserved = 0;
  let totalBlocked = 0;
  let totalPromo = 0;

  for (let i = 0; i < parsed.zones.length; i++) {
    const z = parsed.zones[i];
    totalCapacity += Number(z.aforo > 0 ? z.aforo : z.aforoZona) || 0;
    totalSold += Number(z.entradasVendidas) || 0;
    totalReserved += Number(z.entradasReservadas) || 0;
    totalBlocked += Number(z.entradasBloqueadas) || 0;
    totalPromo += Number(z.entradasPromo) || 0;
  }

  const sessionId = parsed.idSesion ?? null;
  const signature = `${sessionId ?? ''}:${parsed.zones.length}:${totalCapacity}:${totalSold}:${totalReserved}:${totalBlocked}:${totalPromo}`;

  if (!IS_TOP_FRAME) {
    if (signature === lastPushedDwrSignature) {
      return;
    }
    lastPushedDwrSignature = signature;
    lastDwrSignature = signature;
    dwrZones = parsed.zones;
    pushToTopFrame(
      'DWR_ZONES',
      parsed.zones,
      sessionId ?? extractChartRendererSessionId(window.location.href)
    );
    return;
  }

  // Handle session change BEFORE storing new DWR zones so old session data is wiped first
  handleSessionIdChange(sessionId);

  if (signature === lastDwrSignature && dwrZones.length > 0) {
    return;
  }

  lastDwrSignature = signature;
  dwrZones = parsed.zones;
  recomputeAndPublish();
}

function computeStrictDwrCounts(dwr: FunticketDwrZoneSummary): {
  totalCapacity: number;
  soldCount: number;
  otherCount: number;
  freeCount: number;
} {
  const totalCapacity = dwr.aforo > 0 ? dwr.aforo : Math.max(0, dwr.aforoZona);
  const soldCount = Math.max(0, dwr.entradasVendidas);
  const otherCount = Math.max(
    0,
    dwr.entradasBloqueadas + dwr.entradasReservadas + dwr.entradasPromo
  );
  const freeCount = Math.max(0, totalCapacity - soldCount - otherCount);
  return { totalCapacity, soldCount, otherCount, freeCount };
}

function buildSectionFromDwr(
  dwr: FunticketDwrZoneSummary,
  now: number
): SectionAvailability {
  const seccionId = String(dwr.idZona);
  const zonaPrecioSeccionId = String(
    dwr.idPlanoGz ?? dwr.idGrupoZonas ?? dwr.idZona
  );
  const zonaPrecioId = String(dwr.idGrupoZonas ?? dwr.idZona);
  const key = makeSectionKey(seccionId, zonaPrecioSeccionId);

  const isNumbered = Boolean(dwr.numerada);
  const isLikelyGA = !isNumbered;
  const numerada = isNumbered ? 1 : 0;
  const { totalCapacity, soldCount, otherCount, freeCount } =
    computeStrictDwrCounts(dwr);

  return {
    key,
    seccionId,
    zonaPrecioSeccionId,
    zonaPrecioId,
    nombreSeccion: dwr.litZona,
    nombreZonaPrecio: dwr.litGrupoZonas || dwr.litZona,
    aforo: totalCapacity,
    lugaresDisponibles: freeCount,
    maximoBoletos: 10,
    numerada,
    isLikelyGA,
    scanStatus: 'done',
    freeCount,
    soldCount,
    otherCount,
    totalCapacity,
    price: dwr.price,
    currency: dwr.currency,
    lastUpdated: now,
  };
}

function recomputeAndPublish(): void {
  if (!IS_TOP_FRAME || (planoSalaZones.length === 0 && dwrZones.length === 0)) {
    return;
  }

  const now = Date.now();
  const normalizedSections: SectionAvailability[] = [];

  const dwrByIdZona = new Map<number, FunticketDwrZoneSummary>();
  const dwrByGroupAndName = new Map<string, FunticketDwrZoneSummary>();
  const dwrByName = new Map<string, FunticketDwrZoneSummary>();

  for (let i = 0; i < dwrZones.length; i++) {
    const dwr = dwrZones[i];
    if (!dwrByIdZona.has(dwr.idZona)) {
      dwrByIdZona.set(dwr.idZona, dwr);
    }
    const normName = normalizeFunticketZoneName(dwr.litZona);
    if (dwr.idGrupoZonas !== null && dwr.idGrupoZonas !== undefined) {
      const groupKey = `${dwr.idGrupoZonas}::${normName}`;
      if (!dwrByGroupAndName.has(groupKey)) {
        dwrByGroupAndName.set(groupKey, dwr);
      }
    }
    if (!dwrByName.has(normName)) {
      dwrByName.set(normName, dwr);
    }
  }

  if (planoSalaZones.length > 0) {
    const consumedDwrIds = new Set<number>();

    for (const zone of planoSalaZones) {
      const seccionId = String(zone.idZona);
      const zonaPrecioSeccionId = String(
        zone.idPlanoSala ?? zone.idGrupoZonas ?? zone.idZona
      );
      const zonaPrecioId = String(zone.idGrupoZonas ?? zone.idZona);
      const key = makeSectionKey(seccionId, zonaPrecioSeccionId);

      const isNumbered = zone.numerada === true || zone.numerada === 1;
      const isLikelyGA = !isNumbered;
      const numerada = isNumbered ? 1 : 0;

      const normZoneName = normalizeFunticketZoneName(String(zone.litZona ?? ''));
      const dwrMatch =
        dwrByIdZona.get(Number(zone.idZona)) ??
        (zone.idGrupoZonas != null
          ? dwrByGroupAndName.get(`${zone.idGrupoZonas}::${normZoneName}`)
          : undefined) ??
        dwrByName.get(normZoneName);

      if (dwrMatch) {
        consumedDwrIds.add(dwrMatch.idZona);
        const dwrCounts = computeStrictDwrCounts(dwrMatch);
        const butacas = Array.isArray(zone.butacas) ? zone.butacas : [];
        const fallbackCapacity = isNumbered
          ? butacas.length > 0
            ? butacas.length
            : Math.max(0, Number(zone.aforo ?? 0))
          : Math.max(0, Number(zone.aforo ?? 0));

        const totalCapacity =
          dwrCounts.totalCapacity > 0 ? dwrCounts.totalCapacity : fallbackCapacity;
        const soldCount = dwrCounts.soldCount;
        const otherCount = dwrCounts.otherCount;
        const freeCount = dwrCounts.freeCount;

        normalizedSections.push({
          key,
          seccionId,
          zonaPrecioSeccionId,
          zonaPrecioId,
          nombreSeccion: String(zone.litZona ?? seccionId),
          nombreZonaPrecio:
            dwrMatch.litGrupoZonas || String(zone.litZona ?? zonaPrecioId),
          aforo: totalCapacity,
          lugaresDisponibles: freeCount,
          maximoBoletos: 10,
          numerada,
          isLikelyGA,
          scanStatus: 'done',
          freeCount,
          soldCount,
          otherCount,
          totalCapacity,
          price: dwrMatch.price,
          currency: dwrMatch.currency,
          lastUpdated: now,
        });
      } else if (isNumbered) {
        const butacas = Array.isArray(zone.butacas) ? zone.butacas : [];
        const totalCapacity =
          butacas.length > 0 ? butacas.length : Math.max(0, Number(zone.aforo ?? 0));

        if (hasLoadedOccupied) {
          let sold = 0;
          for (let i = 0; i < butacas.length; i++) {
            if (occupiedSeatIds.has(Number(butacas[i].idButaca))) {
              sold++;
            }
          }
          const soldCount = sold;
          const freeCount = Math.max(0, totalCapacity - soldCount);

          normalizedSections.push({
            key,
            seccionId,
            zonaPrecioSeccionId,
            zonaPrecioId,
            nombreSeccion: String(zone.litZona ?? seccionId),
            nombreZonaPrecio: String(zone.litZona ?? zonaPrecioId),
            aforo: totalCapacity,
            lugaresDisponibles: freeCount,
            maximoBoletos: 10,
            numerada,
            isLikelyGA,
            scanStatus: 'done',
            freeCount,
            soldCount,
            otherCount: 0,
            totalCapacity,
            lastUpdated: now,
          });
        } else {
          normalizedSections.push({
            key,
            seccionId,
            zonaPrecioSeccionId,
            zonaPrecioId,
            nombreSeccion: String(zone.litZona ?? seccionId),
            nombreZonaPrecio: String(zone.litZona ?? zonaPrecioId),
            aforo: totalCapacity,
            lugaresDisponibles: totalCapacity,
            maximoBoletos: 10,
            numerada,
            isLikelyGA,
            scanStatus: 'scanning',
            freeCount: null,
            soldCount: null,
            otherCount: null,
            totalCapacity,
            lastUpdated: now,
          });
        }
      } else {
        const totalCapacity = Math.max(0, Number(zone.aforo ?? 0));

        normalizedSections.push({
          key,
          seccionId,
          zonaPrecioSeccionId,
          zonaPrecioId,
          nombreSeccion: String(zone.litZona ?? seccionId),
          nombreZonaPrecio: String(zone.litZona ?? zonaPrecioId),
          aforo: totalCapacity,
          lugaresDisponibles: 0,
          maximoBoletos: 10,
          numerada,
          isLikelyGA,
          scanStatus: 'done',
          freeCount: null,
          soldCount: null,
          otherCount: null,
          totalCapacity,
          lastUpdated: now,
        });
      }
    }

    for (let i = 0; i < dwrZones.length; i++) {
      const dwr = dwrZones[i];
      if (!consumedDwrIds.has(dwr.idZona)) {
        normalizedSections.push(buildSectionFromDwr(dwr, now));
      }
    }
  } else {
    for (let i = 0; i < dwrZones.length; i++) {
      normalizedSections.push(buildSectionFromDwr(dwrZones[i], now));
    }
  }

  const eventId = extractFunticketEventId();
  const presentationName = extractFunticketPresentationName();

  const venuePayload = {
    provider: 'funticket' as const,
    event_id: eventId,
    presentation_id: null,
    transaction_id: null,
    presentation_name: presentationName,
    date: null,
    sections: normalizedSections,
  };

  postToSharedUiBridge({
    type: 'PUBLISH_VENUE_DATA',
    ...venuePayload,
    payload: venuePayload,
  });
}

function handleScriptTextForUrl(url: string, jsText: string): boolean {
  const extracted = extractJsonArrayFromJsText(jsText);
  if (!extracted) {
    return false;
  }

  if (PLANO_SALA_REGEX.test(url) && isValidPlanoSalaArray(extracted)) {
    return ingestPlanoSalaZones(extracted);
  }
  if (BUTACAS_OCUPADAS_REGEX.test(url) && isValidOccupiedSeatsArray(extracted)) {
    return ingestOccupiedSeats(extracted);
  }

  return false;
}

// ============================================================================
// Layer 1: Zero-Parse Native DWR Callback Hook + Passive `fetch`/`XHR` Hooks
// ============================================================================

function wrapDwrCallbackMethod(target: Record<string, unknown>, propName: string): void {
  try {
    const original = target[propName];
    if (typeof original !== 'function' || wrappedDwrCallbacks.has(original)) {
      return;
    }

    const wrapped = function patchedDwrCallback(this: unknown, ...args: unknown[]): unknown {
      try {
        // DWR callback signature: (batchId, callId, reply, ...rest)
        const reply = args.length >= 3 ? args[2] : undefined;
        if (reply && typeof reply === 'object') {
          const parsed = extractFromHydratedProductosSesion(reply);
          if (parsed) {
            ingestDwrPayload(parsed);
          }
        }
      } catch {
        // Never interfere with native DWR execution
      }
      return original.apply(this, args);
    };

    wrappedDwrCallbacks.add(wrapped);
    target[propName] = wrapped;
  } catch {
    // Ignore read-only or non-writable property errors
  }
}

function wrapDwrEngine(engine: Record<string, unknown>): void {
  if (!engine || typeof engine !== 'object') {
    return;
  }
  try {
    wrapDwrCallbackMethod(engine, '_remoteHandleCallback');
    const remote = engine.remote;
    if (remote && typeof remote === 'object') {
      wrapDwrCallbackMethod(remote as Record<string, unknown>, 'handleCallback');
    }
  } catch {
    // Ignore restricted property access
  }
}

function tryAttachDwrHooks(): void {
  try {
    const dwrObj = (window as any).dwr;
    if (dwrObj && typeof dwrObj === 'object' && dwrObj.engine && typeof dwrObj.engine === 'object') {
      wrapDwrEngine(dwrObj.engine as Record<string, unknown>);
    }
  } catch {
    // Ignore access errors
  }
}

function trapDwrEngineAssignment(dwrRecord: Record<string, unknown>): void {
  try {
    if (dwrRecord.engine && typeof dwrRecord.engine === 'object') {
      wrapDwrEngine(dwrRecord.engine as Record<string, unknown>);
      Promise.resolve().then(() => {
        tryAttachDwrHooks();
      });
      return;
    }

    const engineDesc = Object.getOwnPropertyDescriptor(dwrRecord, 'engine');
    if (engineDesc && engineDesc.configurable === false) {
      return;
    }

    let engineRef: unknown = dwrRecord.engine;
    Object.defineProperty(dwrRecord, 'engine', {
      configurable: true,
      enumerable: true,
      get() {
        return engineRef;
      },
      set(nextEngine: unknown) {
        engineRef = nextEngine;
        if (nextEngine && typeof nextEngine === 'object') {
          wrapDwrEngine(nextEngine as Record<string, unknown>);
          Promise.resolve().then(() => {
            tryAttachDwrHooks();
          });
        }
      },
    });
  } catch {
    // Ignore if dwr.engine cannot be trapped
  }
}

function installDwrCallbackHook(): void {
  tryAttachDwrHooks();

  try {
    const existingDwr = (window as any).dwr;
    if (existingDwr && typeof existingDwr === 'object') {
      trapDwrEngineAssignment(existingDwr as Record<string, unknown>);
      return;
    }

    const existingDescriptor = Object.getOwnPropertyDescriptor(window, 'dwr');
    if (existingDescriptor && existingDescriptor.configurable === false) {
      return;
    }

    let dwrRef: unknown = undefined;
    Object.defineProperty(window, 'dwr', {
      configurable: true,
      enumerable: true,
      get() {
        return dwrRef;
      },
      set(nextVal: unknown) {
        dwrRef = nextVal;
        if (nextVal && typeof nextVal === 'object') {
          trapDwrEngineAssignment(nextVal as Record<string, unknown>);
        }
      },
    });
  } catch {
    // Safely fall back to polling + Layer 2 XHR/fetch parsing if window.dwr cannot be trapped
  }
}

function resolveRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  if (input && typeof input === 'object' && 'url' in input && typeof input.url === 'string') {
    return input.url;
  }
  return '';
}

function isTargetFunticketScriptUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') {
    return false;
  }
  return PLANO_SALA_REGEX.test(url) || BUTACAS_OCUPADAS_REGEX.test(url);
}

function isSameOriginUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl, window.location.href);
    return (
      Boolean(window.location.origin) &&
      window.location.origin !== 'null' &&
      parsed.origin === window.location.origin
    );
  } catch {
    return false;
  }
}

function resolveAbsoluteUrl(rawUrl: string): string {
  try {
    return new URL(rawUrl, window.location.href).href;
  } catch {
    return rawUrl;
  }
}

function installFetchHook(): void {
  const currentFetch = window.fetch;
  if (typeof currentFetch !== 'function') {
    return;
  }

  window.fetch = async function patchedFunticketFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    const requestUrl = resolveRequestUrl(input);
    const response = await currentFetch.call(this, input, init);

    if (DWR_PRODUCTOS_SESION_REGEX.test(requestUrl)) {
      try {
        const cloned = response.clone();
        cloned
          .text()
          .then((text) => {
            const parsed = parseFunticketDwrResponse(text);
            if (parsed) {
              ingestDwrPayload(parsed);
            }
          })
          .catch(() => {
            // Ignore stream read errors safely
          });
      } catch {
        // Ignore clone errors safely
      }
    } else if (isTargetFunticketScriptUrl(requestUrl)) {
      const resolvedUrl = resolveAbsoluteUrl(requestUrl);
      try {
        const cloned = response.clone();
        cloned
          .text()
          .then((text) => {
            if (handleScriptTextForUrl(resolvedUrl, text)) {
              fetchedScriptUrls.add(resolvedUrl);
            }
          })
          .catch(() => {
            // Ignore stream read errors safely
          });
      } catch {
        // Ignore clone errors safely
      }
    }

    return response;
  };
}

interface PatchedXMLHttpRequest extends XMLHttpRequest {
  __ftRequestUrl__?: string;
}

function installXhrHook(): void {
  const proto = XMLHttpRequest.prototype as PatchedXMLHttpRequest;
  const originalOpen = proto.open;
  const originalSend = proto.send;

  if (typeof originalOpen !== 'function' || typeof originalSend !== 'function') {
    return;
  }

  proto.open = function patchedFunticketXhrOpen(
    this: PatchedXMLHttpRequest,
    method: string,
    url: string | URL,
    async: boolean = true,
    username?: string | null,
    password?: string | null
  ): void {
    this.__ftRequestUrl__ = typeof url === 'string' ? url : String(url);
    return originalOpen.call(this, method, url, async, username ?? null, password ?? null);
  };

  proto.send = function patchedFunticketXhrSend(
    this: PatchedXMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null
  ): void {
    const requestUrl = this.__ftRequestUrl__ ?? '';
    if (DWR_PRODUCTOS_SESION_REGEX.test(requestUrl)) {
      this.addEventListener('load', () => {
        try {
          if (this.status >= 200 && this.status < 300 && typeof this.responseText === 'string') {
            const parsed = parseFunticketDwrResponse(this.responseText);
            if (parsed) {
              ingestDwrPayload(parsed);
            }
          }
        } catch {
          // Ignore responseText access errors when responseType is non-text
        }
      });
    } else if (isTargetFunticketScriptUrl(requestUrl)) {
      const resolvedUrl = resolveAbsoluteUrl(requestUrl);
      this.addEventListener('load', () => {
        try {
          if (this.status >= 200 && this.status < 300 && typeof this.responseText === 'string') {
            if (handleScriptTextForUrl(resolvedUrl, this.responseText)) {
              fetchedScriptUrls.add(resolvedUrl);
            }
          }
        } catch {
          // Ignore responseText access errors when responseType is non-text
        }
      });
    }

    return originalSend.call(this, body);
  };
}

// ============================================================================
// Layer 2: Same-Origin Frame Traversal & Child-Frame Sync Listener
// ============================================================================

function inspectSingleWindowGlobals(targetWin: Window): void {
  try {
    const globalOccupied = (targetWin as any).butacasOcupadas;
    if (isValidOccupiedSeatsArray(globalOccupied)) {
      ingestOccupiedSeats(globalOccupied);
    }
  } catch {
    // Ignore restricted property access on cross-origin or detached window
  }

  try {
    const keys = Object.keys(targetWin);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (!/^PlanoSala/i.test(key)) {
        continue;
      }
      try {
        const val = (targetWin as any)[key];
        if (isValidPlanoSalaArray(val)) {
          ingestPlanoSalaZones(val);
        }
      } catch {
        // Ignore restricted property access on window
      }
    }
  } catch {
    // Ignore global enumeration errors
  }
}

function bindIframeLoadListener(iframe: HTMLIFrameElement): void {
  if (!IS_TOP_FRAME) {
    return;
  }

  let src = '';
  try {
    src = iframe.getAttribute('src') || iframe.src || '';
  } catch {
    src = '';
  }

  if (src && CHART_RENDERER_REGEX.test(src)) {
    const nextSessionId = extractChartRendererSessionId(src);
    if (nextSessionId) {
      handleSessionIdChange(nextSessionId);
    }
  }

  if (boundIframes.has(iframe)) {
    return;
  }

  const shouldBind =
    !src || CHART_RENDERER_REGEX.test(src) || isSameOriginUrl(src);

  if (!shouldBind) {
    return;
  }

  boundIframes.add(iframe);
  iframe.addEventListener('load', () => {
    try {
      const currentSrc = iframe.getAttribute('src') || iframe.src || '';
      if (currentSrc && CHART_RENDERER_REGEX.test(currentSrc)) {
        const nextSessionId = extractChartRendererSessionId(currentSrc);
        if (nextSessionId) {
          handleSessionIdChange(nextSessionId);
        }
      }
    } catch {
      // Ignore attribute access errors
    }
    inspectWindowGlobals();
  });
}

function inspectWindowGlobals(): void {
  if (!IS_TOP_FRAME) {
    inspectSingleWindowGlobals(window);
    return;
  }

  const candidateWindows = new Set<Window>();
  candidateWindows.add(window);

  // Collect DOM iframes, prioritizing those matching `/chartRenderer/i`
  const prioritizedIframes: HTMLIFrameElement[] = [];
  const otherIframes: HTMLIFrameElement[] = [];

  try {
    const iframes = document.querySelectorAll<HTMLIFrameElement>('iframe');
    for (let i = 0; i < iframes.length; i++) {
      const iframe = iframes[i];
      bindIframeLoadListener(iframe);

      let src = '';
      try {
        src = iframe.getAttribute('src') || iframe.src || '';
      } catch {
        src = '';
      }

      if (src && CHART_RENDERER_REGEX.test(src)) {
        prioritizedIframes.push(iframe);
      } else {
        otherIframes.push(iframe);
      }
    }
  } catch {
    // Ignore DOM query errors at document_start
  }

  const orderedIframes = prioritizedIframes.concat(otherIframes);
  for (let i = 0; i < orderedIframes.length; i++) {
    try {
      const contentWin = orderedIframes[i].contentWindow;
      if (contentWin) {
        candidateWindows.add(contentWin);
      }
    } catch {
      // Ignore restricted contentWindow access
    }
  }

  try {
    const frameCount = window.frames.length;
    for (let i = 0; i < frameCount; i++) {
      try {
        const frameWin = window.frames[i];
        if (frameWin) {
          candidateWindows.add(frameWin);
        }
      } catch {
        // Ignore restricted frame access
      }
    }
  } catch {
    // Ignore window.frames enumeration errors
  }

  candidateWindows.forEach((win) => {
    try {
      // Reading win.location.href throws SecurityError on cross-origin frames
      const frameHref = win.location?.href ?? '';
      if (frameHref && CHART_RENDERER_REGEX.test(frameHref)) {
        const nextSessionId = extractChartRendererSessionId(frameHref);
        if (nextSessionId) {
          handleSessionIdChange(nextSessionId);
        }
      }
    } catch {
      // Unrelated cross-origin iframe (ads/captchas/analytics) - skip safely
      return;
    }

    inspectSingleWindowGlobals(win);
  });
}

function installChildFrameSyncListener(): void {
  if (!IS_TOP_FRAME) {
    return;
  }

  window.addEventListener('message', (event: MessageEvent) => {
    try {
      if (
        !window.location.origin ||
        window.location.origin === 'null' ||
        event.origin !== window.location.origin
      ) {
        return;
      }

      if (!event.data || typeof event.data !== 'object') {
        return;
      }

      const data = event.data as Record<string, unknown>;
      if (data.source !== CHILD_FRAME_SYNC_SOURCE) {
        return;
      }

      const incomingSessionId =
        typeof data.sessionId === 'string' && data.sessionId.length > 0
          ? data.sessionId
          : null;

      if (data.type === 'DWR_ZONES' && isValidDwrZonesArray(data.data)) {
        ingestDwrPayload({
          idSesion: incomingSessionId,
          zones: data.data,
        });
        return;
      }

      if (incomingSessionId) {
        handleSessionIdChange(incomingSessionId);
      }

      if (data.type === 'OCCUPIED_SEATS' && isValidOccupiedSeatsArray(data.data)) {
        ingestOccupiedSeats(data.data);
      } else if (data.type === 'PLANO_SALA' && isValidPlanoSalaArray(data.data)) {
        ingestPlanoSalaZones(data.data);
      }
    } catch {
      // Ignore malformed child-frame sync messages
    }
  });
}

// ============================================================================
// Layer 3: `<script src>` & `<iframe>` Observers + Same-Origin Cache Fetch
// ============================================================================

async function fetchAndParseTargetScript(rawUrl: string): Promise<void> {
  if (!rawUrl || !isTargetFunticketScriptUrl(rawUrl)) {
    return;
  }

  const resolvedUrl = resolveAbsoluteUrl(rawUrl);

  // Skip cross-origin fetches (e.g. CloudFront JsonButacasOcupadas-*.js);
  // occupied seats are read directly from the same-origin chartRenderer iframe RAM.
  if (!isSameOriginUrl(resolvedUrl)) {
    return;
  }

  if (fetchedScriptUrls.has(resolvedUrl) || inFlightScriptUrls.has(resolvedUrl)) {
    return;
  }

  const isPlanoSala = PLANO_SALA_REGEX.test(resolvedUrl);
  const isOccupied = BUTACAS_OCUPADAS_REGEX.test(resolvedUrl);

  if (isPlanoSala && planoSalaZones.length > 0) {
    return;
  }
  if (isOccupied && hasLoadedOccupied) {
    return;
  }

  if (!originalFetch) {
    return;
  }

  inFlightScriptUrls.add(resolvedUrl);
  try {
    let response: Response;
    try {
      response = await originalFetch(resolvedUrl, {
        cache: 'force-cache',
        credentials: 'same-origin',
      });
    } catch {
      response = await originalFetch(resolvedUrl, {
        cache: 'force-cache',
      });
    }

    if (response.ok) {
      const jsText = await response.text();
      if (jsText && jsText.trim().length > 0) {
        const parsed = handleScriptTextForUrl(resolvedUrl, jsText);
        if (parsed) {
          fetchedScriptUrls.add(resolvedUrl);
        }
      }
    }
  } catch {
    // Allow retries on subsequent load/poll events if an early fetch failed
  } finally {
    inFlightScriptUrls.delete(resolvedUrl);
  }
}

function handleDiscoveredScriptElement(scriptEl: HTMLScriptElement): void {
  const src = scriptEl.src || scriptEl.getAttribute('src') || '';
  if (!isTargetFunticketScriptUrl(src)) {
    return;
  }

  if (!boundScripts.has(scriptEl)) {
    boundScripts.add(scriptEl);
    scriptEl.addEventListener(
      'load',
      () => {
        inspectWindowGlobals();
        void fetchAndParseTargetScript(src);
      },
      { once: true }
    );
  }

  inspectWindowGlobals();
  void fetchAndParseTargetScript(src);
}

function handleDiscoveredIframeElement(iframeEl: HTMLIFrameElement): void {
  if (!IS_TOP_FRAME) {
    return;
  }
  bindIframeLoadListener(iframeEl);
  inspectWindowGlobals();
}

function scanExistingScriptsAndResources(): void {
  try {
    const scripts = document.querySelectorAll<HTMLScriptElement>('script[src]');
    scripts.forEach((scriptEl) => {
      handleDiscoveredScriptElement(scriptEl);
    });
  } catch {
    // Ignore DOM query errors
  }

  if (IS_TOP_FRAME) {
    try {
      const iframes = document.querySelectorAll<HTMLIFrameElement>('iframe');
      iframes.forEach((iframeEl) => {
        bindIframeLoadListener(iframeEl);
      });
    } catch {
      // Ignore DOM query errors
    }
  }

  try {
    if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
      const resources = performance.getEntriesByType('resource');
      for (const entry of resources) {
        if (entry && typeof entry.name === 'string' && isTargetFunticketScriptUrl(entry.name)) {
          inspectWindowGlobals();
          void fetchAndParseTargetScript(entry.name);
        }
      }
    }
  } catch {
    // Ignore performance API errors
  }
}

function installScriptAndResourceObservers(): void {
  try {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (
          IS_TOP_FRAME &&
          mutation.type === 'attributes' &&
          mutation.target &&
          (mutation.target as Element).tagName === 'IFRAME'
        ) {
          handleDiscoveredIframeElement(mutation.target as HTMLIFrameElement);
          continue;
        }

        if (mutation.type !== 'childList') {
          continue;
        }

        for (let i = 0; i < mutation.addedNodes.length; i++) {
          const node = mutation.addedNodes[i];
          if (!node || node.nodeType !== Node.ELEMENT_NODE) {
            continue;
          }
          const el = node as Element;
          if (el.tagName === 'SCRIPT') {
            handleDiscoveredScriptElement(el as HTMLScriptElement);
          } else if (IS_TOP_FRAME && el.tagName === 'IFRAME') {
            handleDiscoveredIframeElement(el as HTMLIFrameElement);
          } else if (typeof el.querySelectorAll === 'function') {
            const nestedScripts = el.querySelectorAll<HTMLScriptElement>('script[src]');
            nestedScripts.forEach((s) => handleDiscoveredScriptElement(s));

            if (IS_TOP_FRAME) {
              const nestedIframes = el.querySelectorAll<HTMLIFrameElement>('iframe');
              nestedIframes.forEach((iframe) => handleDiscoveredIframeElement(iframe));
            }
          }
        }
      }
    });

    const observeOptions: MutationObserverInit = IS_TOP_FRAME
      ? {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['src'],
        }
      : {
          childList: true,
          subtree: true,
        };

    observer.observe(document.documentElement || document, observeOptions);
  } catch {
    // Ignore MutationObserver errors if documentElement is not ready yet
  }

  try {
    if (typeof PerformanceObserver === 'function') {
      const perfObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry && typeof entry.name === 'string' && isTargetFunticketScriptUrl(entry.name)) {
            inspectWindowGlobals();
            void fetchAndParseTargetScript(entry.name);
          }
        }
      });
      perfObserver.observe({ entryTypes: ['resource'] });
    }
  } catch {
    // Ignore PerformanceObserver errors
  }
}

function installSpaNavigationHooks(): void {
  if (!IS_TOP_FRAME) {
    return;
  }

  const origPushState = history.pushState;
  const origReplaceState = history.replaceState;

  if (typeof origPushState === 'function') {
    history.pushState = function patchedPushState(...args) {
      const res = origPushState.apply(this, args);
      checkAndEmitEventPageEntered();
      return res;
    };
  }

  if (typeof origReplaceState === 'function') {
    history.replaceState = function patchedReplaceState(...args) {
      const res = origReplaceState.apply(this, args);
      checkAndEmitEventPageEntered();
      return res;
    };
  }

  window.addEventListener('popstate', () => {
    checkAndEmitEventPageEntered();
  });

  window.addEventListener('hashchange', () => {
    checkAndEmitEventPageEntered();
  });
}

function initFunticketInterceptor(): void {
  if ((window as any).__FT_SEAT_GURU_MAIN_INSTALLED__) {
    return;
  }
  (window as any).__FT_SEAT_GURU_MAIN_INSTALLED__ = true;

  installDwrCallbackHook();
  installFetchHook();
  installXhrHook();
  if (IS_TOP_FRAME) {
    installChildFrameSyncListener();
    installSpaNavigationHooks();
  }
  installScriptAndResourceObservers();

  if (IS_TOP_FRAME) {
    checkAndEmitEventPageEntered();
  }
  tryAttachDwrHooks();
  inspectWindowGlobals();
  scanExistingScriptsAndResources();

  window.addEventListener('DOMContentLoaded', () => {
    if (IS_TOP_FRAME) {
      checkAndEmitEventPageEntered();
    }
    tryAttachDwrHooks();
    inspectWindowGlobals();
    scanExistingScriptsAndResources();
  });

  window.addEventListener('load', () => {
    if (IS_TOP_FRAME) {
      checkAndEmitEventPageEntered();
    }
    tryAttachDwrHooks();
    inspectWindowGlobals();
    scanExistingScriptsAndResources();
  });

  let pollTicks = 0;
  const pollInterval = window.setInterval(() => {
    pollTicks++;
    if (IS_TOP_FRAME) {
      checkAndEmitEventPageEntered();
    }
    tryAttachDwrHooks();
    inspectWindowGlobals();
    scanExistingScriptsAndResources();

    if (pollTicks >= 40) {
      window.clearInterval(pollInterval);
    }
  }, 800);
}

initFunticketInterceptor();
