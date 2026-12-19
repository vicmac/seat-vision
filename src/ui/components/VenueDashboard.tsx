import { useMemo, useState } from 'preact/hooks';
import type {
  FullExtensionState,
  ScanMode,
  SectionAvailability,
  SectionScanTarget,
} from '../../core/types';
import { exportSectionsToCsv, exportSectionsToJson } from '../utils/export';
import { DisclaimerBanner } from './DisclaimerBanner';

export interface VenueDashboardProps {
  state: FullExtensionState;
  onAcceptDisclaimer: () => void;
  onTriggerScan: (
    mode: ScanMode,
    sectionKeys?: string[],
    targets?: SectionScanTarget[]
  ) => void;
  onAbortScan: () => void;
  onClearEventState: () => void;
}

export function VenueDashboard({
  state,
  onAcceptDisclaimer,
  onTriggerScan,
  onAbortScan,
  onClearEventState,
}: VenueDashboardProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedZone, setSelectedZone] = useState<string>('ALL');
  const [selectedType, setSelectedType] = useState<'ALL' | 'GA' | 'NUMBERED'>('ALL');

  const { auth, event, settings } = state;

  const allSections = useMemo<SectionAvailability[]>(() => {
    return Object.values(event.sections || {}).sort((a, b) => {
      const zoneCmp = a.nombreZonaPrecio.localeCompare(b.nombreZonaPrecio);
      if (zoneCmp !== 0) return zoneCmp;
      return a.nombreSeccion.localeCompare(b.nombreSeccion);
    });
  }, [event.sections]);

  const uniqueZones = useMemo<string[]>(() => {
    const set = new Set<string>();
    for (const sec of allSections) {
      if (sec.nombreZonaPrecio) {
        set.add(sec.nombreZonaPrecio);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allSections]);

  const filteredSections = useMemo<SectionAvailability[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    return allSections.filter((sec) => {
      if (selectedZone !== 'ALL' && sec.nombreZonaPrecio !== selectedZone) {
        return false;
      }
      if (selectedType === 'GA' && !sec.isLikelyGA) {
        return false;
      }
      if (selectedType === 'NUMBERED' && sec.isLikelyGA) {
        return false;
      }
      if (q) {
        const matchZone = sec.nombreZonaPrecio.toLowerCase().includes(q);
        const matchSec = sec.nombreSeccion.toLowerCase().includes(q);
        const matchId = sec.seccionId.toLowerCase().includes(q);
        return matchZone || matchSec || matchId;
      }
      return true;
    });
  }, [allSections, searchQuery, selectedZone, selectedType]);

  const isBoletomovil = event.provider === 'boletomovil';
  const isFunticket = event.provider === 'funticket';
  const isPassiveProvider = isBoletomovil || isFunticket;

  // Aggregate Venue KPIs across all sections
  const kpis = useMemo(() => {
    let totalFree = 0;
    let totalSold = 0;
    let totalCapacity = 0;
    let scannedCount = 0;
    let gaCount = 0;
    let unScannedGaCount = 0;
    let unverifiedGaCapacity = 0;

    for (const sec of allSections) {
      if (sec.isLikelyGA) {
        gaCount += 1;
      }

      const isFunticketUnverifiedGA =
        isFunticket &&
        sec.isLikelyGA &&
        sec.freeCount === null &&
        sec.soldCount === null;

      if (isFunticketUnverifiedGA) {
        unverifiedGaCapacity += sec.totalCapacity ?? sec.aforo ?? 0;
        continue;
      }

      if (sec.scanStatus === 'done' && sec.freeCount !== null) {
        scannedCount += 1;
        totalFree += sec.freeCount;
        totalSold += sec.soldCount ?? 0;
        totalCapacity +=
          sec.totalCapacity ??
          sec.freeCount + (sec.soldCount ?? 0) + (sec.otherCount ?? 0);
      } else {
        totalFree += sec.lugaresDisponibles;
        if (sec.isLikelyGA) {
          unScannedGaCount += 1;
        }
        if (typeof sec.aforo === 'number' && sec.aforo > 0) {
          totalCapacity += sec.aforo;
        } else {
          totalCapacity += sec.lugaresDisponibles;
        }
      }
    }

    const occupancyPct =
      totalCapacity > 0 && scannedCount > 0
        ? (totalSold / totalCapacity) * 100
        : null;

    return {
      totalFree,
      totalSold,
      totalCapacity,
      occupancyPct,
      scannedCount,
      totalSections: allSections.length,
      gaCount,
      unScannedGaCount,
      unverifiedGaCapacity,
    };
  }, [allSections, isFunticket]);

  const sectionsList = allSections;

  const hasToken = Boolean(auth.token);
  const hasApiKey = Boolean(auth.api_key);
  const hasTransaction = Boolean(event.transaction_id && event.presentation_id);
  const canExecuteSeatsScan = !isPassiveProvider && hasToken && hasApiKey && hasTransaction;

  const progress = event.scanProgress || {
    total: 0,
    completed: 0,
    inFlight: 0,
    isScanning: false,
  };
  const progressPct =
    progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  const handleScanGAMode = () => {
    const gaTargets: SectionScanTarget[] = allSections
      .filter((s) => s.isLikelyGA)
      .map((s) => ({
        key: s.key,
        seccionId: s.seccionId,
        zonaPrecioSeccionId: s.zonaPrecioSeccionId,
        nombreSeccion: s.nombreSeccion,
        nombreZonaPrecio: s.nombreZonaPrecio,
      }));
    onTriggerScan(
      'ga_only',
      gaTargets.map((t) => t.key),
      gaTargets
    );
  };

  const handleScanAllMode = () => {
    const allTargets: SectionScanTarget[] = allSections.map((s) => ({
      key: s.key,
      seccionId: s.seccionId,
      zonaPrecioSeccionId: s.zonaPrecioSeccionId,
      nombreSeccion: s.nombreSeccion,
      nombreZonaPrecio: s.nombreZonaPrecio,
    }));
    onTriggerScan(
      'all',
      allTargets.map((t) => t.key),
      allTargets
    );
  };

  const handleScanSingleRow = (sec: SectionAvailability) => {
    const target: SectionScanTarget = {
      key: sec.key,
      seccionId: sec.seccionId,
      zonaPrecioSeccionId: sec.zonaPrecioSeccionId,
      nombreSeccion: sec.nombreSeccion,
      nombreZonaPrecio: sec.nombreZonaPrecio,
    };
    onTriggerScan('single', [sec.key], [target]);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {/* Anti-Ban Disclaimer Banner (shown if not yet accepted) */}
      <DisclaimerBanner
        accepted={settings.disclaimerAccepted}
        onAccept={onAcceptDisclaimer}
        compact={true}
      />

      {/* Auth & Session Status Pills */}
      <div className="vsi-status-bar">
        <div className="vsi-status-pills">
          {isBoletomovil ? (
            <>
              <span
                className="vsi-pill vsi-pill-ready sb-pill-ready"
                title="Boletomovil runs in 100% passive interception mode with zero extra requests"
              >
                Provider: Boletomovil [BOLETOMOVIL - PASSIVE MODE]
              </span>

              <span
                className={`vsi-pill ${
                  sectionsList.length > 0
                    ? 'vsi-pill-ready sb-pill-ready'
                    : 'vsi-pill-warning'
                }`}
                title={
                  sectionsList.length > 0
                    ? 'Venue zones and sections captured from /v3-ticket-online/venue'
                    : 'Waiting for GET /v3-ticket-online/venue response'
                }
              >
                {`Venue Feed: ${sectionsList.length > 0 ? '[CAPTURED]' : '[WAITING]'}`}
              </span>
            </>
          ) : isFunticket ? (
            <>
              <span
                className="vsi-pill vsi-pill-ready sb-pill-ready"
                title="Funticket runs in 100% passive interception mode via PlanoSala and JsonButacasOcupadas"
              >
                Provider: Funticket [FUNTICKET - PASSIVE MODE]
              </span>

              <span
                className={`vsi-pill ${
                  sectionsList.length > 0
                    ? 'vsi-pill-ready sb-pill-ready'
                    : 'vsi-pill-warning'
                }`}
                title={
                  sectionsList.length > 0
                    ? 'Venue zones and occupied seats captured from PlanoSala and JsonButacasOcupadas'
                    : 'Waiting for PlanoSala-*.js and JsonButacasOcupadas-*.js'
                }
              >
                {`Venue Feed: ${sectionsList.length > 0 ? '[CAPTURED]' : '[WAITING]'}`}
              </span>
            </>
          ) : (
            <>
              <span
                className={`vsi-pill ${
                  hasToken ? 'vsi-pill-ready' : 'vsi-pill-missing'
                }`}
                title={
                  hasToken
                    ? 'Bearer token captured from session'
                    : 'Log in or trigger an authenticated request on Superboletos'
                }
              >
                Token: {hasToken ? '[READY]' : '[MISSING]'}
              </span>

              <span
                className={`vsi-pill ${
                  hasApiKey ? 'vsi-pill-ready' : 'vsi-pill-missing'
                }`}
                title={
                  hasApiKey
                    ? 'Public config API_KEY captured'
                    : 'Waiting for /SuperBoletos/config/public'
                }
              >
                API Key: {hasApiKey ? '[READY]' : '[MISSING]'}
              </span>

              <span
                className={`vsi-pill ${
                  hasTransaction ? 'vsi-pill-ready' : 'vsi-pill-warning'
                }`}
                title={
                  hasTransaction
                    ? `Transaction ID: ${event.transaction_id}`
                    : 'Select ticket count to trigger /create-transaction'
                }
              >
                Transaction ID: {hasTransaction ? '[READY]' : '[MISSING]'}
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          className="vsi-btn vsi-btn-sm"
          onClick={onClearEventState}
          title="Clear current event state and section table"
        >
          Reset Event Data
        </button>
      </div>

      {/* Event Metadata Header */}
      <div className="vsi-event-card">
        <div className="vsi-event-main">
          <h3 className="vsi-event-title">
            {event.presentation_name || 'No Active Event Presentation Captured'}
          </h3>
          <div className="vsi-event-meta">
            <span>Date: {event.date || 'N/A'}</span>
            <span>Event ID: {event.event_id || 'N/A'}</span>
            {!isPassiveProvider && (
              <span>Presentation ID: {event.presentation_id || 'N/A'}</span>
            )}
          </div>
        </div>
        <div>
          <span
            className={`vsi-pill ${
              isPassiveProvider ? 'vsi-pill-ready sb-pill-ready' : 'vsi-pill-neutral'
            }`}
          >
            {isBoletomovil
              ? '[BOLETOMOVIL - PASSIVE MODE]'
              : isFunticket
              ? '[FUNTICKET - PASSIVE MODE]'
              : `Provider: ${event.provider.toUpperCase()}`}
          </span>
        </div>
      </div>

      {/* Venue KPI Cards */}
      <div className="vsi-kpi-grid">
        <div className="vsi-kpi-card">
          <span className="vsi-kpi-label">Total Free Seats</span>
          <span className="vsi-kpi-value vsi-text-green">
            {kpis.totalFree.toLocaleString()}
          </span>
          <span className="vsi-kpi-sub">
            {kpis.unScannedGaCount > 0
              ? `Includes ${kpis.unScannedGaCount} capped GA sec(s)`
              : isFunticket
              ? 'Numbered sections free seats'
              : isBoletomovil
              ? 'Passive availability from /venue'
              : 'Authoritative LIBERADO + Available'}
          </span>
        </div>

        <div className="vsi-kpi-card">
          <span className="vsi-kpi-label">Total Sold Seats</span>
          <span className="vsi-kpi-value vsi-text-red">
            {kpis.scannedCount > 0 ? kpis.totalSold.toLocaleString() : '--'}
          </span>
          <span className="vsi-kpi-sub">
            {isPassiveProvider
              ? `${kpis.scannedCount} / ${kpis.totalSections} sections pre-counted`
              : `${kpis.scannedCount} / ${kpis.totalSections} sections deep-scanned`}
          </span>
        </div>

        <div className="vsi-kpi-card">
          <span className="vsi-kpi-label">Total Capacity</span>
          <span className="vsi-kpi-value vsi-text-blue">
            {kpis.totalSections > 0 ? kpis.totalCapacity.toLocaleString() : '--'}
          </span>
          <span className="vsi-kpi-sub">
            {kpis.unverifiedGaCapacity > 0
              ? `+ ${kpis.unverifiedGaCapacity.toLocaleString()} GA Cap (N/A Sold)`
              : `Across ${kpis.totalSections} venue sections`}
          </span>
        </div>

        <div className="vsi-kpi-card">
          <span className="vsi-kpi-label">Occupancy %</span>
          <span className="vsi-kpi-value vsi-text-amber">
            {kpis.occupancyPct !== null ? `${kpis.occupancyPct.toFixed(1)}%` : '--'}
          </span>
          <span className="vsi-kpi-sub">
            {kpis.unverifiedGaCapacity > 0
              ? `+ ${kpis.unverifiedGaCapacity.toLocaleString()} GA Cap (N/A Sold)`
              : kpis.occupancyPct !== null
              ? isPassiveProvider
                ? 'Sold / Total Capacity'
                : 'VENDIDO / Total Capacity'
              : 'Run seat scan to compute'}
          </span>
        </div>
      </div>

      {/* Scan Action Bar & Export Controls */}
      <div className="vsi-scan-bar">
        <div className="vsi-scan-controls">
          <div className="vsi-scan-buttons">
            {isPassiveProvider ? (
              <span className="vsi-pill vsi-pill-ready sb-pill-ready">
                {`[PASSIVE CAPTURE: ${
                  isFunticket
                    ? 'PLANOSALA + BUTACAS OCUPADAS'
                    : 'ALL SECTIONS PRE-COUNTED'
                }]`}
              </span>
            ) : (
              <>
                <button
                  type="button"
                  className="vsi-btn vsi-btn-primary"
                  disabled={
                    !canExecuteSeatsScan ||
                    allSections.length === 0 ||
                    kpis.gaCount === 0
                  }
                  onClick={handleScanGAMode}
                  title={
                    canExecuteSeatsScan
                      ? 'Deep-scan General Admission / capped sections via /seats'
                      : 'Requires Token, API Key, and Transaction ID'
                  }
                >
                  Scan GA Sections ({kpis.gaCount})
                </button>

                <button
                  type="button"
                  className="vsi-btn vsi-btn-accent"
                  disabled={!canExecuteSeatsScan || allSections.length === 0}
                  onClick={handleScanAllMode}
                  title={
                    canExecuteSeatsScan
                      ? 'Deep-scan all sections via throttled /seats queue'
                      : 'Requires Token, API Key, and Transaction ID'
                  }
                >
                  Scan All Sections ({allSections.length})
                </button>

                <button
                  type="button"
                  className="vsi-btn vsi-btn-danger"
                  disabled={!progress.isScanning && progress.inFlight === 0}
                  onClick={onAbortScan}
                >
                  Abort Scan
                </button>
              </>
            )}
          </div>

          <div className="vsi-export-buttons">
            <button
              type="button"
              className="vsi-btn vsi-btn-sm"
              disabled={allSections.length === 0}
              onClick={() => exportSectionsToCsv(event, filteredSections)}
            >
              Export CSV
            </button>
            <button
              type="button"
              className="vsi-btn vsi-btn-sm"
              disabled={allSections.length === 0}
              onClick={() => exportSectionsToJson(event, filteredSections)}
            >
              Export JSON
            </button>
            <button
              type="button"
              className="vsi-btn vsi-btn-sm"
              onClick={onClearEventState}
            >
              Clear State
            </button>
          </div>
        </div>

        {!isPassiveProvider && (progress.isScanning || progress.total > 0) && (
          <div className="vsi-progress-wrapper">
            <div className="vsi-progress-info">
              <span>
                Queue Status: {progress.isScanning ? '[SCANNING]' : '[IDLE]'} | In Flight:{' '}
                {progress.inFlight}
              </span>
              <span>
                {progress.completed} / {progress.total} ({progressPct}%)
              </span>
            </div>
            <div className="vsi-progress-track">
              <div
                className="vsi-progress-fill"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Search & Zone Filter Bar */}
      <div className="vsi-filter-bar">
        <input
          type="text"
          className="vsi-input vsi-input-search"
          placeholder="Search by zone, section name, or ID..."
          value={searchQuery}
          onInput={(e) => setSearchQuery((e.target as HTMLInputElement).value)}
        />

        <select
          className="vsi-select"
          value={selectedZone}
          onChange={(e) => setSelectedZone((e.target as HTMLSelectElement).value)}
        >
          <option value="ALL">All Price Zones ({uniqueZones.length})</option>
          {uniqueZones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </select>

        <select
          className="vsi-select"
          value={selectedType}
          onChange={(e) =>
            setSelectedType(
              (e.target as HTMLSelectElement).value as 'ALL' | 'GA' | 'NUMBERED'
            )
          }
        >
          <option value="ALL">All Types</option>
          <option value="GA">GA / Capped Only</option>
          <option value="NUMBERED">Numbered Only</option>
        </select>
      </div>

      {/* Section Table */}
      <div className="vsi-table-container">
        {filteredSections.length === 0 ? (
          <div className="vsi-empty-state">
            {allSections.length === 0
              ? 'Waiting for venue data. On Superboletos, choose a ticket quantity and enter the seat map to trigger /seatStatus. On Boletomovil, navigate to https://boletomovil.com/evento/{id}/recinto where /v3-ticket-online/venue is passively intercepted. On Funticket, navigate to https://{artist}.funticket.mx/onsale/es/comprarEvento?idEvento=... where PlanoSala-*.js and JsonButacasOcupadas-*.js are passively intercepted.'
              : 'No sections match your current search or filter criteria.'}
          </div>
        ) : (
          <div className="vsi-table-scroll">
            <table className="vsi-table">
              <thead>
                <tr>
                  <th>Zone (nombreZonaPrecio)</th>
                  <th>Section (nombreSeccion)</th>
                  <th>Type</th>
                  <th>Price</th>
                  <th>Initial (lugaresDisponibles)</th>
                  <th>Free Seats (LIBERADO)</th>
                  <th>Sold Seats (VENDIDO)</th>
                  <th>% Sold</th>
                  <th>Status / Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredSections.map((sec) => {
                  const isFunticketGA =
                    isFunticket &&
                    sec.isLikelyGA &&
                    sec.freeCount === null &&
                    sec.soldCount === null;
                  const isDone =
                    sec.scanStatus === 'done' && sec.freeCount !== null;
                  const isCappedUnscanned =
                    !isFunticketGA &&
                    sec.isLikelyGA &&
                    sec.scanStatus !== 'done';
                  const soldCount = isDone ? sec.soldCount ?? 0 : null;
                  const capacity = isDone
                    ? sec.totalCapacity ??
                      (sec.freeCount ?? 0) +
                        (sec.soldCount ?? 0) +
                        (sec.otherCount ?? 0)
                    : sec.totalCapacity ?? sec.aforo ?? null;

                  const soldPct =
                    isDone && capacity && capacity > 0 && soldCount !== null
                      ? Math.min(100, (soldCount / capacity) * 100)
                      : null;

                  const barColor =
                    soldPct === null
                      ? '#475569'
                      : soldPct >= 85
                      ? '#ef4444'
                      : soldPct >= 50
                      ? '#f59e0b'
                      : '#22c55e';

                  const hasPrice =
                    sec.price !== null &&
                    sec.price !== undefined &&
                    Number.isFinite(sec.price);
                  const hasBasePrice =
                    sec.priceWithoutFee !== null &&
                    sec.priceWithoutFee !== undefined &&
                    Number.isFinite(sec.priceWithoutFee);
                  const currencyCode = sec.currency || 'MXN';

                  return (
                    <tr key={sec.key}>
                      <td>
                        <div
                          className="vsi-zone-name"
                          style={{ fontWeight: 600, color: '#f8fafc' }}
                        >
                          {sec.nombreZonaPrecio}
                        </div>
                        <div
                          className="vsi-mono vsi-sub-id"
                          style={{ fontSize: '9px', color: '#cbd5e1' }}
                        >
                          RegionID: {sec.zonaPrecioSeccionId}
                        </div>
                      </td>

                      <td>
                        <div
                          className="vsi-section-name"
                          style={{ fontWeight: 600, color: '#f8fafc' }}
                        >
                          {sec.nombreSeccion}
                        </div>
                        <div
                          className="vsi-mono vsi-sub-id"
                          style={{ fontSize: '9px', color: '#cbd5e1' }}
                        >
                          SecID: {sec.seccionId}
                        </div>
                      </td>

                      <td>
                        {sec.isLikelyGA ? (
                          <span className="vsi-badge vsi-badge-ga">[GA]</span>
                        ) : (
                          <span className="vsi-badge vsi-badge-numbered">
                            [NUMBERED]
                          </span>
                        )}
                      </td>

                      <td className="vsi-mono" style={{ color: '#f8fafc' }}>
                        {hasPrice ? (
                          <div>
                            <div
                              className="vsi-price-value"
                              style={{ fontWeight: 600, color: '#f8fafc' }}
                            >
                              {`$${Number(sec.price).toLocaleString()} ${currencyCode}`}
                            </div>
                            {hasBasePrice && (
                              <div
                                style={{
                                  fontSize: '9px',
                                  color: '#cbd5e1',
                                }}
                              >
                                {`Base: $${Number(sec.priceWithoutFee).toLocaleString()}`}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ color: '#94a3b8' }}>--</span>
                        )}
                      </td>

                      <td className="vsi-mono" style={{ color: '#f8fafc' }}>
                        {isFunticketGA ? (
                          <span style={{ color: '#f8fafc', fontWeight: 600 }}>
                            {`Cap: ${(sec.totalCapacity ?? sec.aforo ?? 0).toLocaleString()}`}
                          </span>
                        ) : (
                          <>
                            <span style={{ color: '#f8fafc', fontWeight: 600 }}>
                              {sec.lugaresDisponibles.toLocaleString()}
                            </span>
                            {!isPassiveProvider && (
                              <span
                                style={{
                                  fontSize: '9px',
                                  color: '#cbd5e1',
                                  marginLeft: '4px',
                                }}
                              >
                                (max: {sec.maximoBoletos})
                              </span>
                            )}
                          </>
                        )}
                      </td>

                      <td className="vsi-mono" style={{ color: '#f8fafc' }}>
                        {isFunticketGA ? (
                          <span className="vsi-text-amber" style={{ color: '#94a3b8' }}>
                            N/A (GA)
                          </span>
                        ) : isDone && sec.freeCount !== null ? (
                          <span
                            className="vsi-text-green"
                            style={{ fontWeight: 700 }}
                          >
                            {sec.freeCount.toLocaleString()}
                          </span>
                        ) : isCappedUnscanned ? (
                          <span
                            className="vsi-text-amber"
                            title="Superboletos caps GA availability at maximoBoletos in /seatStatus. Run /seats scan for true count."
                          >
                            {`<= ${sec.lugaresDisponibles} (Capped - Scan Required)`}
                          </span>
                        ) : (
                          <span style={{ color: '#f8fafc' }}>
                            {sec.lugaresDisponibles.toLocaleString()}
                          </span>
                        )}
                      </td>

                      <td className="vsi-mono" style={{ color: '#f8fafc' }}>
                        {isFunticketGA ? (
                          <span style={{ color: '#94a3b8' }}>N/A (GA)</span>
                        ) : isDone && soldCount !== null ? (
                          <span className="vsi-text-red" style={{ fontWeight: 700 }}>
                            {soldCount.toLocaleString()}
                          </span>
                        ) : (
                          <span style={{ color: '#94a3b8' }}>--</span>
                        )}
                      </td>

                      <td className="vsi-occ-cell" style={{ color: '#f8fafc' }}>
                        {isFunticketGA ? (
                          <span
                            className="vsi-mono"
                            style={{
                              fontSize: '10px',
                              color: '#94a3b8',
                            }}
                          >
                            N/A (GA)
                          </span>
                        ) : soldPct !== null ? (
                          <div>
                            <div
                              className="vsi-mono"
                              style={{
                                fontSize: '10px',
                                display: 'flex',
                                justifyContent: 'space-between',
                                color: '#f8fafc',
                              }}
                            >
                              <span style={{ color: '#f8fafc', fontWeight: 600 }}>
                                {soldPct.toFixed(1)}%
                              </span>
                              {capacity !== null && (
                                <span style={{ color: '#cbd5e1' }}>
                                  /{capacity}
                                </span>
                              )}
                            </div>
                            <div className="vsi-occ-bar-track">
                              <div
                                className="vsi-occ-bar-fill"
                                style={{
                                  width: `${soldPct}%`,
                                  background: barColor,
                                }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span
                            className="vsi-mono"
                            style={{
                              fontSize: '10px',
                              color: '#cbd5e1',
                            }}
                          >
                            Unscanned
                          </span>
                        )}
                      </td>

                      <td>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          {isPassiveProvider ? (
                            <span className="vsi-pill vsi-pill-ready sb-pill-ready">
                              [PASSIVE]
                            </span>
                          ) : (
                            <>
                              <span
                                className={`vsi-pill ${
                                  sec.scanStatus === 'done'
                                    ? 'vsi-pill-ready'
                                    : sec.scanStatus === 'error'
                                    ? 'vsi-pill-missing'
                                    : sec.scanStatus === 'scanning' ||
                                      sec.scanStatus === 'queued'
                                    ? 'vsi-pill-warning'
                                    : 'vsi-pill-neutral'
                                }`}
                                title={sec.errorMessage || ''}
                              >
                                [{sec.scanStatus.toUpperCase()}]
                              </span>

                              <button
                                type="button"
                                className="vsi-btn vsi-btn-sm"
                                disabled={
                                  !canExecuteSeatsScan ||
                                  sec.scanStatus === 'scanning' ||
                                  sec.scanStatus === 'queued'
                                }
                                onClick={() => handleScanSingleRow(sec)}
                              >
                                Scan
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
