/**
 * Blocato® Arcade - Durable Offline Synchronization Outbox & Retry Worker
 * (v2.4: FE-031 Auto-Sync & Manual Sync, FE-036 Sync Status Visibility & Conflict Review, BR-014, BR-015)
 *
 * Key guarantees:
 * - Auto-Sync is ON by default; toggling Auto-Sync OFF pauses automatic background flushing
 *   without ever deleting or discarding queued local changes.
 * - Real API reachability verification (/api/health) complements navigator.onLine.
 * - Dependency-ordered flush ensures config/scores/entitlements/profile settle predictably.
 * - Partial batch success is tracked explicitly per record ({ synced, pending, failed, conflicted }).
 * - Explicit 6-state UI model: Online | Offline | Syncing | Pending Sync | Sync Failed | Conflict Needs Review.
 * - Bounded exponential backoff with jitter + idempotency keys + surfaced permanent/conflict failures.
 */

import { auth } from '../lib/firebase';
import {
  checkStorageQuota,
  generateIdempotencyKey,
  idbEnqueueSyncItem,
  idbGetAllSyncItems,
  idbGetKv,
  idbPutScore,
  idbRemovePendingSettlement,
  idbRemoveSyncItem,
  idbSavePendingSettlement,
  idbSetKv,
  idbUpdateSessionStatus,
  type QueuedScorePayload,
  type StorageQuotaStatus,
  type SyncJobType,
  type SyncOutboxItem,
} from '../storage/indexedDb';
import {
  reconcileRewardSettlementApi,
  syncCricketPreferencesToCloud,
  syncProfileToCloud,
  syncSettingsToCloud,
  verifyAndPersistCompetitiveScore,
  type ClientCoinWallet,
  type ClientRewardSettlementSummary,
} from '../services/cloudService';
import {
  refreshSignedOfflineBootstrap,
  savePendingOfflineLuckyDrawIntent,
} from '../services/offlineConfigService';
import type { SignedLuckyDrawEntitlement } from '../server/offlineSignedConfig';
import type { CricketPreferences } from '../types/cricket';
import type { GameSettings, UserProfile } from '../types/tetris';
import { updateLocalScoreVerificationStatus } from '../utils/leaderboard';
import { resolveApiUrl } from '../utils/runtime';

export type SyncUiState =
  | 'online'
  | 'offline'
  | 'syncing'
  | 'pending_sync'
  | 'sync_failed'
  | 'conflict_needs_review';

export interface PermanentSyncFailure {
  id: string;
  type: SyncJobType;
  payload: Record<string, unknown>;
  reason: string;
  failedAt: number;
  attempts: number;
  isConflict?: boolean;
}

export interface SyncBatchSummary {
  synced: number;
  pending: number;
  failed: number;
  conflicted: number;
  atMs: number;
}

export interface SyncStatusSnapshot {
  online: boolean;
  apiReachable: boolean;
  autoSyncEnabled: boolean;
  uiState: SyncUiState;
  pendingCount: number;
  syncing: boolean;
  lastSyncedAt: number | null;
  lastError: string | null;
  lastBatchResult: SyncBatchSummary | null;
  permanentFailures: PermanentSyncFailure[];
  storageQuota: StorageQuotaStatus | null;
}

type SyncListener = (status: SyncStatusSnapshot) => void;

const MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 2000;
const MAX_BACKOFF_MS = 60000;
const DEFAULT_JITTER_RATIO = 0.2;
const PERMANENT_FAILURES_STORAGE_KEY = 'blocato_sync_permanent_failures_v1';
const KV_AUTO_SYNC_KEY = 'blocato_auto_sync_enabled_v24';
const MAX_PERMANENT_FAILURES = 25;

/**
 * Dependency-ordered flush priority (FE-031):
 * Lower numbers flush first so signed config and competitive scores reconcile before profile/prefs.
 */
export interface SettlementUpdateEvent {
  settlement: ClientRewardSettlementSummary;
  wallet?: ClientCoinWallet;
}

type SettlementListener = (event: SettlementUpdateEvent) => void;

