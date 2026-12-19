/**
 * Dynamically configurable, bounded-concurrency request queue running in the MAIN world
 * for querying Superboletos `/SuperBoletosAPI/v1/map/mapSB/seats` and reducing seat arrays in-place.
 */

import {
  DEFAULT_SUPERBOLETOS_SETTINGS,
  sanitizeProviderSettings,
  type ProviderQueueSettings,
} from '../../core/settings';
import {
  makeSectionKey,
  type MainToIsolatedMessagePayload,
  type ScanProgressState,
  type SectionScanTarget,
  type SuperboletosSeatsRequest,
  type SuperboletosSeatsResponse,
  type SyncedMainSessionContext,
} from '../../core/types';

export const SUPERBOLETOS_SEATS_ENDPOINT =
  'https://api.superboletos.com/SuperBoletosAPI/v1/map/mapSB/seats';

export interface MainQueueSessionContext extends SyncedMainSessionContext {
  user_id: string | null;
  region_id: string | null;
  browser_id: string | null;
}

export type QueueMessageEmitter = (message: MainToIsolatedMessagePayload) => void;

export class SuperboletosSeatScanQueue {
  private readonly originalFetch: typeof window.fetch;
  private readonly emit: QueueMessageEmitter;
  private settings: ProviderQueueSettings;
  private context: MainQueueSessionContext;

  private pendingQueue: SectionScanTarget[] = [];
  private queuedKeys = new Set<string>();
  private inFlightControllers = new Map<string, AbortController>();

  private activeWorkers = 0;
  private totalInWave = 0;
  private completedInWave = 0;
  private scanWaveId = 0;

  constructor(
    originalFetch: typeof window.fetch,
    emit: QueueMessageEmitter,
    initialSettings: Partial<ProviderQueueSettings> = DEFAULT_SUPERBOLETOS_SETTINGS
  ) {
    this.originalFetch = originalFetch.bind(window);
    this.emit = emit;
    this.settings = sanitizeProviderSettings(initialSettings, DEFAULT_SUPERBOLETOS_SETTINGS);
    this.context = {
      token: null,
      api_key: null,
      api_user: null,
      user_id: null,
      region_id: null,
      event_id: null,
      presentation_id: null,
      transaction_id: null,
      browser_id: null,
    };
  }

  /**
   * Hot-updates queue concurrency, delay, jitter, timeout, and autoScanGA settings.
   */
  public updateConfig(partial: Partial<ProviderQueueSettings> | undefined | null): ProviderQueueSettings {
    this.settings = sanitizeProviderSettings(partial, this.settings);
    this.spawnWorkers();
    return this.getSettings();
  }

  public getSettings(): ProviderQueueSettings {
    return { ...this.settings };
  }

  /**
   * Merges non-null session context values from passive interception or cross-frame sync.
   */
  public updateContext(partial: Partial<MainQueueSessionContext> | undefined | null): MainQueueSessionContext {
    if (!partial || typeof partial !== 'object') {
      return this.getContext();
    }

    if (partial.token !== undefined && partial.token !== null && partial.token !== '') {
      this.context.token = partial.token;
    }
    if (partial.api_key !== undefined && partial.api_key !== null && partial.api_key !== '') {
      this.context.api_key = partial.api_key;
    }
    if (partial.api_user !== undefined && partial.api_user !== null && partial.api_user !== '') {
      this.context.api_user = partial.api_user;
    }
    if (partial.user_id !== undefined && partial.user_id !== null && partial.user_id !== '') {
      this.context.user_id = partial.user_id;
    }
    if (partial.region_id !== undefined && partial.region_id !== null && partial.region_id !== '') {
      this.context.region_id = partial.region_id;
    }
    if (partial.event_id !== undefined && partial.event_id !== null && partial.event_id !== '') {
      this.context.event_id = partial.event_id;
    }
    if (
      partial.presentation_id !== undefined &&
      partial.presentation_id !== null &&
      partial.presentation_id !== ''
    ) {
      this.context.presentation_id = partial.presentation_id;
    }
    if (
      partial.transaction_id !== undefined &&
      partial.transaction_id !== null &&
      partial.transaction_id !== ''
    ) {
      this.context.transaction_id = partial.transaction_id;
    }
    if (partial.browser_id !== undefined && partial.browser_id !== null && partial.browser_id !== '') {
      this.context.browser_id = partial.browser_id;
    }

    return this.getContext();
  }

  public getContext(): MainQueueSessionContext {
    return { ...this.context };
  }

  public hasRequiredCredentialsAndSession(): boolean {
    return Boolean(
      this.context.token &&
        this.context.api_key &&
        this.context.presentation_id &&
        this.context.transaction_id
    );
  }

