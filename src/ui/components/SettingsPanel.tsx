import { useState } from 'preact/hooks';
import type { ProviderId } from '../../core/types';
import {
  DEFAULT_SUPERBOLETOS_SETTINGS,
  sanitizeProviderSettings,
  type ExtensionSettings,
  type ProviderQueueSettings,
} from '../../core/settings';
import { DisclaimerBanner } from './DisclaimerBanner';

export interface SettingsPanelProps {
  settings: ExtensionSettings;
  onUpdateProviderSettings: (
    provider: ProviderId,
    partial: Partial<ProviderQueueSettings>
  ) => void;
  onAcceptDisclaimer: () => void;
}

export function SettingsPanel({
  settings,
  onUpdateProviderSettings,
  onAcceptDisclaimer,
}: SettingsPanelProps) {
  const [activeProviderTab, setActiveProviderTab] =
    useState<ProviderId>('superboletos');

  const sbSettings =
    settings.providers.superboletos || DEFAULT_SUPERBOLETOS_SETTINGS;

  const handleFieldChange = (
    field: keyof ProviderQueueSettings,
    value: number | boolean
  ) => {
    const updated = sanitizeProviderSettings(
      {
        ...sbSettings,
        [field]: value,
      },
      DEFAULT_SUPERBOLETOS_SETTINGS
    );
    onUpdateProviderSettings('superboletos', updated);
  };

  const handleResetSuperboletos = () => {
    onUpdateProviderSettings('superboletos', {
      ...DEFAULT_SUPERBOLETOS_SETTINGS,
    });
  };

  return (
    <div className="vsi-settings-panel">
      {/* Provider Subsection Selector */}
      <div className="vsi-provider-tabs">
        <button
          type="button"
          className={`vsi-btn ${
            activeProviderTab === 'superboletos' ? 'vsi-btn-active' : ''
          }`}
          onClick={() => setActiveProviderTab('superboletos')}
        >
          Superboletos
          <span className="vsi-pill vsi-pill-ready">[ACTIVE]</span>
        </button>
        <button
          type="button"
          className={`vsi-btn ${
            activeProviderTab === 'boletomovil' ? 'vsi-btn-active' : ''
          }`}
          onClick={() => setActiveProviderTab('boletomovil')}
        >
          Boletomovil
          <span className="vsi-pill vsi-pill-ready">[PASSIVE]</span>
        </button>
        <button
          type="button"
          className={`vsi-btn ${
            activeProviderTab === 'funticket' ? 'vsi-btn-active' : ''
          }`}
          onClick={() => setActiveProviderTab('funticket')}
        >
          Funticket
          <span className="vsi-pill vsi-pill-ready">[PASSIVE]</span>
        </button>
        <button
          type="button"
          className={`vsi-btn ${
            activeProviderTab === 'ticketmaster' ? 'vsi-btn-active' : ''
          }`}
          onClick={() => setActiveProviderTab('ticketmaster')}
        >
          Ticketmaster (Coming Soon)
          <span className="vsi-pill vsi-pill-neutral">[PLANNED]</span>
        </button>
      </div>

      {activeProviderTab === 'superboletos' ? (
        <div className="vsi-settings-card">
          <div className="vsi-settings-label-row">
            <div>
              <div className="vsi-brand-title">
                Superboletos Queue & Rate-Limiting Configuration
              </div>
              <p className="vsi-settings-hint">
                Controls active fan-out requests to /SuperBoletosAPI/v1/map/mapSB/seats
              </p>
            </div>
            <button
              type="button"
              className="vsi-btn vsi-btn-sm"
              onClick={handleResetSuperboletos}
            >
              Reset to Sensible Defaults
            </button>
          </div>

          {/* maxConcurrency */}
          <div className="vsi-settings-row">
            <div className="vsi-settings-label-row">
              <label className="vsi-settings-label" htmlFor="vsi-max-concurrency">
                Max Concurrency (In-Flight Requests)
              </label>
              <span className="vsi-settings-value">
                {sbSettings.maxConcurrency} reqs (Default: 3)
              </span>
            </div>
            <p className="vsi-settings-hint">
              Number of simultaneous /seats requests (Range: 1 to 10). Values above 4 increase WAF rate-limit risk.
            </p>
            <div className="vsi-settings-controls">
              <input
                id="vsi-max-concurrency"
                type="range"
                className="vsi-range"
                min={1}
                max={10}
                step={1}
                value={sbSettings.maxConcurrency}
                onInput={(e) =>
                  handleFieldChange(
                    'maxConcurrency',
                    Number((e.target as HTMLInputElement).value)
                  )
                }
              />
              <input
                type="number"
                className="vsi-input vsi-number-input"
                min={1}
                max={10}
                step={1}
                value={sbSettings.maxConcurrency}
                onChange={(e) =>
                  handleFieldChange(
                    'maxConcurrency',
                    Number((e.target as HTMLInputElement).value)
                  )
                }
              />
            </div>
          </div>

          {/* minDelayMs */}
          <div className="vsi-settings-row">
            <div className="vsi-settings-label-row">
              <label className="vsi-settings-label" htmlFor="vsi-min-delay">
                Minimum Base Delay (ms)
              </label>
              <span className="vsi-settings-value">
                {sbSettings.minDelayMs} ms (Default: 150 ms)
              </span>
            </div>
            <p className="vsi-settings-hint">
              Minimum fixed pause before dispatching the next queued section request (Range: 0 to 5000 ms).
            </p>
            <div className="vsi-settings-controls">
              <input
                id="vsi-min-delay"
                type="range"
                className="vsi-range"
                min={0}
                max={5000}
                step={50}
                value={sbSettings.minDelayMs}
                onInput={(e) =>
                  handleFieldChange(
                    'minDelayMs',
                    Number((e.target as HTMLInputElement).value)
                  )
                }
              />
              <input
                type="number"
                className="vsi-input vsi-number-input"
                min={0}
                max={5000}
                step={50}
                value={sbSettings.minDelayMs}
                onChange={(e) =>
                  handleFieldChange(
                    'minDelayMs',
                    Number((e.target as HTMLInputElement).value)
                  )
                }
              />
            </div>
          </div>

          {/* maxJitterMs */}
          <div className="vsi-settings-row">
            <div className="vsi-settings-label-row">
              <label className="vsi-settings-label" htmlFor="vsi-max-jitter">
                Random Jitter Window (ms)
              </label>
              <span className="vsi-settings-value">
                +{sbSettings.maxJitterMs} ms (Default: 400 ms)
              </span>
            </div>
            <p className="vsi-settings-hint">
              Additional random delay [0 .. maxJitterMs] added to each request to avoid robotic request cadence (Range: 0 to 5000 ms).
            </p>
            <div className="vsi-settings-controls">
              <input
                id="vsi-max-jitter"
                type="range"
                className="vsi-range"
                min={0}
                max={5000}
                step={50}
                value={sbSettings.maxJitterMs}
                onInput={(e) =>
                  handleFieldChange(
                    'maxJitterMs',
                    Number((e.target as HTMLInputElement).value)
                  )
                }
              />
              <input
                type="number"
                className="vsi-input vsi-number-input"
                min={0}
                max={5000}
                step={50}
                value={sbSettings.maxJitterMs}
                onChange={(e) =>
                  handleFieldChange(
                    'maxJitterMs',
                    Number((e.target as HTMLInputElement).value)
                  )
                }
              />
            </div>
          </div>

          {/* requestTimeoutMs */}
          <div className="vsi-settings-row">
            <div className="vsi-settings-label-row">
              <label className="vsi-settings-label" htmlFor="vsi-req-timeout">
                Request Timeout (ms)
              </label>
              <span className="vsi-settings-value">
                {sbSettings.requestTimeoutMs} ms (Default: 10000 ms)
              </span>
            </div>
            <p className="vsi-settings-hint">
              Per-request AbortController timeout for slow /seats responses (Range: 2000 to 30000 ms).
            </p>
            <div className="vsi-settings-controls">
              <input
                id="vsi-req-timeout"
                type="range"
                className="vsi-range"
                min={2000}
                max={30000}
                step={500}
                value={sbSettings.requestTimeoutMs}
                onInput={(e) =>
                  handleFieldChange(
                    'requestTimeoutMs',
                    Number((e.target as HTMLInputElement).value)
                  )
                }
              />
              <input
                type="number"
                className="vsi-input vsi-number-input"
                min={2000}
                max={30000}
                step={500}
                value={sbSettings.requestTimeoutMs}
                onChange={(e) =>
                  handleFieldChange(
                    'requestTimeoutMs',
                    Number((e.target as HTMLInputElement).value)
                  )
                }
              />
            </div>
          </div>

          {/* autoScanGA */}
          <div className="vsi-checkbox-row">
            <div>
              <div className="vsi-settings-label">
                Auto-Scan General Admission (GA / Capped) Sections
              </div>
              <p className="vsi-settings-hint">
                Automatically queue sections where lugaresDisponibles &lt;= maximoBoletos or numerada === 0 when /seatStatus loads.
              </p>
            </div>
            <input
              id="vsi-auto-scan-ga"
              type="checkbox"
              checked={sbSettings.autoScanGA}
              onChange={(e) =>
                handleFieldChange(
                  'autoScanGA',
                  (e.target as HTMLInputElement).checked
                )
              }
            />
          </div>
        </div>
      ) : activeProviderTab === 'boletomovil' ? (
        <div className="vsi-settings-card">
          <div className="vsi-settings-label-row">
            <span className="vsi-brand-title">
              Boletomovil Provider Adapter (100% Passive Interception Mode)
            </span>
            <span className="vsi-pill vsi-pill-ready">[BOLETOMOVIL - PASSIVE MODE]</span>
          </div>
          <p className="vsi-settings-hint">
            Boletomovil operates in 100% Passive Interception Mode (GET /v3-ticket-online/venue). All zone and section capacities (availability and total), pricing metadata (price, priceWithoutFee, currency), and General Admission vs. Numbered classifications (numbered === 0) are captured directly from the host page&apos;s single native response with zero extra HTTP requests and zero rate-limit/concurrency risk.
          </p>
        </div>
      ) : activeProviderTab === 'funticket' ? (
        <div className="vsi-settings-card">
          <div className="vsi-settings-label-row">
            <span className="vsi-brand-title">
              Funticket Provider Adapter (100% Passive Interception Mode)
            </span>
            <span className="vsi-pill vsi-pill-ready">[FUNTICKET - PASSIVE MODE]</span>
          </div>
          <p className="vsi-settings-hint">
            Funticket operates in 100% Passive Interception Mode, cross-referencing PlanoSala-*.js (butacas) with JsonButacasOcupadas-*.js (butacasOcupadas) in-memory for numbered sections (numerada: true) while displaying aforo capacity for General Admission (numerada: false) sections with zero extra outbound API requests and zero rate-limit/concurrency risk.
          </p>
        </div>
      ) : (
        <div className="vsi-settings-card">
          <div className="vsi-settings-label-row">
            <span className="vsi-brand-title">
              Ticketmaster Provider Adapter (Coming Soon)
            </span>
            <span className="vsi-pill vsi-pill-neutral">[IN DEVELOPMENT]</span>
          </div>
          <p className="vsi-settings-hint">
            The multi-provider architecture is ready for Ticketmaster integration. Queue concurrency, jitter controls, and section normalization will appear in this subsection once the Ticketmaster adapter is enabled.
          </p>
        </div>
      )}

      {/* Mandatory Full Anti-Ban Disclaimer Box */}
      <DisclaimerBanner
        accepted={settings.disclaimerAccepted}
        onAccept={onAcceptDisclaimer}
        compact={false}
      />
    </div>
  );
}