export const SYNC_JOB_PRIORITY: Record<SyncJobType, number> = {
  sync_config_bootstrap: 10,
  submit_score: 20,
  reconcile_reward_settlement: 25,
  redeem_offline_lucky_draw: 30,
  sync_daily_challenge: 40,
  sync_profile: 50,
  sync_settings: 60,
  sync_cricket_preferences: 70,
  migrate_guest: 80,
};

export function sortOutboxByDependencyOrder(items: SyncOutboxItem[]): SyncOutboxItem[] {
  return [...items].sort((a, b) => {
    const prioDiff = (SYNC_JOB_PRIORITY[a.type] ?? 99) - (SYNC_JOB_PRIORITY[b.type] ?? 99);
    if (prioDiff !== 0) return prioDiff;
    return a.createdAt - b.createdAt;
  });
}

export function deriveSyncUiState(params: {
  online: boolean;
  apiReachable: boolean;
  syncing: boolean;
  pendingCount: number;
  lastError: string | null;
  permanentFailures: PermanentSyncFailure[];
}): SyncUiState {
  if (params.syncing) return 'syncing';
  if (params.permanentFailures.some((f) => f.isConflict)) {
    return 'conflict_needs_review';
  }
  if (!params.online || !params.apiReachable) {
    return 'offline';
  }
  if (params.permanentFailures.length > 0 || (params.lastError && params.pendingCount > 0)) {
    return 'sync_failed';
  }
  if (params.pendingCount > 0) {
    return 'pending_sync';
  }
  return 'online';
}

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
  const multiplier = 1 + (clampedRand * 2 - 1) * jitterRatio;
  return Math.max(BASE_BACKOFF_MS, Math.min(MAX_BACKOFF_MS, Math.round(rawBase * multiplier)));
}

export function isConflictSyncError(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    message.includes('conflict') ||
    message.includes('already redeemed') ||
    message.includes('already consumed') ||
    message.includes('version mismatch') ||
    message.includes('entitlement_expired') ||
    message.includes('entitlement_already_consumed')
  );
}

/**
 * Classifies errors that cannot succeed on blind retry (e.g., permission denied,
 * invalid/rejected payload, conflict, or unconfigured offline-only build).
 */
