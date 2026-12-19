/**
 * Scoped CSS styles injected into both the isolated Shadow DOM HUD and Chrome Side Panel.
 * Zero external stylesheet dependencies; high-contrast dark data dashboard theme.
 */

export const UI_THEME_CSS = `
:host, #sb-seat-guru-shadow-host, .vsi-root, .sb-root {
  --vsi-bg-primary: #0b0f17;
  --vsi-bg-secondary: #111827;
  --vsi-bg-tertiary: #1e293b;
  --vsi-bg-elevated: #26334d;
  --vsi-border: #334155;
  --vsi-border-subtle: #1e293b;
  --vsi-text-primary: #f8fafc;
  --vsi-text-secondary: #cbd5e1;
  --vsi-text-muted: #94a3b8;
  --vsi-accent-blue: #38bdf8;
  --vsi-accent-blue-hover: #0ea5e9;
  --vsi-accent-green: #22c55e;
  --vsi-accent-amber: #f59e0b;
  --vsi-accent-red: #ef4444;
  --vsi-accent-purple: #a855f7;
  --vsi-font-sans: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
  --vsi-font-mono: 'JetBrains Mono', 'Fira Code', Consolas, Monaco, monospace;

  font-family: var(--vsi-font-sans);
  font-size: 12px;
  line-height: 1.45;
  color: #f8fafc !important;
  color-scheme: dark !important;
  box-sizing: border-box;
  -webkit-font-smoothing: antialiased;
}

*, *::before, *::after {
  box-sizing: border-box;
}

/* HUD Floating Container */
.vsi-hud-wrapper {
  position: fixed;
  bottom: 16px;
  right: 16px;
  z-index: 2147483646;
  max-height: calc(100vh - 32px);
  display: flex;
  flex-direction: column;
  font-family: var(--vsi-font-sans);
  color: #f8fafc !important;
}

.vsi-hud-panel {
  width: 660px;
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 32px);
  background: var(--vsi-bg-primary);
  border: 1px solid var(--vsi-border);
  border-radius: 10px;
  box-shadow: 0 20px 45px rgba(0, 0, 0, 0.75), 0 0 0 1px rgba(56, 189, 248, 0.15);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: #f8fafc;
}

.vsi-hud-minimized {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  background: var(--vsi-bg-secondary);
  border: 1px solid var(--vsi-accent-blue);
  border-radius: 999px;
  padding: 8px 14px;
  color: var(--vsi-text-primary);
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.65);
  cursor: pointer;
  user-select: none;
  transition: transform 0.15s ease, background 0.15s ease;
}

.vsi-hud-minimized:hover {
  background: var(--vsi-bg-tertiary);
  transform: translateY(-1px);
}

/* Side Panel Container */
.vsi-sidepanel-wrapper {
  min-height: 100vh;
  width: 100%;
  background: var(--vsi-bg-primary);
  color: var(--vsi-text-primary);
  display: flex;
  flex-direction: column;
}

/* Top Bar */
.vsi-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: var(--vsi-bg-secondary);
  border-bottom: 1px solid var(--vsi-border);
  gap: 8px;
  flex-shrink: 0;
}

.vsi-brand {
  display: flex;
  align-items: center;
  gap: 8px;
}

.vsi-brand-title {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--vsi-text-primary);
  margin: 0;
}

.vsi-brand-badge {
  font-family: var(--vsi-font-mono);
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(56, 189, 248, 0.15);
  color: var(--vsi-accent-blue);
  border: 1px solid rgba(56, 189, 248, 0.35);
}

.vsi-topbar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* Content Scroll Area */
.vsi-content {
  padding: 12px 14px;
  overflow-y: auto;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Buttons */
.vsi-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-family: var(--vsi-font-sans);
  font-size: 11px;
  font-weight: 600;
  padding: 6px 11px;
  border-radius: 6px;
  border: 1px solid var(--vsi-border);
  background: var(--vsi-bg-tertiary);
  color: var(--vsi-text-primary);
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
  white-space: nowrap;
}

.vsi-btn:hover:not(:disabled) {
  background: var(--vsi-bg-elevated);
  border-color: var(--vsi-text-muted);
}

.vsi-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.vsi-btn-primary {
  background: #0284c7;
  border-color: #38bdf8;
  color: #ffffff;
}

.vsi-btn-primary:hover:not(:disabled) {
  background: #0369a1;
  border-color: #7dd3fc;
}

.vsi-btn-accent {
  background: rgba(168, 85, 247, 0.2);
  border-color: rgba(168, 85, 247, 0.55);
  color: #e9d5ff;
}

.vsi-btn-accent:hover:not(:disabled) {
  background: rgba(168, 85, 247, 0.35);
}

.vsi-btn-danger {
  background: rgba(239, 68, 68, 0.18);
  border-color: rgba(239, 68, 68, 0.55);
  color: #fca5a5;
}

.vsi-btn-danger:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.3);
}

.vsi-btn-warning {
  background: #d97706;
  border-color: #fbbf24;
  color: #ffffff;
}

.vsi-btn-warning:hover:not(:disabled) {
  background: #b45309;
}

.vsi-btn-sm {
  padding: 3px 8px;
  font-size: 10px;
  border-radius: 4px;
}

.vsi-btn-active {
  background: rgba(56, 189, 248, 0.2);
  border-color: var(--vsi-accent-blue);
  color: var(--vsi-accent-blue);
}

/* Disclaimer Banner */
.vsi-disclaimer-banner {
  background: rgba(245, 158, 11, 0.12);
  border: 1px solid rgba(245, 158, 11, 0.55);
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vsi-disclaimer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.vsi-disclaimer-title {
  font-size: 12px;
  font-weight: 700;
  color: #fcd34d;
  margin: 0;
  display: flex;
  align-items: center;
  gap: 6px;
}

.vsi-disclaimer-text {
  font-size: 11px;
  color: #fde68a;
  margin: 0;
  line-height: 1.45;
}

.vsi-disclaimer-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

/* Status Pills & Session Bar */
.vsi-status-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  background: var(--vsi-bg-secondary);
  border: 1px solid var(--vsi-border);
  border-radius: 8px;
}

.vsi-status-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.vsi-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  font-family: var(--vsi-font-mono);
  border: 1px solid transparent;
}

.vsi-pill-ready {
  background: rgba(34, 197, 94, 0.14);
  color: #86efac;
  border-color: rgba(34, 197, 94, 0.4);
}

.vsi-pill-missing {
  background: rgba(239, 68, 68, 0.14);
  color: #fca5a5;
  border-color: rgba(239, 68, 68, 0.4);
}

.vsi-pill-warning {
  background: rgba(245, 158, 11, 0.14);
  color: #fcd34d;
  border-color: rgba(245, 158, 11, 0.4);
}

.vsi-pill-neutral {
  background: rgba(148, 163, 184, 0.14);
  color: var(--vsi-text-secondary);
  border-color: rgba(148, 163, 184, 0.3);
}

/* Event Metadata Header */
.vsi-event-card {
  background: var(--vsi-bg-secondary);
  border: 1px solid var(--vsi-border);
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: #f8fafc;
}

.vsi-event-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: #f8fafc;
}

.vsi-event-title {
  font-size: 13px;
  font-weight: 700;
  color: #f8fafc;
  margin: 0;
}

.vsi-event-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 11px;
  color: #cbd5e1;
  font-family: var(--vsi-font-mono);
}

/* KPI Grid */
.vsi-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

@media (max-width: 520px) {
  .vsi-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.vsi-kpi-card, .sb-kpi-card {
  background: var(--vsi-bg-secondary);
  border: 1px solid var(--vsi-border);
  border-radius: 8px;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  color: #f8fafc;
}

.vsi-kpi-label, .sb-kpi-label {
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #cbd5e1;
}

.vsi-kpi-value, .sb-kpi-value {
  font-family: var(--vsi-font-mono);
  font-size: 16px;
  font-weight: 700;
  color: #f8fafc;
}

.vsi-kpi-sub, .sb-kpi-sub {
  font-size: 10px;
  color: #cbd5e1;
}

.vsi-text-green {
  color: #4ade80 !important;
}

.vsi-text-red {
  color: #f87171 !important;
}

.vsi-text-amber {
  color: #fbbf24 !important;
}

.vsi-text-blue {
  color: #38bdf8 !important;
}

/* Scan Action Bar & Progress */
.vsi-scan-bar {
  background: var(--vsi-bg-secondary);
  border: 1px solid var(--vsi-border);
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vsi-scan-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.vsi-scan-buttons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.vsi-export-buttons {
  display: flex;
  align-items: center;
  gap: 6px;
}

.vsi-progress-wrapper {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.vsi-progress-info {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  font-family: var(--vsi-font-mono);
  color: var(--vsi-text-secondary);
}

.vsi-progress-track {
  width: 100%;
  height: 6px;
  background: var(--vsi-bg-tertiary);
  border-radius: 999px;
  overflow: hidden;
}

.vsi-progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #0284c7, #38bdf8);
  transition: width 0.2s ease;
}

/* Filter Bar */
.vsi-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.vsi-input,
.vsi-select {
  background: var(--vsi-bg-secondary);
  border: 1px solid var(--vsi-border);
  border-radius: 6px;
  padding: 6px 10px;
  font-size: 11px;
  color: var(--vsi-text-primary);
  font-family: var(--vsi-font-sans);
  outline: none;
}

.vsi-input:focus,
.vsi-select:focus {
  border-color: var(--vsi-accent-blue);
}

.vsi-input-search {
  flex: 1;
  min-width: 160px;
}

/* Section Table */
.vsi-table-container {
  background: var(--vsi-bg-secondary);
  border: 1px solid var(--vsi-border);
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.vsi-table-scroll {
  overflow-x: auto;
  max-height: 340px;
  overflow-y: auto;
}

.vsi-table, .sb-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
  text-align: left;
  color: #f8fafc;
}

.vsi-table thead, .vsi-table tbody, .vsi-table tr,
.sb-table thead, .sb-table tbody, .sb-table tr {
  color: #f8fafc;
}

.vsi-table th, .sb-table th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--vsi-bg-tertiary);
  color: #e2e8f0;
  font-weight: 700;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 8px 9px;
  border-bottom: 1px solid var(--vsi-border);
  white-space: nowrap;
}

.vsi-table td, .sb-table td {
  padding: 7px 9px;
  border-bottom: 1px solid var(--vsi-border-subtle);
  vertical-align: middle;
  color: #f8fafc;
}

.vsi-zone-name, .sb-zone-name,
.vsi-section-name, .sb-section-name,
.vsi-price-value, .sb-price-value {
  font-weight: 600;
  color: #f8fafc;
}

.vsi-sub-id {
  font-family: var(--vsi-font-mono);
  font-size: 9px;
  color: #cbd5e1;
}

.vsi-table tr:hover td {
  background: rgba(56, 189, 248, 0.04);
}

.vsi-mono {
  font-family: var(--vsi-font-mono);
}

.vsi-badge {
  display: inline-block;
  font-family: var(--vsi-font-mono);
  font-size: 9px;
  font-weight: 700;
  padding: 2px 5px;
  border-radius: 4px;
  white-space: nowrap;
}

.vsi-badge-ga {
  background: rgba(245, 158, 11, 0.16);
  color: #fcd34d;
  border: 1px solid rgba(245, 158, 11, 0.4);
}

.vsi-badge-numbered {
  background: rgba(56, 189, 248, 0.14);
  color: #7dd3fc;
  border: 1px solid rgba(56, 189, 248, 0.35);
}

.vsi-occ-cell {
  min-width: 95px;
}

.vsi-occ-bar-track {
  width: 100%;
  height: 5px;
  background: var(--vsi-bg-tertiary);
  border-radius: 999px;
  overflow: hidden;
  margin-top: 3px;
}

.vsi-occ-bar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.2s ease;
}

.vsi-empty-state {
  padding: 24px 16px;
  text-align: center;
  color: var(--vsi-text-muted);
  font-size: 12px;
}

/* Settings Panel */
.vsi-settings-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.vsi-provider-tabs {
  display: flex;
  gap: 6px;
  border-bottom: 1px solid var(--vsi-border);
  padding-bottom: 8px;
}

.vsi-settings-card {
  background: var(--vsi-bg-secondary);
  border: 1px solid var(--vsi-border);
  border-radius: 8px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.vsi-settings-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.vsi-settings-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.vsi-settings-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--vsi-text-primary);
}

.vsi-settings-value {
  font-family: var(--vsi-font-mono);
  font-size: 11px;
  color: var(--vsi-accent-blue);
  font-weight: 700;
}

.vsi-settings-hint {
  font-size: 10px;
  color: var(--vsi-text-muted);
  margin: 0;
}

.vsi-settings-controls {
  display: flex;
  align-items: center;
  gap: 10px;
}

.vsi-range {
  flex: 1;
  accent-color: var(--vsi-accent-blue);
  cursor: pointer;
}

.vsi-number-input {
  width: 78px;
  text-align: right;
  font-family: var(--vsi-font-mono);
}

.vsi-checkbox-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 4px;
}
`;
