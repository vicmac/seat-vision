/**
 * Background Service Worker for Seat Vision Chrome Extension.
 *
 * Responsibilities:
 * - Configures Chrome Side Panel to open on extension action click.
 * - Maintains a serialized in-memory state cache backed by:
 *   - `chrome.storage.session`:
 *     - `auth_superboletos` (`AuthSessionContext` shared globally)
 *     - `events_by_tab` (`Record<number, EventSessionState>` isolated per tabId)
 *   - `chrome.storage.local`: `extension_settings` (`ExtensionSettings` shared globally)
 * - Processes `MainToIsolatedMessagePayload` and `RuntimeMessage` requests cleanly without race conditions.
 * - Broadcasts `STATE_UPDATED` strictly to the affected tab (`chrome.tabs.sendMessage(tabId, ...)`) and
 *   runtime listeners (Side Panel), never overwriting one tab's event state with another tab's event state.
 */

import {
  DEFAULT_BOLETOMOVIL_SETTINGS,
  DEFAULT_EXTENSION_SETTINGS,
  DEFAULT_FUNTICKET_SETTINGS,
  DEFAULT_SUPERBOLETOS_SETTINGS,
  DEFAULT_TICKETMASTER_SETTINGS,
  sanitizeProviderSettings,
  type ExtensionSettings,
  type ProviderQueueSettings,
} from '../core/settings';
import {
  makeSectionKey,
  type AuthSessionContext,
  type EventSessionState,
  type FullExtensionState,
  type IsolatedToMainMessagePayload,
  type MainToIsolatedMessagePayload,
  type ProviderId,
  type RuntimeMessage,
  type RuntimeMessageResponse,
  type ScanMode,
  type SectionAvailability,
  type SectionScanTarget,
  type SuperboletosSectionRaw,
  type SyncedMainSessionContext,
} from '../core/types';

const SESSION_KEY_AUTH = 'auth_superboletos';
const SESSION_KEY_EVENTS_BY_TAB = 'events_by_tab';
const LOCAL_KEY_SETTINGS = 'extension_settings';
const LOCAL_KEY_PROVIDER_SETTINGS = 'provider_settings';
const LOCAL_KEY_DISCLAIMER_ACCEPTED = 'disclaimer_accepted';

const SUPERBOLETOS_TAB_URL_PATTERNS = [
  'https://*.superboletos.com/*',
  'https://superboletos.com/*',
];

const BOLETOMOVIL_TAB_URL_PATTERNS = [
  'https://*.boletomovil.com/*',
  'https://boletomovil.com/*',
];

const FUNTICKET_TAB_URL_PATTERNS = [
  'https://*.funticket.mx/*',
  'https://funticket.mx/*',
];

const ALL_SUPPORTED_TAB_URL_PATTERNS = [
  ...SUPERBOLETOS_TAB_URL_PATTERNS,
  ...BOLETOMOVIL_TAB_URL_PATTERNS,
  ...FUNTICKET_TAB_URL_PATTERNS,
];

const ALL_PROVIDER_TAB_URL_PATTERNS = ALL_SUPPORTED_TAB_URL_PATTERNS;

interface BackgroundStoreCache {
  auth: AuthSessionContext;
  eventsByTab: Record<number, EventSessionState>;
  settings: ExtensionSettings;
}

export function inferProviderFromUrl(url?: string | null): ProviderId {
  if (typeof url === 'string') {
    const lower = url.toLowerCase();
    if (lower.includes('boletomovil.com')) {
      return 'boletomovil';
    }
    if (lower.includes('funticket.mx')) {
      return 'funticket';
    }
  }
  return 'superboletos';
}

function createEmptyAuthState(): AuthSessionContext {
  return {
    token: null,
    user_id: null,
    region_id: null,
    api_user: null,
    api_key: null,
    updatedAt: Date.now(),
  };
}

function createEmptyEventState(provider: ProviderId = 'superboletos'): EventSessionState {
  return {
    provider,
    event_id: null,
    presentation_id: null,
    transaction_id: null,
    browser_id: null,
    user_id: null,
    presentation_name: null,
    date: null,
    presale_id: null,
    number_tickets: null,
    sections: {},
    scanProgress: {
      total: 0,
      completed: 0,
      inFlight: 0,
      isScanning: false,
    },
    updatedAt: Date.now(),
  };
}

function sanitizeEventSessionState(
  rawEvent: unknown,
  fallbackProvider: ProviderId = 'superboletos'
): EventSessionState {
  const defaultEvent = createEmptyEventState(fallbackProvider);
  if (!rawEvent || typeof rawEvent !== 'object') {
    return defaultEvent;
  }

  const obj = rawEvent as Partial<EventSessionState>;
  const provider: ProviderId =
    obj.provider === 'boletomovil' ||
      obj.provider === 'funticket' ||
      obj.provider === 'ticketmaster' ||
      obj.provider === 'superboletos'
      ? obj.provider
      : fallbackProvider;

  return {
    ...defaultEvent,
    ...obj,
    provider,
    sections:
      obj.sections && typeof obj.sections === 'object' && obj.sections !== null
        ? obj.sections
        : {},
    scanProgress:
      obj.scanProgress && typeof obj.scanProgress === 'object' && obj.scanProgress !== null
        ? {
          ...defaultEvent.scanProgress,
          ...obj.scanProgress,
        }
        : defaultEvent.scanProgress,
  };
}

