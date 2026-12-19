import { useEffect, useRef, useState } from 'preact/hooks';
import type {
  FullExtensionState,
  ProviderId,
  RuntimeMessage,
  RuntimeMessageResponse,
  ScanMode,
  SectionScanTarget,
} from '../../core/types';
import {
  DEFAULT_EXTENSION_SETTINGS,
  DEFAULT_FUNTICKET_SETTINGS,
  type ProviderQueueSettings,
} from '../../core/settings';
import { VenueDashboard } from '../components/VenueDashboard';
import { SettingsPanel } from '../components/SettingsPanel';

function detectHostProvider(): ProviderId {
  const host = (window.location.hostname || '').toLowerCase();
  if (host.includes('boletomovil.com')) {
    return 'boletomovil';
  }
  if (host.includes('funticket.mx')) {
    return 'funticket';
  }
  return 'superboletos';
}

function createInitialState(initialProvider: ProviderId = detectHostProvider()): FullExtensionState {
  return {
    auth: {
      token: null,
      user_id: null,
      region_id: null,
      api_user: null,
      api_key: null,
      updatedAt: 0,
    },
    event: {
      provider: initialProvider,
      event_id: null,
      presentation_id: null,
      transaction_id: null,
      browser_id: null,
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
      updatedAt: 0,
    },
    settings: {
      ...DEFAULT_EXTENSION_SETTINGS,
      providers: {
        superboletos: { ...DEFAULT_EXTENSION_SETTINGS.providers.superboletos },
        boletomovil: { ...DEFAULT_EXTENSION_SETTINGS.providers.boletomovil },
        funticket: { ...DEFAULT_FUNTICKET_SETTINGS },
        ticketmaster: { ...DEFAULT_EXTENSION_SETTINGS.providers.ticketmaster },
      },
    },
  };
}

