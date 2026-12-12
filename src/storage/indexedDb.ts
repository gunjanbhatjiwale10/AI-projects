/**
 * Blocato® Arcade - Durable IndexedDB Offline-First Storage Layer (v2.4: FE-030, FE-032, FE-035)
 *
 * Schema v2 (non-destructive upgrade from v1):
 * - kv: profile, settings, daily challenge, signed offline config, cached snapshots, sync prefs
 * - localScores: player score history
 * - syncOutbox: dependency-ordered durable sync queue
 * - sessions (NEW v2): immutable completed-session records with client UUID, account scope, rules version,
 *   replay transcript, and explicit sync/verification state
 * - provisionalWallet (NEW v2): last confirmed server balance + same-device offline revive reservations
 *   preventing offline double-spend on the same device
 */

import type { GameSettings, ScoreEntry, UserProfile } from '../types/tetris';
import type { DailyChallenge } from '../types/challenge';
import type { ClearEvent, PiecePlacement } from '../server/antiCheat';
import type { SlowMotionEvent } from '../utils/gameplayEnhancements';
import type { BoostActivationEvent, RescueBrickEvent } from '../utils/v27Gameplay';

const DB_NAME = 'blocato_arcade_db';
const DB_VERSION = 2;

export const STORE_KV = 'kv';
export const STORE_LOCAL_SCORES = 'localScores';
export const STORE_SYNC_OUTBOX = 'syncOutbox';
export const STORE_SESSIONS = 'sessions';
export const STORE_PROVISIONAL_WALLET = 'provisionalWallet';

export type SyncJobType =
  | 'sync_config_bootstrap'
  | 'submit_score'
  | 'reconcile_reward_settlement'
  | 'redeem_offline_lucky_draw'
  | 'sync_profile'
  | 'sync_settings'
  | 'sync_daily_challenge'
  | 'sync_cricket_preferences'
  | 'migrate_guest';

export type OutboxItemStatus =
  | 'queued'
  | 'in_progress'
  | 'retry_wait'
  | 'failed_permanent'
  | 'needs_review'
  | 'synced'
  | 'dismissed_by_user'
  // Legacy aliases retained for non-destructive schema migration (DEV-088)
  | 'pending'
  | 'syncing'
  | 'failed'
  | 'conflict';

export interface SyncOutboxItem {
  id: string; // UUID idempotency key
  type: SyncJobType;
  payload: Record<string, unknown>;
  createdAt: number;
  attempts: number;
  nextRetryAt: number;
  status?: OutboxItemStatus;
  lastError?: string;
  lastErrorCode?: string;
  lastCorrelationId?: string;
  sessionId?: string;
}

export type OfflineSessionSyncStatus =
  | 'local'
  | 'pending_verification'
  | 'pending_sync'
  | 'synced'
  | 'rejected'
  | 'conflict';