function sanitizeExtensionSettings(raw: unknown): ExtensionSettings {
  const obj = raw && typeof raw === 'object' ? (raw as Partial<ExtensionSettings>) : {};
  const providersObj =
    obj.providers && typeof obj.providers === 'object' ? obj.providers : undefined;

  return {
    providers: {
      superboletos: sanitizeProviderSettings(
        providersObj?.superboletos,
        DEFAULT_SUPERBOLETOS_SETTINGS
      ),
      boletomovil: sanitizeProviderSettings(
        providersObj?.boletomovil,
        DEFAULT_BOLETOMOVIL_SETTINGS
      ),
      funticket: sanitizeProviderSettings(
        providersObj?.funticket,
        DEFAULT_FUNTICKET_SETTINGS
      ),
      ticketmaster: sanitizeProviderSettings(
        providersObj?.ticketmaster,
        DEFAULT_TICKETMASTER_SETTINGS
      ),
    },
    disclaimerAccepted:
      typeof obj.disclaimerAccepted === 'boolean'
        ? obj.disclaimerAccepted
        : DEFAULT_EXTENSION_SETTINGS.disclaimerAccepted,
    hudMinimized:
      typeof obj.hudMinimized === 'boolean'
        ? obj.hudMinimized
        : DEFAULT_EXTENSION_SETTINGS.hudMinimized,
  };
}

function createInitialStore(): BackgroundStoreCache {
  return {
    auth: createEmptyAuthState(),
    eventsByTab: {},
    settings: sanitizeExtensionSettings(DEFAULT_EXTENSION_SETTINGS),
  };
}

// ============================================================================
// In-Memory State Cache & Serialized Mutation Queue
// ============================================================================

let storeCache: BackgroundStoreCache | null = null;
let initPromise: Promise<BackgroundStoreCache> | null = null;
let mutationQueue: Promise<unknown> = Promise.resolve();

async function ensureStoreLoaded(): Promise<BackgroundStoreCache> {
  if (storeCache) {
    return storeCache;
  }
  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    try {
      const [sessionData, localData] = await Promise.all([
        chrome.storage.session.get([SESSION_KEY_AUTH, SESSION_KEY_EVENTS_BY_TAB]),
        chrome.storage.local.get([
          LOCAL_KEY_SETTINGS,
          LOCAL_KEY_PROVIDER_SETTINGS,
          LOCAL_KEY_DISCLAIMER_ACCEPTED,
        ]),
      ]);

      const rawAuth = sessionData[SESSION_KEY_AUTH] as Partial<AuthSessionContext> | undefined;
      const auth: AuthSessionContext = {
        ...createEmptyAuthState(),
        ...(rawAuth && typeof rawAuth === 'object' ? rawAuth : {}),
      };

      const rawEventsByTab = sessionData[SESSION_KEY_EVENTS_BY_TAB] as
        | Record<string, unknown>
        | undefined;
      const eventsByTab: Record<number, EventSessionState> = {};
      if (rawEventsByTab && typeof rawEventsByTab === 'object') {
        for (const [key, val] of Object.entries(rawEventsByTab)) {
          const numericTabId = Number(key);
          if (Number.isInteger(numericTabId) && numericTabId >= 0) {
            eventsByTab[numericTabId] = sanitizeEventSessionState(val);
          }
        }
      }

      const rawExtensionSettings =
        localData[LOCAL_KEY_SETTINGS] && typeof localData[LOCAL_KEY_SETTINGS] === 'object'
          ? (localData[LOCAL_KEY_SETTINGS] as Partial<ExtensionSettings>)
          : {};
      const mergedRawSettings: Partial<ExtensionSettings> = {
        ...rawExtensionSettings,
        providers:
          rawExtensionSettings.providers ??
          (localData[LOCAL_KEY_PROVIDER_SETTINGS] as ExtensionSettings['providers'] | undefined),
        disclaimerAccepted:
          typeof rawExtensionSettings.disclaimerAccepted === 'boolean'
            ? rawExtensionSettings.disclaimerAccepted
            : typeof localData[LOCAL_KEY_DISCLAIMER_ACCEPTED] === 'boolean'
              ? (localData[LOCAL_KEY_DISCLAIMER_ACCEPTED] as boolean)
              : undefined,
      };
      const settings = sanitizeExtensionSettings(mergedRawSettings);

      if (!localData[LOCAL_KEY_SETTINGS] || !localData[LOCAL_KEY_PROVIDER_SETTINGS]) {
        await persistSettings(settings);
      }

      storeCache = { auth, eventsByTab, settings };
      return storeCache;
    } catch (err) {
      console.warn('[SeatGuru SW] Failed to load initial storage, using defaults:', err);
      storeCache = createInitialStore();
      return storeCache;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

/**
 * Enqueues a state mutation so rapid updates (`SECTION_SEATS_COUNTED`, `QUEUE_PROGRESS`, `SECTION_SCAN_STATUS`)
 * execute sequentially without storage race conditions.
 */
function enqueueMutation<T>(
  fn: (store: BackgroundStoreCache) => Promise<T> | T
): Promise<T> {
  const next = mutationQueue.then(async () => {
    const store = await ensureStoreLoaded();
    return fn(store);
  });
  mutationQueue = next.catch((err) => {
    console.warn('[SeatGuru SW] State mutation error:', err);
  });
  return next;
}

async function persistAuth(auth: AuthSessionContext): Promise<void> {
  await chrome.storage.session.set({ [SESSION_KEY_AUTH]: auth });
}

async function persistEventsByTab(
  eventsByTab: Record<number, EventSessionState>
): Promise<void> {
  await chrome.storage.session.set({ [SESSION_KEY_EVENTS_BY_TAB]: eventsByTab });
}

async function persistSettings(settings: ExtensionSettings): Promise<void> {
  await chrome.storage.local.set({
    [LOCAL_KEY_SETTINGS]: settings,
    [LOCAL_KEY_PROVIDER_SETTINGS]: settings.providers,
    [LOCAL_KEY_DISCLAIMER_ACCEPTED]: settings.disclaimerAccepted,
  });
}

// ============================================================================
// Per-Tab Resolution & State Helpers
// ============================================================================

export async function resolveTargetTabId(
  sender: chrome.runtime.MessageSender,
  explicitTabId?: number | null
): Promise<number | null> {
  if (typeof sender?.tab?.id === 'number') {
    return sender.tab.id;
  }
  if (typeof explicitTabId === 'number') {
    return explicitTabId;
  }
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return typeof tabs[0]?.id === 'number' ? tabs[0].id : null;
  } catch {
    return null;
  }
}

export function getOrCreateTabEvent(
  store: BackgroundStoreCache,
  tabId: number,
  fallbackProvider: ProviderId = 'superboletos'
): EventSessionState {
  if (!store.eventsByTab[tabId]) {
    store.eventsByTab[tabId] = createEmptyEventState(fallbackProvider);
  }
  return store.eventsByTab[tabId];
}

export function buildFullStateForTab(
  store: BackgroundStoreCache,
  tabId: number | null,
  fallbackProvider: ProviderId = 'superboletos'
): FullExtensionState {
  const event =
    typeof tabId === 'number'
      ? store.eventsByTab[tabId] ?? createEmptyEventState(fallbackProvider)
      : createEmptyEventState(fallbackProvider);

  return {
    auth: store.auth,
    event,
    settings: store.settings,
    tabId,
  };
}

function buildSyncedMainSessionContextForTab(
  store: BackgroundStoreCache,
  tabId: number | null
): SyncedMainSessionContext {
  const tabEvent =
    typeof tabId === 'number' ? store.eventsByTab[tabId] : undefined;

  return {
    token: store.auth.token,
    api_key: store.auth.api_key,
    api_user: store.auth.api_user,
    event_id: tabEvent?.event_id ?? null,
    presentation_id: tabEvent?.presentation_id ?? null,
    transaction_id: tabEvent?.transaction_id ?? null,
  };
}

// ============================================================================
// Per-Tab & Global Broadcast Helpers
// ============================================================================

async function sendToSingleTab(tabId: number, message: unknown): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // Tab or content script may not be ready; ignore safely
  }
}

