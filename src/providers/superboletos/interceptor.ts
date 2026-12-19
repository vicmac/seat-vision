/**
 * MAIN-world passive network interceptor (fetch & XMLHttpRequest) and message dispatcher
 * for Superboletos authentication, public API config, transaction context, and seat status.
 */

import {
  BRIDGE_MESSAGE_SOURCE_ISOLATED,
  BRIDGE_MESSAGE_SOURCE_MAIN,
  makeSectionKey,
  type IsolatedToMainMessagePayload,
  type MainToIsolatedMessagePayload,
  type SectionScanTarget,
  type SuperboletosSectionRaw,
} from '../../core/types';
import { SuperboletosSeatScanQueue } from './queue';

declare global {
  interface Window {
    __SB_SEAT_GURU_MAIN_INSTALLED__?: boolean;
  }
}

interface InstrumentedXHR extends XMLHttpRequest {
  __sbUrl?: string;
  __sbMethod?: string;
  __sbRequestBody?: string | null;
  __sbHeaders?: Record<string, string>;
}

function isSuperboletosUrl(url: string): boolean {
  if (!url) return false;
  try {
    const resolved = new URL(url, window.location.origin);
    return (
      resolved.hostname.endsWith('superboletos.com') ||
      window.location.hostname.endsWith('superboletos.com')
    );
  } catch {
    return window.location.hostname.endsWith('superboletos.com');
  }
}

function safeJsonParse(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'object' && !(raw instanceof Blob) && !(raw instanceof ArrayBuffer) && !(raw instanceof FormData) && !(raw instanceof URLSearchParams)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extractHeadersMap(headersInit?: HeadersInit | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headersInit) return result;

  try {
    if (headersInit instanceof Headers) {
      headersInit.forEach((value, key) => {
        result[key.toLowerCase()] = value;
      });
    } else if (Array.isArray(headersInit)) {
      for (const pair of headersInit) {
        if (Array.isArray(pair) && pair.length >= 2) {
          result[String(pair[0]).toLowerCase()] = String(pair[1]);
        }
      }
    } else if (typeof headersInit === 'object') {
      for (const [key, value] of Object.entries(headersInit)) {
        if (value !== undefined && value !== null) {
          result[key.toLowerCase()] = String(value);
        }
      }
    }
  } catch {
    // Ignore header extraction errors
  }

  return result;
}

function extractIsolatedMessage(data: unknown): IsolatedToMainMessagePayload | null {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const obj = data as Record<string, unknown>;
  if (obj.source !== BRIDGE_MESSAGE_SOURCE_ISOLATED) {
    return null;
  }

  // Support wrapped `{ source, payload: { type, payload }, timestamp }`
  if (
    obj.payload &&
    typeof obj.payload === 'object' &&
    typeof (obj.payload as Record<string, unknown>).type === 'string'
  ) {
    const inner = obj.payload as Record<string, unknown>;
    if (
      inner.type === 'UPDATE_QUEUE_CONFIG' ||
      inner.type === 'SYNC_SESSION_CONTEXT' ||
      inner.type === 'START_SEAT_SCAN' ||
      inner.type === 'ABORT_SEAT_SCAN'
    ) {
      return inner as unknown as IsolatedToMainMessagePayload;
    }
  }

  // Support flat `IsolatedToMainWindowMessage` `{ source, type, payload }`
  if (
    obj.type === 'UPDATE_QUEUE_CONFIG' ||
    obj.type === 'SYNC_SESSION_CONTEXT' ||
    obj.type === 'START_SEAT_SCAN' ||
    obj.type === 'ABORT_SEAT_SCAN'
  ) {
    return {
      type: obj.type,
      payload: obj.payload,
    } as unknown as IsolatedToMainMessagePayload;
  }

  return null;
}

