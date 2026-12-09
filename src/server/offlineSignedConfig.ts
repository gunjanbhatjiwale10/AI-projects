/**
 * Blocato® Arcade - Signed Offline Configuration & Pre-Issued Single-Use Lucky Draw Entitlements
 * (v2.4: FE-033 Offline Daily Lucky Draw Entitlement, FE-037 Offline Configuration Integrity & Expiry)
 *
 * Security invariants:
 * - Offline config packages are versioned, expiry-bounded, SHA-256 checksummed, and HMAC-SHA256 signed
 *   using the server's SESSION_SIGNING_SECRET.
 * - Offline Lucky Draw uses a server pre-issued single-use signed entitlement bound to account + IST date
 *   + config version. The client NEVER invents or randomizes rewards locally; the backend verifies and
 *   consumes the entitlement atomically on sync to resolve the authoritative outcome.
 * - Expired config packages disable dependent offline reward/event claims while keeping all four core
 *   game modes playable locally.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DAILY_LUCKY_DRAW_CONFIG,
  LIVE_OPS_CONFIG_VERSION,
  LIVE_OPS_TIMEZONE,
  getIstDateKey,
  getIstWeeklyTournamentWindow,
} from '../config/liveOpsConfig';
import { COIN_ECONOMY_CONFIG, GAME_MODE_RULES } from '../config/gameplayConfig';
import { resolveSessionSigningSecret } from './security';
import { resolveDurableStorePath } from './durableStorageConfig';

export const OFFLINE_CONFIG_VERSION = '2026.05.v24';
export const OFFLINE_CONFIG_KEY_ID = 'blocato-hmac-v1';
export const OFFLINE_APP_VERSION = '2.4.0-rc1';
export const OFFLINE_CONFIG_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface SignedOfflineConfigPayload {
  version: string;
  keyId: string;
  issuedAtMs: number;
  expiresAtMs: number;
  minAppVersion: string;
  scoringRulesVersion: string;
  economy: {
    configVersion: string;
    approvalStatus: string;
    reviveCostCoins: number;
    maxRevivesPerSession: number;
    reviveClearTopOccupiedRows: number;
    freeToPlayGuaranteed: true;
  };
  modes: Record<
    string,
    {
      title: string;
      rankedEligible: boolean;
      slowMotionEligible: boolean;
    }
  >;
  liveOps: {
    timezone: string;
    istDateKey: string;
    luckyDrawDailyLimit: number;
    streakTargetDays: number;
    activeTournamentId: string;
    activeSeasonId: string;
  };
}

export interface SignedLuckyDrawEntitlement {
  entitlementId: string;
  userId: string;
  istDateKey: string;
  configVersion: string;
  issuedAtMs: number;
  expiresAtMs: number;
  keyId: string;
  signature: string;
}

export interface SignedOfflineBootstrapPackage {
  payload: SignedOfflineConfigPayload;
  payloadSha256: string;
  signature: string;
  luckyDrawEntitlement: SignedLuckyDrawEntitlement | null;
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

export function computePayloadSha256(payload: SignedOfflineConfigPayload): string {
  return crypto.createHash('sha256').update(stableJson(payload)).digest('hex');
}

function hmacSign(message: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

function getSigningSecret(): string {
  return resolveSessionSigningSecret(process.env);
}

export function issueSignedLuckyDrawEntitlement(params: {
  userId: string;
  nowMs?: number;
  configVersion?: string;
  secret?: string;
}): SignedLuckyDrawEntitlement {
  const nowMs = params.nowMs ?? Date.now();
  const istDateKey = getIstDateKey(nowMs);
  const configVersion = params.configVersion ?? OFFLINE_CONFIG_VERSION;
  const secret = params.secret ?? getSigningSecret();

  // Deterministic per userId + istDateKey + configVersion so repeated bootstrap fetches on the same IST day
  // reissue the exact same single-use entitlement ID rather than minting multiple tokens.
  const entitlementSeed = `ld:${params.userId}:${istDateKey}:${configVersion}`;
  const entitlementId = `ld_${crypto.createHash('sha256').update(entitlementSeed).digest('hex').slice(0, 24)}`;
  const expiresAtMs = nowMs + OFFLINE_CONFIG_TTL_MS;

  const signingMaterial = [
    entitlementId,
    params.userId,
    istDateKey,
    configVersion,
    String(nowMs),
    String(expiresAtMs),
    OFFLINE_CONFIG_KEY_ID,
  ].join('|');

  return {
    entitlementId,
    userId: params.userId,
    istDateKey,
    configVersion,
    issuedAtMs: nowMs,
    expiresAtMs,
    keyId: OFFLINE_CONFIG_KEY_ID,
    signature: hmacSign(signingMaterial, secret),
  };
}

export function verifySignedLuckyDrawEntitlement(
  entitlement: SignedLuckyDrawEntitlement | null | undefined,
  options: {
    expectedUserId: string;
    nowMs?: number;
    secret?: string;
  }
): { valid: boolean; reason?: string } {
  if (!entitlement || typeof entitlement !== 'object') {
    return { valid: false, reason: 'MISSING_ENTITLEMENT' };
  }
  const nowMs = options.nowMs ?? Date.now();
  const secret = options.secret ?? getSigningSecret();

  if (entitlement.userId !== options.expectedUserId) {
    return { valid: false, reason: 'ENTITLEMENT_OWNER_MISMATCH' };
  }
  if (!entitlement.entitlementId || !/^ld_[a-f0-9]{24}$/.test(entitlement.entitlementId)) {
    return { valid: false, reason: 'INVALID_ENTITLEMENT_ID' };
  }
  if (entitlement.keyId !== OFFLINE_CONFIG_KEY_ID) {
    return { valid: false, reason: 'UNSUPPORTED_KEY_ID' };
  }
  if (nowMs > entitlement.expiresAtMs) {
    return { valid: false, reason: 'ENTITLEMENT_EXPIRED' };
  }

  const signingMaterial = [
    entitlement.entitlementId,
    entitlement.userId,
    entitlement.istDateKey,
    entitlement.configVersion,
    String(entitlement.issuedAtMs),
    String(entitlement.expiresAtMs),
    entitlement.keyId,
  ].join('|');
  const expectedSig = hmacSign(signingMaterial, secret);

  if (!timingSafeHexEqual(entitlement.signature, expectedSig)) {
    return { valid: false, reason: 'INVALID_ENTITLEMENT_SIGNATURE' };
  }

  return { valid: true };
}

export function createSignedOfflineBootstrap(options?: {
  userId?: string | null;
  luckyDrawAlreadyClaimedToday?: boolean;
  nowMs?: number;
  ttlMs?: number;
  secret?: string;
}): SignedOfflineBootstrapPackage {
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? OFFLINE_CONFIG_TTL_MS;
  const secret = options?.secret ?? getSigningSecret();
  const istDateKey = getIstDateKey(nowMs);

  const modesSummary: SignedOfflineConfigPayload['modes'] = {};
  for (const [modeKey, meta] of Object.entries(GAME_MODE_RULES)) {
    modesSummary[modeKey] = {
      title: meta.label,
      rankedEligible: meta.rankedEligible,
      slowMotionEligible: meta.slowMotionEligible,
    };
  }

  const weeklyWindow = getIstWeeklyTournamentWindow(nowMs);

  const payload: SignedOfflineConfigPayload = {
    version: OFFLINE_CONFIG_VERSION,
    keyId: OFFLINE_CONFIG_KEY_ID,
    issuedAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
    minAppVersion: OFFLINE_APP_VERSION,
    scoringRulesVersion: 'line-wipe-v1',
    economy: {
      configVersion: COIN_ECONOMY_CONFIG.configVersion,
      approvalStatus: COIN_ECONOMY_CONFIG.approvalStatus,
      reviveCostCoins: COIN_ECONOMY_CONFIG.reviveCostCoins,
      maxRevivesPerSession: COIN_ECONOMY_CONFIG.maxRevivesPerSession,
      reviveClearTopOccupiedRows: COIN_ECONOMY_CONFIG.reviveClearTopOccupiedRows,
      freeToPlayGuaranteed: true,
    },
    modes: modesSummary,
    liveOps: {
      timezone: LIVE_OPS_TIMEZONE,
      istDateKey,
      luckyDrawDailyLimit: DAILY_LUCKY_DRAW_CONFIG.maxSpinsPerAccountPerDay,
      streakTargetDays: 6,
      activeTournamentId: weeklyWindow.weekId,
      activeSeasonId: LIVE_OPS_CONFIG_VERSION,
    },
  };

  const payloadSha256 = computePayloadSha256(payload);
  const signature = hmacSign(`cfg|${payload.keyId}|${payloadSha256}`, secret);

  const luckyDrawEntitlement =
    options?.userId && !options?.luckyDrawAlreadyClaimedToday
      ? issueSignedLuckyDrawEntitlement({
          userId: options.userId,
          nowMs,
          configVersion: payload.version,
          secret,
        })
      : null;

  return {
    payload,
    payloadSha256,
    signature,
    luckyDrawEntitlement,
  };
}

export function verifySignedOfflineBootstrap(
  pkg: SignedOfflineBootstrapPackage | null | undefined,
  options?: { nowMs?: number; secret?: string }
): { valid: boolean; expired: boolean; reason?: string } {
  if (!pkg || !pkg.payload) {
    return { valid: false, expired: false, reason: 'MISSING_CONFIG_PACKAGE' };
  }
  const nowMs = options?.nowMs ?? Date.now();
  const secret = options?.secret ?? getSigningSecret();

  const recomputedHash = computePayloadSha256(pkg.payload);
  if (!timingSafeHexEqual(pkg.payloadSha256, recomputedHash)) {
    return { valid: false, expired: false, reason: 'PAYLOAD_HASH_MISMATCH' };
  }

  const expectedSig = hmacSign(`cfg|${pkg.payload.keyId}|${recomputedHash}`, secret);
  if (!timingSafeHexEqual(pkg.signature, expectedSig)) {
    return { valid: false, expired: false, reason: 'INVALID_CONFIG_SIGNATURE' };
  }

  if (nowMs > pkg.payload.expiresAtMs) {
    return { valid: true, expired: true, reason: 'CONFIG_EXPIRED' };
  }

  return { valid: true, expired: false };
}

// ============================================================================
// Durable Single-Use Consumption Store for Offline Lucky Draw Entitlements
// ============================================================================
interface ConsumedEntitlementRecord {
  entitlementId: string;
  userId: string;
  istDateKey: string;
  consumedAtMs: number;
  rewardSummary: Record<string, unknown>;
}

interface PersistedEntitlementFile {
  version: 1;
  consumed: Record<string, ConsumedEntitlementRecord>;
}

export interface OfflineEntitlementStore {
  getConsumed(entitlementId: string): ConsumedEntitlementRecord | null;
  markConsumed(record: ConsumedEntitlementRecord): { newlyConsumed: boolean; record: ConsumedEntitlementRecord };
}

export class MemoryOfflineEntitlementStore implements OfflineEntitlementStore {
  private consumed = new Map<string, ConsumedEntitlementRecord>();

  getConsumed(entitlementId: string): ConsumedEntitlementRecord | null {
    return this.consumed.get(entitlementId) ?? null;
  }

  markConsumed(record: ConsumedEntitlementRecord): {
    newlyConsumed: boolean;
    record: ConsumedEntitlementRecord;
  } {
    const existing = this.consumed.get(record.entitlementId);
    if (existing) {
      return { newlyConsumed: false, record: existing };
    }
    this.consumed.set(record.entitlementId, record);
    return { newlyConsumed: true, record };
  }
}

export class FileBackedOfflineEntitlementStore implements OfflineEntitlementStore {
  private readonly filePath: string;

  constructor(filePath?: string) {
    this.filePath = resolveDurableStorePath({
      envVar: 'OFFLINE_ENTITLEMENT_STORE_PATH',
      defaultFileName: 'blocato-offline-entitlements.json',
      explicitPath: filePath,
    });
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private readState(): PersistedEntitlementFile {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { version: 1, consumed: {} };
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedEntitlementFile>;
      return {
        version: 1,
        consumed: parsed.consumed && typeof parsed.consumed === 'object' ? parsed.consumed : {},
      };
    } catch {
      return { version: 1, consumed: {} };
    }
  }

  private writeState(state: PersistedEntitlementFile): void {
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  getConsumed(entitlementId: string): ConsumedEntitlementRecord | null {
    const state = this.readState();
    return state.consumed[entitlementId] ?? null;
  }

  markConsumed(record: ConsumedEntitlementRecord): {
    newlyConsumed: boolean;
    record: ConsumedEntitlementRecord;
  } {
    const state = this.readState();
    const existing = state.consumed[record.entitlementId];
    if (existing) {
      return { newlyConsumed: false, record: existing };
    }
    state.consumed[record.entitlementId] = record;
    this.writeState(state);
    return { newlyConsumed: true, record };
  }
}
