/**
 * Shared TypeScript contracts, Superboletos API DTOs, Normalized Domain Models,
 * and Cross-World / Chrome Runtime Discriminated Union Message Types.
 */

import type { ProviderQueueSettings, ExtensionSettings } from './settings';

// ============================================================================
// 1. Provider-Agnostic Architecture
// ============================================================================

export type ProviderId = 'superboletos' | 'boletomovil' | 'funticket' | 'ticketmaster';

export interface TicketingProviderConfig {
  id: ProviderId;
  displayName: string;
  supportedOrigins?: string[];
  apiOrigins?: string[];
  hostPatterns?: string[];
  apiHostPatterns?: string[];
}

export const SUPERBOLETOS_PROVIDER_CONFIG: TicketingProviderConfig = {
  id: 'superboletos',
  displayName: 'Superboletos (México)',
  supportedOrigins: [
    'https://www.superboletos.com',
    'https://web2.superboletos.com',
  ],
  apiOrigins: [
    'https://web2.superboletos.com',
    'https://api.superboletos.com',
  ],
  hostPatterns: [
    'https://www.superboletos.com/*',
    'https://web2.superboletos.com/*',
  ],
  apiHostPatterns: [
    'https://api.superboletos.com/*',
  ],
};

export const BOLETOMOVIL_PROVIDER_CONFIG: TicketingProviderConfig = {
  id: 'boletomovil',
  displayName: 'Boletomovil (Mexico)',
  supportedOrigins: [
    'https://boletomovil.com',
    'https://www.boletomovil.com',
  ],
  apiOrigins: [
    'https://api.boletomovil.com',
  ],
  hostPatterns: [
    'https://boletomovil.com/*',
    'https://*.boletomovil.com/*',
  ],
  apiHostPatterns: [
    'https://api.boletomovil.com/*',
  ],
};

export const FUNTICKET_PROVIDER_CONFIG: TicketingProviderConfig = {
  id: 'funticket',
  displayName: 'Funticket (Mexico)',
  supportedOrigins: [
    'https://funticket.mx',
  ],
  apiOrigins: [
    'https://funticket.mx',
  ],
  hostPatterns: [
    'https://*.funticket.mx/*',
    'https://funticket.mx/*',
  ],
  apiHostPatterns: [
    'https://*.funticket.mx/*',
  ],
};

// ============================================================================
// 2. Superboletos API DTOs (Exact Payloads from api_reference.md)
// ============================================================================

/**
 * Step 2B: Response from `https://web2.superboletos.com/SuperBoletos/config/public`
 */
export interface SuperboletosPublicConfigResponse {
  API_USER: string;
  API_KEY: string;
}

/**
 * Step 1A / 1B: Response from `/SuperBoletos/login` and `/SuperBoletos/login/google`
 * SECURITY NOTE: `password`, `email`, `name`, `last_name`, and `recaptcha3` MUST be stripped immediately
 * upon interception in the MAIN world and never forwarded or persisted.
 */
export interface SuperboletosLoginResponse {
  flag: boolean;
  codeError: string | null;
  message?: string | null;
  user_id: string;
  region_id: string;
  token: string;
  origin?: string;
}

/**
 * Sanitized Auth Payload emitted from MAIN world after stripping PII/passwords
 */
export interface SanitizedAuthPayload {
  token: string;
  user_id: string | null;
  region_id: string | null;
}

/**
 * Step 2C: Response from `POST https://web2.superboletos.com/SuperBoletos/create-transaction`
 * Note: Valid response has `flag: false`, `codeError: null`, and a populated `transaction_id`.
 */
export interface SuperboletosCreateTransactionResponse {
  flag: boolean;
  codeError: string | null;
  message?: string | null;
  transaction_id: string;
  event_id: string;
  presentation_id: string;
  browser_id: string | null;
  user_id: string | null;
  presale_id: string | null;
  number_tickets: string | null;
  presentation_name: string | null;
  date: string | null;
  element_type?: string | null;
  show_map?: string | null;
}

/**
 * Step 3: Request to `POST https://api.superboletos.com/SuperBoletosAPI/v1/map/mapSB/region/seatStatus`
 */
export interface SuperboletosSeatStatusRequest {
  element_id: string; // presentation_id
  element_type: 'PRESENTACION';
  transaction_id: string;
}

/**
 * Step 3: Individual Section item inside the 2D array `response.data` of `/seatStatus`
 */
