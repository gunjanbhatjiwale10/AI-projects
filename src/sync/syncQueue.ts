/**
 * Blocato® Arcade - Durable Offline Synchronization Outbox & Retry Worker (BR-014, BR-015)
 * Survives browser reloads via IndexedDB, retries with bounded exponential backoff + jitter,
 * enforces idempotency keys, distinguishes transient vs permanent failures, and surfaces
 * permanent failures for explicit user action rather than silently dropping data.
 */

import { auth } from '../lib/firebase';
import {
  generateIdempotencyKey,
  idbEnqueueSyncItem,
  idbGetAllSyncItems,
  idbPutScore,
  idbRemoveSyncItem,
  type QueuedScorePayload,
  type SyncJobType,
  type SyncOutboxItem,
} from '../storage/indexedDb';
import {
  syncCricketPreferencesToCloud,
  syncProfileToCloud,
  syncSettingsToCloud,
  verifyAndPersistCompetitiveScore,
} from '../services/cloudService';
import type { CricketPreferences } from '../types/cricket';
import type { GameSettings, UserProfile } from '../types/tetris';
import { updateLocalScoreVerificationStatus } from '../utils/leaderboard';

export interface PermanentSyncFailure {
  id: string;
  type: SyncJobType;
  payload: Record<string, unknown>;
  reason: string;
  failedAt: number;
  attempts: number;
}

export interface SyncStatusSnapshot {
  online: boolean;
  pendingCount: number;
  syncing: boolean;
  lastSyncedAt: number | null;
  lastError: string | null;
  permanentFailures: PermanentSyncFailure[];
}

type SyncListener = (status: SyncStatusSnapshot) => void;

const MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 2000;
const MAX_BACKOFF_MS = 60000;
const DEFAULT_JITTER_RATIO = 0.2;
const PERMANENT_FAILURES_STORAGE_KEY = 'blocato_sync_permanent_failures_v1';
const MAX_PERMANENT_FAILURES = 25;

/**
 * Bounded exponential backoff with optional symmetric jitter (BR-015).
 * Passing `jitterRatio: 0` yields deterministic pure powers of 2 capped at 60s.
 * Default applies ±20% jitter clamped within [BASE_BACKOFF_MS, MAX_BACKOFF_MS].
 */
export function calculateBackoffDelayMs(
  attempts: number,
  options?: { jitterRatio?: number; randomFn?: () => number }
): number {
  const safeAttempts = Math.max(1, attempts);
  const rawBase = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, safeAttempts - 1));
  const jitterRatio = options?.jitterRatio ?? DEFAULT_JITTER_RATIO;
  if (jitterRatio <= 0) {
    return rawBase;
  }
  const rand = (options?.randomFn ?? Math.random)();
  const clampedRand = Math.max(0, Math.min(1, rand));
  // Symmetric multiplier in [1 - jitterRatio, 1 + jitterRatio]
  const multiplier = 1 + (clampedRand * 2 - 1) * jitterRatio;
  return Math.max(BASE_BACKOFF_MS, Math.min(MAX_BACKOFF_MS, Math.round(rawBase * multiplier)));
}

/**
 * Classifies errors that cannot succeed on blind retry (e.g., permission denied,
 * invalid/rejected payload, or unconfigured offline-only build).
 */
export function isPermanentSyncError(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  if (!message) return false;
  return (
    message.includes('permission-denied') ||
    message.includes('missing or insufficient permissions') ||
    message.includes('not configured in offline-first build') ||
    message.includes('invalid game mode') ||
    message.includes('valid idempotencykey')
  );
}

function loadPermanentFailures(): PermanentSyncFailure[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PERMANENT_FAILURES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_PERMANENT_FAILURES) : [];
  } catch {
    return [];
  }
}

function savePermanentFailures(failures: PermanentSyncFailure[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      PERMANENT_FAILURES_STORAGE_KEY,
      JSON.stringify(failures.slice(0, MAX_PERMANENT_FAILURES))
    );
  } catch {
    // Ignore storage quota issues
  }
}