export function installSuperboletosMainInterceptor(): void {
  if (window.__SB_SEAT_GURU_MAIN_INSTALLED__) {
    return;
  }
  window.__SB_SEAT_GURU_MAIN_INSTALLED__ = true;

  // Save unpatched native browser networking primitives before installing hooks
  const originalFetch = window.fetch.bind(window);
  const originalXhrOpen = XMLHttpRequest.prototype.open;
  const originalXhrSend = XMLHttpRequest.prototype.send;
  const originalXhrSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;

  function postToIsolated(payload: MainToIsolatedMessagePayload): void {
    try {
      window.postMessage(
        {
          source: BRIDGE_MESSAGE_SOURCE_MAIN,
          payload,
          timestamp: Date.now(),
        },
        window.location.origin
      );
    } catch {
      // Ignore postMessage errors
    }
  }

  const queue = new SuperboletosSeatScanQueue(originalFetch, postToIsolated);
  let pendingAutoScanTargets: SectionScanTarget[] = [];
  let lastDetectedEventId: string | null = null;

  function tryFlushPendingAutoScan(): void {
    if (
      pendingAutoScanTargets.length > 0 &&
      queue.getSettings().autoScanGA &&
      queue.hasRequiredCredentialsAndSession()
    ) {
      const targetsToScan = pendingAutoScanTargets;
      pendingAutoScanTargets = [];
      queue.enqueueSections(targetsToScan);
    }
  }

  // --------------------------------------------------------------------------
  // 1. Cross-World Message Listener (ISOLATED -> MAIN)
  // --------------------------------------------------------------------------
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window) {
      return;
    }

    const message = extractIsolatedMessage(event.data);
    if (!message) {
      return;
    }

    switch (message.type) {
      case 'UPDATE_QUEUE_CONFIG': {
        queue.updateConfig(message.payload);
        tryFlushPendingAutoScan();
        break;
      }
      case 'SYNC_SESSION_CONTEXT': {
        queue.updateContext(message.payload);
        tryFlushPendingAutoScan();
        break;
      }
      case 'START_SEAT_SCAN': {
        if (message.payload?.context) {
          queue.updateContext(message.payload.context);
        }
        if (Array.isArray(message.payload?.targets)) {
          pendingAutoScanTargets = [];
          queue.enqueueSections(message.payload.targets);
        }
        break;
      }
      case 'ABORT_SEAT_SCAN': {
        pendingAutoScanTargets = [];
        queue.abortScan();
        break;
      }
    }
  });

  // --------------------------------------------------------------------------
  // 2. URL Path Detection (`/landing-evento/{event_id}`) & SPA Navigation Hooks
  // --------------------------------------------------------------------------
  function checkCurrentUrlForEventPage(): void {
    try {
      const match = window.location.pathname.match(/\/landing-evento\/([^/?#]+)/i);
      if (match && match[1]) {
        const eventId = decodeURIComponent(match[1].trim());
        if (eventId && eventId !== lastDetectedEventId) {
          lastDetectedEventId = eventId;
          queue.updateContext({ event_id: eventId });
          postToIsolated({
            type: 'EVENT_PAGE_ENTERED',
            payload: {
              event_id: eventId,
              url: window.location.href,
            },
          });
        }
      } else {
        lastDetectedEventId = null;
      }
    } catch {
      // Ignore URL parsing errors
    }
  }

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

  // --------------------------------------------------------------------------
  // 3. Fallback Outgoing Header Sniffing (`authorization` & `x-api-key`)
  // --------------------------------------------------------------------------
  function inspectOutgoingHeaders(url: string, headers: Record<string, string>): void {
    if (!isSuperboletosUrl(url)) {
      return;
    }

    const currentContext = queue.getContext();
    let updated = false;

    const authHeader = headers['authorization'];
    if (authHeader && /^Bearer\s+/i.test(authHeader)) {
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (token && token !== currentContext.token) {
        queue.updateContext({ token });
        updated = true;
        postToIsolated({
          type: 'AUTH_CAPTURED',
          payload: {
            token,
            user_id: currentContext.user_id,
            region_id: currentContext.region_id,
          },
        });
      }
    }

    const apiKeyHeader = headers['x-api-key'];
    if (apiKeyHeader) {
      const apiKey = apiKeyHeader.trim();
      if (apiKey && apiKey !== currentContext.api_key) {
        queue.updateContext({ api_key: apiKey });
        updated = true;
        postToIsolated({
          type: 'CONFIG_CAPTURED',
          payload: {
            API_USER: currentContext.api_user ?? '',
            API_KEY: apiKey,
          },
        });
      }
    }

    if (updated) {
      tryFlushPendingAutoScan();
    }
  }

  // --------------------------------------------------------------------------
  // 4. Passive Response Inspection Pipeline (Steps 1, 2B, 2C, 3)
  // --------------------------------------------------------------------------
  function handleInterceptedJsonResponse(
    url: string,
    json: Record<string, unknown> | null,
    reqBody: Record<string, unknown> | null
  ): void {
    if (!url || !json) {
      return;
    }

    // Step 1: `/SuperBoletos/login` and `/SuperBoletos/login/google`
    // CRITICAL SECURITY REQUIREMENT: Immediately strip `password`, `email`, `name`, `last_name`,
    // and `recaptcha3` and extract ONLY `{ token, user_id, region_id }`.
    if (url.includes('/SuperBoletos/login')) {
      const {
        password: _strippedPassword,
        email: _strippedEmail,
        name: _strippedName,
        last_name: _strippedLastName,
        recaptcha2: _strippedRecaptcha2,
        recaptcha3: _strippedRecaptcha3,
        ...safeLoginFields
      } = json;
      void _strippedPassword;
      void _strippedEmail;
      void _strippedName;
      void _strippedLastName;
      void _strippedRecaptcha2;
      void _strippedRecaptcha3;

      if (
        safeLoginFields.flag === true &&
        String(safeLoginFields.codeError) === '200' &&
        typeof safeLoginFields.token === 'string' &&
        safeLoginFields.token.trim().length > 0
      ) {
        const token = safeLoginFields.token.trim();
        const user_id =
          safeLoginFields.user_id != null ? String(safeLoginFields.user_id) : null;
        const region_id =
          safeLoginFields.region_id != null ? String(safeLoginFields.region_id) : null;

        queue.updateContext({ token, user_id, region_id });
        postToIsolated({
          type: 'AUTH_CAPTURED',
          payload: {
            token,
            user_id,
            region_id,
          },
        });
        tryFlushPendingAutoScan();
      }
      return;
    }

    // Step 2B: `/SuperBoletos/config/public`
    if (url.includes('/SuperBoletos/config/public')) {
      if (typeof json.API_KEY === 'string' && json.API_KEY.trim().length > 0) {
        const API_KEY = json.API_KEY.trim();
        const API_USER = json.API_USER != null ? String(json.API_USER) : '';

        queue.updateContext({ api_key: API_KEY, api_user: API_USER });
        postToIsolated({
          type: 'CONFIG_CAPTURED',
          payload: {
            API_USER,
            API_KEY,
          },
        });
        tryFlushPendingAutoScan();
      }
      return;
    }

    // Step 2C: `/SuperBoletos/create-transaction`
    // Note: Valid response has `flag: false` and `codeError: null` with a populated `transaction_id`.
    if (url.includes('/SuperBoletos/create-transaction')) {
      const isValidTransaction =
        Boolean(json.transaction_id) &&
        (json.codeError === null ||
          json.codeError === undefined ||
          String(json.codeError) === '200');

      if (isValidTransaction) {
        const currentContext = queue.getContext();
        const transaction_id = String(json.transaction_id);
        const event_id = String(
          json.event_id ?? reqBody?.event_id ?? currentContext.event_id ?? ''
        );
        const presentation_id = String(
          json.presentation_id ?? reqBody?.presentation_id ?? ''
        );
        const browser_id =
          json.browser_id != null
            ? String(json.browser_id)
            : reqBody?.brower_id != null
              ? String(reqBody.brower_id)
              : reqBody?.browser_id != null
                ? String(reqBody.browser_id)
                : null;
        const user_id =
          json.user_id != null ? String(json.user_id) : currentContext.user_id;
        const presale_id =
          json.presale_id != null
            ? String(json.presale_id)
            : reqBody?.presale_id != null
              ? String(reqBody.presale_id)
              : null;
        const number_tickets =
          json.number_tickets != null
            ? String(json.number_tickets)
            : reqBody?.number_tickets != null
              ? String(reqBody.number_tickets)
              : null;
        const presentation_name =
          json.presentation_name != null
            ? String(json.presentation_name)
            : reqBody?.presentation_name != null
              ? String(reqBody.presentation_name)
              : null;
        const date =
          json.date != null
            ? String(json.date)
            : reqBody?.date != null
              ? String(reqBody.date)
              : null;

        pendingAutoScanTargets = [];
        queue.updateContext({
          transaction_id,
          event_id,
          presentation_id,
          browser_id,
          user_id,
        });

        postToIsolated({
          type: 'TRANSACTION_CREATED',
          payload: {
            transaction_id,
            event_id,
            presentation_id,
            browser_id,
            user_id,
            presale_id,
            number_tickets,
            presentation_name,
            date,
          },
        });
      }
      return;
    }

    // Step 3: `/SuperBoletosAPI/v1/map/mapSB/region/seatStatus`
    if (url.includes('/SuperBoletosAPI/v1/map/mapSB/region/seatStatus')) {
      if (json.code === 200 && Array.isArray(json.data)) {
        const sections: SuperboletosSectionRaw[] = (json.data as SuperboletosSectionRaw[][])
          .flat()
          .filter(Boolean);

        const currentContext = queue.getContext();
        const transaction_id =
          reqBody?.transaction_id != null
            ? String(reqBody.transaction_id)
            : currentContext.transaction_id;
        const presentation_id =
          reqBody?.element_id != null
            ? String(reqBody.element_id)
            : currentContext.presentation_id;

        queue.updateContext({
          transaction_id,
          presentation_id,
        });

        postToIsolated({
          type: 'SECTIONS_LOADED',
          payload: {
            sections,
            transaction_id,
            presentation_id,
          },
        });

        const gaTargets: SectionScanTarget[] = sections
          .filter(
            (section) =>
              section.maximoBoletos > 0 &&
              section.lugaresDisponibles > 0 &&
              section.lugaresDisponibles <= section.maximoBoletos
          )
          .map((section) => ({
            key: makeSectionKey(section.seccionId, section.zonaPrecioSeccionId),
            seccionId: section.seccionId,
            zonaPrecioSeccionId: section.zonaPrecioSeccionId,
            nombreSeccion: section.nombreSeccion,
            nombreZonaPrecio: section.nombreZonaPrecio,
          }));

        if (gaTargets.length > 0 && queue.getSettings().autoScanGA) {
          if (queue.hasRequiredCredentialsAndSession()) {
            queue.enqueueSections(gaTargets);
          } else {
            pendingAutoScanTargets = gaTargets;
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 5. Monkey-Patch `window.fetch`
  // --------------------------------------------------------------------------
  window.fetch = async function (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    let url = '';
    let mergedHeaders: Record<string, string> = {};
    let reqBody: Record<string, unknown> | null = null;

    try {
      if (typeof input === 'string') {
        url = input;
      } else if (input instanceof URL) {
        url = input.toString();
      } else if (input instanceof Request) {
        url = input.url;
        mergedHeaders = extractHeadersMap(input.headers);
      }

      if (init?.headers) {
        mergedHeaders = {
          ...mergedHeaders,
          ...extractHeadersMap(init.headers),
        };
      }

      if (init?.body) {
        reqBody = safeJsonParse(init.body);
      }

      inspectOutgoingHeaders(url, mergedHeaders);
    } catch {
      // Never break host page fetch call
    }

    const response = await originalFetch(input, init);

    try {
      if (
        url &&
        (url.includes('/SuperBoletos/login') ||
          url.includes('/SuperBoletos/config/public') ||
          url.includes('/SuperBoletos/create-transaction') ||
          url.includes('/SuperBoletosAPI/v1/map/mapSB/region/seatStatus'))
      ) {
        const clone = response.clone();
        void clone
          .json()
          .then((json: unknown) => {
            if (json && typeof json === 'object') {
              handleInterceptedJsonResponse(
                url,
                json as Record<string, unknown>,
                reqBody
              );
            }
          })
          .catch(() => {
            // Ignore non-JSON responses
          });
      }
    } catch {
      // Ignore clone/inspection errors
    }

    return response;
  };

  // --------------------------------------------------------------------------
  // 6. Monkey-Patch `XMLHttpRequest`
  // --------------------------------------------------------------------------
  XMLHttpRequest.prototype.open = function (
    this: InstrumentedXHR,
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null
  ): void {
    try {
      this.__sbMethod = method;
      this.__sbUrl = typeof url === 'string' ? url : url.toString();
      this.__sbHeaders = {};
      this.__sbRequestBody = null;
    } catch {
      // Ignore instrumentation errors
    }
    return originalXhrOpen.call(
      this,
      method,
      url,
      async !== undefined ? async : true,
      username,
      password
    );
  };

  XMLHttpRequest.prototype.setRequestHeader = function (
    this: InstrumentedXHR,
    name: string,
    value: string
  ): void {
    try {
      if (!this.__sbHeaders) {
        this.__sbHeaders = {};
      }
      this.__sbHeaders[name.toLowerCase()] = value;
    } catch {
      // Ignore header tracking errors
    }
    return originalXhrSetRequestHeader.call(this, name, value);
  };

  XMLHttpRequest.prototype.send = function (
    this: InstrumentedXHR,
    body?: Document | XMLHttpRequestBodyInit | null
  ): void {
    try {
      const url = this.__sbUrl || '';
      if (typeof body === 'string') {
        this.__sbRequestBody = body;
      }
      if (this.__sbHeaders) {
        inspectOutgoingHeaders(url, this.__sbHeaders);
      }

      if (
        url &&
        (url.includes('/SuperBoletos/login') ||
          url.includes('/SuperBoletos/config/public') ||
          url.includes('/SuperBoletos/create-transaction') ||
          url.includes('/SuperBoletosAPI/v1/map/mapSB/region/seatStatus'))
      ) {
        const reqBody = safeJsonParse(this.__sbRequestBody);
        this.addEventListener('load', () => {
          try {
            let parsedJson: Record<string, unknown> | null = null;
            if (this.responseType === 'json' && this.response && typeof this.response === 'object') {
              parsedJson = this.response as Record<string, unknown>;
            } else if (
              (!this.responseType || this.responseType === 'text') &&
              typeof this.responseText === 'string'
            ) {
              parsedJson = safeJsonParse(this.responseText);
            }
            if (parsedJson) {
              handleInterceptedJsonResponse(url, parsedJson, reqBody);
            }
          } catch {
            // Ignore XHR response parse errors
          }
        });
      }
    } catch {
      // Never break host page XHR send
    }
    return originalXhrSend.call(this, body);
  };
}

// Auto-install immediately when loaded as a MAIN-world content script
installSuperboletosMainInterceptor();