export interface SuperboletosSectionRaw {
  zonaPrecioSeccionId: string;
  seccionId: string;
  zonaPrecioId: string;
  nombreZonaPrecio: string;
  aforo: number;
  lugaresDisponibles: number;
  color?: string | null;
  identificadorFlash?: string | null;
  nombreSeccion: string;
  maximoBoletos: number;
  numerada: number;
  regionId?: string | null;
  urlVista?: string | null;
  cantidadMinima?: number;
  cantidadMaxima?: number;
  cantidadMultiplo?: number;
  tipoRestriccion?: string | null;
  cantidadMinimaZona?: number;
  images?: unknown[];
}

export interface SuperboletosSeatStatusResponse {
  code: number;
  message: string;
  data: SuperboletosSectionRaw[][];
}

/**
 * Step 4: Request to `POST https://api.superboletos.com/SuperBoletosAPI/v1/map/mapSB/seats`
 */
export interface SuperboletosSeatsRequest {
  presentation_id: string;
  region_id: string; // Maps from `zonaPrecioSeccionId` in `/seatStatus`
  element_type: 'EVENTO';
  section_id: string; // Maps from `seccionId` in `/seatStatus`
  transaction_id: string;
  seats_type: 'CLIENTE';
}

export type SuperboletosSeatStatusKey = 'LIBERADO' | 'VENDIDO' | string;

/**
 * Step 4: Individual seat item inside `data[].lugares[]` of `/seats`
 */
export interface SuperboletosSeatItemRaw {
  presentacionId?: string;
  paqueteId?: string;
  lugarId: string;
  fila?: number;
  columna?: number;
  direccionId?: number;
  nombreFila: string;
  nombre: string;
  peso?: number;
  estatusId?: number;
  posicionX?: number;
  posicionY?: number;
  zonaPrecioId: string;
  seccionId: string;
  claveEstatusLugar: SuperboletosSeatStatusKey;
  region?: string;
  nombreSeccion?: string;
  nombreZonaPrecio?: string;
  precio: number;
  resaleClusterId?: number;
  listadoId?: number;
  precioRev?: number;
  esPrimeraFila?: boolean;
}

export interface SuperboletosSeatsBlockRaw {
  seccionId: string;
  filas?: number;
  columnas?: number;
  direccionId?: number;
  orientacionFilas?: number;
  orientacionAsientos?: number;
  lugares: SuperboletosSeatItemRaw[];
  lista?: unknown[];
}

export interface SuperboletosSeatsResponse {
  code: number;
  message: string;
  data: SuperboletosSeatsBlockRaw[];
  checkSumGral?: string | null;
}

// ============================================================================
// 3. Normalized Extension State & Domain Models
// ============================================================================

export type SectionScanStatus = 'idle' | 'queued' | 'scanning' | 'done' | 'error';

/**
 * Ephemeral auth & API credential context stored ONLY in `chrome.storage.session`
 */
export interface AuthSessionContext {
  token: string | null;
  user_id: string | null;
  region_id: string | null;
  api_user: string | null;
  api_key: string | null;
  updatedAt: number;
}

/**
 * Helper to create a unique composite key for a section + price-zone-section tuple
 */
export function makeSectionKey(seccionId: string, zonaPrecioSeccionId: string): string {
  return `${seccionId}__${zonaPrecioSeccionId}`;
}

/**
 * Normalized availability & scan result for a single venue section/subsection
 */
export interface SectionAvailability {
  key: string; // `${seccionId}__${zonaPrecioSeccionId}`
  seccionId: string;
  zonaPrecioSeccionId: string;
  zonaPrecioId: string;
  nombreSeccion: string;
  nombreZonaPrecio: string;
  aforo?: number;
  lugaresDisponibles: number;
  maximoBoletos: number;
  numerada: number;
  isLikelyGA: boolean;
  scanStatus: SectionScanStatus;
  freeCount: number | null;
  soldCount: number | null;
  otherCount: number | null;
  totalCapacity: number | null;
  price?: number | null;
  priceWithoutFee?: number | null;
  currency?: string | null;
  errorMessage?: string;
  lastUpdated?: number;
}

export interface ScanProgressState {
  total: number;
  completed: number;
  inFlight: number;
  isScanning: boolean;
}

/**
 * Active Event Session State stored in `chrome.storage.session`
 */