class SyncQueueManager {
  private listeners = new Set<SyncListener>();
  private isProcessing = false;
  private retryTimer: number | null = null;
  private initialized = false;
  private status: SyncStatusSnapshot = {
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    pendingCount: 0,
    syncing: false,
    lastSyncedAt: null,
    lastError: null,
    permanentFailures: loadPermanentFailures(),
  };

  init(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    window.addEventListener('online', () => {
      this.updateStatus({ online: true, lastError: null });
      void this.flush();
    });

    window.addEventListener('offline', () => {
      this.updateStatus({ online: false });
    });

    void this.refreshPendingCount().then(() => {
      if (this.status.online) {
        void this.flush();
      }
    });
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getStatus(): SyncStatusSnapshot {
    return this.status;
  }

  private updateStatus(partial: Partial<SyncStatusSnapshot>): void {
    this.status = { ...this.status, ...partial };
    for (const listener of this.listeners) {
      listener(this.status);
    }
  }

  private recordPermanentFailure(item: SyncOutboxItem, reason: string, attempts: number): void {
    const entry: PermanentSyncFailure = {
      id: item.id,
      type: item.type,
      payload: item.payload,
      reason,
      failedAt: Date.now(),
      attempts,
    };
    const next = [
      entry,
      ...this.status.permanentFailures.filter((f) => f.id !== item.id),
    ].slice(0, MAX_PERMANENT_FAILURES);
    savePermanentFailures(next);
    this.updateStatus({ permanentFailures: next, lastError: reason });
  }

  dismissPermanentFailure(id: string): void {
    const next = this.status.permanentFailures.filter((f) => f.id !== id);
    savePermanentFailures(next);
    this.updateStatus({
      permanentFailures: next,
      lastError: next.length === 0 ? null : this.status.lastError,
    });
  }

  async retryPermanentFailure(id: string): Promise<void> {
    const target = this.status.permanentFailures.find((f) => f.id === id);
    if (!target) return;
    this.dismissPermanentFailure(id);
    await this.enqueue(target.type, target.payload, target.id);
  }

  async refreshPendingCount(): Promise<number> {
    const items = await idbGetAllSyncItems();
    this.updateStatus({ pendingCount: items.length });
    return items.length;
  }

  async enqueue(type: SyncJobType, payload: Record<string, unknown>, idempotencyKey?: string): Promise<string> {
    const id = idempotencyKey || generateIdempotencyKey(type);
    const item: SyncOutboxItem = {
      id,
      type,
      payload,
      createdAt: Date.now(),
      attempts: 0,
      nextRetryAt: Date.now(),
    };
    // Persist to IndexedDB BEFORE reporting as queued (BR-015)
    await idbEnqueueSyncItem(item);
    await this.refreshPendingCount();

    if (this.status.online) {
      void this.flush();
    }
    return id;
  }

  async enqueueProfileSync(profile: UserProfile): Promise<string> {
    return this.enqueue('sync_profile', { profile });
  }

  async enqueueSettingsSync(settings: GameSettings, version: number): Promise<string> {
    return this.enqueue('sync_settings', { settings, version });
  }

  async enqueueCricketPreferencesSync(preferences: CricketPreferences): Promise<string> {
    return this.enqueue('sync_cricket_preferences', { preferences });
  }

  async enqueueScoreSubmission(scorePayload: QueuedScorePayload): Promise<string> {
    return this.enqueue(
      'submit_score',
      scorePayload as unknown as Record<string, unknown>,
      scorePayload.idempotencyKey
    );
  }

  async flush(): Promise<void> {
    if (this.isProcessing) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.updateStatus({ online: false });
      return;
    }

    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified) {
      await this.refreshPendingCount();
      return;
    }

    this.isProcessing = true;
    this.updateStatus({ syncing: true });