  /**
   * Enqueues a batch of sections for throttled `/seats` scanning.
   */
  public enqueueSections(targets: SectionScanTarget[]): void {
    if (!Array.isArray(targets) || targets.length === 0) {
      return;
    }

    const wasIdle = this.pendingQueue.length === 0 && this.inFlightControllers.size === 0;
    if (wasIdle) {
      this.totalInWave = 0;
      this.completedInWave = 0;
    }

    let addedCount = 0;
    for (const rawTarget of targets) {
      if (!rawTarget || !rawTarget.seccionId || !rawTarget.zonaPrecioSeccionId) {
        continue;
      }
      const key =
        rawTarget.key || makeSectionKey(rawTarget.seccionId, rawTarget.zonaPrecioSeccionId);
      if (this.queuedKeys.has(key) || this.inFlightControllers.has(key)) {
        continue;
      }

      const normalizedTarget: SectionScanTarget = {
        ...rawTarget,
        key,
      };

      this.pendingQueue.push(normalizedTarget);
      this.queuedKeys.add(key);
      this.totalInWave += 1;
      addedCount += 1;

      this.emit({
        type: 'SECTION_SCAN_STATUS',
        payload: {
          key,
          seccionId: normalizedTarget.seccionId,
          zonaPrecioSeccionId: normalizedTarget.zonaPrecioSeccionId,
          scanStatus: 'queued',
        },
      });
    }

    if (addedCount > 0) {
      this.emitProgress();
      this.spawnWorkers();
    }
  }

  /**
   * Immediately cancels all pending and in-flight requests in the queue.
   */
  public abortScan(): void {
    this.scanWaveId += 1;

    const cancelledQueue = this.pendingQueue.splice(0, this.pendingQueue.length);
    this.queuedKeys.clear();

    for (const target of cancelledQueue) {
      this.emit({
        type: 'SECTION_SCAN_STATUS',
        payload: {
          key: target.key,
          seccionId: target.seccionId,
          zonaPrecioSeccionId: target.zonaPrecioSeccionId,
          scanStatus: 'idle',
        },
      });
    }

    for (const [, controller] of this.inFlightControllers.entries()) {
      try {
        controller.abort(new DOMException('Scan aborted by user', 'AbortError'));
      } catch {
        // Ignore abort errors
      }
    }
    this.inFlightControllers.clear();
    this.activeWorkers = 0;

    this.emitProgress();
  }

  public getProgress(): ScanProgressState {
    const inFlight = this.inFlightControllers.size;
    const isScanning = this.pendingQueue.length > 0 || inFlight > 0;
    return {
      total: this.totalInWave,
      completed: this.completedInWave,
      inFlight,
      isScanning,
    };
  }

  private emitProgress(): void {
    this.emit({
      type: 'QUEUE_PROGRESS',
      payload: this.getProgress(),
    });
  }

  private spawnWorkers(): void {
    const currentWaveId = this.scanWaveId;
    while (
      this.activeWorkers < this.settings.maxConcurrency &&
      this.pendingQueue.length > 0
    ) {
      this.activeWorkers += 1;
      void this.runWorker(currentWaveId);
    }
  }

  private async runWorker(waveId: number): Promise<void> {
    try {
      while (waveId === this.scanWaveId && this.pendingQueue.length > 0) {
        // If maxConcurrency was dynamically lowered below current activeWorkers, exit this worker
        if (this.activeWorkers > this.settings.maxConcurrency) {
          break;
        }

        const target = this.pendingQueue.shift();
        if (!target) {
          break;
        }
        this.queuedKeys.delete(target.key);

        // Wait minDelayMs + random(0, maxJitterMs) before firing the request
        const jitter =
          this.settings.maxJitterMs > 0
            ? Math.floor(Math.random() * (this.settings.maxJitterMs + 1))
            : 0;
        const delayMs = Math.max(0, this.settings.minDelayMs + jitter);

        if (delayMs > 0) {
          const stillActive = await this.sleepWithWaveCheck(delayMs, waveId);
          if (!stillActive) {
            this.emit({
              type: 'SECTION_SCAN_STATUS',
              payload: {
                key: target.key,
                seccionId: target.seccionId,
                zonaPrecioSeccionId: target.zonaPrecioSeccionId,
                scanStatus: 'idle',
              },
            });
            break;
          }
        }

        if (waveId !== this.scanWaveId) {
          break;
        }

        await this.scanSingleSection(target, waveId);
      }
    } finally {
      this.activeWorkers = Math.max(0, this.activeWorkers - 1);
      if (
        waveId === this.scanWaveId &&
        this.pendingQueue.length > 0 &&
        this.activeWorkers < this.settings.maxConcurrency
      ) {
        this.spawnWorkers();
      } else {
        this.emitProgress();
      }
    }
  }

