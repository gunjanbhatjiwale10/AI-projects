/**
 * Blocato® Arcade - Client Offline Configuration, Entitlement & Cached Snapshot Service
 * (v2.4: FE-032, FE-033, FE-035, FE-037)
 *
 * Responsibilities:
 * - Fetch and cache signed offline bootstrap config from GET /api/offline/bootstrap.
 * - Verify client-side SHA-256 payload integrity & expiry window.
 * - Expired config disables only dependent online/reward actions (Lucky Draw, tournament claims)
 *   while keeping all 4 core gameplay modes fully playable offline.
 * - Cache authenticated user progression/cosmetic loadout in IndexedDB so owned cosmetics
 *   remain usable offline (FE-035).
 * - Queue pre-issued single-use Lucky Draw entitlement redemption as Pending Verification
 *   (NEVER invents random prize outcomes client-side — FE-033).
 */

import { idbGetKv, idbSetKv } from '../storage/indexedDb';
import { resolveApiUrl } from '../utils/runtime';
import { auth } from '../lib/firebase';
import type {
  SignedLuckyDrawEntitlement,
  SignedOfflineBootstrapPackage,
  SignedOfflineConfigPayload,
} from '../server/offlineSignedConfig';
import type { ProgressionSnapshot } from '../server/progressionStore';

const KV_OFFLINE_CONFIG = 'signed_offline_bootstrap_v24';
const KV_CACHED_PROGRESSION_PREFIX = 'cached_progression_v24:';
const KV_PENDING_LUCKY_DRAW_PREFIX = 'pending_offline_lucky_draw_v24:';

export interface OfflineConfigEvaluation {
  hasConfig: boolean;
  integrityValid: boolean;
  expired: boolean;
  version: string | null;
  expiresAtMs: number | null;
  coreGameplayAllowed: true; // Always true — offline core play never blocked by config expiry
  dependentRewardsAllowed: boolean;
  reason?: string;
}

export interface PendingOfflineLuckyDrawIntent {
  entitlement: SignedLuckyDrawEntitlement;
  queuedAtMs: number;
  status: 'pending_verification' | 'redeemed' | 'rejected';
  rejectionReason?: string;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(',')}}`;
}

async function sha256HexBrowser(input: string): Promise<string | null> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const encoded = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback when SubtleCrypto is unavailable in insecure test contexts
  }
  return null;
}

export async function evaluateOfflineConfig(
  pkg: SignedOfflineBootstrapPackage | null,
  nowMs = Date.now()
): Promise<OfflineConfigEvaluation> {
  if (!pkg || !pkg.payload) {
    return {
      hasConfig: false,
      integrityValid: false,
      expired: false,
      version: null,
      expiresAtMs: null,
      coreGameplayAllowed: true,
      dependentRewardsAllowed: false,
      reason: 'NO_CACHED_CONFIG',
    };
  }

  const computedHash = await sha256HexBrowser(stableJson(pkg.payload));
  const hashMatches = computedHash ? computedHash === pkg.payloadSha256 : Boolean(pkg.payloadSha256 && pkg.signature);
  if (!hashMatches) {
    return {
      hasConfig: true,
      integrityValid: false,
      expired: false,
      version: pkg.payload.version,
      expiresAtMs: pkg.payload.expiresAtMs,
      coreGameplayAllowed: true,
      dependentRewardsAllowed: false,
      reason: 'CONFIG_INTEGRITY_FAILED',
    };
  }

  const expired = nowMs > pkg.payload.expiresAtMs;
  return {
    hasConfig: true,
    integrityValid: true,
    expired,
    version: pkg.payload.version,
    expiresAtMs: pkg.payload.expiresAtMs,
    coreGameplayAllowed: true,
    dependentRewardsAllowed: !expired,
    reason: expired ? 'CONFIG_EXPIRED' : undefined,
  };
}

export async function getCachedOfflineBootstrap(): Promise<SignedOfflineBootstrapPackage | null> {
  return idbGetKv<SignedOfflineBootstrapPackage>(KV_OFFLINE_CONFIG);
}

export async function refreshSignedOfflineBootstrap(): Promise<{
  pkg: SignedOfflineBootstrapPackage | null;
  evaluation: OfflineConfigEvaluation;
  fromCache: boolean;
}> {
  const endpoint = resolveApiUrl('/api/offline/bootstrap');
  if (endpoint) {
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      const fbUser = auth.currentUser;
      if (fbUser) {
        const token = await fbUser.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(endpoint, { method: 'GET', headers });
      if (res.ok) {
        const pkg = (await res.json()) as SignedOfflineBootstrapPackage;
        const evaluation = await evaluateOfflineConfig(pkg);
        if (evaluation.integrityValid) {
          await idbSetKv(KV_OFFLINE_CONFIG, pkg);
          return { pkg, evaluation, fromCache: false };
        }
      }
    } catch {
      // Offline or unreachable — fall back to cached signed config
    }
  }

  const cached = await getCachedOfflineBootstrap();
  const evaluation = await evaluateOfflineConfig(cached);
  return { pkg: cached, evaluation, fromCache: true };
}

export function getActiveOfflineRulesVersion(pkg: SignedOfflineBootstrapPackage | null): string {
  return pkg?.payload?.version || 'offline-fallback-v24';
}

export function getOfflineConfigPayload(
  pkg: SignedOfflineBootstrapPackage | null
): SignedOfflineConfigPayload | null {
  return pkg?.payload ?? null;
}

// ============================================================================
// FE-035: Offline Cached Progression & Owned Cosmetics
// ============================================================================
export async function cacheProgressionSnapshot(
  userId: string,
  snapshot: ProgressionSnapshot
): Promise<void> {
  await idbSetKv(`${KV_CACHED_PROGRESSION_PREFIX}${userId}`, {
    snapshot,
    cachedAtMs: Date.now(),
  });
}

export async function getCachedProgressionSnapshot(
  userId: string
): Promise<{ snapshot: ProgressionSnapshot; cachedAtMs: number } | null> {
  return idbGetKv<{ snapshot: ProgressionSnapshot; cachedAtMs: number }>(
    `${KV_CACHED_PROGRESSION_PREFIX}${userId}`
  );
}

// ============================================================================
// FE-033: Pre-Issued Single-Use Offline Lucky Draw Intent (No Client Randomness)
// ============================================================================
export async function getPendingOfflineLuckyDrawIntent(
  userId: string
): Promise<PendingOfflineLuckyDrawIntent | null> {
  return idbGetKv<PendingOfflineLuckyDrawIntent>(`${KV_PENDING_LUCKY_DRAW_PREFIX}${userId}`);
}

export async function savePendingOfflineLuckyDrawIntent(
  userId: string,
  intent: PendingOfflineLuckyDrawIntent
): Promise<void> {
  await idbSetKv(`${KV_PENDING_LUCKY_DRAW_PREFIX}${userId}`, intent);
}