    try {
      const items = await idbGetAllSyncItems();
      const now = Date.now();
      let earliestNextRetry: number | null = null;

      for (const item of items) {
        if (item.nextRetryAt > now) {
          earliestNextRetry =
            earliestNextRetry === null
              ? item.nextRetryAt
              : Math.min(earliestNextRetry, item.nextRetryAt);
          continue;
        }

        try {
          await this.processItem(item);
          await idbRemoveSyncItem(item.id);
          this.updateStatus({ lastSyncedAt: Date.now(), lastError: null });
        } catch (err) {
          const nextAttempts = item.attempts + 1;
          const message = err instanceof Error ? err.message : 'Sync failed';
          const permanent = isPermanentSyncError(err) || nextAttempts >= MAX_ATTEMPTS;

          if (permanent) {
            // Move permanently failed job out of retry loop and surface it explicitly for user action (BR-015)
            await idbRemoveSyncItem(item.id);
            this.recordPermanentFailure(item, message, nextAttempts);
          } else {
            const delay = calculateBackoffDelayMs(nextAttempts);
            const updated: SyncOutboxItem = {
              ...item,
              attempts: nextAttempts,
              nextRetryAt: Date.now() + delay,
              lastError: message,
            };
            await idbEnqueueSyncItem(updated);
            earliestNextRetry =
              earliestNextRetry === null
                ? updated.nextRetryAt
                : Math.min(earliestNextRetry, updated.nextRetryAt);
            this.updateStatus({ lastError: message });
          }
        }
      }

      if (earliestNextRetry !== null && typeof window !== 'undefined') {
        if (this.retryTimer) window.clearTimeout(this.retryTimer);
        const waitMs = Math.max(1000, earliestNextRetry - Date.now());
        this.retryTimer = window.setTimeout(() => {
          void this.flush();
        }, waitMs);
      }
    } finally {
      this.isProcessing = false;
      const remaining = await this.refreshPendingCount();
      this.updateStatus({ syncing: false, pendingCount: remaining });
    }
  }

  private async processItem(item: SyncOutboxItem): Promise<void> {
    switch (item.type) {
      case 'sync_profile': {
        const profile = item.payload.profile as UserProfile;
        await syncProfileToCloud(profile);
        break;
      }
      case 'sync_settings': {
        const settings = item.payload.settings as GameSettings;
        const version = Number(item.payload.version || 1);
        await syncSettingsToCloud(settings, version);
        break;
      }
      case 'sync_cricket_preferences': {
        const preferences = item.payload.preferences as CricketPreferences;
        await syncCricketPreferencesToCloud(preferences);
        break;
      }
      case 'submit_score': {
        const payload = item.payload as unknown as QueuedScorePayload;
        const result = await verifyAndPersistCompetitiveScore(payload);
        // Update local record verification status without discarding local history
        const nextStatus = result.accepted ? result.validationStatus : 'flagged';
        updateLocalScoreVerificationStatus(
          payload.localScoreId,
          nextStatus === 'verified' ? 'verified' : 'flagged',
          result.reasonCodes
        );
        await idbPutScore({
          id: payload.localScoreId,
          playerName: payload.playerName,
          avatar: payload.avatar,
          mode: payload.mode,
          score: result.accepted ? result.verifiedScore : payload.claimedScore,
          lines: result.accepted ? result.lines : payload.claimedLines,
          level: result.accepted ? result.level : payload.claimedLevel,
          timeMs: payload.elapsedMs,
          date: payload.date,
          isLocalPlayer: true,
          validationStatus: nextStatus === 'verified' ? 'verified' : 'flagged',
          reasonCodes: result.reasonCodes,
          sessionId: result.sessionId,
          revived: Boolean(result.revived),
          reviveCount: result.reviveCount ?? 0,
          reviveTransactionId: result.reviveTransactionId,
        });
        break;
      }
      default:
        break;
    }
  }
}

export const syncQueue = new SyncQueueManager();