export function HudApp() {
  const [state, setState] = useState<FullExtensionState>(() =>
    createInitialState(detectHostProvider())
  );
  const [activeTab, setActiveTab] = useState<'dashboard' | 'settings'>('dashboard');
  const myTabIdRef = useRef<number | null>(null);

  const applyHostLock = (incoming: FullExtensionState): FullExtensionState => {
    const hostProvider = detectHostProvider();
    if (typeof incoming.tabId === 'number') {
      myTabIdRef.current = incoming.tabId;
    }
    if (incoming.event.provider !== hostProvider) {
      return {
        ...incoming,
        event: createInitialState(hostProvider).event,
      };
    }
    return {
      ...incoming,
      event: {
        ...incoming.event,
        provider: hostProvider,
      },
    };
  };

  const sendRuntimeMessage = (message: RuntimeMessage) => {
    try {
      chrome.runtime.sendMessage(
        message,
        (response?: RuntimeMessageResponse<FullExtensionState>) => {
          if (chrome.runtime.lastError) {
            return;
          }
          if (response?.ok && response.state) {
            setState(applyHostLock(response.state));
          }
        }
      );
    } catch {
      // Ignore if extension context was invalidated on reload
    }
  };

  useEffect(() => {
    sendRuntimeMessage({ type: 'GET_FULL_STATE' });

    const handleMessage = (message: RuntimeMessage) => {
      if (message && message.type === 'STATE_UPDATED') {
        const incoming = message.state ?? message.payload;
        if (!incoming) {
          return;
        }
        const msgTabId = message.tabId ?? incoming.tabId ?? null;
        if (
          myTabIdRef.current !== null &&
          typeof msgTabId === 'number' &&
          msgTabId !== myTabIdRef.current
        ) {
          return;
        }
        const hostProvider = detectHostProvider();
        if (
          incoming.event.provider !== hostProvider &&
          (incoming.event.event_id !== null ||
            Object.keys(incoming.event.sections || {}).length > 0)
        ) {
          return;
        }
        setState(applyHostLock(incoming));
      }
    };

    try {
      chrome.runtime.onMessage.addListener(handleMessage);
      return () => {
        chrome.runtime.onMessage.removeListener(handleMessage);
      };
    } catch {
      return undefined;
    }
  }, []);

  const handleToggleMinimized = (minimized: boolean) => {
    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        hudMinimized: minimized,
      },
    }));
    sendRuntimeMessage({
      type: 'SET_HUD_MINIMIZED',
      payload: { hudMinimized: minimized },
    });
  };

  const handleAcceptDisclaimer = () => {
    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        disclaimerAccepted: true,
      },
    }));
    sendRuntimeMessage({
      type: 'ACCEPT_DISCLAIMER',
      payload: { accepted: true },
    });
  };

  const handleUpdateProviderSettings = (
    provider: ProviderId,
    partial: Partial<ProviderQueueSettings>
  ) => {
    sendRuntimeMessage({
      type: 'UPDATE_PROVIDER_SETTINGS',
      payload: { provider, settings: partial },
    });
  };

  const handleTriggerScan = (
    mode: ScanMode,
    sectionKeys?: string[],
    targets?: SectionScanTarget[]
  ) => {
    sendRuntimeMessage({
      type: 'TRIGGER_SCAN',
      tabId: myTabIdRef.current,
      payload: { mode, sectionKeys, targets, tabId: myTabIdRef.current },
    });
  };

  const handleAbortScan = () => {
    sendRuntimeMessage({
      type: 'ABORT_SCAN',
      tabId: myTabIdRef.current,
      payload: { tabId: myTabIdRef.current },
    });
  };

  const handleClearEventState = () => {
    sendRuntimeMessage({
      type: 'CLEAR_EVENT_STATE',
      tabId: myTabIdRef.current,
      payload: { tabId: myTabIdRef.current },
    });
  };

  const handleOpenSidePanel = () => {
    sendRuntimeMessage({
      type: 'OPEN_SIDE_PANEL',
      tabId: myTabIdRef.current,
    });
  };

  const sectionCount = Object.keys(state.event.sections || {}).length;
  const isScanning = state.event.scanProgress?.isScanning;
  const hudIconUrl =
    typeof chrome !== 'undefined' &&
      chrome.runtime &&
      typeof chrome.runtime.getURL === 'function'
      ? chrome.runtime.getURL('icons/icon32.png')
      : '';

  if (state.settings.hudMinimized) {
    return (
      <div className="vsi-hud-wrapper">
        <button
          type="button"
          className="vsi-hud-minimized"
          style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
          onClick={() => handleToggleMinimized(false)}
          title="Expand Seat Vision HUD"
        >
          {hudIconUrl && (
            <img
              src={hudIconUrl}
              alt="Seat Vision"
              width={18}
              height={18}
              style={{ width: '18px', height: '18px', borderRadius: '4px', flexShrink: 0 }}
            />
          )}
          <span className="vsi-brand-badge">[SEAT INTEL]</span>
          <span style={{ fontWeight: 600 }}>
            {sectionCount > 0 ? `${sectionCount} Sections` : 'Waiting for Event'}
          </span>
          {isScanning && (
            <span className="vsi-pill vsi-pill-warning">
              [SCAN {state.event.scanProgress.completed}/
              {state.event.scanProgress.total}]
            </span>
          )}
          <span className="vsi-pill vsi-pill-neutral">[EXPAND]</span>
        </button>
      </div>
    );
  }

  return (
    <div className="vsi-hud-wrapper">
      <div className="vsi-hud-panel">
        <header className="vsi-topbar">
          <div
            className="vsi-brand"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
          >
            {hudIconUrl && (
              <img
                src={hudIconUrl}
                alt="Seat Vision"
                width={18}
                height={18}
                style={{ width: '18px', height: '18px', borderRadius: '4px', flexShrink: 0 }}
              />
            )}
            <span className="vsi-brand-badge">[VSI HUD]</span>
            <h2 className="vsi-brand-title">Seat Vision</h2>
          </div>

          <div className="vsi-topbar-actions">
            <button
              type="button"
              className={`vsi-btn vsi-btn-sm ${activeTab === 'dashboard' ? 'vsi-btn-active' : ''
                }`}
              onClick={() => setActiveTab('dashboard')}
            >
              Dashboard
            </button>

            <button
              type="button"
              className={`vsi-btn vsi-btn-sm ${activeTab === 'settings' ? 'vsi-btn-active' : ''
                }`}
              onClick={() => setActiveTab('settings')}
            >
              Settings
            </button>

            <button
              type="button"
              className="vsi-btn vsi-btn-sm"
              onClick={handleOpenSidePanel}
              title="Open in Chrome Side Panel"
            >
              Side Panel
            </button>

            <button
              type="button"
              className="vsi-btn vsi-btn-sm"
              onClick={() => handleToggleMinimized(true)}
              title="Minimize floating HUD"
            >
              Minimize
            </button>
          </div>
        </header>

        <main className="vsi-content">
          {activeTab === 'dashboard' ? (
            <VenueDashboard
              state={state}
              onAcceptDisclaimer={handleAcceptDisclaimer}
              onTriggerScan={handleTriggerScan}
              onAbortScan={handleAbortScan}
              onClearEventState={handleClearEventState}
            />
          ) : (
            <SettingsPanel
              settings={state.settings}
              onUpdateProviderSettings={handleUpdateProviderSettings}
              onAcceptDisclaimer={handleAcceptDisclaimer}
            />
          )}
        </main>
      </div>
    </div>
  );
}