async function broadcastTabStateUpdated(
  store: BackgroundStoreCache,
  tabId: number,
  fallbackProvider: ProviderId = 'superboletos'
): Promise<void> {
  const fullState = buildFullStateForTab(store, tabId, fallbackProvider);
  const message: RuntimeMessage = {
    type: 'STATE_UPDATED',
    state: fullState,
    payload: fullState,
    tabId,
  };

  try {
    await chrome.runtime.sendMessage(message);
  } catch {
    // Side Panel might be closed; ignore when no runtime listeners are active
  }

  await sendToSingleTab(tabId, message);
}

/**
 * When global `auth` or `settings` change, notify each open provider tab with its OWN
 * isolated `buildFullStateForTab(tab.id)` and also notify the Side Panel with the active tab's state.
 */
async function broadcastGlobalStateUpdatedToAllTabs(
  store: BackgroundStoreCache
): Promise<void> {
  try {
    const providerTabs = await chrome.tabs.query({ url: ALL_PROVIDER_TAB_URL_PATTERNS });
    await Promise.all(
      providerTabs.map(async (tab) => {
        if (typeof tab.id !== 'number') return;
        const fallbackProvider = inferProviderFromUrl(tab.url);
        const tabState = buildFullStateForTab(store, tab.id, fallbackProvider);
        const message: RuntimeMessage = {
          type: 'STATE_UPDATED',
          state: tabState,
          payload: tabState,
          tabId: tab.id,
        };
        await sendToSingleTab(tab.id, message);
      })
    );
  } catch (err) {
    console.warn('[SeatGuru SW] Failed broadcasting per-tab state updates:', err);
  }

  try {
    const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const activeTab = activeTabs[0];
    const activeTabId = typeof activeTab?.id === 'number' ? activeTab.id : null;
    const fallbackProvider = inferProviderFromUrl(activeTab?.url);
    const activeState = buildFullStateForTab(store, activeTabId, fallbackProvider);

    await chrome.runtime.sendMessage({
      type: 'STATE_UPDATED',
      state: activeState,
      payload: activeState,
      tabId: activeTabId,
    } satisfies RuntimeMessage);
  } catch {
    // Side Panel might be closed; ignore safely
  }
}

async function sendSessionContextToSuperboletosTab(
  store: BackgroundStoreCache,
  tabId: number
): Promise<void> {
  const command: IsolatedToMainMessagePayload = {
    type: 'SYNC_SESSION_CONTEXT',
    payload: buildSyncedMainSessionContextForTab(store, tabId),
  };
  await sendToSingleTab(tabId, command);
}

