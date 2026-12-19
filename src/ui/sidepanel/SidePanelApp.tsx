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

function inferProviderFromUrl(url?: string): ProviderId | null {
  if (!url) {
    return null;
  }
  const lower = url.toLowerCase();
  if (lower.includes('boletomovil.com')) {
    return 'boletomovil';
  }
  if (lower.includes('funticket.mx')) {
    return 'funticket';
  }
  if (lower.includes('superboletos.com')) {
    return 'superboletos';
  }
  return null;
}

function createInitialState(): FullExtensionState {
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
      provider: 'superboletos',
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

export function SidePanelApp() {
  const [state, setState] = useState<FullExtensionState>(createInitialState);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'settings'>('dashboard');
  const activeTabIdRef = useRef<number | null>(null);
  const activeTabProviderRef = useRef<ProviderId | null>(null);

  const applyActiveTabLock = (incoming: FullExtensionState): FullExtensionState => {
    const lockedProvider = activeTabProviderRef.current;
    if (!lockedProvider) {
      return incoming;
    }
    return {
      ...incoming,
      event: {
        ...incoming.event,
        provider: lockedProvider,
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
            setState(applyActiveTabLock(response.state));
          }
        }
      );
    } catch {
      // Ignore if extension context was invalidated
    }
  };

  const syncActiveTabState = () => {
    try {
      if (!chrome.tabs || !chrome.tabs.query) {
        sendRuntimeMessage({ type: 'GET_FULL_STATE' });
        return;
      }

      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (chrome.runtime.lastError) {
          return;
        }
        const tab = tabs?.[0];
        const tabId = typeof tab?.id === 'number' ? tab.id : null;
        activeTabIdRef.current = tabId;
        activeTabProviderRef.current = inferProviderFromUrl(tab?.url);

        sendRuntimeMessage({
          type: 'GET_FULL_STATE',
          tabId,
          payload: { tabId },
        });
      });
    } catch {
      sendRuntimeMessage({ type: 'GET_FULL_STATE' });
    }
  };

  useEffect(() => {
    syncActiveTabState();

    const handleMessage = (message: RuntimeMessage) => {
      if (message && message.type === 'STATE_UPDATED') {
        const incoming = message.state ?? message.payload;
        if (!incoming) {
          return;
        }
        const msgTabId = message.tabId ?? incoming.tabId ?? null;
        if (
          activeTabIdRef.current !== null &&
          typeof msgTabId === 'number' &&
          msgTabId !== activeTabIdRef.current
        ) {
          return;
        }
        setState(applyActiveTabLock(incoming));
      }
    };

    const handleTabActivated = () => {
      syncActiveTabState();
    };

    const handleTabUpdated = (
      tabId: number,
      changeInfo: chrome.tabs.TabChangeInfo
    ) => {
      if (
        tabId === activeTabIdRef.current &&
        (changeInfo.status === 'complete' || changeInfo.url)
      ) {
        syncActiveTabState();
      }
    };

    try {
      chrome.runtime.onMessage.addListener(handleMessage);
      chrome.tabs?.onActivated?.addListener(handleTabActivated);
      chrome.tabs?.onUpdated?.addListener(handleTabUpdated);

      return () => {
        chrome.runtime.onMessage.removeListener(handleMessage);
        chrome.tabs?.onActivated?.removeListener(handleTabActivated);
        chrome.tabs?.onUpdated?.removeListener(handleTabUpdated);
      };
    } catch {
      return undefined;
    }
  }, []);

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
      tabId: activeTabIdRef.current,
      payload: {
        mode,
        sectionKeys,
        targets,
        tabId: activeTabIdRef.current,
      },
    });
  };

  const handleAbortScan = () => {
    sendRuntimeMessage({
      type: 'ABORT_SCAN',
      tabId: activeTabIdRef.current,
      payload: { tabId: activeTabIdRef.current },
    });
  };

  const handleClearEventState = () => {
    sendRuntimeMessage({
      type: 'CLEAR_EVENT_STATE',
      tabId: activeTabIdRef.current,
      payload: { tabId: activeTabIdRef.current },
    });
  };

  const handleRefreshState = () => {
    syncActiveTabState();
  };

  return (
    <div className="vsi-root vsi-sidepanel-wrapper">
      <header className="vsi-topbar">
        <div
          className="vsi-brand"
          style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
        >
          <img
            src="icons/icon32.png"
            alt="Seat Vision"
            width={20}
            height={20}
            style={{ width: '20px', height: '20px', borderRadius: '4px', flexShrink: 0 }}
          />
          <span className="vsi-brand-badge">[SIDE PANEL]</span>
          <h1 className="vsi-brand-title">Seat Vision</h1>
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
            onClick={handleRefreshState}
            title="Sync latest state from Background Service Worker"
          >
            Sync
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
  );
}