export interface EventSessionState {
  provider: ProviderId;
  event_id: string | null;
  presentation_id: string | null;
  transaction_id: string | null;
  browser_id: string | null;
  user_id?: string | null;
  presentation_name: string | null;
  date: string | null;
  presale_id: string | null;
  number_tickets: string | null;
  sections: Record<string, SectionAvailability>;
  scanProgress: ScanProgressState;
  updatedAt: number;
}

/**
 * Complete Extension State Snapshot returned to Side Panel & HUD
 */
export interface FullExtensionState {
  auth: AuthSessionContext;
  event: EventSessionState;
  settings: ExtensionSettings;
  tabId?: number | null;
}

/**
 * Target descriptor when queuing sections for `/seats` scan
 */
export interface SectionScanTarget {
  key: string;
  seccionId: string;
  zonaPrecioSeccionId: string;
  nombreSeccion?: string;
  nombreZonaPrecio?: string;
}

/**
 * Counted seat breakdown emitted from MAIN world after reducing `lugares[]`
 */
export interface SectionSeatsCountPayload {
  key: string;
  seccionId: string;
  zonaPrecioSeccionId: string;
  freeCount: number;
  soldCount: number;
  otherCount: number;
  totalCapacity: number;
  lastUpdated: number;
}

/**
 * Merged session context synced down to MAIN world so `/seats` calls have credentials & IDs
 */
export interface SyncedMainSessionContext {
  token: string | null;
  api_key: string | null;
  api_user: string | null;
  event_id: string | null;
  presentation_id: string | null;
  transaction_id: string | null;
}

// ============================================================================
// 4. Cross-World (`window.postMessage`) Discriminated Unions
// ============================================================================

export const BRIDGE_MESSAGE_SOURCE_MAIN = 'SB_SEAT_GURU_MAIN' as const;
export const BRIDGE_MESSAGE_SOURCE_ISOLATED = 'SB_SEAT_GURU_ISOLATED' as const;

export type MainToIsolatedMessagePayload =
  | {
      type: 'AUTH_CAPTURED';
      payload: {
        token: string;
        user_id?: string | null;
        region_id?: string | null;
      };
    }
  | {
      type: 'CONFIG_CAPTURED';
      payload: SuperboletosPublicConfigResponse;
    }
  | {
      type: 'EVENT_PAGE_ENTERED';
      payload: {
        event_id: string;
        provider?: ProviderId;
        url?: string;
      };
    }
  | {
      type: 'TRANSACTION_CREATED';
      payload: {
        transaction_id: string;
        event_id: string;
        presentation_id: string;
        browser_id: string | null;
        user_id: string | null;
        presale_id: string | null;
        number_tickets: string | null;
        presentation_name: string | null;
        date: string | null;
      };
    }
  | {
      type: 'SECTIONS_LOADED';
      payload: {
        sections: SuperboletosSectionRaw[];
        transaction_id?: string | null;
        presentation_id?: string | null;
      };
    }
  | {
      type: 'SECTION_SCAN_STATUS';
      payload: {
        key: string;
        seccionId: string;
        zonaPrecioSeccionId: string;
        scanStatus: SectionScanStatus;
        errorMessage?: string;
      };
    }
  | {
      type: 'SECTION_SEATS_COUNTED';
      payload: SectionSeatsCountPayload;
    }
  | {
      type: 'QUEUE_PROGRESS';
      payload: ScanProgressState;
    }
  | {
      type: 'PUBLISH_VENUE_DATA';
      provider: ProviderId;
      event_id: string | null;
      presentation_id?: string | null;
      transaction_id?: string | null;
      presentation_name: string | null;
      date?: string | null;
      sections: SectionAvailability[];
      payload?: {
        provider: ProviderId;
        event_id: string | null;
        presentation_id?: string | null;
        transaction_id?: string | null;
        presentation_name: string | null;
        date?: string | null;
        sections: SectionAvailability[];
      };
    };

export type MainToIsolatedWindowMessage = MainToIsolatedMessagePayload & {
  source: typeof BRIDGE_MESSAGE_SOURCE_MAIN;
  nonce?: string;
};

export type IsolatedToMainMessagePayload =
  | {
      type: 'UPDATE_QUEUE_CONFIG';
      payload: ProviderQueueSettings;
    }
  | {
      type: 'SYNC_SESSION_CONTEXT';
      payload: SyncedMainSessionContext;
    }
  | {
      type: 'START_SEAT_SCAN';
      payload: {
        targets: SectionScanTarget[];
        context?: SyncedMainSessionContext;
      };
    }
  | {
      type: 'ABORT_SEAT_SCAN';
      payload?: Record<string, never>;
    };

