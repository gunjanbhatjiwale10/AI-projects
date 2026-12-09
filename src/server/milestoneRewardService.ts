/**
 * Blocato® Arcade - Server-Verified Milestone Coin Reward Service
 * (v1.6: FE-015, FE-016, FE-017, FE-018, FE-019)
 *
 * Enforces the core v1.6 anti-fraud invariant:
 * - A client-submitted score or line count alone is NEVER sufficient evidence to award coins.
 * - Every coin claim must reference a valid server-issued session owned by the authenticated user
 *   with matching nonce and a complete seeded placement transcript verified via `replaySeededPlacements`.
 * - Ultra 2M round completion additionally enforces a wall-clock elapsed guard against `session.startedAtMs`.
 */

import type { GameMode } from '../types/tetris.ts';
import {
  ACTIVE_COIN_ECONOMY_CONFIG,
  evaluateProductionCoinIssuanceGate,
  type CoinEconomyConfigBundle,
} from '../config/coinEconomyConfig.ts';
import {
  replaySeededPlacements,
  sessionManager as defaultSessionManager,
  type CompetitiveSessionManager,
  type PiecePlacement,
} from './antiCheat.ts';
import {
  coinWalletStore as defaultCoinWalletStore,
  type CreditMilestoneRewardOutcome,
  type DurableCoinWalletStore,
} from './coinWalletStore.ts';

export interface VerifyMilestoneRewardRequest {
  userId: string;
  sessionId: string;
  nonce: string;
  idempotencyKey: string;
  mode: GameMode;
  elapsedMs: number;
  placements?: PiecePlacement[];
  nowMs?: number;
}

export type VerifyMilestoneRewardResult =
  | (CreditMilestoneRewardOutcome & {
      statusCode: 200;
      verifiedScore: number;
      verifiedLines: number;
      replayVerified: boolean;
      reason?: string;
    })
  | {
      ok: false;
      statusCode: 400 | 403 | 404 | 409 | 422;
      reason:
        | 'INVALID_SESSION_ID'
        | 'INVALID_NONCE'
        | 'INVALID_IDEMPOTENCY_KEY'
        | 'SESSION_NOT_FOUND'
        | 'SESSION_OWNER_MISMATCH'
        | 'INVALID_SESSION_NONCE'
        | 'MODE_MISMATCH'
        | 'SESSION_EXPIRED'
        | 'REPLAY_VERIFICATION_REQUIRED_FOR_COINS';
      reasonCodes?: string[];
      error: string;
    };

const VALID_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
const ULTRA_MIN_CLIENT_ELAPSED_MS = 119_500;
const ULTRA_MIN_WALL_CLOCK_MS = 115_000;

