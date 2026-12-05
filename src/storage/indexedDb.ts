/**
 * Blocato® Arcade - Durable IndexedDB Offline-First Storage Layer (US-010)
 * Replaces brittle localStorage with structured IndexedDB stores + automatic legacy migration
 * and graceful fallback when IndexedDB is unavailable.
 */

import type { GameSettings, ScoreEntry, UserProfile } from '../types/tetris';
import type { DailyChallenge } from '../types/challenge';
import type { ClearEvent, PiecePlacement } from '../server/antiCheat';
import type { SlowMotionEvent } from '../utils/gameplayEnhancements';

const DB_NAME = 'blocato_arcade_db';
const DB_VERSION = 1;

export const STORE_KV = 'kv';
export const STORE_LOCAL_SCORES = 'localScores';
export const STORE_SYNC_OUTBOX = 'syncOutbox';

export type SyncJobType =
  | 'submit_score'
  | 'sync_profile'
  | 'sync_settings'
  | 'sync_daily_challenge'
  | 'sync_cricket_preferences'
  | 'migrate_guest';

export interface SyncOutboxItem {
  id: string; // UUID idempotency key
  type: SyncJobType;
  payload: Record<string, unknown>;
  createdAt: number;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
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
  claimedRevived?: boolean;
  isVictory: boolean;
  offlineFallback?: boolean;
}

const LEGACY_MIGRATION_FLAG = 'indexeddb_legacy_migrated_v1';

// In-memory fallback map when running in Node/Vitest or restricted private browsing
const memoryKv = new Map<string, unknown>();
const memoryScores = new Map<string, ScoreEntry>();
const memoryOutbox = new Map<string, SyncOutboxItem>();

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
// KV Operations (Profile, Settings, Daily Challenge, Metadata)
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
// Sync Outbox Store (Durable across browser reloads, US-011)
// ============================================================================
export async function idbEnqueueSyncItem(item: SyncOutboxItem): Promise<void> {
  memoryOutbox.set(item.id, item);
  if (!isIndexedDbAvailable()) return;
  await runTx(STORE_SYNC_OUTBOX, 'readwrite', (store) => store.put(item));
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

export function generateIdempotencyKey(prefix = 'op'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}