async function broadcastSessionContextToAllSuperboletosTabs(
  store: BackgroundStoreCache
): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({ url: SUPERBOLETOS_TAB_URL_PATTERNS });
    await Promise.all(
      tabs.map(async (tab) => {
        if (typeof tab.id !== 'number') return;
        await sendSessionContextToSuperboletosTab(store, tab.id);
      })
    );
  } catch (err) {
    console.warn('[SeatGuru SW] Failed syncing session context to Superboletos tabs:', err);
  }
}

async function broadcastQueueConfigToSuperboletosTabs(
  settings: ProviderQueueSettings
): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({ url: SUPERBOLETOS_TAB_URL_PATTERNS });
    const command: IsolatedToMainMessagePayload = {
      type: 'UPDATE_QUEUE_CONFIG',
      payload: settings,
    };
    await Promise.all(
      tabs.map(async (tab) => {
        if (typeof tab.id !== 'number') return;
        await sendToSingleTab(tab.id, command);
      })
    );
  } catch (err) {
    console.warn('[SeatGuru SW] Failed broadcasting queue config to Superboletos tabs:', err);
  }
}

// ============================================================================
// Scan Target Resolution
// ============================================================================

function computeScanTargets(
  tabEvent: EventSessionState,
  mode: ScanMode | 'ga',
  sectionKeys?: string[],
  explicitTargets?: SectionScanTarget[]
): SectionScanTarget[] {
  if (mode === 'single' && Array.isArray(explicitTargets) && explicitTargets.length > 0) {
    return explicitTargets;
  }

  const allSections = Object.values(tabEvent.sections);

  if (mode === 'single' && Array.isArray(sectionKeys) && sectionKeys.length > 0) {
    const keySet = new Set(sectionKeys);
    return allSections
      .filter((s) => keySet.has(s.key))
      .map((s) => ({
        key: s.key,
        seccionId: s.seccionId,
        zonaPrecioSeccionId: s.zonaPrecioSeccionId,
        nombreSeccion: s.nombreSeccion,
        nombreZonaPrecio: s.nombreZonaPrecio,
      }));
  }

  if (mode === 'ga_only' || mode === 'ga') {
    return allSections
      .filter((s) => s.isLikelyGA === true)
      .map((s) => ({
        key: s.key,
        seccionId: s.seccionId,
        zonaPrecioSeccionId: s.zonaPrecioSeccionId,
        nombreSeccion: s.nombreSeccion,
        nombreZonaPrecio: s.nombreZonaPrecio,
      }));
  }

  // 'all' mode
  return allSections.map((s) => ({
    key: s.key,
    seccionId: s.seccionId,
    zonaPrecioSeccionId: s.zonaPrecioSeccionId,
    nombreSeccion: s.nombreSeccion,
    nombreZonaPrecio: s.nombreZonaPrecio,
  }));
}

function mapRawSectionToAvailability(
  raw: SuperboletosSectionRaw,
  existing: SectionAvailability | undefined,
  preserveExistingCounts: boolean
): SectionAvailability {
  const key = makeSectionKey(raw.seccionId, raw.zonaPrecioSeccionId);
  const maximoBoletos = typeof raw.maximoBoletos === 'number' ? raw.maximoBoletos : 0;
  const lugaresDisponibles =
    typeof raw.lugaresDisponibles === 'number' ? raw.lugaresDisponibles : 0;
  const numerada = typeof raw.numerada === 'number' ? raw.numerada : 1;

  const isLikelyGA = Boolean(
    maximoBoletos > 0 && lugaresDisponibles > 0 && lugaresDisponibles <= maximoBoletos
  );

  const hasPreviousScan =
    preserveExistingCounts &&
    existing &&
    (existing.scanStatus === 'done' ||
      existing.scanStatus === 'scanning' ||
      existing.scanStatus === 'queued' ||
      existing.freeCount !== null ||
      existing.soldCount !== null);

  return {
    key,
    seccionId: String(raw.seccionId),
    zonaPrecioSeccionId: String(raw.zonaPrecioSeccionId),
    zonaPrecioId: String(raw.zonaPrecioId ?? ''),
    nombreSeccion: String(raw.nombreSeccion ?? raw.seccionId),
    nombreZonaPrecio: String(raw.nombreZonaPrecio ?? raw.zonaPrecioId ?? ''),
    aforo: typeof raw.aforo === 'number' ? raw.aforo : undefined,
    lugaresDisponibles,
    maximoBoletos,
    numerada,
    isLikelyGA,
    scanStatus: hasPreviousScan ? existing.scanStatus : 'idle',
    freeCount: hasPreviousScan ? existing.freeCount : null,
    soldCount: hasPreviousScan ? existing.soldCount : null,
    otherCount: hasPreviousScan ? existing.otherCount : null,
    totalCapacity: hasPreviousScan ? existing.totalCapacity : null,
    errorMessage: hasPreviousScan ? existing.errorMessage : undefined,
    lastUpdated: hasPreviousScan ? existing.lastUpdated : undefined,
  };
}

// ============================================================================
// Main World Event Processing (Tab-Scoped)
// ============================================================================

