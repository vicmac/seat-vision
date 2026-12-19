/**
 * Zero-eval DWR parser and hydrated ProductosSesion extractor for Funticket
 * (`CompraAjax.getProductosSesion.dwr`).
 * Strictly isolated inside `src/providers/funticket/`.
 */

import type { FunticketDwrParsedPayload, FunticketDwrZoneSummary } from './types';

interface PartialAforo {
  idZona: number | null;
  idGrupoZonas: number | null;
  idPlanoGz: number | null;
  litGrupoZonas: string | null;
  litZona: string | null;
  numerada: boolean;
  aforo: number;
  aforoZona: number;
  entradasVendidas: number;
  entradasReservadas: number;
  entradasBloqueadas: number;
  entradasPromo: number;
  orden: number | null;
  precioVars: string[];
}

interface PartialPrecio {
  precio: number | null;
  esEntrada: boolean;
}

const DEFAULT_CURRENCY = 'MXN';
const EXCLUDED_ZONE_NAME = 'Productos';

function createPartialAforo(): PartialAforo {
  return {
    idZona: null,
    idGrupoZonas: null,
    idPlanoGz: null,
    litGrupoZonas: null,
    litZona: null,
    numerada: false,
    aforo: 0,
    aforoZona: 0,
    entradasVendidas: 0,
    entradasReservadas: 0,
    entradasBloqueadas: 0,
    entradasPromo: 0,
    orden: null,
    precioVars: [],
  };
}

function toNullableFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function toFiniteNumberOrZero(value: unknown): number {
  const num = toNullableFiniteNumber(value);
  return num ?? 0;
}