  private sleepWithWaveCheck(ms: number, waveId: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        resolve(waveId === this.scanWaveId);
      }, ms);
      if (waveId !== this.scanWaveId) {
        window.clearTimeout(timer);
        resolve(false);
      }
    });
  }

  private async scanSingleSection(target: SectionScanTarget, waveId: number): Promise<void> {
    const { token, api_key, presentation_id, transaction_id } = this.context;

    if (!token || !api_key || !presentation_id || !transaction_id) {
      const missing: string[] = [];
      if (!token) missing.push('token');
      if (!api_key) missing.push('api_key');
      if (!presentation_id) missing.push('presentation_id');
      if (!transaction_id) missing.push('transaction_id');

      this.completedInWave += 1;
      this.emit({
        type: 'SECTION_SCAN_STATUS',
        payload: {
          key: target.key,
          seccionId: target.seccionId,
          zonaPrecioSeccionId: target.zonaPrecioSeccionId,
          scanStatus: 'error',
          errorMessage: `Missing session context: ${missing.join(', ')}`,
        },
      });
      this.emitProgress();
      return;
    }

    const abortController = new AbortController();
    this.inFlightControllers.set(target.key, abortController);

    this.emit({
      type: 'SECTION_SCAN_STATUS',
      payload: {
        key: target.key,
        seccionId: target.seccionId,
        zonaPrecioSeccionId: target.zonaPrecioSeccionId,
        scanStatus: 'scanning',
      },
    });
    this.emitProgress();

    let didTimeout = false;
    const timeoutId = window.setTimeout(() => {
      didTimeout = true;
      try {
        abortController.abort(new DOMException('Seat scan request timed out', 'TimeoutError'));
      } catch {
        // Ignore abort errors
      }
    }, this.settings.requestTimeoutMs);

    try {
      const requestBody: SuperboletosSeatsRequest = {
        presentation_id,
        region_id: target.zonaPrecioSeccionId,
        element_type: 'EVENTO',
        section_id: target.seccionId,
        transaction_id,
        seats_type: 'CLIENTE',
      };

      const response = await this.originalFetch(SUPERBOLETOS_SEATS_ENDPOINT, {
        method: 'POST',
        headers: {
          accept: 'application/json, text/javascript, */*; q=0.01',
          'content-type': 'application/json;charset=UTF-8',
          authorization: `Bearer ${token}`,
          'x-api-key': api_key,
        },
        body: JSON.stringify(requestBody),
        signal: abortController.signal,
        credentials: 'omit',
        mode: 'cors',
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
      }

      const json = (await response.json()) as SuperboletosSeatsResponse;
      if (!json || (json.code !== 200 && !Array.isArray(json.data))) {
        throw new Error(json?.message || `Unexpected API response code: ${String(json?.code)}`);
      }

      // Reduce multi-MB `lugares` arrays in-place inside MAIN world immediately
      let freeCount = 0;
      let soldCount = 0;
      let otherCount = 0;

      const blocks = Array.isArray(json.data) ? json.data : [];
      for (let i = 0; i < blocks.length; i++) {
        const lugares = blocks[i]?.lugares;
        if (!Array.isArray(lugares)) {
          continue;
        }
        for (let j = 0; j < lugares.length; j++) {
          const status = lugares[j]?.claveEstatusLugar;
          if (status === 'LIBERADO') {
            freeCount += 1;
          } else if (status === 'VENDIDO') {
            soldCount += 1;
          } else if (status !== undefined && status !== null) {
            otherCount += 1;
          }
        }
      }

      const totalCapacity = freeCount + soldCount + otherCount;

      if (waveId !== this.scanWaveId) {
        return;
      }

      this.completedInWave += 1;
      this.inFlightControllers.delete(target.key);

      this.emit({
        type: 'SECTION_SEATS_COUNTED',
        payload: {
          key: target.key,
          seccionId: target.seccionId,
          zonaPrecioSeccionId: target.zonaPrecioSeccionId,
          freeCount,
          soldCount,
          otherCount,
          totalCapacity,
          lastUpdated: Date.now(),
        },
      });

      this.emit({
        type: 'SECTION_SCAN_STATUS',
        payload: {
          key: target.key,
          seccionId: target.seccionId,
          zonaPrecioSeccionId: target.zonaPrecioSeccionId,
          scanStatus: 'done',
        },
      });
      this.emitProgress();
    } catch (err: unknown) {
      this.inFlightControllers.delete(target.key);

      // If aborted due to user cancellation (`abortScan`), reset to idle
      if (waveId !== this.scanWaveId || (abortController.signal.aborted && !didTimeout)) {
        this.emit({
          type: 'SECTION_SCAN_STATUS',
          payload: {
            key: target.key,
            seccionId: target.seccionId,
            zonaPrecioSeccionId: target.zonaPrecioSeccionId,
            scanStatus: 'idle',
          },
        });
        this.emitProgress();
        return;
      }

      this.completedInWave += 1;
      const errorMessage = didTimeout
        ? `Request timed out after ${this.settings.requestTimeoutMs}ms`
        : err instanceof Error
          ? err.message
          : String(err);

      this.emit({
        type: 'SECTION_SCAN_STATUS',
        payload: {
          key: target.key,
          seccionId: target.seccionId,
          zonaPrecioSeccionId: target.zonaPrecioSeccionId,
          scanStatus: 'error',
          errorMessage,
        },
      });
      this.emitProgress();
    } finally {
      window.clearTimeout(timeoutId);
    }
  }
}