export interface OfflineSessionRecord {
  id: string; // Client-generated UUID
  accountScope: string; // 'guest' or Firebase UID
  mode: ScoreEntry['mode'];
  rulesConfigVersion: string;
  appVersion: string;
  score: number;
  lines: number;
  level: number;
  elapsedMs: number;
  piecesDropped: number;
  isVictory: boolean;
  revived: boolean;
  reviveCount: number;
  events: ClearEvent[];
  placements?: PiecePlacement[];
  slowMotionEvents?: SlowMotionEvent[];
  syncStatus: OfflineSessionSyncStatus;
  serverSessionId?: string;
  rejectionReason?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ProvisionalReviveReservation {
  sessionId: string;
  costCoins: number;
  reservedAtMs: number;
  reconciled: boolean;
}

export interface ProvisionalWalletState {
  accountScope: string; // Firebase UID
  lastConfirmedBalance: number;
  lastSyncedAtMs: number;
  provisionalPendingCreditCoins: number;
  reservations: Record<string, ProvisionalReviveReservation>;
  updatedAtMs: number;
}

export interface StorageQuotaStatus {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  percentUsed: number;
  lowStorageWarning: boolean;
}

export interface QueuedScorePayload {
  localScoreId: string;
  idempotencyKey: string;
  sessionId?: string;
  nonce?: string;
  mode: ScoreEntry['mode'];
  claimedScore: number;
  claimedLines: number;
  claimedLevel: number;
  elapsedMs: number;
  piecesDropped: number;
  playerName: string;
  avatar: string;
  date: string;
  events: ClearEvent[];
  placements?: PiecePlacement[];
  slowMotionEvents?: SlowMotionEvent[];
  boostEvents?: BoostActivationEvent[];
  rescueBrickEvents?: RescueBrickEvent[];
  claimedConsecutiveBonus?: number;
  claimedMaxQuadStreak?: number;
  claimedMaxTripleStreak?: number;
  claimedRevived?: boolean;
  isVictory: boolean;
  offlineFallback?: boolean;
  rulesConfigVersion?: string;
  appVersion?: string;
}

const LEGACY_MIGRATION_FLAG = 'indexeddb_legacy_migrated_v1';

// In-memory fallback maps when running in Node/Vitest or restricted private browsing
const memoryKv = new Map<string, unknown>();
const memoryScores = new Map<string, ScoreEntry>();
const memoryOutbox = new Map<string, SyncOutboxItem>();
const memorySessions = new Map<string, OfflineSessionRecord>();
const memoryProvisionalWallets = new Map<string, ProvisionalWalletState>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
        if (!db.objectStoreNames.contains(STORE_LOCAL_SCORES)) {
          db.createObjectStore(STORE_LOCAL_SCORES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_SYNC_OUTBOX)) {
          db.createObjectStore(STORE_SYNC_OUTBOX, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
          const sessionsStore = db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
          sessionsStore.createIndex('accountScope', 'accountScope', { unique: false });
          sessionsStore.createIndex('syncStatus', 'syncStatus', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_PROVISIONAL_WALLET)) {
          db.createObjectStore(STORE_PROVISIONAL_WALLET, { keyPath: 'accountScope' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        console.warn('IndexedDB unavailable; falling back to local cache.');
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T | null> {
  return openDatabase().then((db) => {
    if (!db) return null;
    return new Promise<T | null>((resolve) => {
      try {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = operation(store);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  });
}

// ============================================================================
// KV Operations (Profile, Settings, Daily Challenge, Metadata, Offline Caches)
// ============================================================================
export async function idbGetKv<T>(key: string): Promise<T | null> {
  if (!isIndexedDbAvailable()) {
    return (memoryKv.get(key) as T) ?? null;
  }
  const result = await runTx<T>(STORE_KV, 'readonly', (store) => store.get(key));
  return result ?? ((memoryKv.get(key) as T) ?? null);
}

export async function idbSetKv<T>(key: string, value: T): Promise<void> {
  memoryKv.set(key, value);
  if (!isIndexedDbAvailable()) return;
  await runTx(STORE_KV, 'readwrite', (store) => store.put(value, key));
}

export async function idbDeleteKv(key: string): Promise<void> {
  memoryKv.delete(key);
  if (!isIndexedDbAvailable()) return;
  await runTx(STORE_KV, 'readwrite', (store) => store.delete(key));
}

// ============================================================================
// Local Scores Store
// ============================================================================
export async function idbGetAllScores(): Promise<ScoreEntry[]> {
  if (!isIndexedDbAvailable()) {
    return Array.from(memoryScores.values());
  }
  const result = await runTx<ScoreEntry[]>(STORE_LOCAL_SCORES, 'readonly', (store) =>
    store.getAll()
  );
  return result || Array.from(memoryScores.values());
}

export async function idbPutScore(entry: ScoreEntry): Promise<void> {
  memoryScores.set(entry.id, entry);
  if (!isIndexedDbAvailable()) return;
  await runTx(STORE_LOCAL_SCORES, 'readwrite', (store) => store.put(entry));
}

export async function idbBulkPutScores(entries: ScoreEntry[]): Promise<void> {
  for (const e of entries) {
    memoryScores.set(e.id, e);
  }
  const db = await openDatabase();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_LOCAL_SCORES, 'readwrite');
      const store = tx.objectStore(STORE_LOCAL_SCORES);
      for (const entry of entries) {
        store.put(entry);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ============================================================================
// Sync Outbox Store (Durable across browser reloads, US-011 / FE-030 / FE-031)
// ============================================================================
export async function idbEnqueueSyncItem(item: SyncOutboxItem): Promise<void> {
  const normalized: SyncOutboxItem = {
    ...item,
    status: item.status ?? 'pending',
  };
  memoryOutbox.set(normalized.id, normalized);
  if (!isIndexedDbAvailable()) return;
  await runTx(STORE_SYNC_OUTBOX, 'readwrite', (store) => store.put(normalized));
}

export async function idbGetAllSyncItems(): Promise<SyncOutboxItem[]> {
  if (!isIndexedDbAvailable()) {
    return Array.from(memoryOutbox.values()).sort((a, b) => a.createdAt - b.createdAt);
  }
  const result = await runTx<SyncOutboxItem[]>(STORE_SYNC_OUTBOX, 'readonly', (store) =>
    store.getAll()
  );
  const items = result || Array.from(memoryOutbox.values());
  return items.sort((a, b) => a.createdAt - b.createdAt);
}

export async function idbRemoveSyncItem(id: string): Promise<void> {
  memoryOutbox.delete(id);
  if (!isIndexedDbAvailable()) return;
  await runTx(STORE_SYNC_OUTBOX, 'readwrite', (store) => store.delete(id));
}

export async function idbClearAllSyncItems(): Promise<void> {
  memoryOutbox.clear();
  if (!isIndexedDbAvailable()) return;
  await runTx(STORE_SYNC_OUTBOX, 'readwrite', (store) => store.clear());
}

// ============================================================================
// v2.4 Durable Immutable Session Records & Atomic Session+Outbox Commit (FE-030)
// ============================================================================
export async function idbPutSession(record: OfflineSessionRecord): Promise<void> {
  memorySessions.set(record.id, record);
  if (!isIndexedDbAvailable()) return;
  await runTx(STORE_SESSIONS, 'readwrite', (store) => store.put(record));
}

export async function idbGetAllSessions(accountScope?: string): Promise<OfflineSessionRecord[]> {
  let records: OfflineSessionRecord[];
  if (!isIndexedDbAvailable()) {
    records = Array.from(memorySessions.values());
  } else {
    const result = await runTx<OfflineSessionRecord[]>(STORE_SESSIONS, 'readonly', (store) =>
      store.getAll()
    );
    records = result || Array.from(memorySessions.values());
  }
  const filtered = accountScope
    ? records.filter((r) => r.accountScope === accountScope)
    : records;
  return filtered.sort((a, b) => b.createdAt - a.createdAt);
}

export async function idbUpdateSessionStatus(
  sessionId: string,
  status: OfflineSessionSyncStatus,
  details?: { serverSessionId?: string; rejectionReason?: string }
): Promise<OfflineSessionRecord | null> {
  const existing =
    (isIndexedDbAvailable()
      ? await runTx<OfflineSessionRecord>(STORE_SESSIONS, 'readonly', (store) =>
          store.get(sessionId)
        )
      : null) ??
    memorySessions.get(sessionId) ??
    null;

  if (!existing) return null;
  const updated: OfflineSessionRecord = {
    ...existing,
    syncStatus: status,
    serverSessionId: details?.serverSessionId ?? existing.serverSessionId,
    rejectionReason: details?.rejectionReason ?? existing.rejectionReason,
    updatedAt: Date.now(),
  };
  await idbPutSession(updated);
  return updated;
}

/**
 * FE-030: Atomically commit a completed offline session record, its corresponding sync outbox job,
 * and optional local score entry inside a single multi-store IndexedDB transaction so partial crashes
 * can never create an orphaned session without an outbox entry or vice versa.
 */
export async function idbCommitSessionAndOutboxAtomically(params: {
  session: OfflineSessionRecord;
  outboxItem?: SyncOutboxItem;
  scoreEntry?: ScoreEntry;
}): Promise<boolean> {
  memorySessions.set(params.session.id, params.session);
  if (params.outboxItem) {
    memoryOutbox.set(params.outboxItem.id, {
      ...params.outboxItem,
      status: params.outboxItem.status ?? 'pending',
    });
  }
  if (params.scoreEntry) {
    memoryScores.set(params.scoreEntry.id, params.scoreEntry);
  }

  const db = await openDatabase();
  if (!db) return true;

  const storeNames: string[] = [STORE_SESSIONS];
  if (params.outboxItem) storeNames.push(STORE_SYNC_OUTBOX);
  if (params.scoreEntry) storeNames.push(STORE_LOCAL_SCORES);

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(storeNames, 'readwrite');
      tx.objectStore(STORE_SESSIONS).put(params.session);
      if (params.outboxItem) {
        tx.objectStore(STORE_SYNC_OUTBOX).put({
          ...params.outboxItem,
          status: params.outboxItem.status ?? 'pending',
        });
      }
      if (params.scoreEntry) {
        tx.objectStore(STORE_LOCAL_SCORES).put(params.scoreEntry);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

// ============================================================================
// v2.4 Provisional Offline Wallet & Same-Device Revive Reservation (FE-032)
// ============================================================================
export async function idbGetProvisionalWallet(
  accountScope: string
): Promise<ProvisionalWalletState | null> {
  if (!isIndexedDbAvailable()) {
    return memoryProvisionalWallets.get(accountScope) ?? null;
  }
  const result = await runTx<ProvisionalWalletState>(
    STORE_PROVISIONAL_WALLET,
    'readonly',
    (store) => store.get(accountScope)
  );
  return result ?? memoryProvisionalWallets.get(accountScope) ?? null;
}

export async function idbSaveProvisionalWallet(state: ProvisionalWalletState): Promise<void> {
  memoryProvisionalWallets.set(state.accountScope, state);
  if (!isIndexedDbAvailable()) return;
  await runTx(STORE_PROVISIONAL_WALLET, 'readwrite', (store) => store.put(state));
}

export function computeProvisionalAvailableBalance(wallet: ProvisionalWalletState | null): {
  confirmedBalance: number;
  reservedCoins: number;
  availableForOfflineRevive: number;
  provisionalPendingCreditCoins: number;
} {
  if (!wallet) {
    return {
      confirmedBalance: 0,
      reservedCoins: 0,
      availableForOfflineRevive: 0,
      provisionalPendingCreditCoins: 0,
    };
  }
  const reservedCoins = Object.values(wallet.reservations || {})
    .filter((r) => !r.reconciled)
    .reduce((sum, r) => sum + Math.max(0, r.costCoins), 0);
  // FE-032: Offline revives may spend ONLY from last confirmed balance minus active reservations
  // (never from unverified provisional pending credits).
  const availableForOfflineRevive = Math.max(0, wallet.lastConfirmedBalance - reservedCoins);
  return {
    confirmedBalance: wallet.lastConfirmedBalance,
    reservedCoins,
    availableForOfflineRevive,
    provisionalPendingCreditCoins: wallet.provisionalPendingCreditCoins || 0,
  };
}

export async function idbReconcileConfirmedWallet(params: {
  accountScope: string;
  confirmedBalance: number;
  reconciledSessionIds?: string[];
  nowMs?: number;
}): Promise<ProvisionalWalletState> {
  const nowMs = params.nowMs ?? Date.now();
  const existing = await idbGetProvisionalWallet(params.accountScope);
  const reservations: Record<string, ProvisionalReviveReservation> = {
    ...(existing?.reservations ?? {}),
  };

  if (Array.isArray(params.reconciledSessionIds)) {
    for (const sid of params.reconciledSessionIds) {
      if (reservations[sid]) {
        reservations[sid] = { ...reservations[sid], reconciled: true };
      }
    }
  } else {
    // Full server sync clears reconciled reservations older than nowMs
    for (const sid of Object.keys(reservations)) {
      reservations[sid] = { ...reservations[sid], reconciled: true };
    }
  }

  const next: ProvisionalWalletState = {
    accountScope: params.accountScope,
    lastConfirmedBalance: Math.max(0, Math.floor(params.confirmedBalance)),
    lastSyncedAtMs: nowMs,
    provisionalPendingCreditCoins: 0,
    reservations,
    updatedAtMs: nowMs,
  };
  await idbSaveProvisionalWallet(next);
  return next;
}

export async function idbReserveOfflineRevive(params: {
  accountScope: string;
  sessionId: string;
  costCoins: number;
  nowMs?: number;
}): Promise<
  | { ok: true; wallet: ProvisionalWalletState; availableAfter: number }
  | { ok: false; reason: 'NO_CONFIRMED_WALLET' | 'ALREADY_REVIVED_SESSION' | 'INSUFFICIENT_CONFIRMED_BALANCE'; available: number }
> {
  const existing = await idbGetProvisionalWallet(params.accountScope);
  if (!existing) {
    return { ok: false, reason: 'NO_CONFIRMED_WALLET', available: 0 };
  }
  if (existing.reservations[params.sessionId]) {
    const computed = computeProvisionalAvailableBalance(existing);
    return {
      ok: false,
      reason: 'ALREADY_REVIVED_SESSION',
      available: computed.availableForOfflineRevive,
    };
  }
  const computed = computeProvisionalAvailableBalance(existing);
  if (computed.availableForOfflineRevive < params.costCoins) {
    return {
      ok: false,
      reason: 'INSUFFICIENT_CONFIRMED_BALANCE',
      available: computed.availableForOfflineRevive,
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const updated: ProvisionalWalletState = {
    ...existing,
    reservations: {
      ...existing.reservations,
      [params.sessionId]: {
        sessionId: params.sessionId,
        costCoins: params.costCoins,
        reservedAtMs: nowMs,
        reconciled: false,
      },
    },
    updatedAtMs: nowMs,
  };
  await idbSaveProvisionalWallet(updated);
  return {
    ok: true,
    wallet: updated,
    availableAfter: computeProvisionalAvailableBalance(updated).availableForOfflineRevive,
  };
}

// ============================================================================
// Storage Quota Health Check (FE-030: never silently purge pending records)
// ============================================================================
export async function checkStorageQuota(): Promise<StorageQuotaStatus> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.estimate !== 'function'
  ) {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      percentUsed: 0,
      lowStorageWarning: false,
    };
  }

  try {
    const estimate = await navigator.storage.estimate();
    const usageBytes = estimate.usage ?? 0;
    const quotaBytes = estimate.quota ?? 0;
    const percentUsed = quotaBytes > 0 ? Math.min(100, Math.round((usageBytes / quotaBytes) * 100)) : 0;
    return {
      supported: true,
      usageBytes,
      quotaBytes,
      percentUsed,
      lowStorageWarning: percentUsed >= 85,
    };
  } catch {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      percentUsed: 0,
      lowStorageWarning: false,
    };
  }
}

/**
 * Automatic one-time migration from legacy localStorage keys into IndexedDB (US-010)
 * Preserves existing player scores, profile, settings, daily challenge, and guest counter.
 */
export async function migrateLegacyLocalStorageToIndexedDb(): Promise<{
  migrated: boolean;
  scoreCount: number;
}> {
  if (typeof window === 'undefined') {
    return { migrated: false, scoreCount: 0 };
  }

  const alreadyMigrated = await idbGetKv<boolean>(LEGACY_MIGRATION_FLAG);
  if (alreadyMigrated) {
    return { migrated: false, scoreCount: 0 };
  }

  let scoreCount = 0;

  try {
    const rawProfile = localStorage.getItem('blocato_user_profile_v1');
    if (rawProfile) {
      const profile = JSON.parse(rawProfile) as UserProfile;
      await idbSetKv('profile', profile);
    }

    const rawSettings = localStorage.getItem('tetris_arcade_settings_v1');
    if (rawSettings) {
      const settings = JSON.parse(rawSettings) as GameSettings;
      await idbSetKv('settings', settings);
    }

    const rawChallenge = localStorage.getItem('blocato_daily_challenge_v1');
    if (rawChallenge) {
      const challenge = JSON.parse(rawChallenge) as DailyChallenge;
      await idbSetKv('dailyChallenge', challenge);
    }

    const rawGuestCount = localStorage.getItem('blocato_guest_games_count_v1');
    if (rawGuestCount) {
      await idbSetKv('guestGamesCount', parseInt(rawGuestCount, 10) || 0);
    }

    const rawScores = localStorage.getItem('tetris_arcade_scores_v1');
    if (rawScores) {
      const parsed = JSON.parse(rawScores);
      if (Array.isArray(parsed)) {
        const validScores = parsed.filter((item) => item && typeof item.id === 'string') as ScoreEntry[];
        if (validScores.length > 0) {
          await idbBulkPutScores(validScores);
          scoreCount = validScores.length;
        }
      }
    }

    await idbSetKv(LEGACY_MIGRATION_FLAG, true);
    return { migrated: true, scoreCount };
  } catch (err) {
    console.warn('Legacy storage migration encountered an issue:', err);
    return { migrated: false, scoreCount };
  }
}

export interface PendingRewardSettlementRecord {
  idempotencyKey: string;
  sessionId?: string;
  localScoreId?: string;
  mode: ScoreEntry['mode'];
  status: 'pending' | 'credited' | 'no_reward_eligible' | 'rejected';
  createdAtMs: number;
  updatedAtMs: number;
  creditedCoins?: number;
  retentionCoins?: number;
  milestoneCoins?: number;
  reasonCodes?: string[];
}

function pendingSettlementKvKey(accountScope: string): string {
  return `pending_reward_settlements_v25:${accountScope}`;
}

export async function idbGetPendingSettlements(
  accountScope: string
): Promise<PendingRewardSettlementRecord[]> {
  if (!accountScope || accountScope === 'guest') return [];
  const stored = await idbGetKv<PendingRewardSettlementRecord[]>(
    pendingSettlementKvKey(accountScope)
  );
  return Array.isArray(stored) ? stored : [];
}

export async function idbSavePendingSettlement(
  accountScope: string,
  record: PendingRewardSettlementRecord
): Promise<PendingRewardSettlementRecord[]> {
  if (!accountScope || accountScope === 'guest') return [];
  const existing = await idbGetPendingSettlements(accountScope);
  const filtered = existing.filter((item) => item.idempotencyKey !== record.idempotencyKey);
  const next = [record, ...filtered].slice(0, 50);
  await idbSetKv(pendingSettlementKvKey(accountScope), next);
  return next;
}

export async function idbRemovePendingSettlement(
  accountScope: string,
  idempotencyKey: string
): Promise<PendingRewardSettlementRecord[]> {
  if (!accountScope || accountScope === 'guest') return [];
  const existing = await idbGetPendingSettlements(accountScope);
  const next = existing.filter((item) => item.idempotencyKey !== idempotencyKey);
  await idbSetKv(pendingSettlementKvKey(accountScope), next);
  return next;
}

export interface DismissedSyncTombstoneRecord {
  id: string;
  idempotencyKey: string;
  type: SyncJobType;
  dismissedAt: number;
  dismissedBy: 'user';
  warningAcknowledged: true;
  originalCreatedAt: number;
  attempts: number;
  lastReason: string;
  errorCode: string;
  correlationId?: string;
  redactedPayload: Record<string, unknown>;
  recoverablePayload: Record<string, unknown>;
}

const DISMISSED_TOMBSTONES_KV_KEY = 'blocato_sync_dismissed_tombstones_v26';

export async function idbGetDismissedTombstones(): Promise<DismissedSyncTombstoneRecord[]> {
  const stored = await idbGetKv<DismissedSyncTombstoneRecord[]>(DISMISSED_TOMBSTONES_KV_KEY);
  return Array.isArray(stored) ? stored : [];
}

export async function idbAppendDismissedTombstone(
  record: DismissedSyncTombstoneRecord
): Promise<DismissedSyncTombstoneRecord[]> {
  const existing = await idbGetDismissedTombstones();
  const next = [record, ...existing.filter((item) => item.id !== record.id)].slice(0, 200);
  await idbSetKv(DISMISSED_TOMBSTONES_KV_KEY, next);
  return next;
}

export function generateIdempotencyKey(prefix = 'op'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}
