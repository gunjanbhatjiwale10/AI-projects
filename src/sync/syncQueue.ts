/**
 * Blocato® Arcade - Durable Offline Synchronization Outbox & Retry Worker (US-011)
 * Survives browser reloads via IndexedDB, retries with bounded exponential backoff,
 * enforces idempotency keys, and never blocks gameplay.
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

export interface SyncStatusSnapshot {
  online: boolean;
  pendingCount: number;
  syncing: boolean;
  lastSyncedAt: number | null;
  lastError: string | null;
}

type SyncListener = (status: SyncStatusSnapshot) => void;

const MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 2000;
const MAX_BACKOFF_MS = 60000;

export function calculateBackoffDelayMs(attempts: number): number {
  const safeAttempts = Math.max(1, attempts);
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, safeAttempts - 1));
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

          if (nextAttempts >= MAX_ATTEMPTS) {
            // Stop retrying permanently broken jobs without losing local IndexedDB data
            await idbRemoveSyncItem(item.id);
            this.updateStatus({ lastError: message });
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
        });
        break;
      }
      default:
        break;
    }
  }
}

export const syncQueue = new SyncQueueManager();
