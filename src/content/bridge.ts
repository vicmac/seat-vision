/**
 * ISOLATED World Content Script Bridge (`all_frames: true`, `run_at: document_start`).
 *
 * Responsibilities:
 * - Relays `MainToIsolatedMessagePayload` messages from the `MAIN` world (`window.postMessage`)
 *   to the Background Service Worker (`chrome.runtime.sendMessage`).
 * - Relays `IsolatedToMainMessagePayload` commands (`UPDATE_QUEUE_CONFIG`, `SYNC_SESSION_CONTEXT`,
 *   `START_SEAT_SCAN`, `ABORT_SEAT_SCAN`) from the Background Service Worker into the `MAIN` world.
 * - Synchronizes initial settings and session context to the `MAIN` world on startup and DOM load.
 * - Mounts the isolated Shadow DOM HUD overlay strictly in the top-level frame (`window === window.top`).
 */

import {
  BRIDGE_MESSAGE_SOURCE_ISOLATED,
  BRIDGE_MESSAGE_SOURCE_MAIN,
  type FullExtensionState,
  type IsolatedToMainMessagePayload,
  type MainToIsolatedMessagePayload,
  type RuntimeMessageResponse,
  type SyncedMainSessionContext,
} from '../core/types';
import { mountShadowHud } from '../ui/hud/mount';

const VALID_MAIN_EVENT_TYPES = new Set<MainToIsolatedMessagePayload['type']>([
  'AUTH_CAPTURED',
  'CONFIG_CAPTURED',
  'EVENT_PAGE_ENTERED',
  'TRANSACTION_CREATED',
  'SECTIONS_LOADED',
  'SECTION_SCAN_STATUS',
  'SECTION_SEATS_COUNTED',
  'QUEUE_PROGRESS',
  'PUBLISH_VENUE_DATA',
]);

const VALID_ISOLATED_COMMAND_TYPES = new Set<IsolatedToMainMessagePayload['type']>([
  'UPDATE_QUEUE_CONFIG',
  'SYNC_SESSION_CONTEXT',
  'START_SEAT_SCAN',
  'ABORT_SEAT_SCAN',
]);

function isSuperboletosHost(): boolean {
  const host = window.location.hostname.toLowerCase();
  return host === 'superboletos.com' || host.endsWith('.superboletos.com');
}

function getTargetOrigin(): string {
  const origin = window.location.origin;
  return origin && origin !== 'null' ? origin : '*';
}

/**
 * Posts a command to the Superboletos `MAIN` world interceptor & queue using
 * `{ source: BRIDGE_MESSAGE_SOURCE_ISOLATED, payload }` as well as top-level
 * `{ type, payload }` properties on the same message object so either listener
 * destructuring convention receives the command exactly once.
 * Never posts Superboletos session context or queue commands on non-Superboletos origins.
 */
function postToMainWorld(command: IsolatedToMainMessagePayload): void {
  if (!isSuperboletosHost()) {
    return;
  }

  const targetOrigin = getTargetOrigin();
  const message = {
    source: BRIDGE_MESSAGE_SOURCE_ISOLATED,
    type: command.type,
    payload: command,
  };

  try {
    window.postMessage(message, targetOrigin);
  } catch (err) {
    console.warn('[SeatGuru Bridge] Failed posting message to MAIN world:', err);
  }
}

function extractMainEventPayload(rawData: unknown): MainToIsolatedMessagePayload | null {
  if (!rawData || typeof rawData !== 'object') {
    return null;
  }

  const data = rawData as Record<string, unknown>;
  if (data.source !== BRIDGE_MESSAGE_SOURCE_MAIN) {
    return null;
  }

  // Case 1: Wrapped `{ source, payload: { type, ... } }`
  if (data.payload && typeof data.payload === 'object') {
    const nested = data.payload as Record<string, unknown>;
    if (
      typeof nested.type === 'string' &&
      VALID_MAIN_EVENT_TYPES.has(nested.type as MainToIsolatedMessagePayload['type'])
    ) {
      if (nested.type === 'PUBLISH_VENUE_DATA') {
        return nested as unknown as MainToIsolatedMessagePayload;
      }
      if ('payload' in nested) {
        return {
          type: nested.type,
          payload: nested.payload,
        } as MainToIsolatedMessagePayload;
      }
    }
  }

  // Case 2: Flat `MainToIsolatedWindowMessage` (`{ source, type, payload }` or `{ source, type: 'PUBLISH_VENUE_DATA', ... }`)
  if (
    typeof data.type === 'string' &&
    VALID_MAIN_EVENT_TYPES.has(data.type as MainToIsolatedMessagePayload['type'])
  ) {
    if (data.type === 'PUBLISH_VENUE_DATA') {
      return data as unknown as MainToIsolatedMessagePayload;
    }
    if ('payload' in data) {
      return {
        type: data.type,
        payload: data.payload,
      } as MainToIsolatedMessagePayload;
    }
  }

  return null;
}