async function handleMainWorldEvent(
  store: BackgroundStoreCache,
  eventMsg: MainToIsolatedMessagePayload,
  tabId: number | null,
  senderUrl?: string
): Promise<void> {
  const now = Date.now();

  switch (eventMsg.type) {
    case 'AUTH_CAPTURED': {
      const { token, user_id, region_id } = eventMsg.payload;
      if (!token) return;

      store.auth = {
        ...store.auth,
        token,
        user_id: user_id ?? store.auth.user_id,
        region_id: region_id ?? store.auth.region_id,
        updatedAt: now,
      };
      await persistAuth(store.auth);
      await broadcastGlobalStateUpdatedToAllTabs(store);
      await broadcastSessionContextToAllSuperboletosTabs(store);
      break;
    }

    case 'CONFIG_CAPTURED': {
      const { API_USER, API_KEY } = eventMsg.payload;
      store.auth = {
        ...store.auth,
        api_user: API_USER ?? store.auth.api_user,
        api_key: API_KEY ?? store.auth.api_key,
        updatedAt: now,
      };
      await persistAuth(store.auth);
      await broadcastGlobalStateUpdatedToAllTabs(store);
      await broadcastSessionContextToAllSuperboletosTabs(store);
      break;
    }

    case 'EVENT_PAGE_ENTERED': {
      if (typeof tabId !== 'number') return;
      const { event_id, provider, url } = eventMsg.payload;
      if (!event_id) return;

      const resolvedProvider: ProviderId =
        provider ?? inferProviderFromUrl(url ?? senderUrl);

      const currentTabEvent = getOrCreateTabEvent(store, tabId, resolvedProvider);
      const hasFreshPassiveSections =
        (resolvedProvider === 'boletomovil' || resolvedProvider === 'funticket') &&
        currentTabEvent.provider === resolvedProvider &&
        Object.keys(currentTabEvent.sections).length > 0 &&
        now - currentTabEvent.updatedAt < 5000;

      const isDifferentEventOrProvider =
        !hasFreshPassiveSections &&
        ((currentTabEvent.event_id !== null && currentTabEvent.event_id !== event_id) ||
          currentTabEvent.provider !== resolvedProvider);

      if (isDifferentEventOrProvider) {
        store.eventsByTab[tabId] = {
          ...createEmptyEventState(resolvedProvider),
          provider: resolvedProvider,
          event_id,
          updatedAt: now,
        };
      } else {
        store.eventsByTab[tabId] = {
          ...currentTabEvent,
          provider: resolvedProvider,
          event_id: currentTabEvent.event_id ?? event_id,
          updatedAt: now,
        };
      }

      await persistEventsByTab(store.eventsByTab);
      await broadcastTabStateUpdated(store, tabId, resolvedProvider);
      if (resolvedProvider === 'superboletos') {
        await sendSessionContextToSuperboletosTab(store, tabId);
      }
      break;
    }

    case 'TRANSACTION_CREATED': {
      if (typeof tabId !== 'number') return;
      const payload = eventMsg.payload;
      const currentTabEvent = getOrCreateTabEvent(store, tabId, 'superboletos');
      const isSameTransaction =
        Boolean(currentTabEvent.transaction_id) &&
        currentTabEvent.transaction_id === payload.transaction_id;

      store.eventsByTab[tabId] = {
        ...currentTabEvent,
        provider: 'superboletos',
        transaction_id: payload.transaction_id,
        event_id: payload.event_id || currentTabEvent.event_id,
        presentation_id: payload.presentation_id || currentTabEvent.presentation_id,
        browser_id: payload.browser_id ?? currentTabEvent.browser_id,
        user_id: payload.user_id ?? store.auth.user_id,
        presale_id: payload.presale_id ?? currentTabEvent.presale_id,
        number_tickets: payload.number_tickets ?? currentTabEvent.number_tickets,
        presentation_name: payload.presentation_name ?? currentTabEvent.presentation_name,
        date: payload.date ?? currentTabEvent.date,
        sections: isSameTransaction ? currentTabEvent.sections : {},
        scanProgress: isSameTransaction
          ? currentTabEvent.scanProgress
          : { total: 0, completed: 0, inFlight: 0, isScanning: false },
        updatedAt: now,
      };

      if (payload.user_id && !store.auth.user_id) {
        store.auth = {
          ...store.auth,
          user_id: payload.user_id,
          updatedAt: now,
        };
        await persistAuth(store.auth);
      }

      await persistEventsByTab(store.eventsByTab);
      await broadcastTabStateUpdated(store, tabId, 'superboletos');
      await sendSessionContextToSuperboletosTab(store, tabId);
      break;
    }

    case 'SECTIONS_LOADED': {
      if (typeof tabId !== 'number') return;
      const { sections: rawSections, transaction_id, presentation_id } = eventMsg.payload;
      if (!Array.isArray(rawSections)) return;

      const currentTabEvent = getOrCreateTabEvent(store, tabId, 'superboletos');
      const incomingTxId = transaction_id || currentTabEvent.transaction_id;
      const incomingPresId = presentation_id || currentTabEvent.presentation_id;
      const preserveExistingCounts =
        !incomingTxId ||
        !currentTabEvent.transaction_id ||
        incomingTxId === currentTabEvent.transaction_id;

      const nextSections: Record<string, SectionAvailability> = {};
      for (const raw of rawSections) {
        if (!raw || !raw.seccionId || !raw.zonaPrecioSeccionId) continue;
        const key = makeSectionKey(raw.seccionId, raw.zonaPrecioSeccionId);
        const existing = currentTabEvent.sections[key];
        nextSections[key] = mapRawSectionToAvailability(
          raw,
          existing,
          preserveExistingCounts
        );
      }

      store.eventsByTab[tabId] = {
        ...currentTabEvent,
        provider: 'superboletos',
        transaction_id: incomingTxId ?? currentTabEvent.transaction_id,
        presentation_id: incomingPresId ?? currentTabEvent.presentation_id,
        sections: nextSections,
        updatedAt: now,
      };

      await persistEventsByTab(store.eventsByTab);
      await broadcastTabStateUpdated(store, tabId, 'superboletos');
      await sendSessionContextToSuperboletosTab(store, tabId);
      break;
    }

    case 'SECTION_SCAN_STATUS': {
      if (typeof tabId !== 'number') return;
      const { key, seccionId, zonaPrecioSeccionId, scanStatus, errorMessage } =
        eventMsg.payload;
      const currentTabEvent = getOrCreateTabEvent(store, tabId, 'superboletos');
      currentTabEvent.provider = 'superboletos';

      const resolvedKey = key || makeSectionKey(seccionId, zonaPrecioSeccionId);
      const existing = currentTabEvent.sections[resolvedKey];
      if (!existing) return;

      currentTabEvent.sections[resolvedKey] = {
        ...existing,
        scanStatus,
        errorMessage: scanStatus === 'error' ? errorMessage : undefined,
        lastUpdated: now,
      };
      currentTabEvent.updatedAt = now;

      await persistEventsByTab(store.eventsByTab);
      await broadcastTabStateUpdated(store, tabId, 'superboletos');
      break;
    }

    case 'SECTION_SEATS_COUNTED': {
      if (typeof tabId !== 'number') return;
      const {
        key,
        seccionId,
        zonaPrecioSeccionId,
        freeCount,
        soldCount,
        otherCount,
        totalCapacity,
        lastUpdated,
      } = eventMsg.payload;
      const currentTabEvent = getOrCreateTabEvent(store, tabId, 'superboletos');
      currentTabEvent.provider = 'superboletos';

      const resolvedKey = key || makeSectionKey(seccionId, zonaPrecioSeccionId);
      const existing = currentTabEvent.sections[resolvedKey];

      if (existing) {
        currentTabEvent.sections[resolvedKey] = {
          ...existing,
          scanStatus: 'done',
          freeCount,
          soldCount,
          otherCount,
          totalCapacity,
          errorMessage: undefined,
          lastUpdated: lastUpdated || now,
        };
      } else {
        currentTabEvent.sections[resolvedKey] = {
          key: resolvedKey,
          seccionId,
          zonaPrecioSeccionId,
          zonaPrecioId: '',
          nombreSeccion: seccionId,
          nombreZonaPrecio: zonaPrecioSeccionId,
          lugaresDisponibles: freeCount,
          maximoBoletos: 0,
          numerada: 1,
          isLikelyGA: false,
          scanStatus: 'done',
          freeCount,
          soldCount,
          otherCount,
          totalCapacity,
          lastUpdated: lastUpdated || now,
        };
      }
      currentTabEvent.updatedAt = now;

      await persistEventsByTab(store.eventsByTab);
      await broadcastTabStateUpdated(store, tabId, 'superboletos');
      break;
    }

    case 'QUEUE_PROGRESS': {
      if (typeof tabId !== 'number') return;
      const currentTabEvent = getOrCreateTabEvent(store, tabId, 'superboletos');
      currentTabEvent.provider = 'superboletos';
      currentTabEvent.scanProgress = {
        total: eventMsg.payload.total,
        completed: eventMsg.payload.completed,
        inFlight: eventMsg.payload.inFlight,
        isScanning: eventMsg.payload.isScanning,
      };
      currentTabEvent.updatedAt = now;

      await persistEventsByTab(store.eventsByTab);
      await broadcastTabStateUpdated(store, tabId, 'superboletos');
      break;
    }

    case 'PUBLISH_VENUE_DATA': {
      if (typeof tabId !== 'number') return;
      const payload =
        eventMsg.payload &&
          typeof eventMsg.payload === 'object' &&
          Array.isArray(eventMsg.payload.sections)
          ? eventMsg.payload
          : eventMsg;

      const resolvedProvider: ProviderId = payload.provider ?? 'boletomovil';
      const rawSections = Array.isArray(payload.sections) ? payload.sections : [];
      const sectionsMap: Record<string, SectionAvailability> = {};

      for (const s of rawSections) {
        if (!s || typeof s !== 'object') continue;
        const resolvedKey = s.key || makeSectionKey(s.seccionId, s.zonaPrecioSeccionId);
        sectionsMap[resolvedKey] = {
          ...s,
          key: resolvedKey,
        };
      }

      const completedCount = rawSections.filter((s) => s && s.scanStatus === 'done').length;

      store.eventsByTab[tabId] = {
        ...createEmptyEventState(resolvedProvider),
        provider: resolvedProvider,
        event_id: payload.event_id ?? null,
        presentation_id: payload.presentation_id ?? null,
        transaction_id: payload.transaction_id ?? null,
        presentation_name: payload.presentation_name ?? null,
        date: payload.date ?? null,
        sections: sectionsMap,
        scanProgress: {
          total: rawSections.length,
          completed: completedCount,
          inFlight: 0,
          isScanning: false,
        },
        updatedAt: now,
      };

      await persistEventsByTab(store.eventsByTab);
      await broadcastTabStateUpdated(store, tabId, resolvedProvider);
      break;
    }
  }
}

