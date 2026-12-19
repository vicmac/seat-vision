/**
 * Per-provider Concurrency & Rate-Limiting Settings, Defaults, Sanitizers,
 * and Mandatory Anti-Ban / Liability Disclaimer constants.
 */

import type { ProviderId } from './types';

export interface ProviderQueueSettings {
  /** Number of concurrent `/seats` requests in flight (1 - 10, default: 3) */
  maxConcurrency: number;
  /** Minimum delay in ms between dequeuing requests (0 - 5000, default: 150) */
  minDelayMs: number;
  /** Additional random jitter in ms added to `minDelayMs` (0 - 5000, default: 400) */
  maxJitterMs: number;
  /** Per-request AbortController timeout in ms (2000 - 30000, default: 10000) */
  requestTimeoutMs: number;
  /** Automatically scan General Admission / capped sections upon `/seatStatus` capture */
  autoScanGA: boolean;
}

export interface ExtensionSettings {
  providers: Record<ProviderId, ProviderQueueSettings>;
  disclaimerAccepted: boolean;
  hudMinimized: boolean;
}

export const DEFAULT_SUPERBOLETOS_SETTINGS: ProviderQueueSettings = {
  maxConcurrency: 3,
  minDelayMs: 150,
  maxJitterMs: 400,
  requestTimeoutMs: 10000,
  autoScanGA: true,
};

export const DEFAULT_BOLETOMOVIL_SETTINGS: ProviderQueueSettings = {
  maxConcurrency: 1,
  minDelayMs: 0,
  maxJitterMs: 0,
  requestTimeoutMs: 10000,
  autoScanGA: false,
};

export const DEFAULT_FUNTICKET_SETTINGS: ProviderQueueSettings = {
  maxConcurrency: 1,
  minDelayMs: 0,
  maxJitterMs: 0,
  requestTimeoutMs: 10000,
  autoScanGA: false,
};

export const DEFAULT_TICKETMASTER_SETTINGS: ProviderQueueSettings = {
  maxConcurrency: 2,
  minDelayMs: 250,
  maxJitterMs: 500,
  requestTimeoutMs: 10000,
  autoScanGA: false,
};

export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  providers: {
    superboletos: { ...DEFAULT_SUPERBOLETOS_SETTINGS },
    boletomovil: { ...DEFAULT_BOLETOMOVIL_SETTINGS },
    funticket: { ...DEFAULT_FUNTICKET_SETTINGS },
    ticketmaster: { ...DEFAULT_TICKETMASTER_SETTINGS },
  },
  disclaimerAccepted: false,
  hudMinimized: false,
};

export const ANTI_BAN_DISCLAIMER_TITLE =
  'Warning: Automated Seat Queries & Account/IP Ban Risk';

export const ANTI_BAN_DISCLAIMER_TEXT =
  'This extension issues automated seat map queries (/seats) using your active browser session to calculate true General Admission capacity and free vs. sold seat counts. Increasing concurrency or reducing request delays/jitter below sensible defaults may trigger Web Application Firewall (WAF) rate limits, CAPTCHA challenges, temporary or permanent IP bans, or ticketing account suspension. This tool is provided strictly "AS IS" without warranty of any kind. By enabling or using this extension, you acknowledge and assume 100% sole risk and liability for any consequences to your session, IP address, or account.';

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(num)));
}

/**
 * Clamps and validates partial `ProviderQueueSettings` within safe operational ranges:
 * - `maxConcurrency`: 1 .. 10
 * - `minDelayMs`: 0 .. 5000
 * - `maxJitterMs`: 0 .. 5000
 * - `requestTimeoutMs`: 2000 .. 30000
 */
export function sanitizeProviderSettings(
  input: Partial<ProviderQueueSettings> | undefined | null,
  defaults: ProviderQueueSettings = DEFAULT_SUPERBOLETOS_SETTINGS
): ProviderQueueSettings {
  if (!input || typeof input !== 'object') {
    return { ...defaults };
  }

  return {
    maxConcurrency: clampInt(input.maxConcurrency, 1, 10, defaults.maxConcurrency),
    minDelayMs: clampInt(input.minDelayMs, 0, 5000, defaults.minDelayMs),
    maxJitterMs: clampInt(input.maxJitterMs, 0, 5000, defaults.maxJitterMs),
    requestTimeoutMs: clampInt(input.requestTimeoutMs, 2000, 30000, defaults.requestTimeoutMs),
    autoScanGA:
      typeof input.autoScanGA === 'boolean' ? input.autoScanGA : defaults.autoScanGA,
  };
}