function extractIsolatedToMainCommand(rawMessage: unknown): IsolatedToMainMessagePayload | null {
  if (!rawMessage || typeof rawMessage !== 'object') {
    return null;
  }

  const msg = rawMessage as Record<string, unknown>;

  // Direct command (`{ type: 'UPDATE_QUEUE_CONFIG' | 'SYNC_SESSION_CONTEXT' | 'START_SEAT_SCAN' | 'ABORT_SEAT_SCAN', payload }`)
  if (
    typeof msg.type === 'string' &&
    VALID_ISOLATED_COMMAND_TYPES.has(msg.type as IsolatedToMainMessagePayload['type'])
  ) {
    return {
      type: msg.type,
      payload: msg.payload,
    } as IsolatedToMainMessagePayload;
  }

  // Wrapped `ForwardToMainCommand` (`{ type: 'FORWARD_TO_MAIN', payload: IsolatedToMainMessagePayload }`)
  if (msg.type === 'FORWARD_TO_MAIN' && msg.payload && typeof msg.payload === 'object') {
    const inner = msg.payload as Record<string, unknown>;
    if (
      typeof inner.type === 'string' &&
      VALID_ISOLATED_COMMAND_TYPES.has(inner.type as IsolatedToMainMessagePayload['type'])
    ) {
      return {
        type: inner.type,
        payload: inner.payload,
      } as IsolatedToMainMessagePayload;
    }
  }

  return null;
}

function buildSessionContextFromState(state: FullExtensionState): SyncedMainSessionContext {
  return {
    token: state.auth.token,
    api_key: state.auth.api_key,
    api_user: state.auth.api_user,
    event_id: state.event.event_id,
    presentation_id: state.event.presentation_id,
    transaction_id: state.event.transaction_id,
  };
}

function syncFullStateToMainWorld(state: FullExtensionState): void {
  const sbSettings = state.settings?.providers?.superboletos;
  if (sbSettings) {
    postToMainWorld({
      type: 'UPDATE_QUEUE_CONFIG',
      payload: sbSettings,
    });
  }

  postToMainWorld({
    type: 'SYNC_SESSION_CONTEXT',
    payload: buildSessionContextFromState(state),
  });
}

async function fetchAndSyncInitialState(): Promise<void> {
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'GET_FULL_STATE',
    })) as RuntimeMessageResponse<FullExtensionState> | undefined;

    if (response?.ok && response.state) {
      syncFullStateToMainWorld(response.state);
    }
  } catch {
    // Background worker might still be waking up; ignore silently
  }
}

// ============================================================================
// 1. Listen for `MAIN` World Events (`window.postMessage`)
// ============================================================================

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window) {
    return;
  }

  const mainEvent = extractMainEventPayload(event.data);
  if (!mainEvent) {
    return;
  }

  chrome.runtime
    .sendMessage({
      type: 'MAIN_EVENT_FORWARD',
      payload: mainEvent,
    })
    .catch(() => {
      // Ignore transient messaging errors if extension context is reloading
    });
});

// ============================================================================
// 2. Listen for Background Service Worker Commands (`chrome.runtime.onMessage`)
// ============================================================================

chrome.runtime.onMessage.addListener((message: unknown) => {
  const command = extractIsolatedToMainCommand(message);
  if (command) {
    postToMainWorld(command);
    return;
  }

  if (
    message &&
    typeof message === 'object' &&
    (message as { type?: string }).type === 'STATE_UPDATED'
  ) {
    const stateMsg = message as {
      state?: FullExtensionState;
      payload?: FullExtensionState;
    };
    const nextState = stateMsg.state ?? stateMsg.payload;
    if (nextState) {
      syncFullStateToMainWorld(nextState);
    }
  }
});

// ============================================================================
// 3. Initial State Sync & Top-Frame Shadow DOM HUD Mounting
// ============================================================================

void fetchAndSyncInitialState();

if (document.readyState === 'loading') {
  window.addEventListener(
    'DOMContentLoaded',
    () => {
      void fetchAndSyncInitialState();
    },
    { once: true }
  );
}

window.addEventListener(
  'load',
  () => {
    void fetchAndSyncInitialState();
  },
  { once: true }
);

if (window === window.top) {
  const initHud = (): void => {
    try {
      mountShadowHud();
    } catch (err) {
      console.warn('[SeatGuru Bridge] Failed to mount Shadow DOM HUD:', err);
    }
  };

  if (document.readyState !== 'loading') {
    initHud();
  } else {
    window.addEventListener('DOMContentLoaded', initHud, { once: true });
  }
}