// ============================================================================
// Chrome Side Panel Behavior & Tab Cleanup Listeners
// ============================================================================

function configureSidePanelBehavior(): void {
  if (chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === 'function') {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((err) => {
        console.warn('[SeatGuru SW] Failed to set sidePanel behavior:', err);
      });
  }
}

configureSidePanelBehavior();

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
  void ensureStoreLoaded();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanelBehavior();
  void ensureStoreLoaded();
});

chrome.tabs.onRemoved.addListener((tabId: number) => {
  void enqueueMutation(async (store) => {
    if (tabId in store.eventsByTab) {
      delete store.eventsByTab[tabId];
      await persistEventsByTab(store.eventsByTab);
    }
  });
});

// ============================================================================
// Runtime Message Dispatcher
// ============================================================================

type IncomingRuntimeMessage =
  | RuntimeMessage
  | {
    type: 'MAIN_EVENT_FORWARD';
    payload: MainToIsolatedMessagePayload;
    tabId?: number | null;
  }
  | {
    type: 'SET_HUD_MINIMIZED';
    payload: {
      hudMinimized?: boolean;
      minimized?: boolean;
    };
  }
  | {
    type: 'TRIGGER_SCAN';
    mode?: ScanMode | 'ga';
    sectionKeys?: string[];
    targets?: SectionScanTarget[];
    tabId?: number | null;
    payload?: {
      mode: ScanMode | 'ga';
      sectionKeys?: string[];
      targets?: SectionScanTarget[];
      tabId?: number | null;
    };
  };