function parseDwrNullableNumber(raw: string): number | null {
  if (!raw || raw === 'null' || raw === 'undefined') return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function parseDwrNumberOrZero(raw: string): number {
  const num = parseDwrNullableNumber(raw);
  return num ?? 0;
}

function decodeDwrStringLiteral(raw: string): string | null {
  if (!raw || raw === 'null' || raw === 'undefined') return null;

  if (raw.length >= 2 && raw.charCodeAt(0) === 34 && raw.charCodeAt(raw.length - 1) === 34) {
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === 'string' ? parsed : null;
    } catch {
      try {
        const sanitized = raw.replace(/\\'/g, "'");
        const parsed: unknown = JSON.parse(sanitized);
        return typeof parsed === 'string' ? parsed : null;
      } catch {
        return raw.slice(1, -1);
      }
    }
  }

  if (raw.length >= 2 && raw.charCodeAt(0) === 39 && raw.charCodeAt(raw.length - 1) === 39) {
    const inner = raw.slice(1, -1);
    const asDoubleQuoted = `"${inner.replace(/\\'/g, "'").replace(/"/g, '\\"')}"`;
    try {
      const parsed: unknown = JSON.parse(asDoubleQuoted);
      return typeof parsed === 'string' ? parsed : inner;
    } catch {
      return inner;
    }
  }

  return null;
}

function normalizeOptionalLabel(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractPriceFromHydratedPrecios(precios: unknown): number | null {
  if (!Array.isArray(precios) || precios.length === 0) return null;

  let fallbackPositive: number | null = null;

  for (let i = 0; i < precios.length; i += 1) {
    const item = precios[i];
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const precio = record.precio;
    if (typeof precio !== 'number' || !Number.isFinite(precio) || precio <= 0) {
      continue;
    }
    if (record.esEntrada === true) {
      return precio;
    }
    if (fallbackPositive === null) {
      fallbackPositive = precio;
    }
  }

  return fallbackPositive;
}

function resolvePriceFromVars(
  precioVars: string[],
  precioMap: Map<string, PartialPrecio>
): number | null {
  if (precioVars.length === 0) return null;

  let fallbackPositive: number | null = null;

  for (let i = 0; i < precioVars.length; i += 1) {
    const entry = precioMap.get(precioVars[i]);
    if (!entry || entry.precio === null || entry.precio <= 0) continue;
    if (entry.esEntrada) {
      return entry.precio;
    }
    if (fallbackPositive === null) {
      fallbackPositive = entry.precio;
    }
  }

  return fallbackPositive;
}

function finalizePartialAforo(
  partial: PartialAforo,
  precioMap: Map<string, PartialPrecio>
): FunticketDwrZoneSummary | null {
  if (partial.idZona === null || partial.idZona <= 0) return null;
  const litZona = normalizeOptionalLabel(partial.litZona);
  if (!litZona || litZona === EXCLUDED_ZONE_NAME) return null;

  return {
    idZona: partial.idZona,
    idGrupoZonas: partial.idGrupoZonas,
    idPlanoGz: partial.idPlanoGz,
    litGrupoZonas: normalizeOptionalLabel(partial.litGrupoZonas),
    litZona,
    numerada: partial.numerada,
    aforo: partial.aforo,
    aforoZona: partial.aforoZona,
    entradasVendidas: partial.entradasVendidas,
    entradasReservadas: partial.entradasReservadas,
    entradasBloqueadas: partial.entradasBloqueadas,
    entradasPromo: partial.entradasPromo,
    price: resolvePriceFromVars(partial.precioVars, precioMap),
    currency: DEFAULT_CURRENCY,
    orden: partial.orden,
  };
}

/**
 * Normalizes Funticket zone names for resilient matching between DWR and PlanoSala:
 * trims, strips NFD combining diacritics, collapses whitespace, and uppercases.
 */
export function normalizeFunticketZoneName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

/**
 * Extracts normalized zone summaries from an already-hydrated DWR `ProductosSesion` object (`s0`)
 * received via `dwr.engine._remoteHandleCallback`.
 */
export function extractFromHydratedProductosSesion(
  reply: unknown
): FunticketDwrParsedPayload | null {
  if (!reply || typeof reply !== 'object') return null;

  const root = reply as Record<string, unknown>;
  if (!Array.isArray(root.entradas)) return null;

  const rawIdSesion = root.idSesion;
  let idSesion: string | null = null;
  if (rawIdSesion !== null && rawIdSesion !== undefined) {
    if (typeof rawIdSesion === 'number') {
      idSesion = Number.isFinite(rawIdSesion) ? String(rawIdSesion) : null;
    } else {
      const str = String(rawIdSesion).trim();
      idSesion = str.length > 0 ? str : null;
    }
  }

  const zones: FunticketDwrZoneSummary[] = [];

  for (let i = 0; i < root.entradas.length; i += 1) {
    const rawEntry = root.entradas[i];
    if (!rawEntry || typeof rawEntry !== 'object') continue;

    const entry = rawEntry as Record<string, unknown>;
    const idZona = toNullableFiniteNumber(entry.idZona);
    if (idZona === null || idZona <= 0) continue;

    const rawLitZona = typeof entry.litZona === 'string' ? entry.litZona.trim() : '';
    if (!rawLitZona || rawLitZona === EXCLUDED_ZONE_NAME) continue;

    const litGrupoZonas =
      typeof entry.litGrupoZonas === 'string' ? normalizeOptionalLabel(entry.litGrupoZonas) : null;

    zones.push({
      idZona,
      idGrupoZonas: toNullableFiniteNumber(entry.idGrupoZonas),
      idPlanoGz: toNullableFiniteNumber(entry.idPlanoGz),
      litGrupoZonas,
      litZona: rawLitZona,
      numerada: Boolean(entry.numerada),
      aforo: toFiniteNumberOrZero(entry.aforo),
      aforoZona: toFiniteNumberOrZero(entry.aforoZona),
      entradasVendidas: toFiniteNumberOrZero(entry.entradasVendidas),
      entradasReservadas: toFiniteNumberOrZero(entry.entradasReservadas),
      entradasBloqueadas: toFiniteNumberOrZero(entry.entradasBloqueadas),
      entradasPromo: toFiniteNumberOrZero(entry.entradasPromo),
      price: extractPriceFromHydratedPrecios(entry.precios),
      currency: DEFAULT_CURRENCY,
      orden: toNullableFiniteNumber(entry.orden),
    });
  }

  return zones.length > 0 ? { idSesion, zones } : null;
}

/**
 * Single-pass O(N) zero-eval parser for Funticket `CompraAjax.getProductosSesion.dwr` responses.
 * Uses an indexOf('\n') cursor loop to minimize allocations on multi-megabyte DWR payloads.
 */
export function parseFunticketDwrResponse(dwrText: string): FunticketDwrParsedPayload | null {
  if (!dwrText || typeof dwrText !== 'string') return null;

  const len = dwrText.length;
  const aforoMap = new Map<string, PartialAforo>();
  const precioMap = new Map<string, PartialPrecio>();
  const precioArrayVarToAforoVar = new Map<string, string>();
  const entradasVarOrder: string[] = [];

  let rootVar = 's0';
  let idSesion: string | null = null;
  let entradasArrayVar: string | null = null;

  let pos = 0;
  while (pos < len) {
    let end = dwrText.indexOf('\n', pos);
    if (end === -1) end = len;

    let lineStart = pos;
    let lineEnd = end;
    pos = end + 1;

    // Trim leading whitespace
    while (lineStart < lineEnd && dwrText.charCodeAt(lineStart) <= 32) {
      lineStart += 1;
    }
    // Trim trailing whitespace (including \r)
    while (lineEnd > lineStart && dwrText.charCodeAt(lineEnd - 1) <= 32) {
      lineEnd -= 1;
    }

    if (lineStart >= lineEnd) continue;

    // Fast skip for comments (//...) and throw guard lines
    const firstChar = dwrText.charCodeAt(lineStart);
    if (
      firstChar === 47 /* '/' */ ||
      (firstChar === 116 /* 't' */ && dwrText.startsWith('throw ', lineStart))
    ) {
      continue;
    }

    const line = dwrText.slice(lineStart, lineEnd);

    // 1. Variable declarations: `var sX = new AforoVenta();`, `var sY = new PrecioAplicadoCanal();`
    if (line.startsWith('var ')) {
      const eqIdx = line.indexOf('=', 4);
      if (eqIdx === -1) continue;

      let rhs = line.slice(eqIdx + 1).trim();
      if (rhs.endsWith(';')) {
        rhs = rhs.slice(0, -1).trim();
      }
      if (!rhs.startsWith('new ')) continue;

      const ctor = rhs.slice(4).trim();
      if (ctor === 'AforoVenta()') {
        const varName = line.slice(4, eqIdx).trim();
        if (varName) aforoMap.set(varName, createPartialAforo());
      } else if (ctor === 'PrecioAplicadoCanal()') {
        const varName = line.slice(4, eqIdx).trim();
        if (varName) precioMap.set(varName, { precio: null, esEntrada: false });
      } else if (ctor === 'ProductosSesion()') {
        const varName = line.slice(4, eqIdx).trim();
        if (varName) rootVar = varName;
      }
      continue;
    }

    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;

    const lhs = line.slice(0, eqIdx).trim();
    if (!lhs) continue;

    let rhs = line.slice(eqIdx + 1).trim();
    if (rhs.endsWith(';')) {
      rhs = rhs.slice(0, -1).trim();
    }

    // 2. Property assignment: `<varName>.<prop> = <val>;`
    const dotIdx = lhs.indexOf('.');
    if (dotIdx > 0) {
      const varName = lhs.slice(0, dotIdx);
      const prop = lhs.slice(dotIdx + 1);

      // 2a. Root ProductosSesion (`s0`)
      if (varName === rootVar) {
        if (prop === 'idSesion') {
          if (rhs && rhs !== 'null' && rhs !== 'undefined') {
            const decoded = decodeDwrStringLiteral(rhs);
            const candidate = decoded !== null ? decoded.trim() : rhs;
            if (candidate.length > 0) {
              idSesion = candidate;
            }
          }
        } else if (prop === 'entradas') {
          if (rhs && rhs !== 'null' && rhs !== 'undefined') {
            entradasArrayVar = rhs;
          }
        }
        continue;
      }

      // 2b. AforoVenta whitelisted properties
      const aforo = aforoMap.get(varName);
      if (aforo !== undefined) {
        switch (prop) {
          case 'aforo':
            aforo.aforo = parseDwrNumberOrZero(rhs);
            break;
          case 'aforoZona':
            aforo.aforoZona = parseDwrNumberOrZero(rhs);
            break;
          case 'entradasVendidas':
            aforo.entradasVendidas = parseDwrNumberOrZero(rhs);
            break;
          case 'entradasReservadas':
            aforo.entradasReservadas = parseDwrNumberOrZero(rhs);
            break;
          case 'entradasBloqueadas':
            aforo.entradasBloqueadas = parseDwrNumberOrZero(rhs);
            break;
          case 'entradasPromo':
            aforo.entradasPromo = parseDwrNumberOrZero(rhs);
            break;
          case 'idZona':
            aforo.idZona = parseDwrNullableNumber(rhs);
            break;
          case 'idGrupoZonas':
            aforo.idGrupoZonas = parseDwrNullableNumber(rhs);
            break;
          case 'idPlanoGz':
            aforo.idPlanoGz = parseDwrNullableNumber(rhs);
            break;
          case 'orden':
            aforo.orden = parseDwrNullableNumber(rhs);
            break;
          case 'numerada':
            aforo.numerada = rhs === 'true' || rhs === '1';
            break;
          case 'litZona':
            aforo.litZona = decodeDwrStringLiteral(rhs);
            break;
          case 'litGrupoZonas':
            aforo.litGrupoZonas = decodeDwrStringLiteral(rhs);
            break;
          case 'precios':
            if (rhs && rhs !== 'null' && rhs !== 'undefined') {
              precioArrayVarToAforoVar.set(rhs, varName);
            }
            break;
          default:
            break;
        }
        continue;
      }

      // 2c. PrecioAplicadoCanal whitelisted properties
      const precioObj = precioMap.get(varName);
      if (precioObj !== undefined) {
        if (prop === 'precio') {
          precioObj.precio = parseDwrNullableNumber(rhs);
        } else if (prop === 'esEntrada') {
          precioObj.esEntrada = rhs === 'true';
        }
      }
      continue;
    }

    // 3. Array element assignment: `<arrVar>[idx] = <rhs>;`
    const bracketIdx = lhs.indexOf('[');
    if (bracketIdx > 0 && lhs.charCodeAt(lhs.length - 1) === 93 /* ']' */) {
      const arrVar = lhs.slice(0, bracketIdx);

      if (entradasArrayVar !== null && arrVar === entradasArrayVar) {
        if (rhs && rhs !== 'null' && rhs !== 'undefined') {
          entradasVarOrder.push(rhs);
        }
        continue;
      }

      const ownerAforoVar = precioArrayVarToAforoVar.get(arrVar);
      if (ownerAforoVar !== undefined && rhs && rhs !== 'null' && rhs !== 'undefined') {
        const ownerAforo = aforoMap.get(ownerAforoVar);
        if (ownerAforo !== undefined) {
          ownerAforo.precioVars.push(rhs);
        }
      }
    }
  }

  const zones: FunticketDwrZoneSummary[] = [];

  if (entradasVarOrder.length > 0) {
    const seen = new Set<string>();
    for (let i = 0; i < entradasVarOrder.length; i += 1) {
      const varName = entradasVarOrder[i];
      if (seen.has(varName)) continue;
      seen.add(varName);

      const partial = aforoMap.get(varName);
      if (!partial) continue;

      const summary = finalizePartialAforo(partial, precioMap);
      if (summary) {
        zones.push(summary);
      }
    }
  } else {
    for (const partial of aforoMap.values()) {
      const summary = finalizePartialAforo(partial, precioMap);
      if (summary) {
        zones.push(summary);
      }
    }
  }

  return zones.length > 0 ? { idSesion, zones } : null;
}
