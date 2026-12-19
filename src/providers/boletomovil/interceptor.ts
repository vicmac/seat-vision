/**
 * Boletomovil MAIN-World Passive Network Interceptor (`boletomovil-interceptor.js`).
 *
 * Strictly isolated from `src/providers/superboletos/*`.
 * Passively hooks `window.fetch` and `XMLHttpRequest` on `boletomovil.com` to capture
 * `GET https://api.boletomovil.com/v3-ticket-online/venue`, normalizes zones/sections,
 * and publishes `PUBLISH_VENUE_DATA` to the shared UI bridge.
 */

import {
  BRIDGE_MESSAGE_SOURCE_MAIN,
  makeSectionKey,
  type MainToIsolatedMessagePayload,
  type SectionAvailability,
} from '../../core/types';
import type {
  BoletomovilSectionRaw,
  BoletomovilVenueResponseRaw,
  BoletomovilZoneRaw,
} from './types';

declare global {
  interface Window {
    __BM_SEAT_GURU_MAIN_INSTALLED__?: boolean;
  }
}

const VENUE_ENDPOINT_FRAGMENT = '/v3-ticket-online/venue';

function postToSharedUiBridge(payload: MainToIsolatedMessagePayload): void {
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
    console.warn('[SeatGuru Boletomovil] Failed posting to shared UI bridge:', err);
  }
}

/**
 * Extracts `event_id` from:
 * 1. Request URL query parameter `event` (e.g., `?teamID=0&event=thisistheeventid&...`)
 * 2. Current page URL path `/evento/([^/?#]+)` (e.g., `https://boletomovil.com/evento/thisistheeventid/recinto`)
 */