function extractExplicitTabId(message: IncomingRuntimeMessage): number | null {
  if ('tabId' in message && typeof message.tabId === 'number') {
    return message.tabId;
  }
  if (
    'payload' in message &&
    message.payload &&
    typeof message.payload === 'object' &&
    'tabId' in message.payload &&
    typeof (message.payload as { tabId?: unknown }).tabId === 'number'
  ) {
    return (message.payload as { tabId: number }).tabId;
  }
  return null;
}

chrome.runtime.onMessage.addListener(
  (
    message: IncomingRuntimeMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: RuntimeMessageResponse) => void
  ): boolean => {
    if (!message || typeof message !== 'object' || !('type' in message)) {
      return false;
    }

    enqueueMutation(async (store): Promise<RuntimeMessageResponse> => {
      const explicitTabId = extractExplicitTabId(message);
      const targetTabId = await resolveTargetTabId(sender, explicitTabId);
      const senderUrl = sender.tab?.url ?? sender.url;
      const fallbackProvider = inferProviderFromUrl(senderUrl);

      switch (message.type) {
        case 'GET_FULL_STATE': {
          let resolvedProvider = fallbackProvider;
          if (typeof targetTabId === 'number' && !sender.tab?.url) {
            try {
              const tab = await chrome.tabs.get(targetTabId);
              resolvedProvider = inferProviderFromUrl(tab?.url);
            } catch {
              // Ignore tab lookup failure
            }
          }
          const state = buildFullStateForTab(store, targetTabId, resolvedProvider);
          return { ok: true, state };
        }

        case 'MAIN_EVENT_FORWARD': {
          if (message.payload && typeof message.payload === 'object') {
            await handleMainWorldEvent(store, message.payload, targetTabId, senderUrl);
          }
          const state = buildFullStateForTab(store, targetTabId, fallbackProvider);
          return { ok: true, state };
        }

        // Support direct MainToIsolatedMessagePayload types sent as RuntimeMessage
        case 'AUTH_CAPTURED':
        case 'CONFIG_CAPTURED':
        case 'EVENT_PAGE_ENTERED':
        case 'TRANSACTION_CREATED':
        case 'SECTIONS_LOADED':
        case 'SECTION_SCAN_STATUS':
        case 'SECTION_SEATS_COUNTED':
        case 'QUEUE_PROGRESS':
        case 'PUBLISH_VENUE_DATA': {
          await handleMainWorldEvent(store, message, targetTabId, senderUrl);
          const state = buildFullStateForTab(store, targetTabId, fallbackProvider);
          return { ok: true, state };
        }

        case 'UPDATE_PROVIDER_SETTINGS': {
          const { provider, settings: partialSettings } = message.payload;
          const fallbackDefaults =
            provider === 'ticketmaster'
              ? DEFAULT_TICKETMASTER_SETTINGS
              : provider === 'boletomovil'
                ? DEFAULT_BOLETOMOVIL_SETTINGS
                : provider === 'funticket'
                  ? DEFAULT_FUNTICKET_SETTINGS
                  : DEFAULT_SUPERBOLETOS_SETTINGS;
          const currentProviderSettings =
            store.settings.providers[provider] ?? fallbackDefaults;

          const merged = {
            ...currentProviderSettings,
            ...(partialSettings || {}),
          };
          const sanitized = sanitizeProviderSettings(merged, fallbackDefaults);

          store.settings = {
            ...store.settings,
            providers: {
              ...store.settings.providers,
              [provider]: sanitized,
            },
          };

          await persistSettings(store.settings);
          await broadcastGlobalStateUpdatedToAllTabs(store);

          if (provider === 'superboletos') {
            await broadcastQueueConfigToSuperboletosTabs(sanitized);
          }

          const state = buildFullStateForTab(store, targetTabId, fallbackProvider);
          return { ok: true, state };
        }

        case 'ACCEPT_DISCLAIMER': {
          const accepted = Boolean(message.payload?.accepted);
          store.settings = {
            ...store.settings,
            disclaimerAccepted: accepted,
          };

          await persistSettings(store.settings);
          await broadcastGlobalStateUpdatedToAllTabs(store);
          const state = buildFullStateForTab(store, targetTabId, fallbackProvider);
          return { ok: true, state };
        }

        case 'SET_HUD_MINIMIZED': {
          const payload = message.payload as {
            hudMinimized?: boolean;
            minimized?: boolean;
          };
          const hudMinimized =
            typeof payload?.hudMinimized === 'boolean'
              ? payload.hudMinimized
              : Boolean(payload?.minimized);

          store.settings = {
            ...store.settings,
            hudMinimized,
          };

          await persistSettings(store.settings);
          await broadcastGlobalStateUpdatedToAllTabs(store);
          const state = buildFullStateForTab(store, targetTabId, fallbackProvider);
          return { ok: true, state };
        }

        case 'TRIGGER_SCAN': {
          if (typeof targetTabId !== 'number') {
            return {
              ok: false,
              error: 'No active target tab found for TRIGGER_SCAN',
            };
          }

          const tabEvent = getOrCreateTabEvent(store, targetTabId, 'superboletos');
          const mode: ScanMode | 'ga' =
            message.payload?.mode ?? message.mode ?? 'ga_only';
          const sectionKeys = message.payload?.sectionKeys ?? message.sectionKeys;
          const explicitTargets = message.payload?.targets ?? message.targets;

          const targets = computeScanTargets(
            tabEvent,
            mode,
            sectionKeys,
            explicitTargets
          );

          if (targets.length > 0) {
            const now = Date.now();
            for (const target of targets) {
              const existing = tabEvent.sections[target.key];
              if (existing) {
                tabEvent.sections[target.key] = {
                  ...existing,
                  scanStatus: 'queued',
                  errorMessage: undefined,
                  lastUpdated: now,
                };
              }
            }
            tabEvent.scanProgress = {
              ...tabEvent.scanProgress,
              total: targets.length,
              isScanning: true,
            };
            tabEvent.updatedAt = now;

            await persistEventsByTab(store.eventsByTab);
            await broadcastTabStateUpdated(store, targetTabId, tabEvent.provider);

            const scanCommand: IsolatedToMainMessagePayload = {
              type: 'START_SEAT_SCAN',
              payload: {
                targets,
                context: buildSyncedMainSessionContextForTab(store, targetTabId),
              },
            };
            await sendToSingleTab(targetTabId, scanCommand);
          }

          const state = buildFullStateForTab(store, targetTabId, tabEvent.provider);
          return { ok: true, state };
        }

        case 'ABORT_SCAN': {
          if (typeof targetTabId !== 'number') {
            return {
              ok: false,
              error: 'No active target tab found for ABORT_SCAN',
            };
          }

          const tabEvent = getOrCreateTabEvent(store, targetTabId, fallbackProvider);
          const now = Date.now();
          for (const key of Object.keys(tabEvent.sections)) {
            const sec = tabEvent.sections[key];
            if (sec.scanStatus === 'queued' || sec.scanStatus === 'scanning') {
              tabEvent.sections[key] = {
                ...sec,
                scanStatus: 'idle',
                lastUpdated: now,
              };
            }
          }
          tabEvent.scanProgress = {
            ...tabEvent.scanProgress,
            inFlight: 0,
            isScanning: false,
          };
          tabEvent.updatedAt = now;

          await persistEventsByTab(store.eventsByTab);
          await sendToSingleTab(targetTabId, {
            type: 'ABORT_SEAT_SCAN',
          } satisfies IsolatedToMainMessagePayload);
          await broadcastTabStateUpdated(store, targetTabId, tabEvent.provider);

          const state = buildFullStateForTab(store, targetTabId, tabEvent.provider);
          return { ok: true, state };
        }

        case 'CLEAR_EVENT_STATE': {
          if (typeof targetTabId !== 'number') {
            return {
              ok: false,
              error: 'No active target tab found for CLEAR_EVENT_STATE',
            };
          }

          const existingProvider =
            store.eventsByTab[targetTabId]?.provider ?? fallbackProvider;
          store.eventsByTab[targetTabId] = createEmptyEventState(existingProvider);

          await persistEventsByTab(store.eventsByTab);
          if (existingProvider === 'superboletos') {
            await sendToSingleTab(targetTabId, {
              type: 'ABORT_SEAT_SCAN',
            } satisfies IsolatedToMainMessagePayload);
            await sendSessionContextToSuperboletosTab(store, targetTabId);
          }
          await broadcastTabStateUpdated(store, targetTabId, existingProvider);

          const state = buildFullStateForTab(store, targetTabId, existingProvider);
          return { ok: true, state };
        }

        case 'OPEN_SIDE_PANEL': {
          if (chrome.sidePanel && typeof chrome.sidePanel.open === 'function') {
            const tabId = sender.tab?.id ?? targetTabId;
            const windowId = sender.tab?.windowId;
            try {
              if (typeof tabId === 'number') {
                await chrome.sidePanel.open({ tabId });
              } else if (typeof windowId === 'number') {
                await chrome.sidePanel.open({ windowId });
              }
            } catch (err) {
              console.warn('[SeatGuru SW] Failed to open sidePanel:', err);
            }
          }
          const state = buildFullStateForTab(store, targetTabId, fallbackProvider);
          return { ok: true, state };
        }

        default: {
          const state = buildFullStateForTab(store, targetTabId, fallbackProvider);
          return { ok: true, state };
        }
      }
    })
      .then((response) => {
        sendResponse(response);
      })
      .catch((err: unknown) => {
        const errorMsg = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error: errorMsg });
      });

    return true; // Keep message channel open for async response
  }
);