export type IsolatedToMainWindowMessage = IsolatedToMainMessagePayload & {
  source: typeof BRIDGE_MESSAGE_SOURCE_ISOLATED;
  nonce?: string;
};

// ============================================================================
// 5. Chrome Runtime (`chrome.runtime.sendMessage`) Discriminated Unions
// ============================================================================

export type ScanMode = 'ga_only' | 'all' | 'single';

export type RuntimeMessage =
  // From MAIN/ISOLATED Bridge -> Background Service Worker
  | {
      type: 'AUTH_CAPTURED';
      payload: {
        token: string;
        user_id?: string | null;
        region_id?: string | null;
      };
    }
  | {
      type: 'CONFIG_CAPTURED';
      payload: SuperboletosPublicConfigResponse;
    }
  | {
      type: 'EVENT_PAGE_ENTERED';
      payload: {
        event_id: string;
        provider?: ProviderId;
        url?: string;
      };
    }
  | {
      type: 'TRANSACTION_CREATED';
      payload: {
        transaction_id: string;
        event_id: string;
        presentation_id: string;
        browser_id: string | null;
        user_id: string | null;
        presale_id: string | null;
        number_tickets: string | null;
        presentation_name: string | null;
        date: string | null;
      };
    }
  | {
      type: 'SECTIONS_LOADED';
      payload: {
        sections: SuperboletosSectionRaw[];
        transaction_id?: string | null;
        presentation_id?: string | null;
      };
    }
  | {
      type: 'SECTION_SCAN_STATUS';
      payload: {
        key: string;
        seccionId: string;
        zonaPrecioSeccionId: string;
        scanStatus: SectionScanStatus;
        errorMessage?: string;
      };
    }
  | {
      type: 'SECTION_SEATS_COUNTED';
      payload: SectionSeatsCountPayload;
    }
  | {
      type: 'QUEUE_PROGRESS';
      payload: ScanProgressState;
    }
  | {
      type: 'PUBLISH_VENUE_DATA';
      provider: ProviderId;
      event_id: string | null;
      presentation_id?: string | null;
      transaction_id?: string | null;
      presentation_name: string | null;
      date?: string | null;
      sections: SectionAvailability[];
      payload?: {
        provider: ProviderId;
        event_id: string | null;
        presentation_id?: string | null;
        transaction_id?: string | null;
        presentation_name: string | null;
        date?: string | null;
        sections: SectionAvailability[];
      };
    }
  // State Queries & Broadcasts between Background, ISOLATED Bridge, and Side Panel
  | {
      type: 'GET_FULL_STATE';
      tabId?: number | null;
      payload?: {
        tabId?: number | null;
      };
    }
  | {
      type: 'STATE_UPDATED';
      state: FullExtensionState;
      payload?: FullExtensionState;
      tabId?: number | null;
    }
  // User Actions from HUD or Side Panel
  | {
      type: 'UPDATE_PROVIDER_SETTINGS';
      payload: {
        provider: ProviderId;
        settings: Partial<ProviderQueueSettings>;
      };
    }
  | {
      type: 'ACCEPT_DISCLAIMER';
      payload: {
        accepted: boolean;
      };
    }
  | {
      type: 'SET_HUD_MINIMIZED';
      payload: {
        hudMinimized: boolean;
      };
    }
  | {
      type: 'TRIGGER_SCAN';
      mode?: ScanMode;
      sectionKeys?: string[];
      targets?: SectionScanTarget[];
      tabId?: number | null;
      payload?: {
        mode: ScanMode;
        sectionKeys?: string[];
        targets?: SectionScanTarget[];
        tabId?: number | null;
      };
    }
  | {
      type: 'ABORT_SCAN';
      tabId?: number | null;
      payload?: {
        tabId?: number | null;
      };
    }
  | {
      type: 'CLEAR_EVENT_STATE';
      tabId?: number | null;
      payload?: {
        tabId?: number | null;
      };
    }
  | {
      type: 'OPEN_SIDE_PANEL';
      tabId?: number | null;
    };

export interface RuntimeMessageResponse<T = FullExtensionState> {
  ok: boolean;
  state?: T;
  error?: string;
}