export function isPermanentSyncError(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  if (!message) return false;
  return (
    isConflictSyncError(err) ||
    message.includes('permission-denied') ||
    message.includes('missing or insufficient permissions') ||
    message.includes('not configured in offline-first build') ||
    message.includes('invalid game mode') ||
    message.includes('valid idempotencykey') ||
    message.includes('invalid_entitlement')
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

export async function checkApiReachability(timeoutMs = 3000): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  const healthUrl = resolveApiUrl('/api/health');
  if (!healthUrl || typeof fetch !== 'function') {
    return typeof navigator !== 'undefined' ? navigator.onLine : true;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(healthUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

class SyncQueueManager {
  private listeners = new Set<SyncListener>();
  private settlementListeners = new Set<SettlementListener>();
  private isProcessing = false;
  private retryTimer: number | null = null;
  private initialized = false;
  private status: SyncStatusSnapshot = {
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    apiReachable: typeof navigator !== 'undefined' ? navigator.onLine : true,
    autoSyncEnabled: true,
    uiState: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online',
    pendingCount: 0,
    syncing: false,
    lastSyncedAt: null,
    lastError: null,
    lastBatchResult: null,
    permanentFailures: loadPermanentFailures(),
    storageQuota: null,
  };

  init(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    window.addEventListener('online', () => {
      this.updateStatus({ online: true, lastError: null });
      void this.probeAndMaybeAutoFlush();
    });

    window.addEventListener('offline', () => {
      this.updateStatus({ online: false, apiReachable: false });
    });

    // FIX-002: Reconcile pending score/reward settlements when returning to foreground
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.status.online) {
          void this.probeAndMaybeAutoFlush();
        }
      });
    }

    void Promise.all([
      idbGetKv<boolean>(KV_AUTO_SYNC_KEY),
      this.refreshPendingCount(),
      checkStorageQuota(),
    ]).then(([savedAutoSync, _count, quota]) => {
      const autoSyncEnabled = typeof savedAutoSync === 'boolean' ? savedAutoSync : true;
      this.updateStatus({ autoSyncEnabled, storageQuota: quota });
      if (this.status.online) {
        void this.probeAndMaybeAutoFlush();
      }
    });
  }

  private async probeAndMaybeAutoFlush(): Promise<void> {
    const reachable = await checkApiReachability();
    this.updateStatus({ apiReachable: reachable });
    if (reachable && this.status.autoSyncEnabled) {
      await this.flush({ manual: false });
    }
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeSettlementUpdates(listener: SettlementListener): () => void {
    this.settlementListeners.add(listener);
    return () => {
      this.settlementListeners.delete(listener);
    };
  }

  private notifySettlementUpdate(event: SettlementUpdateEvent): void {
    for (const listener of this.settlementListeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors from sync queue processing
      }
    }
  }

  getStatus(): SyncStatusSnapshot {
    return this.status;
  }

  hasPendingChanges(): boolean {
    return this.status.pendingCount > 0 || this.status.permanentFailures.length > 0;
  }

  async setAutoSyncEnabled(enabled: boolean): Promise<void> {
    await idbSetKv(KV_AUTO_SYNC_KEY, enabled);
    this.updateStatus({ autoSyncEnabled: enabled });
    // Turning Auto-Sync OFF keeps queued items untouched; turning it ON resumes sync if reachable.
    if (enabled && this.status.online) {
      void this.probeAndMaybeAutoFlush();
    }
  }

  async syncNow(): Promise<SyncBatchSummary | null> {
    const reachable = await checkApiReachability();
    this.updateStatus({
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      apiReachable: reachable,
    });
    if (!reachable) {
      this.updateStatus({
        lastError: 'Server unreachable right now. Pending changes remain safely queued on this device.',
      });
      return null;
    }
    return this.flush({ manual: true });
  }

  private updateStatus(partial: Partial<SyncStatusSnapshot>): void {
    const nextBase = { ...this.status, ...partial };
    const uiState = deriveSyncUiState({
      online: nextBase.online,
      apiReachable: nextBase.apiReachable,
      syncing: nextBase.syncing,
      pendingCount: nextBase.pendingCount,
      lastError: nextBase.lastError,
      permanentFailures: nextBase.permanentFailures,
    });
    this.status = { ...nextBase, uiState };
    for (const listener of this.listeners) {
      listener(this.status);
    }
  }

  private recordPermanentFailure(
    item: SyncOutboxItem,
    reason: string,
    attempts: number,
    isConflict: boolean
  ): void {
    const entry: PermanentSyncFailure = {
      id: item.id,
      type: item.type,
      payload: item.payload,
      reason,
      failedAt: Date.now(),
      attempts,
      isConflict,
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

  async enqueue(
    type: SyncJobType,
    payload: Record<string, unknown>,
    idempotencyKey?: string,
    options?: { sessionId?: string }
  ): Promise<string> {
    const id = idempotencyKey || generateIdempotencyKey(type);
    const item: SyncOutboxItem = {
      id,
      type,
      payload,
      createdAt: Date.now(),
      attempts: 0,
      nextRetryAt: Date.now(),
      status: 'pending',
      sessionId: options?.sessionId,
    };
    // Persist to IndexedDB BEFORE reporting as queued (BR-015 / FE-030)
    await idbEnqueueSyncItem(item);
    await this.refreshPendingCount();

    if (this.status.online && this.status.autoSyncEnabled) {
      void this.flush({ manual: false });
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
    const uid = auth.currentUser?.uid;
    if (uid && auth.currentUser?.emailVerified && scorePayload.mode !== 'zen') {
      await idbSavePendingSettlement(uid, {
        idempotencyKey: scorePayload.idempotencyKey,
        sessionId: scorePayload.sessionId,
        localScoreId: scorePayload.localScoreId,
        mode: scorePayload.mode,
        status: 'pending',
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      });
    }
    return this.enqueue(
      'submit_score',
      scorePayload as unknown as Record<string, unknown>,
      scorePayload.idempotencyKey,
      { sessionId: scorePayload.localScoreId }
    );
  }

  /**
   * FIX-002: Enqueues a durable settlement reconciliation job using the ORIGINAL idempotencyKey.
   * Never creates a new idempotencyKey for retries of the same session reward.
   */
  async enqueueRewardSettlementReconcile(params: {
    sessionId?: string;
    idempotencyKey: string;
    localScoreId?: string;
    mode: QueuedScorePayload['mode'];
  }): Promise<string> {
    const uid = auth.currentUser?.uid;
    if (uid && auth.currentUser?.emailVerified) {
      await idbSavePendingSettlement(uid, {
        idempotencyKey: params.idempotencyKey,
        sessionId: params.sessionId,
        localScoreId: params.localScoreId,
        mode: params.mode,
        status: 'pending',
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      });
    }
    return this.enqueue(
      'reconcile_reward_settlement',
      {
        sessionId: params.sessionId,
        idempotencyKey: params.idempotencyKey,
        localScoreId: params.localScoreId,
        mode: params.mode,
      },
      `reconcile_${params.idempotencyKey}`,
      { sessionId: params.localScoreId }
    );
  }

  async enqueueOfflineLuckyDrawRedemption(
    entitlement: SignedLuckyDrawEntitlement
  ): Promise<string> {
    return this.enqueue(
      'redeem_offline_lucky_draw',
      { entitlement },
      `ld_redeem_${entitlement.entitlementId}`
    );
  }

  async flush(options?: { manual?: boolean }): Promise<SyncBatchSummary | null> {
    if (this.isProcessing) return null;
    if (!options?.manual && !this.status.autoSyncEnabled) {
      await this.refreshPendingCount();
      return null;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.updateStatus({ online: false, apiReachable: false });
      return null;
    }

    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified) {
      await this.refreshPendingCount();
      return null;
    }

    this.isProcessing = true;
    this.updateStatus({ syncing: true });

    let synced = 0;
    let failed = 0;
    let conflicted = 0;

    try {
      const rawItems = await idbGetAllSyncItems();
      const items = sortOutboxByDependencyOrder(rawItems);
      const now = Date.now();
      let earliestNextRetry: number | null = null;

      for (const item of items) {
        if (!options?.manual && item.nextRetryAt > now) {
          earliestNextRetry =
            earliestNextRetry === null
              ? item.nextRetryAt
              : Math.min(earliestNextRetry, item.nextRetryAt);
          continue;
        }

        try {
          await this.processItem(item);
          await idbRemoveSyncItem(item.id);
          synced += 1;
          this.updateStatus({ lastSyncedAt: Date.now(), lastError: null, apiReachable: true });
        } catch (err) {
          const nextAttempts = item.attempts + 1;
          const message = err instanceof Error ? err.message : 'Sync failed';
          const isConflict = isConflictSyncError(err);
          const permanent = isPermanentSyncError(err) || nextAttempts >= MAX_ATTEMPTS;

          if (permanent) {
            await idbRemoveSyncItem(item.id);
            if (isConflict) {
              conflicted += 1;
            } else {
              failed += 1;
            }
            if (item.sessionId) {
              await idbUpdateSessionStatus(
                item.sessionId,
                isConflict ? 'conflict' : 'rejected',
                { rejectionReason: message }
              );
            }
            this.recordPermanentFailure(item, message, nextAttempts, isConflict);
          } else {
            failed += 1;
            const delay = calculateBackoffDelayMs(nextAttempts);
            const updated: SyncOutboxItem = {
              ...item,
              attempts: nextAttempts,
              nextRetryAt: Date.now() + delay,
              status: 'failed',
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

      if (earliestNextRetry !== null && typeof window !== 'undefined' && this.status.autoSyncEnabled) {
        if (this.retryTimer) window.clearTimeout(this.retryTimer);
        const waitMs = Math.max(1000, earliestNextRetry - Date.now());
        this.retryTimer = window.setTimeout(() => {
          void this.flush({ manual: false });
        }, waitMs);
      }

      const remaining = await this.refreshPendingCount();
      const summary: SyncBatchSummary = {
        synced,
        pending: remaining,
        failed,
        conflicted,
        atMs: Date.now(),
      };
      const quota = await checkStorageQuota();
      this.updateStatus({ lastBatchResult: summary, storageQuota: quota });
      return summary;
    } finally {
      this.isProcessing = false;
      const remaining = await this.refreshPendingCount();
      this.updateStatus({ syncing: false, pendingCount: remaining });
    }
  }

  private async processItem(item: SyncOutboxItem): Promise<void> {
    switch (item.type) {
      case 'sync_config_bootstrap': {
        await refreshSignedOfflineBootstrap();
        break;
      }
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
      case 'redeem_offline_lucky_draw': {
        const entitlement = item.payload.entitlement as SignedLuckyDrawEntitlement;
        const endpoint = resolveApiUrl('/api/liveops/lucky-draw/redeem-offline');
        const fbUser = auth.currentUser;
        if (!endpoint || !fbUser) {
          throw new Error('Offline Lucky Draw redemption requires server connection and sign-in.');
        }
        const token = await fbUser.getIdToken();
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ entitlement, idempotencyKey: item.id }),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string; reason?: string };
        if (!res.ok || !data.ok) {
          const reason = data.reason || data.error || 'Lucky Draw entitlement conflict.';
          await savePendingOfflineLuckyDrawIntent(fbUser.uid, {
            entitlement,
            queuedAtMs: item.createdAt,
            status: 'rejected',
            rejectionReason: reason,
          });
          throw new Error(reason);
        }
        await savePendingOfflineLuckyDrawIntent(fbUser.uid, {
          entitlement,
          queuedAtMs: item.createdAt,
          status: 'redeemed',
        });
        break;
      }
      case 'submit_score': {
        const payload = item.payload as unknown as QueuedScorePayload;
        const result = await verifyAndPersistCompetitiveScore(payload);
        const nextStatus = result.accepted ? result.validationStatus : 'flagged';
        updateLocalScoreVerificationStatus(
          payload.localScoreId,
          nextStatus === 'verified' ? 'verified' : 'flagged',
          result.reasonCodes
        );
        await idbUpdateSessionStatus(
          payload.localScoreId,
          nextStatus === 'verified' ? 'synced' : 'rejected',
          {
            serverSessionId: result.sessionId,
            rejectionReason: nextStatus === 'verified' ? undefined : result.reasonCodes.join(', '),
          }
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

        // FIX-001 / FIX-002: Propagate verified-score reward settlement or schedule durable retry
        const uid = auth.currentUser?.uid;
        if (result.rewardSettlement) {
          if (result.rewardSettlement.status === 'pending') {
            await this.enqueueRewardSettlementReconcile({
              sessionId: result.sessionId || payload.sessionId,
              idempotencyKey: payload.idempotencyKey,
              localScoreId: payload.localScoreId,
              mode: payload.mode,
            });
          } else if (uid) {
            await idbRemovePendingSettlement(uid, payload.idempotencyKey);
          }
          this.notifySettlementUpdate({ settlement: result.rewardSettlement });
        } else if (uid && nextStatus !== 'verified') {
          await idbRemovePendingSettlement(uid, payload.idempotencyKey);
        }
        break;
      }
      case 'reconcile_reward_settlement': {
        const sessionId =
          typeof item.payload.sessionId === 'string' ? item.payload.sessionId : undefined;
        const originalIdempotencyKey =
          typeof item.payload.idempotencyKey === 'string'
            ? item.payload.idempotencyKey
            : item.id.replace(/^reconcile_/, '');
        const response = await reconcileRewardSettlementApi({
          sessionId,
          idempotencyKey: originalIdempotencyKey,
        });
        if (!response.ok || !response.settlement) {
          throw new Error(response.error || 'Pending reward settlement not yet confirmed.');
        }
        // FIX-002: Never discard pending record until backend confirms a terminal settlement state
        if (response.settlement.status === 'pending') {
          throw new Error('Reward settlement is still pending backend wallet commit.');
        }
        const uid = auth.currentUser?.uid;
        if (uid) {
          await idbRemovePendingSettlement(uid, originalIdempotencyKey);
        }
        this.notifySettlementUpdate({
          settlement: response.settlement,
          wallet: response.wallet,
        });
        break;
      }
      default:
        break;
    }
  }
}

export const syncQueue = new SyncQueueManager();
