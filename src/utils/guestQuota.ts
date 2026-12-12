/**
 * Blocato® Arcade — Triple-Layer Monotonic Guest Game Quota Controller
 *
 * Enforces the mandatory 2-free-guest-games policy across:
 * 1. localStorage (synchronous zero-latency guard)
 * 2. IndexedDB (durable client fallback surviving localStorage clears)
 * 3. Server HMAC-signed HttpOnly cookie (`/api/guest-quota`, `/api/guest-quota/consume`)
 *
 * Counts are strictly monotonic (`max` across all layers) and consumed immediately on
 * game start so Restart, Quit to Home, Mode Switch, Zen mode, or browser refresh can
 * never bypass the 2-game guest limit.
 */

import { idbGetKv, idbSetKv } from '../storage/indexedDb';
import { resolveApiUrl } from './runtime';

export const MAX_FREE_GUEST_GAMES = 2;
export const GUEST_GAMES_STORAGE_KEY = 'blocato_guest_games_count_v1';
export const GUEST_GAMES_IDB_KEY = 'guestGamesCount';

export function clampGuestCount(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.min(MAX_FREE_GUEST_GAMES, Math.floor(value)));
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.min(MAX_FREE_GUEST_GAMES, parsed));
    }
  }
  return 0;
}

export function reconcileMonotonicGuestCount(...counts: unknown[]): number {
  let highest = 0;
  for (const raw of counts) {
    const c = clampGuestCount(raw);
    if (c > highest) highest = c;
  }
  return highest;
}

/**
 * Pure gate predicate determining whether the full-screen non-dismissible Sign-In lock
 * must currently block the application.
 *
 * - Waits for `authHydrated` so returning signed-in players never see a false flash on reload.
 * - Authenticated users are NEVER locked.
 * - Guest Game 2 is allowed to finish naturally while `activeGuestRunInProgress` is true;
 *   the moment Game 2 ends, is exited, restarts, or the page reloads, the lock engages
 *   and remains active until sign-in succeeds.
 */
export function shouldEngageGuestHardLock(params: {
  authHydrated: boolean;
  isAuthenticated: boolean;
  guestGamesUsed: number;
  activeGuestRunInProgress: boolean;
}): boolean {
  if (!params.authHydrated) return false;
  if (params.isAuthenticated) return false;
  if (params.activeGuestRunInProgress) return false;
  return clampGuestCount(params.guestGamesUsed) >= MAX_FREE_GUEST_GAMES;
}

/**
 * Pure start-of-game quota evaluator.
 * - Authenticated players always pass without consuming guest quota.
 * - Guest players with `currentGuestGamesUsed >= 2` are immediately blocked.
 * - Guest players with `0` or `1` used immediately consume 1 run (`0 -> 1`, `1 -> 2`).
 */
export function evaluateGuestGameStart(params: {
  isAuthenticated: boolean;
  currentGuestGamesUsed: number;
}): {
  allowed: boolean;
  nextGuestGamesUsed: number;
  mustLockImmediately: boolean;
} {
  const current = clampGuestCount(params.currentGuestGamesUsed);
  if (params.isAuthenticated) {
    return {
      allowed: true,
      nextGuestGamesUsed: current,
      mustLockImmediately: false,
    };
  }

  if (current >= MAX_FREE_GUEST_GAMES) {
    return {
      allowed: false,
      nextGuestGamesUsed: MAX_FREE_GUEST_GAMES,
      mustLockImmediately: true,
    };
  }

  const next = Math.min(MAX_FREE_GUEST_GAMES, current + 1);
  return {
    allowed: true,
    nextGuestGamesUsed: next,
    mustLockImmediately: false,
  };
}

export function readSyncLocalGuestCount(): number {
  if (typeof window === 'undefined') return 0;
  try {
    return clampGuestCount(window.localStorage.getItem(GUEST_GAMES_STORAGE_KEY));
  } catch {
    return 0;
  }
}

export function writeSyncLocalGuestCount(count: number): number {
  const next = reconcileMonotonicGuestCount(readSyncLocalGuestCount(), count);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(GUEST_GAMES_STORAGE_KEY, String(next));
    } catch {
      // Ignore restricted storage quota errors; IndexedDB + server cookie still protect quota
    }
  }
  return next;
}