function extractBoletomovilEventId(requestUrl?: string | null): string | null {
  if (requestUrl) {
    try {
      const resolved = new URL(requestUrl, window.location.origin);
      const queryEvent = resolved.searchParams.get('event');
      if (queryEvent && queryEvent.trim().length > 0) {
        return queryEvent.trim();
      }
    } catch {
      const matchQuery = requestUrl.match(/[?&]event=([^&#]+)/i);
      if (matchQuery && matchQuery[1]) {
        try {
          return decodeURIComponent(matchQuery[1].trim());
        } catch {
          return matchQuery[1].trim();
        }
      }
    }
  }

  try {
    const pathMatch = window.location.pathname.match(/\/evento\/([^/?#]+)/i);
    if (pathMatch && pathMatch[1]) {
      return decodeURIComponent(pathMatch[1].trim());
    }
  } catch {
    // Ignore malformed pathname encoding
  }

  return null;
}

function isBoletomovilVenueUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') {
    return false;
  }
  return url.includes(VENUE_ENDPOINT_FRAGMENT);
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

function normalizeSection(
  zone: BoletomovilZoneRaw,
  section: BoletomovilSectionRaw,
  now: number
): SectionAvailability {
  const seccionId = String(section.sectionID ?? section.id);
  const zonaPrecioSeccionId = String(section.id);
  const zonaPrecioId = String(section.zoneID ?? zone.id);
  const key = makeSectionKey(seccionId, zonaPrecioSeccionId);

  const numberedVal = Number(section.numbered ?? 0);
  const isLikelyGA = numberedVal === 0;

  const freeCount = Math.max(0, Number(section.availability ?? 0));
  const totalCapacity = Math.max(0, Number(section.total ?? 0));
  const soldCount = Math.max(0, totalCapacity - freeCount);
  const otherCount = Math.max(0, Number(section.lockInSold ?? 0));

  const price =
    typeof section.price === 'number'
      ? section.price
      : typeof zone.price === 'number'
        ? zone.price
        : null;
  const priceWithoutFee =
    typeof section.priceWithoutFee === 'number'
      ? section.priceWithoutFee
      : typeof zone.priceWithoutFee === 'number'
        ? zone.priceWithoutFee
        : null;
  const currency = zone.currency ?? 'MXN';

  return {
    key,
    seccionId,
    zonaPrecioSeccionId,
    zonaPrecioId,
    nombreSeccion: String(section.name ?? seccionId),
    nombreZonaPrecio: String(zone.name ?? zonaPrecioId),
    aforo: totalCapacity,
    lugaresDisponibles: freeCount,
    maximoBoletos: Number(section.max ?? 10),
    numerada: numberedVal,
    isLikelyGA,
    scanStatus: 'done',
    freeCount,
    soldCount,
    otherCount,
    totalCapacity,
    price,
    priceWithoutFee,
    currency,
    lastUpdated: now,
  };
}

function handleVenueResponse(requestUrl: string, json: BoletomovilVenueResponseRaw): void {
  if (!json || typeof json !== 'object' || !Array.isArray(json.zones)) {
    return;
  }

  const now = Date.now();
  const normalizedSections: SectionAvailability[] = [];

  for (const zone of json.zones) {
    if (!zone || typeof zone !== 'object' || !Array.isArray(zone.sections)) {
      continue;
    }
    for (const section of zone.sections) {
      if (!section || typeof section !== 'object' || section.id === undefined) {
        continue;
      }
      normalizedSections.push(normalizeSection(zone, section, now));
    }
  }

  const extractedEventId =
    extractBoletomovilEventId(requestUrl) ??
    (json.event?.id !== undefined && json.event?.id !== null
      ? String(json.event.id)
      : null);

  const presentationName =
    typeof json.event?.name === 'string' && json.event.name.trim().length > 0
      ? json.event.name.trim()
      : null;

  const eventDate = typeof json.event?.date === 'string' ? json.event.date : null;

  const venuePayload = {
    provider: 'boletomovil' as const,
    event_id: extractedEventId,
    presentation_id: null,
    transaction_id: null,
    presentation_name: presentationName,
    date: eventDate,
    sections: normalizedSections,
  };

  postToSharedUiBridge({
    type: 'PUBLISH_VENUE_DATA',
    ...venuePayload,
    payload: venuePayload,
  });
}

function installFetchHook(): void {
  const originalFetch = window.fetch;
  if (typeof originalFetch !== 'function') {
    return;
  }

  window.fetch = async function patchedBoletomovilFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    const requestUrl = resolveRequestUrl(input);
    const response = await originalFetch.call(this, input, init);

    if (isBoletomovilVenueUrl(requestUrl)) {
      try {
        const cloned = response.clone();
        cloned
          .json()
          .then((data: unknown) => {
            handleVenueResponse(requestUrl, data as BoletomovilVenueResponseRaw);
          })
          .catch(() => {
            // Ignore non-JSON responses safely
          });
      } catch {
        // Ignore clone errors safely
      }
    }

    return response;
  };
}

interface PatchedXMLHttpRequest extends XMLHttpRequest {
  __bmRequestUrl__?: string;
}

function installXhrHook(): void {
  const proto = XMLHttpRequest.prototype as PatchedXMLHttpRequest;
  const originalOpen = proto.open;
  const originalSend = proto.send;

  if (typeof originalOpen !== 'function' || typeof originalSend !== 'function') {
    return;
  }

  proto.open = function patchedBoletomovilXhrOpen(
    this: PatchedXMLHttpRequest,
    method: string,
    url: string | URL,
    async: boolean = true,
    username?: string | null,
    password?: string | null
  ): void {
    this.__bmRequestUrl__ = typeof url === 'string' ? url : String(url);
    return originalOpen.call(this, method, url, async, username ?? null, password ?? null);
  };

  proto.send = function patchedBoletomovilXhrSend(
    this: PatchedXMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null
  ): void {
    const requestUrl = this.__bmRequestUrl__ ?? '';
    if (isBoletomovilVenueUrl(requestUrl)) {
      this.addEventListener('load', () => {
        try {
          if (this.status >= 200 && this.status < 300) {
            let parsed: unknown = null;
            if (this.responseType === 'json' && this.response) {
              parsed = this.response;
            } else if (
              (!this.responseType || this.responseType === 'text') &&
              typeof this.responseText === 'string' &&
              this.responseText.length > 0
            ) {
              parsed = JSON.parse(this.responseText);
            }
            if (parsed && typeof parsed === 'object') {
              handleVenueResponse(requestUrl, parsed as BoletomovilVenueResponseRaw);
            }
          }
        } catch {
          // Ignore malformed XHR response payloads safely
        }
      });
    }

    return originalSend.call(this, body);
  };
}

function installUrlNavigationHooks(): void {
  let lastDetectedEventId: string | null = null;

  const checkCurrentUrlForEventPage = (): void => {
    try {
      const match = window.location.pathname.match(/\/evento\/([^/?#]+)\/recinto/i);
      if (match && match[1]) {
        const eventId = decodeURIComponent(match[1].trim());
        if (eventId && eventId !== lastDetectedEventId) {
          lastDetectedEventId = eventId;
          postToSharedUiBridge({
            type: 'EVENT_PAGE_ENTERED',
            payload: {
              event_id: eventId,
              provider: 'boletomovil',
              url: window.location.href,
            },
          });
        }
      } else {
        lastDetectedEventId = null;
      }
    } catch {
      // Ignore URL parsing errors safely
    }
  };

  const originalPushState = history.pushState;
  const originalReplaceState = history.replaceState;

  history.pushState = function (...args: Parameters<typeof history.pushState>) {
    const result = originalPushState.apply(this, args);
    checkCurrentUrlForEventPage();
    return result;
  };

  history.replaceState = function (...args: Parameters<typeof history.replaceState>) {
    const result = originalReplaceState.apply(this, args);
    checkCurrentUrlForEventPage();
    return result;
  };

  window.addEventListener('popstate', checkCurrentUrlForEventPage);
  window.addEventListener('hashchange', checkCurrentUrlForEventPage);
  checkCurrentUrlForEventPage();
}

function initBoletomovilInterceptor(): void {
  if (window.__BM_SEAT_GURU_MAIN_INSTALLED__) {
    return;
  }
  window.__BM_SEAT_GURU_MAIN_INSTALLED__ = true;

  installUrlNavigationHooks();
  installFetchHook();
  installXhrHook();
}

initBoletomovilInterceptor();