export function verifyAndCreditMilestoneReward(
  req: VerifyMilestoneRewardRequest,
  deps?: {
    sessionManager?: Pick<CompetitiveSessionManager, 'getSession'>;
    walletStore?: DurableCoinWalletStore;
    config?: CoinEconomyConfigBundle;
    env?: Record<string, string | undefined>;
  }
): VerifyMilestoneRewardResult {
  const manager = deps?.sessionManager || defaultSessionManager;
  const walletStore = deps?.walletStore || defaultCoinWalletStore;
  const config = deps?.config || ACTIVE_COIN_ECONOMY_CONFIG;
  const nowMs = req.nowMs ?? Date.now();

  const sessionId = (req.sessionId || '').trim();
  const nonce = (req.nonce || '').trim();
  const idempotencyKey = (req.idempotencyKey || '').trim();

  if (!sessionId || sessionId.length > 128 || !VALID_ID_REGEX.test(sessionId)) {
    return {
      ok: false,
      statusCode: 400,
      reason: 'INVALID_SESSION_ID',
      error: 'Valid server-issued sessionId is required to claim milestone coins.',
    };
  }
  if (!nonce || nonce.length > 128) {
    return {
      ok: false,
      statusCode: 400,
      reason: 'INVALID_NONCE',
      error: 'Valid session nonce is required to claim milestone coins.',
    };
  }
  if (!idempotencyKey || idempotencyKey.length > 128 || !VALID_ID_REGEX.test(idempotencyKey)) {
    return {
      ok: false,
      statusCode: 400,
      reason: 'INVALID_IDEMPOTENCY_KEY',
      error: 'Valid idempotencyKey is required.',
    };
  }

  // FIX-004: Fail closed in production when coin economy configuration is illustrative/unapproved
  const prodGate = evaluateProductionCoinIssuanceGate(config, deps?.env);
  if (!prodGate.issuanceAllowed) {
    const snapshot = walletStore.getWallet(req.userId, nowMs);
    return {
      ok: true,
      statusCode: 200,
      balance: snapshot.balance,
      creditedCoins: 0,
      awardedMilestones: [],
      transactions: [],
      milestones: snapshot.milestones,
      configVersion: config.configVersion,
      approvalStatus: config.approvalStatus,
      duplicate: false,
      verifiedScore: 0,
      verifiedLines: 0,
      replayVerified: false,
      reason: prodGate.reason || 'COIN_ISSUANCE_DISABLED',
    };
  }

  // Zen mode coin eligibility is centrally governed by FE-019 config
  if (req.mode === 'zen' && !config.zenCoinEligible) {
    const snapshot = walletStore.getWallet(req.userId, nowMs);
    return {
      ok: true,
      statusCode: 200,
      balance: snapshot.balance,
      creditedCoins: 0,
      awardedMilestones: [],
      transactions: [],
      milestones: snapshot.milestones,
      configVersion: config.configVersion,
      approvalStatus: config.approvalStatus,
      duplicate: false,
      verifiedScore: 0,
      verifiedLines: 0,
      replayVerified: false,
      reason: 'ZEN_NOT_COIN_ELIGIBLE',
    };
  }

  // Verify server-issued session existence, ownership, nonce, mode, and expiry
  const session = manager.getSession(sessionId);
  if (!session) {
    return {
      ok: false,
      statusCode: 404,
      reason: 'SESSION_NOT_FOUND',
      error: 'Competitive session not found. Coins require a verified server session.',
    };
  }
  if (session.userId !== req.userId) {
    return {
      ok: false,
      statusCode: 403,
      reason: 'SESSION_OWNER_MISMATCH',
      error: 'Session does not belong to authenticated user.',
    };
  }
  if (session.nonce !== nonce) {
    return {
      ok: false,
      statusCode: 403,
      reason: 'INVALID_SESSION_NONCE',
      error: 'Invalid session nonce.',
    };
  }
  if (session.mode !== req.mode) {
    return {
      ok: false,
      statusCode: 400,
      reason: 'MODE_MISMATCH',
      error: 'Session mode does not match milestone claim mode.',
    };
  }
  if (nowMs > session.expiresAtMs) {
    return {
      ok: false,
      statusCode: 409,
      reason: 'SESSION_EXPIRED',
      error: 'Session has expired and cannot claim milestone rewards.',
    };
  }

  // FE-016: Mandatory seeded replay verification — client-submitted score/lines are never trusted
  if (!Array.isArray(req.placements) || req.placements.length === 0) {
    return {
      ok: false,
      statusCode: 422,
      reason: 'REPLAY_VERIFICATION_REQUIRED_FOR_COINS',
      reasonCodes: ['MISSING_PLACEMENTS_TRANSCRIPT'],
      error:
        'Verified seeded gameplay replay is required before crediting milestone coins. A submitted score alone is never sufficient.',
    };
  }

  const replay = replaySeededPlacements(session.seed, session.mode, req.placements, {
    reviveAtSeq: session.revivePlacementSeq,
    clearTopOccupiedRows: config.reviveClearTopOccupiedRows,
  });

  if (!replay.valid || replay.piecesProcessed < 1) {
    return {
      ok: false,
      statusCode: 422,
      reason: 'REPLAY_VERIFICATION_REQUIRED_FOR_COINS',
      reasonCodes: replay.reasonCodes,
      error: 'Seeded gameplay replay failed verification; no milestone coins were credited.',
    };
  }

  const safeElapsedMs = Math.max(0, Math.min(24 * 60 * 60 * 1000, Math.round(req.elapsedMs || 0)));
  const wallClockMs = Math.max(0, nowMs - session.startedAtMs);
  const completedGame = replay.piecesProcessed >= 1;
  const isSprint40Complete = session.mode === 'sprint' && replay.lines >= 40;
  const isUltra2MComplete =
    session.mode === 'ultra' &&
    safeElapsedMs >= ULTRA_MIN_CLIENT_ELAPSED_MS &&
    wallClockMs >= ULTRA_MIN_WALL_CLOCK_MS;

  const outcome = walletStore.creditVerifiedMilestonesAtomically({
    userId: req.userId,
    sessionId,
    idempotencyKey,
    mode: session.mode,
    verifiedScore: replay.score,
    verifiedLines: replay.lines,
    completedGame,
    isSprint40Complete,
    isUltra2MComplete,
    nowMs,
  });

  return {
    ...outcome,
    statusCode: 200,
    verifiedScore: replay.score,
    verifiedLines: replay.lines,
    replayVerified: true,
  };
}