export async function readIndexedDbGuestCount(): Promise<number> {
  try {
    const stored = await idbGetKv<number>(GUEST_GAMES_IDB_KEY);
    return clampGuestCount(stored);
  } catch {
    return 0;
  }
}

export async function writeIndexedDbGuestCount(count: number): Promise<number> {
  const existing = await readIndexedDbGuestCount();
  const next = reconcileMonotonicGuestCount(existing, count);
  try {
    await idbSetKv<number>(GUEST_GAMES_IDB_KEY, next);
  } catch {
    // Non-fatal in private browsing environments
  }
  return next;
}

export async function fetchServerGuestQuota(): Promise<number | null> {
  if (typeof fetch !== 'function') return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  const url = resolveApiUrl('/api/guest-quota');
  if (!url) return null;

  try {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'X-Requested-With': 'BlocatoClient',
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { guestGamesUsed?: unknown };
    return clampGuestCount(data.guestGamesUsed);
  } catch {
    return null;
  }
}

export async function syncOrConsumeServerGuestQuota(
  clientCount: number,
  syncOnly: boolean
): Promise<{ allowed: boolean; guestGamesUsed: number; blocked: boolean } | null> {
  if (typeof fetch !== 'function') return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  const url = resolveApiUrl('/api/guest-quota/consume');
  if (!url) return null;

  try {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'BlocatoClient',
      },
      body: JSON.stringify({
        clientCount: clampGuestCount(clientCount),
        syncOnly,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      allowed?: boolean;
      guestGamesUsed?: unknown;
      blocked?: boolean;
    };
    const used = clampGuestCount(data.guestGamesUsed);
    return {
      allowed: Boolean(data.allowed),
      guestGamesUsed: used,
      blocked: Boolean(data.blocked) || used >= MAX_FREE_GUEST_GAMES,
    };
  } catch {
    return null;
  }
}

/**
 * Reconciles guest game count monotonically across memory, localStorage, IndexedDB,
 * and the signed server cookie, mirroring the highest value back to all layers.
 */
export async function reconcileAllGuestQuotaStores(memoryCount: number): Promise<number> {
  const localCount = readSyncLocalGuestCount();
  const [idbCount, serverCount] = await Promise.all([
    readIndexedDbGuestCount(),
    fetchServerGuestQuota(),
  ]);

  const highest = reconcileMonotonicGuestCount(memoryCount, localCount, idbCount, serverCount ?? 0);

  if (highest > localCount) {
    writeSyncLocalGuestCount(highest);
  }
  if (highest > idbCount) {
    void writeIndexedDbGuestCount(highest);
  }
  if (serverCount !== null && highest > serverCount) {
    void syncOrConsumeServerGuestQuota(highest, true);
  }

  return highest;
}

/**
 * Persists a newly started guest run across localStorage (sync), IndexedDB, and the
 * signed server cookie (`POST /api/guest-quota/consume`).
 */
export async function persistGuestGameStartAcrossStores(
  nextCount: number
): Promise<{ guestGamesUsed: number; serverBlockedBeforeConsume: boolean }> {
  const localWritten = writeSyncLocalGuestCount(nextCount);
  const [idbWritten, serverResult] = await Promise.all([
    writeIndexedDbGuestCount(localWritten),
    // Pass `nextCount - 1` as clientCount so server increments monotonically once,
    // while still honoring any higher server cookie count (`allowed === false` if server already >= 2).
    syncOrConsumeServerGuestQuota(Math.max(0, localWritten - 1), false),
  ]);

  const reconciled = reconcileMonotonicGuestCount(
    localWritten,
    idbWritten,
    serverResult?.guestGamesUsed ?? 0
  );

  if (reconciled > localWritten) {
    writeSyncLocalGuestCount(reconciled);
  }
  if (reconciled > idbWritten) {
    void writeIndexedDbGuestCount(reconciled);
  }

  return {
    guestGamesUsed: reconciled,
    serverBlockedBeforeConsume: serverResult !== null && !serverResult.allowed,
  };
}
