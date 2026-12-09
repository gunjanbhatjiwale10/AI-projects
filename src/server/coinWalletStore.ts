/**
 * Blocato® Arcade - Durable Server-Authoritative Gold Coin Wallet & Milestone Ledger
 * (v1.6: FE-015, FE-016, FE-017, FE-018, FE-019, Section 5.2 Ranked Revive)
 *
 * Guarantees:
 * - Free-to-play milestone economy only: coins are credited strictly from server-verified
 *   milestones (never from client-dictated amounts or unverified scores).
 * - Enforces unique one-time account claims, once-per-session claims, and timezone-bounded
 *   daily repeatable caps atomically inside an exclusive lockfile transaction.
 * - Balance always reconciles with the per-user immutable transaction ledger.
 * - Revive coin spends are atomic, strictly capped at 1 per session, idempotent across
 *   concurrent taps/retries, and support compensating refunds on session-commit failure.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { GameMode } from '../types/tetris.ts';
import { StoreCorruptionError, resolveDurableStorePath } from './durableStorageConfig.ts';
import {
  ACTIVE_COIN_ECONOMY_CONFIG,
  type CoinEconomyConfigBundle,
  type CoinMilestoneDefinition,
  type FreeToPlayPolicy,
  type MilestoneFrequency,
  type MilestoneRewardClass,
} from '../config/coinEconomyConfig.ts';
import {
  evaluateVerifiedRunMilestones,
  formatDateKeyInTimezone,
} from '../utils/gameplayEnhancements.ts';

export type CoinTransactionType =
  | 'retention_reward'
  | 'milestone_reward'
  | 'achievement_reward'
  | 'mission_reward'
  | 'lucky_draw_reward'
  | 'streak_reward'
  | 'treasure_trail_reward'
  | 'tournament_reward'
  | 'event_reward'
  | 'revive_spend'
  | 'revive_refund'
  | 'cosmetic_purchase'
  | 'manual_adjustment';

export interface CoinWalletTransaction {
  transactionId: string;
  userId: string;
  sessionId: string;
  idempotencyKey: string;
  type: CoinTransactionType;
  amount: number; // positive for milestone credits/refunds, negative for revive spends
  balanceAfter: number;
  mode?: GameMode;
  milestoneId?: string;
  milestoneName?: string;
  rewardClass?: MilestoneRewardClass;
  frequency?: MilestoneFrequency;
  configVersion: string;
  approvalStatus: 'illustrative_unapproved' | 'approved_production';
  createdAtMs: number;
  metadata?: Record<string, string | number | boolean>;
}

export interface AwardedMilestoneRecord {
  milestoneId: string;
  name: string;
  coins: number;
  rewardClass: MilestoneRewardClass;
  frequency: MilestoneFrequency;
  transactionId: string;
  nextEligibilityLabel: string;
}

export interface MilestoneStatusSummary {
  id: string;
  name: string;
  description: string;
  coins: number;
  rewardClass: MilestoneRewardClass;
  frequency: MilestoneFrequency;
  eligibleModes: readonly GameMode[];
  maxClaimsPerPeriod: number;
  resetTimezone: string;
  status: 'available' | 'claimed_once' | 'period_cap_reached';
  claimsInCurrentPeriod: number;
  nextEligibilityLabel: string;
}

export interface CoinWalletSnapshot {
  userId: string;
  balance: number;
  transactions: CoinWalletTransaction[];
  milestones: MilestoneStatusSummary[];
  reviveCostCoins: number;
  maxRevivesPerSession: number;
  configVersion: string;
  approvalStatus: 'illustrative_unapproved' | 'approved_production';
  freeToPlayPolicy: FreeToPlayPolicy;
}

export interface CreditVerifiedMilestonesInput {
  userId: string;
  sessionId: string;
  idempotencyKey: string;
  mode: GameMode;
  verifiedScore: number;
  verifiedLines: number;
  completedGame: boolean;
  isSprint40Complete: boolean;
  isUltra2MComplete: boolean;
  nowMs?: number;
}

export interface CreditMilestoneRewardOutcome {
  ok: boolean;
  balance: number;
  creditedCoins: number;
  awardedMilestones: AwardedMilestoneRecord[];
  transactions: CoinWalletTransaction[];
  milestones: MilestoneStatusSummary[];
  configVersion: string;
  approvalStatus: 'illustrative_unapproved' | 'approved_production';
  duplicate: boolean;
}

export interface CreditCombinedSessionRewardsInput {
  userId: string;
  sessionId: string;
  idempotencyKey: string;
  mode: GameMode;
  verifiedScore: number;
  verifiedLines: number;
  piecesProcessed: number;
  elapsedMs: number;
  completedGame: boolean;
  isSprint40Complete: boolean;
  isUltra2MComplete: boolean;
  /** True only when backend confirmed terminal state + anti-abuse thresholds (Section 37.2) */
  retentionEligible: boolean;
  retentionIneligibleReason?: string;
  nowMs?: number;
}

export interface CreditCombinedSessionRewardsOutcome {
  ok: boolean;
  balance: number;
  creditedCoins: number;
  retentionCoins: number;
  milestoneCoins: number;
  awardedMilestones: AwardedMilestoneRecord[];
  transactions: CoinWalletTransaction[];
  milestones: MilestoneStatusSummary[];
  configVersion: string;
  approvalStatus: 'illustrative_unapproved' | 'approved_production';
  duplicate: boolean;
  reasonCodes: string[];
  dailyRetentionCountAfter: number;
  dailyRetentionCoinsAfter: number;
  dailyCombinedCoinsAfter: number;
}

export interface LedgerReconciliationResult {
  ok: boolean;
  userId: string;
  balance: number;
  ledgerSum: number;
  discrepancy: number;
  transactionCount: number;
}

export interface ManualAdjustmentInput {
  userId: string;
  operatorId: string;
  reason: string;
  amount: number;
  idempotencyKey: string;
  nowMs?: number;
}

export interface ManualAdjustmentOutcome {
  ok: boolean;
  balance: number;
  transaction: CoinWalletTransaction | null;
  duplicate: boolean;
  reason?: string;
}

export interface SpendReviveInput {
  userId: string;
  sessionId: string;
  idempotencyKey: string;
  mode: GameMode;
  costCoins?: number;
  nowMs?: number;
}

export type SpendReviveOutcome =
  | {
      ok: true;
      balance: number;
      costCoins: number;
      transaction: CoinWalletTransaction;
      duplicate: boolean;
    }
  | {
      ok: false;
      reason: 'INSUFFICIENT_COINS' | 'REVIVE_ALREADY_USED' | 'INVALID_COST';
      balance: number;
      costCoins: number;
    };

export type ProgramRewardType =
  | 'achievement_reward'
  | 'mission_reward'
  | 'lucky_draw_reward'
  | 'streak_reward'
  | 'treasure_trail_reward'
  | 'tournament_reward'
  | 'event_reward';

export interface CreditProgramRewardInput {
  userId: string;
  sessionId: string;
  idempotencyKey: string;
  type: ProgramRewardType;
  amount: number;
  referenceId: string;
  label: string;
  featureVersion?: string;
  eligibilityEvidence?: string;
  eventId?: string;
  nowMs?: number;
}

export interface CreditProgramRewardOutcome {
  ok: boolean;
  balance: number;
  creditedCoins: number;
  transaction: CoinWalletTransaction | null;
  duplicate: boolean;
}

export interface SpendCosmeticInput {
  userId: string;
  itemId: string;
  itemName: string;
  idempotencyKey: string;
  priceCoins: number;
  nowMs?: number;
}

export type SpendCosmeticOutcome =
  | {
      ok: true;
      balance: number;
      priceCoins: number;
      transaction: CoinWalletTransaction;
      duplicate: boolean;
    }
  | {
      ok: false;
      reason: 'INSUFFICIENT_COINS' | 'ALREADY_OWNED' | 'INVALID_PRICE';
      balance: number;
      priceCoins: number;
    };

export interface DurableCoinWalletStore {
  getWallet(userId: string, nowMs?: number): CoinWalletSnapshot;
  creditVerifiedMilestonesAtomically(
    input: CreditVerifiedMilestonesInput
  ): CreditMilestoneRewardOutcome;
  creditCombinedSessionRewardsAtomically(
    input: CreditCombinedSessionRewardsInput
  ): CreditCombinedSessionRewardsOutcome;
  creditProgramRewardAtomically(
    input: CreditProgramRewardInput
  ): CreditProgramRewardOutcome;
  spendCosmeticAtomically(input: SpendCosmeticInput): SpendCosmeticOutcome;
  spendReviveAtomically(input: SpendReviveInput): SpendReviveOutcome;
  refundReviveAtomically(params: {
    userId: string;
    sessionId: string;
    originalTransactionId: string;
    costCoins: number;
    nowMs?: number;
  }): { balance: number; transaction: CoinWalletTransaction };
  recordManualAdjustmentAtomically(input: ManualAdjustmentInput): ManualAdjustmentOutcome;
  reconcileUserLedger(userId: string): LedgerReconciliationResult;
  reconcileAllLedgers(): { ok: boolean; checkedUsers: number; mismatches: LedgerReconciliationResult[] };
}

interface UserWalletRecord {
  balance: number;
  /** Exact sum of historical ledger transactions trimmed past MAX_TRANSACTIONS_PER_USER (AT-RWD-017) */
  archivedLedgerSum: number;
  transactions: CoinWalletTransaction[];
  /** Unique one-time account-level milestone claims: milestoneId -> metadata */
  claimedAccountMilestones: Record<
    string,
    { transactionId: string; claimedAtMs: number; sessionId: string }
  >;
  /** Session-level milestone claims: sessionId -> array of claimed milestoneIds */
  sessionClaimedMilestones: Record<string, string[]>;
  /** Session-level retention claims: sessionId -> transactionId (prevents duplicate retention with different key) */
  sessionRetentionTx: Record<string, string>;
  /** Periodic daily milestone claims: milestoneId -> { [YYYY-MM-DD]: claimCount } */
  dailyMilestoneClaims: Record<string, Record<string, number>>;
  /** Daily retention reward counters keyed by IST date string (FIX-003) */
  dailyRetentionStats: Record<string, { count: number; coins: number }>;
  /** Combined daily coin issuance across retention + milestones + Live Ops keyed by IST date string */
  dailyCombinedCoinsIssued: Record<string, number>;
  /** Session IDs that have already completed a revive spend */
  sessionReviveTx: Record<string, string>;
  /** Purchased cosmetic itemIds -> transactionId (prevents double-buy of same cosmetic) */
  purchasedCosmetics: Record<string, string>;
}

interface PersistedWalletState {
  version: 2;
  users: Record<string, UserWalletRecord>;
  /** Composite key -> transactionId[] (supports multi-milestone atomic reward claims) */
  idempotency: Record<string, string[]>;
}

const MAX_TRANSACTIONS_PER_USER = 250;

function emptyWalletState(): PersistedWalletState {
  return { version: 2, users: {}, idempotency: {} };
}

function appendWalletTransaction(wallet: UserWalletRecord, tx: CoinWalletTransaction): void {
  wallet.transactions.unshift(tx);
  while (wallet.transactions.length > MAX_TRANSACTIONS_PER_USER) {
    const trimmed = wallet.transactions.pop();
    if (trimmed) {
      wallet.archivedLedgerSum += trimmed.amount;
    }
  }
}

function normalizeUserWallet(raw?: Partial<UserWalletRecord>): UserWalletRecord {
  return {
    balance: typeof raw?.balance === 'number' && Number.isFinite(raw.balance) ? raw.balance : 0,
    archivedLedgerSum:
      typeof raw?.archivedLedgerSum === 'number' && Number.isFinite(raw.archivedLedgerSum)
        ? raw.archivedLedgerSum
        : 0,
    transactions: Array.isArray(raw?.transactions) ? raw.transactions : [],
    claimedAccountMilestones:
      raw?.claimedAccountMilestones && typeof raw.claimedAccountMilestones === 'object'
        ? raw.claimedAccountMilestones
        : {},
    sessionClaimedMilestones:
      raw?.sessionClaimedMilestones && typeof raw.sessionClaimedMilestones === 'object'
        ? raw.sessionClaimedMilestones
        : {},
    sessionRetentionTx:
      raw?.sessionRetentionTx && typeof raw.sessionRetentionTx === 'object'
        ? raw.sessionRetentionTx
        : {},
    dailyMilestoneClaims:
      raw?.dailyMilestoneClaims && typeof raw.dailyMilestoneClaims === 'object'
        ? raw.dailyMilestoneClaims
        : {},
    dailyRetentionStats:
      raw?.dailyRetentionStats && typeof raw.dailyRetentionStats === 'object'
        ? raw.dailyRetentionStats
        : {},
    dailyCombinedCoinsIssued:
      raw?.dailyCombinedCoinsIssued && typeof raw.dailyCombinedCoinsIssued === 'object'
        ? raw.dailyCombinedCoinsIssued
        : {},
    sessionReviveTx:
      raw?.sessionReviveTx && typeof raw.sessionReviveTx === 'object' ? raw.sessionReviveTx : {},
    purchasedCosmetics:
      raw?.purchasedCosmetics && typeof raw.purchasedCosmetics === 'object'
        ? raw.purchasedCosmetics
        : {},
  };
}

function getOrCreateUserWallet(state: PersistedWalletState, userId: string): UserWalletRecord {
  if (!state.users[userId]) {
    state.users[userId] = normalizeUserWallet();
  } else {
    state.users[userId] = normalizeUserWallet(state.users[userId]);
  }
  return state.users[userId];
}

function makeTxId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

function findTxById(wallet: UserWalletRecord, txId: string): CoinWalletTransaction | undefined {
  return wallet.transactions.find((t) => t.transactionId === txId);
}

function describeNextEligibility(
  milestone: CoinMilestoneDefinition,
  wallet: UserWalletRecord,
  nowMs: number
): {
  status: 'available' | 'claimed_once' | 'period_cap_reached';
  claimsInCurrentPeriod: number;
  nextEligibilityLabel: string;
} {
  if (milestone.rewardClass === 'one_time_account' || milestone.frequency === 'once_per_account') {
    const claimed = Boolean(wallet.claimedAccountMilestones[milestone.id]);
    return {
      status: claimed ? 'claimed_once' : 'available',
      claimsInCurrentPeriod: claimed ? 1 : 0,
      nextEligibilityLabel: claimed
        ? 'Claimed (one-time per account)'
        : 'Available once per account',
    };
  }

  if (milestone.frequency === 'once_per_day') {
    const tz = milestone.resetTimezone || 'UTC';
    const dayKey = formatDateKeyInTimezone(nowMs, tz);
    const claimsToday = wallet.dailyMilestoneClaims[milestone.id]?.[dayKey] || 0;
    const cap = Math.max(1, milestone.maxClaimsPerPeriod);
    if (claimsToday >= cap) {
      return {
        status: 'period_cap_reached',
        claimsInCurrentPeriod: claimsToday,
        nextEligibilityLabel: `Daily cap reached (${claimsToday}/${cap}) · resets 00:00 ${tz}`,
      };
    }
    return {
      status: 'available',
      claimsInCurrentPeriod: claimsToday,
      nextEligibilityLabel: `Repeatable daily (${cap - claimsToday}/${cap} left · resets 00:00 ${tz})`,
    };
  }

  return {
    status: 'available',
    claimsInCurrentPeriod: 0,
    nextEligibilityLabel: 'Repeatable once per eligible session',
  };
}

function buildMilestoneStatuses(
  wallet: UserWalletRecord,
  config: CoinEconomyConfigBundle,
  nowMs: number
): MilestoneStatusSummary[] {
  return config.milestones.map((m) => {
    const eligibility = describeNextEligibility(m, wallet, nowMs);
    return {
      id: m.id,
      name: m.name,
      description: m.description,
      coins: m.coins,
      rewardClass: m.rewardClass,
      frequency: m.frequency,
      eligibleModes: m.eligibleModes,
      maxClaimsPerPeriod: m.maxClaimsPerPeriod,
      resetTimezone: m.resetTimezone,
      ...eligibility,
    };
  });
}

function creditVerifiedMilestonesInState(
  state: PersistedWalletState,
  input: CreditVerifiedMilestonesInput,
  config: CoinEconomyConfigBundle
): { outcome: CreditMilestoneRewardOutcome; dirty: boolean } {
  const nowMs = input.nowMs ?? Date.now();
  const wallet = getOrCreateUserWallet(state, input.userId);
  const idemKey = `${input.userId}:milestone_reward:${input.idempotencyKey}`;

  // 1. Exact idempotency replay -> return original credited milestones without mutating balance
  const existingTxIds = state.idempotency[idemKey];
  if (Array.isArray(existingTxIds)) {
    const existingTxs = existingTxIds
      .map((id) => findTxById(wallet, id))
      .filter((tx): tx is CoinWalletTransaction => Boolean(tx));
    const creditedCoins = existingTxs.reduce((sum, tx) => sum + tx.amount, 0);
    const awardedMilestones: AwardedMilestoneRecord[] = existingTxs.map((tx) => {
      const def = config.milestones.find((m) => m.id === tx.milestoneId);
      const elig = def
        ? describeNextEligibility(def, wallet, nowMs).nextEligibilityLabel
        : 'Credited';
      return {
        milestoneId: tx.milestoneId || 'unknown',
        name: tx.milestoneName || def?.name || 'Verified Milestone',
        coins: tx.amount,
        rewardClass: tx.rewardClass || def?.rewardClass || 'repeatable_gameplay',
        frequency: tx.frequency || def?.frequency || 'once_per_session',
        transactionId: tx.transactionId,
        nextEligibilityLabel: elig,
      };
    });

    return {
      outcome: {
        ok: true,
        balance: wallet.balance,
        creditedCoins,
        awardedMilestones,
        transactions: existingTxs.map((t) => ({ ...t })),
        milestones: buildMilestoneStatuses(wallet, config, nowMs),
        configVersion: config.configVersion,
        approvalStatus: config.approvalStatus,
        duplicate: true,
      },
      dirty: false,
    };
  }

  // 2. Evaluate qualifying milestones strictly from server-verified run facts
  const satisfied = evaluateVerifiedRunMilestones(
    {
      mode: input.mode,
      verifiedScore: input.verifiedScore,
      verifiedLines: input.verifiedLines,
      completedGame: input.completedGame,
      isSprint40Complete: input.isSprint40Complete,
      isUltra2MComplete: input.isUltra2MComplete,
    },
    config
  );

  const sessionClaimedSet = new Set(wallet.sessionClaimedMilestones[input.sessionId] || []);
  const newlyCreatedTxs: CoinWalletTransaction[] = [];
  const awardedMilestones: AwardedMilestoneRecord[] = [];
  let totalCredited = 0;

  for (const milestone of satisfied) {
    if (!Number.isInteger(milestone.coins) || milestone.coins <= 0) continue;

    // Enforce one-time account uniqueness (FE-017)
    if (milestone.rewardClass === 'one_time_account' || milestone.frequency === 'once_per_account') {
      if (wallet.claimedAccountMilestones[milestone.id]) {
        continue;
      }
    }

    // Enforce once-per-session uniqueness (prevents double award before & after revive on same session)
    if (sessionClaimedSet.has(milestone.id)) {
      continue;
    }

    // Enforce daily cap in configured reset timezone (FE-017)
    let dailyDateKey: string | null = null;
    if (milestone.frequency === 'once_per_day') {
      const tz = milestone.resetTimezone || config.defaultResetTimezone || 'UTC';
      dailyDateKey = formatDateKeyInTimezone(nowMs, tz);
      const countToday = wallet.dailyMilestoneClaims[milestone.id]?.[dailyDateKey] || 0;
      if (countToday >= Math.max(1, milestone.maxClaimsPerPeriod)) {
        continue;
      }
    }

    const nextBalance = wallet.balance + milestone.coins;
    const tx: CoinWalletTransaction = {
      transactionId: makeTxId('tx_ms'),
      userId: input.userId,
      sessionId: input.sessionId,
      idempotencyKey: input.idempotencyKey,
      type: 'milestone_reward',
      amount: milestone.coins,
      balanceAfter: nextBalance,
      mode: input.mode,
      milestoneId: milestone.id,
      milestoneName: milestone.name,
      rewardClass: milestone.rewardClass,
      frequency: milestone.frequency,
      configVersion: config.configVersion,
      approvalStatus: config.approvalStatus,
      createdAtMs: nowMs,
      metadata: {
        verifiedScore: Math.max(0, Math.floor(input.verifiedScore)),
        verifiedLines: Math.max(0, Math.floor(input.verifiedLines)),
      },
    };

    wallet.balance = nextBalance;
    totalCredited += milestone.coins;
    sessionClaimedSet.add(milestone.id);

    if (milestone.rewardClass === 'one_time_account' || milestone.frequency === 'once_per_account') {
      wallet.claimedAccountMilestones[milestone.id] = {
        transactionId: tx.transactionId,
        claimedAtMs: nowMs,
        sessionId: input.sessionId,
      };
    }

    if (dailyDateKey) {
      if (!wallet.dailyMilestoneClaims[milestone.id]) {
        wallet.dailyMilestoneClaims[milestone.id] = {};
      }
      wallet.dailyMilestoneClaims[milestone.id][dailyDateKey] =
        (wallet.dailyMilestoneClaims[milestone.id][dailyDateKey] || 0) + 1;
    }

    appendWalletTransaction(wallet, tx);
    newlyCreatedTxs.push(tx);

    const postEligibility = describeNextEligibility(milestone, wallet, nowMs);
    awardedMilestones.push({
      milestoneId: milestone.id,
      name: milestone.name,
      coins: milestone.coins,
      rewardClass: milestone.rewardClass,
      frequency: milestone.frequency,
      transactionId: tx.transactionId,
      nextEligibilityLabel: postEligibility.nextEligibilityLabel,
    });
  }

  if (totalCredited > 0) {
    const combinedTz = config.retentionPolicy?.resetTimezone || config.defaultResetTimezone || 'Asia/Kolkata';
    const combinedDayKey = formatDateKeyInTimezone(nowMs, combinedTz);
    wallet.dailyCombinedCoinsIssued[combinedDayKey] =
      (wallet.dailyCombinedCoinsIssued[combinedDayKey] || 0) + totalCredited;
  }

  wallet.sessionClaimedMilestones[input.sessionId] = Array.from(sessionClaimedSet);
  state.idempotency[idemKey] = newlyCreatedTxs.map((t) => t.transactionId);

  return {
    outcome: {
      ok: true,
      balance: wallet.balance,
      creditedCoins: totalCredited,
      awardedMilestones,
      transactions: newlyCreatedTxs.map((t) => ({ ...t })),
      milestones: buildMilestoneStatuses(wallet, config, nowMs),
      configVersion: config.configVersion,
      approvalStatus: config.approvalStatus,
      duplicate: false,
    },
    dirty: true,
  };
}

/**
 * v2.5 FIX-003 / DEV-056: Atomic combined retention + milestone reward settlement.
 * Evaluates repeatable gameplay retention and independently satisfied milestones from the same
 * verified replay facts while atomically enforcing per-session uniqueness, daily retention caps,
 * milestone frequency caps, and the account-level combined daily coin issuance cap in IST.
 */
function creditCombinedSessionRewardsInState(
  state: PersistedWalletState,
  input: CreditCombinedSessionRewardsInput,
  config: CoinEconomyConfigBundle
): { outcome: CreditCombinedSessionRewardsOutcome; dirty: boolean } {
  const nowMs = input.nowMs ?? Date.now();
  const wallet = getOrCreateUserWallet(state, input.userId);
  const rp = config.retentionPolicy;
  const resetTz = rp?.resetTimezone || config.defaultResetTimezone || 'Asia/Kolkata';
  const istDayKey = formatDateKeyInTimezone(nowMs, resetTz);
  const idemKey = `${input.userId}:session_settlement:${input.idempotencyKey}`;

  const currentRetentionStats = wallet.dailyRetentionStats[istDayKey] || { count: 0, coins: 0 };
  const currentCombinedIssued = wallet.dailyCombinedCoinsIssued[istDayKey] || 0;

  // 1. Exact idempotency replay -> return original committed settlement without mutating balance (AT-RWD-006)
  const existingTxIds = state.idempotency[idemKey];
  if (Array.isArray(existingTxIds)) {
    const existingTxs = existingTxIds
      .map((id) => findTxById(wallet, id))
      .filter((tx): tx is CoinWalletTransaction => Boolean(tx));
    const retentionCoins = existingTxs
      .filter((t) => t.type === 'retention_reward')
      .reduce((sum, t) => sum + t.amount, 0);
    const milestoneTxs = existingTxs.filter((t) => t.type === 'milestone_reward');
    const milestoneCoins = milestoneTxs.reduce((sum, t) => sum + t.amount, 0);
    const awardedMilestones: AwardedMilestoneRecord[] = milestoneTxs.map((tx) => {
      const def = config.milestones.find((m) => m.id === tx.milestoneId);
      const elig = def
        ? describeNextEligibility(def, wallet, nowMs).nextEligibilityLabel
        : 'Credited';
      return {
        milestoneId: tx.milestoneId || 'unknown',
        name: tx.milestoneName || def?.name || 'Verified Milestone',
        coins: tx.amount,
        rewardClass: tx.rewardClass || def?.rewardClass || 'repeatable_gameplay',
        frequency: tx.frequency || def?.frequency || 'once_per_session',
        transactionId: tx.transactionId,
        nextEligibilityLabel: elig,
      };
    });

    return {
      outcome: {
        ok: true,
        balance: wallet.balance,
        creditedCoins: retentionCoins + milestoneCoins,
        retentionCoins,
        milestoneCoins,
        awardedMilestones,
        transactions: existingTxs.map((t) => ({ ...t })),
        milestones: buildMilestoneStatuses(wallet, config, nowMs),
        configVersion: config.configVersion,
        approvalStatus: config.approvalStatus,
        duplicate: true,
        reasonCodes: ['IDEMPOTENT_REPLAY'],
        dailyRetentionCountAfter: currentRetentionStats.count,
        dailyRetentionCoinsAfter: currentRetentionStats.coins,
        dailyCombinedCoinsAfter: currentCombinedIssued,
      },
      dirty: false,
    };
  }

  const reasonCodes: string[] = [];
  const newlyCreatedTxs: CoinWalletTransaction[] = [];
  const awardedMilestones: AwardedMilestoneRecord[] = [];
  let retentionCoins = 0;
  let milestoneCoins = 0;
  let runningCombinedIssued = currentCombinedIssued;
  let runningRetentionCount = currentRetentionStats.count;
  let runningRetentionCoins = currentRetentionStats.coins;
  const combinedCap = Math.max(0, rp?.combinedDailyCoinIssuanceCap ?? 350);

  // 2. Repeatable Gameplay Retention Reward (PO-009, Section 37.1–37.2, AT-RWD-001..010)
  if (input.mode === 'zen' && !config.zenCoinEligible) {
    reasonCodes.push('ZEN_NOT_COIN_ELIGIBLE');
  } else if (!rp || !rp.enabled) {
    reasonCodes.push('RETENTION_REWARDS_DISABLED');
  } else if (!rp.eligibleModes.includes(input.mode)) {
    reasonCodes.push('MODE_NOT_RETENTION_ELIGIBLE');
  } else if (!input.retentionEligible) {
    reasonCodes.push(input.retentionIneligibleReason || 'SESSION_DID_NOT_MEET_RETENTION_THRESHOLD');
  } else if (wallet.sessionRetentionTx[input.sessionId]) {
    // Session-level uniqueness prevents a second retention reward even with a new idempotencyKey (AT-RWD-007)
    reasonCodes.push('SESSION_RETENTION_ALREADY_AWARDED');
  } else if (runningRetentionCount >= rp.dailyRetentionRewardCountCap) {
    reasonCodes.push('DAILY_RETENTION_COUNT_CAP_REACHED');
  } else if (runningRetentionCoins >= rp.dailyRetentionCoinCap) {
    reasonCodes.push('DAILY_RETENTION_COIN_CAP_REACHED');
  } else if (runningCombinedIssued >= combinedCap) {
    reasonCodes.push('COMBINED_DAILY_CAP_REACHED');
  } else {
    const retentionHeadroom = Math.max(0, rp.dailyRetentionCoinCap - runningRetentionCoins);
    const combinedHeadroom = Math.max(0, combinedCap - runningCombinedIssued);
    const awardAmount = Math.min(rp.coinsPerQualifyingSession, retentionHeadroom, combinedHeadroom);

    if (awardAmount <= 0) {
      reasonCodes.push('COMBINED_DAILY_CAP_REACHED');
    } else {
      if (awardAmount < rp.coinsPerQualifyingSession) {
        reasonCodes.push('RETENTION_PARTIALLY_CAPPED_BY_DAILY_LIMIT');
      }
      const nextBalance = wallet.balance + awardAmount;
      const retTx: CoinWalletTransaction = {
        transactionId: makeTxId('tx_ret'),
        userId: input.userId,
        sessionId: input.sessionId,
        idempotencyKey: input.idempotencyKey,
        type: 'retention_reward',
        amount: awardAmount,
        balanceAfter: nextBalance,
        mode: input.mode,
        milestoneId: 'gameplay_retention',
        milestoneName: 'Verified Gameplay Retention Reward',
        configVersion: config.configVersion,
        approvalStatus: config.approvalStatus,
        createdAtMs: nowMs,
        metadata: {
          verifiedScore: Math.max(0, Math.floor(input.verifiedScore)),
          verifiedLines: Math.max(0, Math.floor(input.verifiedLines)),
          piecesProcessed: Math.max(0, Math.floor(input.piecesProcessed)),
          elapsedMs: Math.max(0, Math.floor(input.elapsedMs)),
          istDayKey,
        },
      };

      wallet.balance = nextBalance;
      retentionCoins = awardAmount;
      runningRetentionCount += 1;
      runningRetentionCoins += awardAmount;
      runningCombinedIssued += awardAmount;
      wallet.sessionRetentionTx[input.sessionId] = retTx.transactionId;
      wallet.dailyRetentionStats[istDayKey] = {
        count: runningRetentionCount,
        coins: runningRetentionCoins,
      };
      appendWalletTransaction(wallet, retTx);
      newlyCreatedTxs.push(retTx);
    }
  }

  // 3. Independently satisfied Milestone Rewards (evaluated strictly from verified replay facts)
  const canEvaluateMilestones =
    !(input.mode === 'zen' && !config.zenCoinEligible) &&
    (retentionCoins === 0 || rp?.stackWithMilestones !== false);

  if (canEvaluateMilestones) {
    const satisfied = evaluateVerifiedRunMilestones(
      {
        mode: input.mode,
        verifiedScore: input.verifiedScore,
        verifiedLines: input.verifiedLines,
        completedGame: input.completedGame,
        isSprint40Complete: input.isSprint40Complete,
        isUltra2MComplete: input.isUltra2MComplete,
      },
      config
    );

    const sessionClaimedSet = new Set(wallet.sessionClaimedMilestones[input.sessionId] || []);

    for (const milestone of satisfied) {
      if (!Number.isInteger(milestone.coins) || milestone.coins <= 0) continue;

      if (milestone.rewardClass === 'one_time_account' || milestone.frequency === 'once_per_account') {
        if (wallet.claimedAccountMilestones[milestone.id]) continue;
      }

      if (sessionClaimedSet.has(milestone.id)) continue;

      let dailyDateKey: string | null = null;
      if (milestone.frequency === 'once_per_day') {
        const tz = milestone.resetTimezone || resetTz;
        dailyDateKey = formatDateKeyInTimezone(nowMs, tz);
        const countToday = wallet.dailyMilestoneClaims[milestone.id]?.[dailyDateKey] || 0;
        if (countToday >= Math.max(1, milestone.maxClaimsPerPeriod)) continue;
      }

      // Atomic combined daily cap check (AT-RWD-010): no transaction may cause account to exceed cap
      const combinedHeadroom = Math.max(0, combinedCap - runningCombinedIssued);
      if (combinedHeadroom <= 0) {
        if (!reasonCodes.includes('COMBINED_DAILY_CAP_REACHED')) {
          reasonCodes.push('COMBINED_DAILY_CAP_REACHED');
        }
        break;
      }
      if (milestone.coins > combinedHeadroom) {
        if (!reasonCodes.includes('COMBINED_DAILY_CAP_REACHED')) {
          reasonCodes.push('COMBINED_DAILY_CAP_REACHED');
        }
        continue;
      }

      const nextBalance = wallet.balance + milestone.coins;
      const msTx: CoinWalletTransaction = {
        transactionId: makeTxId('tx_ms'),
        userId: input.userId,
        sessionId: input.sessionId,
        idempotencyKey: input.idempotencyKey,
        type: 'milestone_reward',
        amount: milestone.coins,
        balanceAfter: nextBalance,
        mode: input.mode,
        milestoneId: milestone.id,
        milestoneName: milestone.name,
        rewardClass: milestone.rewardClass,
        frequency: milestone.frequency,
        configVersion: config.configVersion,
        approvalStatus: config.approvalStatus,
        createdAtMs: nowMs,
        metadata: {
          verifiedScore: Math.max(0, Math.floor(input.verifiedScore)),
          verifiedLines: Math.max(0, Math.floor(input.verifiedLines)),
          istDayKey,
        },
      };

      wallet.balance = nextBalance;
      milestoneCoins += milestone.coins;
      runningCombinedIssued += milestone.coins;
      sessionClaimedSet.add(milestone.id);

      if (milestone.rewardClass === 'one_time_account' || milestone.frequency === 'once_per_account') {
        wallet.claimedAccountMilestones[milestone.id] = {
          transactionId: msTx.transactionId,
          claimedAtMs: nowMs,
          sessionId: input.sessionId,
        };
      }

      if (dailyDateKey) {
        if (!wallet.dailyMilestoneClaims[milestone.id]) {
          wallet.dailyMilestoneClaims[milestone.id] = {};
        }
        wallet.dailyMilestoneClaims[milestone.id][dailyDateKey] =
          (wallet.dailyMilestoneClaims[milestone.id][dailyDateKey] || 0) + 1;
      }

      appendWalletTransaction(wallet, msTx);
      newlyCreatedTxs.push(msTx);

      const postEligibility = describeNextEligibility(milestone, wallet, nowMs);
      awardedMilestones.push({
        milestoneId: milestone.id,
        name: milestone.name,
        coins: milestone.coins,
        rewardClass: milestone.rewardClass,
        frequency: milestone.frequency,
        transactionId: msTx.transactionId,
        nextEligibilityLabel: postEligibility.nextEligibilityLabel,
      });
    }

    wallet.sessionClaimedMilestones[input.sessionId] = Array.from(sessionClaimedSet);
  }

  wallet.dailyCombinedCoinsIssued[istDayKey] = runningCombinedIssued;
  state.idempotency[idemKey] = newlyCreatedTxs.map((t) => t.transactionId);

  return {
    outcome: {
      ok: true,
      balance: wallet.balance,
      creditedCoins: retentionCoins + milestoneCoins,
      retentionCoins,
      milestoneCoins,
      awardedMilestones,
      transactions: newlyCreatedTxs.map((t) => ({ ...t })),
      milestones: buildMilestoneStatuses(wallet, config, nowMs),
      configVersion: config.configVersion,
      approvalStatus: config.approvalStatus,
      duplicate: false,
      reasonCodes,
      dailyRetentionCountAfter: runningRetentionCount,
      dailyRetentionCoinsAfter: runningRetentionCoins,
      dailyCombinedCoinsAfter: runningCombinedIssued,
    },
    dirty: true,
  };
}

function spendReviveInState(
  state: PersistedWalletState,
  input: SpendReviveInput,
  config: CoinEconomyConfigBundle
): { outcome: SpendReviveOutcome; dirty: boolean } {
  const nowMs = input.nowMs ?? Date.now();
  const costCoins = input.costCoins ?? config.reviveCostCoins;
  const wallet = getOrCreateUserWallet(state, input.userId);

  if (!Number.isInteger(costCoins) || costCoins <= 0) {
    return {
      outcome: { ok: false, reason: 'INVALID_COST', balance: wallet.balance, costCoins },
      dirty: false,
    };
  }

  const idemKey = `${input.userId}:revive:${input.idempotencyKey}`;
  const existingIds = state.idempotency[idemKey];
  if (Array.isArray(existingIds) && existingIds[0]) {
    const existingTx = findTxById(wallet, existingIds[0]);
    if (existingTx) {
      return {
        outcome: {
          ok: true,
          balance: wallet.balance,
          costCoins,
          transaction: { ...existingTx },
          duplicate: true,
        },
        dirty: false,
      };
    }
  }

  // Strictly enforce at most 1 revive spend per session (Section 5.2)
  if (wallet.sessionReviveTx[input.sessionId]) {
    return {
      outcome: {
        ok: false,
        reason: 'REVIVE_ALREADY_USED',
        balance: wallet.balance,
        costCoins,
      },
      dirty: false,
    };
  }

  if (wallet.balance < costCoins) {
    return {
      outcome: {
        ok: false,
        reason: 'INSUFFICIENT_COINS',
        balance: wallet.balance,
        costCoins,
      },
      dirty: false,
    };
  }

  const nextBalance = wallet.balance - costCoins;
  const tx: CoinWalletTransaction = {
    transactionId: makeTxId('tx_rev'),
    userId: input.userId,
    sessionId: input.sessionId,
    idempotencyKey: input.idempotencyKey,
    type: 'revive_spend',
    amount: -costCoins,
    balanceAfter: nextBalance,
    mode: input.mode,
    configVersion: config.configVersion,
    approvalStatus: config.approvalStatus,
    createdAtMs: nowMs,
    metadata: {
      reviveNumber: 1,
      clearTopOccupiedRows: config.reviveClearTopOccupiedRows,
    },
  };

  wallet.balance = nextBalance;
  wallet.sessionReviveTx[input.sessionId] = tx.transactionId;
  appendWalletTransaction(wallet, tx);
  state.idempotency[idemKey] = [tx.transactionId];

  return {
    outcome: {
      ok: true,
      balance: wallet.balance,
      costCoins,
      transaction: { ...tx },
      duplicate: false,
    },
    dirty: true,
  };
}

function refundReviveInState(
  state: PersistedWalletState,
  params: {
    userId: string;
    sessionId: string;
    originalTransactionId: string;
    costCoins: number;
    nowMs?: number;
  },
  config: CoinEconomyConfigBundle
): { balance: number; transaction: CoinWalletTransaction } {
  const nowMs = params.nowMs ?? Date.now();
  const wallet = getOrCreateUserWallet(state, params.userId);
  const nextBalance = wallet.balance + params.costCoins;
  const tx: CoinWalletTransaction = {
    transactionId: makeTxId('tx_ref'),
    userId: params.userId,
    sessionId: params.sessionId,
    idempotencyKey: `refund_${params.originalTransactionId}`,
    type: 'revive_refund',
    amount: params.costCoins,
    balanceAfter: nextBalance,
    configVersion: config.configVersion,
    approvalStatus: config.approvalStatus,
    createdAtMs: nowMs,
    metadata: {
      refundedTransactionId: params.originalTransactionId,
    },
  };

  wallet.balance = nextBalance;
  delete wallet.sessionReviveTx[params.sessionId];
  appendWalletTransaction(wallet, tx);

  return { balance: wallet.balance, transaction: { ...tx } };
}

function creditProgramRewardInState(
  state: PersistedWalletState,
  input: CreditProgramRewardInput,
  config: CoinEconomyConfigBundle
): { outcome: CreditProgramRewardOutcome; dirty: boolean } {
  const nowMs = input.nowMs ?? Date.now();
  const wallet = getOrCreateUserWallet(state, input.userId);
  const idemKey = `${input.userId}:${input.type}:${input.idempotencyKey}`;

  const existingIds = state.idempotency[idemKey];
  if (Array.isArray(existingIds) && existingIds[0]) {
    const existingTx = findTxById(wallet, existingIds[0]);
    if (existingTx) {
      return {
        outcome: {
          ok: true,
          balance: wallet.balance,
          creditedCoins: existingTx.amount,
          transaction: { ...existingTx },
          duplicate: true,
        },
        dirty: false,
      };
    }
  }

  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    return {
      outcome: {
        ok: false,
        balance: wallet.balance,
        creditedCoins: 0,
        transaction: null,
        duplicate: false,
      },
      dirty: false,
    };
  }

  const prefixMap: Record<ProgramRewardType, string> = {
    achievement_reward: 'tx_ach',
    mission_reward: 'tx_mis',
    lucky_draw_reward: 'tx_drw',
    streak_reward: 'tx_str',
    treasure_trail_reward: 'tx_trl',
    tournament_reward: 'tx_trn',
    event_reward: 'tx_evt',
  };

  const nextBalance = wallet.balance + input.amount;
  const tx: CoinWalletTransaction = {
    transactionId: makeTxId(prefixMap[input.type] || 'tx_rew'),
    userId: input.userId,
    sessionId: input.sessionId,
    idempotencyKey: input.idempotencyKey,
    type: input.type,
    amount: input.amount,
    balanceAfter: nextBalance,
    milestoneId: input.referenceId,
    milestoneName: input.label,
    configVersion: input.featureVersion || config.configVersion,
    approvalStatus: config.approvalStatus,
    createdAtMs: nowMs,
    metadata: {
      ...(input.eventId ? { eventId: input.eventId } : {}),
      ...(input.eligibilityEvidence ? { eligibilityEvidence: input.eligibilityEvidence } : {}),
      status: 'committed',
    },
  };

  wallet.balance = nextBalance;
  const combinedTz = config.retentionPolicy?.resetTimezone || config.defaultResetTimezone || 'Asia/Kolkata';
  const combinedDayKey = formatDateKeyInTimezone(nowMs, combinedTz);
  wallet.dailyCombinedCoinsIssued[combinedDayKey] =
    (wallet.dailyCombinedCoinsIssued[combinedDayKey] || 0) + input.amount;
  appendWalletTransaction(wallet, tx);
  state.idempotency[idemKey] = [tx.transactionId];

  return {
    outcome: {
      ok: true,
      balance: wallet.balance,
      creditedCoins: input.amount,
      transaction: { ...tx },
      duplicate: false,
    },
    dirty: true,
  };
}

function spendCosmeticInState(
  state: PersistedWalletState,
  input: SpendCosmeticInput,
  config: CoinEconomyConfigBundle
): { outcome: SpendCosmeticOutcome; dirty: boolean } {
  const nowMs = input.nowMs ?? Date.now();
  const wallet = getOrCreateUserWallet(state, input.userId);
  const priceCoins = input.priceCoins;

  if (!Number.isInteger(priceCoins) || priceCoins <= 0) {
    return {
      outcome: { ok: false, reason: 'INVALID_PRICE', balance: wallet.balance, priceCoins },
      dirty: false,
    };
  }

  const idemKey = `${input.userId}:cosmetic:${input.idempotencyKey}`;
  const existingIds = state.idempotency[idemKey];
  if (Array.isArray(existingIds) && existingIds[0]) {
    const existingTx = findTxById(wallet, existingIds[0]);
    if (existingTx) {
      return {
        outcome: {
          ok: true,
          balance: wallet.balance,
          priceCoins,
          transaction: { ...existingTx },
          duplicate: true,
        },
        dirty: false,
      };
    }
  }

  if (wallet.purchasedCosmetics[input.itemId]) {
    return {
      outcome: { ok: false, reason: 'ALREADY_OWNED', balance: wallet.balance, priceCoins },
      dirty: false,
    };
  }

  if (wallet.balance < priceCoins) {
    return {
      outcome: { ok: false, reason: 'INSUFFICIENT_COINS', balance: wallet.balance, priceCoins },
      dirty: false,
    };
  }

  const nextBalance = wallet.balance - priceCoins;
  const tx: CoinWalletTransaction = {
    transactionId: makeTxId('tx_cos'),
    userId: input.userId,
    sessionId: `shop_${input.itemId}`,
    idempotencyKey: input.idempotencyKey,
    type: 'cosmetic_purchase',
    amount: -priceCoins,
    balanceAfter: nextBalance,
    milestoneId: input.itemId,
    milestoneName: input.itemName,
    configVersion: config.configVersion,
    approvalStatus: config.approvalStatus,
    createdAtMs: nowMs,
    metadata: { cosmeticOnly: true },
  };

  wallet.balance = nextBalance;
  wallet.purchasedCosmetics[input.itemId] = tx.transactionId;
  appendWalletTransaction(wallet, tx);
  state.idempotency[idemKey] = [tx.transactionId];

  return {
    outcome: {
      ok: true,
      balance: wallet.balance,
      priceCoins,
      transaction: { ...tx },
      duplicate: false,
    },
    dirty: true,
  };
}

function recordManualAdjustmentInState(
  state: PersistedWalletState,
  input: ManualAdjustmentInput,
  config: CoinEconomyConfigBundle
): { outcome: ManualAdjustmentOutcome; dirty: boolean } {
  const nowMs = input.nowMs ?? Date.now();
  const wallet = getOrCreateUserWallet(state, input.userId);
  if (!input.operatorId?.trim() || !input.reason?.trim()) {
    return {
      outcome: { ok: false, balance: wallet.balance, transaction: null, duplicate: false, reason: 'OPERATOR_AND_REASON_REQUIRED' },
      dirty: false,
    };
  }
  if (!Number.isInteger(input.amount) || input.amount === 0) {
    return {
      outcome: { ok: false, balance: wallet.balance, transaction: null, duplicate: false, reason: 'INVALID_ADJUSTMENT_AMOUNT' },
      dirty: false,
    };
  }

  const idemKey = `${input.userId}:manual_adjustment:${input.idempotencyKey}`;
  const existingIds = state.idempotency[idemKey];
  if (Array.isArray(existingIds) && existingIds[0]) {
    const existingTx = findTxById(wallet, existingIds[0]);
    if (existingTx) {
      return {
        outcome: { ok: true, balance: wallet.balance, transaction: { ...existingTx }, duplicate: true },
        dirty: false,
      };
    }
  }

  const nextBalance = wallet.balance + input.amount;
  if (nextBalance < 0) {
    return {
      outcome: { ok: false, balance: wallet.balance, transaction: null, duplicate: false, reason: 'NEGATIVE_BALANCE_FORBIDDEN' },
      dirty: false,
    };
  }

  const tx: CoinWalletTransaction = {
    transactionId: makeTxId('tx_adj'),
    userId: input.userId,
    sessionId: `manual_${input.idempotencyKey}`,
    idempotencyKey: input.idempotencyKey,
    type: 'manual_adjustment',
    amount: input.amount,
    balanceAfter: nextBalance,
    milestoneName: `Manual Adjustment: ${input.reason.trim().slice(0, 80)}`,
    configVersion: config.configVersion,
    approvalStatus: config.approvalStatus,
    createdAtMs: nowMs,
    metadata: {
      operatorId: input.operatorId.trim().slice(0, 64),
      reason: input.reason.trim().slice(0, 160),
    },
  };

  wallet.balance = nextBalance;
  appendWalletTransaction(wallet, tx);
  state.idempotency[idemKey] = [tx.transactionId];

  return {
    outcome: { ok: true, balance: wallet.balance, transaction: { ...tx }, duplicate: false },
    dirty: true,
  };
}

function reconcileUserLedgerInState(
  state: PersistedWalletState,
  userId: string
): LedgerReconciliationResult {
  const wallet = normalizeUserWallet(state.users[userId]);
  const activeSum = wallet.transactions.reduce((sum, tx) => sum + tx.amount, 0);
  const ledgerSum = wallet.archivedLedgerSum + activeSum;
  const discrepancy = wallet.balance - ledgerSum;
  return {
    ok: discrepancy === 0 && wallet.balance >= 0,
    userId,
    balance: wallet.balance,
    ledgerSum,
    discrepancy,
    transactionCount: wallet.transactions.length,
  };
}

function reconcileAllLedgersInState(state: PersistedWalletState): {
  ok: boolean;
  checkedUsers: number;
  mismatches: LedgerReconciliationResult[];
} {
  const userIds = Object.keys(state.users);
  const mismatches: LedgerReconciliationResult[] = [];
  for (const uid of userIds) {
    const r = reconcileUserLedgerInState(state, uid);
    if (!r.ok) {
      mismatches.push(r);
    }
  }
  return {
    ok: mismatches.length === 0,
    checkedUsers: userIds.length,
    mismatches,
  };
}

function buildSnapshot(
  state: PersistedWalletState,
  userId: string,
  config: CoinEconomyConfigBundle,
  nowMs: number
): CoinWalletSnapshot {
  const wallet = normalizeUserWallet(state.users[userId]);
  return {
    userId,
    balance: wallet.balance,
    transactions: wallet.transactions.map((t) => ({ ...t })),
    milestones: buildMilestoneStatuses(wallet, config, nowMs),
    reviveCostCoins: config.reviveCostCoins,
    maxRevivesPerSession: config.maxRevivesPerSession,
    configVersion: config.configVersion,
    approvalStatus: config.approvalStatus,
    freeToPlayPolicy: config.freeToPlayPolicy,
  };
}

/**
 * Ephemeral in-memory wallet store for isolated unit tests
 */
export class MemoryCoinWalletStore implements DurableCoinWalletStore {
  private state: PersistedWalletState = emptyWalletState();
  private readonly config: CoinEconomyConfigBundle;

  constructor(config: CoinEconomyConfigBundle = ACTIVE_COIN_ECONOMY_CONFIG) {
    this.config = config;
  }

  getWallet(userId: string, nowMs = Date.now()): CoinWalletSnapshot {
    return buildSnapshot(this.state, userId, this.config, nowMs);
  }

  creditVerifiedMilestonesAtomically(
    input: CreditVerifiedMilestonesInput
  ): CreditMilestoneRewardOutcome {
    return creditVerifiedMilestonesInState(this.state, input, this.config).outcome;
  }

  creditCombinedSessionRewardsAtomically(
    input: CreditCombinedSessionRewardsInput
  ): CreditCombinedSessionRewardsOutcome {
    return creditCombinedSessionRewardsInState(this.state, input, this.config).outcome;
  }

  creditProgramRewardAtomically(
    input: CreditProgramRewardInput
  ): CreditProgramRewardOutcome {
    return creditProgramRewardInState(this.state, input, this.config).outcome;
  }

  spendCosmeticAtomically(input: SpendCosmeticInput): SpendCosmeticOutcome {
    return spendCosmeticInState(this.state, input, this.config).outcome;
  }

  spendReviveAtomically(input: SpendReviveInput): SpendReviveOutcome {
    return spendReviveInState(this.state, input, this.config).outcome;
  }

  refundReviveAtomically(params: {
    userId: string;
    sessionId: string;
    originalTransactionId: string;
    costCoins: number;
    nowMs?: number;
  }): { balance: number; transaction: CoinWalletTransaction } {
    return refundReviveInState(this.state, params, this.config);
  }

  recordManualAdjustmentAtomically(input: ManualAdjustmentInput): ManualAdjustmentOutcome {
    return recordManualAdjustmentInState(this.state, input, this.config).outcome;
  }

  reconcileUserLedger(userId: string): LedgerReconciliationResult {
    return reconcileUserLedgerInState(this.state, userId);
  }

  reconcileAllLedgers(): { ok: boolean; checkedUsers: number; mismatches: LedgerReconciliationResult[] } {
    return reconcileAllLedgersInState(this.state);
  }
}

/**
 * Durable file-backed Gold Coin Wallet store with exclusive lockfile + atomic temp-file rename.
 * - Survives server restarts and supports multi-instance shared storage.
 * - Guarantees atomic milestone claims, daily/account caps, coin deductions, and ledger reconciliation.
 */
export class FileBackedCoinWalletStore implements DurableCoinWalletStore {
  private readonly filePath: string;
  private readonly lockPath: string;
  private readonly config: CoinEconomyConfigBundle;

  constructor(options?: { filePath?: string; config?: CoinEconomyConfigBundle }) {
    this.filePath = resolveDurableStorePath({
      envVar: 'COIN_WALLET_STORE_PATH',
      defaultFileName: 'blocato-arcade-coin-wallet-store.json',
      explicitPath: options?.filePath,
    });
    this.lockPath = `${this.filePath}.lock`;
    this.config = options?.config || ACTIVE_COIN_ECONOMY_CONFIG;
  }

  getFilePath(): string {
    return this.filePath;
  }

  private ensureDirectory(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private acquireLock(timeoutMs = 2000): void {
    this.ensureDirectory();
    const deadline = Date.now() + timeoutMs;
    const staleThresholdMs = 5000;

    while (true) {
      try {
        const fd = fs.openSync(this.lockPath, 'wx');
        fs.writeSync(fd, `${process.pid}:${Date.now()}`);
        fs.closeSync(fd);
        return;
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EEXIST') throw err;
        try {
          const stat = fs.statSync(this.lockPath);
          if (Date.now() - stat.mtimeMs > staleThresholdMs) {
            fs.unlinkSync(this.lockPath);
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() > deadline) {
          throw new Error('Timed out acquiring durable coin wallet store lock.');
        }
        if (typeof SharedArrayBuffer !== 'undefined') {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
        }
      }
    }
  }

  private releaseLock(): void {
    try {
      fs.unlinkSync(this.lockPath);
    } catch {
      // Already released
    }
  }

  private readStateUnsafe(): PersistedWalletState {
    if (!fs.existsSync(this.filePath)) {
      return emptyWalletState();
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.trim()) return emptyWalletState();
      const parsed = JSON.parse(raw) as {
        users?: Record<string, Partial<UserWalletRecord>>;
        idempotency?: Record<string, string | string[]>;
      };

      const users: Record<string, UserWalletRecord> = {};
      if (parsed.users && typeof parsed.users === 'object') {
        for (const [uid, rec] of Object.entries(parsed.users)) {
          users[uid] = normalizeUserWallet(rec);
        }
      }

      const idempotency: Record<string, string[]> = {};
      if (parsed.idempotency && typeof parsed.idempotency === 'object') {
        for (const [k, v] of Object.entries(parsed.idempotency)) {
          idempotency[k] = Array.isArray(v) ? v : typeof v === 'string' ? [v] : [];
        }
      }

      return { version: 2, users, idempotency };
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : 'parse_error';
      throw new StoreCorruptionError('CoinWalletStore', this.filePath, detail);
    }
  }

  private writeStateAtomicUnsafe(state: PersistedWalletState): void {
    this.ensureDirectory();
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  private withExclusiveTransaction<T>(
    fn: (state: PersistedWalletState) => { result: T; dirty: boolean }
  ): T {
    this.acquireLock();
    try {
      const state = this.readStateUnsafe();
      const { result, dirty } = fn(state);
      if (dirty) {
        this.writeStateAtomicUnsafe(state);
      }
      return result;
    } finally {
      this.releaseLock();
    }
  }

  getWallet(userId: string, nowMs = Date.now()): CoinWalletSnapshot {
    return this.withExclusiveTransaction((state) => ({
      result: buildSnapshot(state, userId, this.config, nowMs),
      dirty: false,
    }));
  }

  creditVerifiedMilestonesAtomically(
    input: CreditVerifiedMilestonesInput
  ): CreditMilestoneRewardOutcome {
    return this.withExclusiveTransaction((state) => {
      const { outcome, dirty } = creditVerifiedMilestonesInState(state, input, this.config);
      return { result: outcome, dirty };
    });
  }

  creditCombinedSessionRewardsAtomically(
    input: CreditCombinedSessionRewardsInput
  ): CreditCombinedSessionRewardsOutcome {
    return this.withExclusiveTransaction((state) => {
      const { outcome, dirty } = creditCombinedSessionRewardsInState(state, input, this.config);
      return { result: outcome, dirty };
    });
  }

  creditProgramRewardAtomically(
    input: CreditProgramRewardInput
  ): CreditProgramRewardOutcome {
    return this.withExclusiveTransaction((state) => {
      const { outcome, dirty } = creditProgramRewardInState(state, input, this.config);
      return { result: outcome, dirty };
    });
  }

  spendCosmeticAtomically(input: SpendCosmeticInput): SpendCosmeticOutcome {
    return this.withExclusiveTransaction((state) => {
      const { outcome, dirty } = spendCosmeticInState(state, input, this.config);
      return { result: outcome, dirty };
    });
  }

  spendReviveAtomically(input: SpendReviveInput): SpendReviveOutcome {
    return this.withExclusiveTransaction((state) => {
      const { outcome, dirty } = spendReviveInState(state, input, this.config);
      return { result: outcome, dirty };
    });
  }

  refundReviveAtomically(params: {
    userId: string;
    sessionId: string;
    originalTransactionId: string;
    costCoins: number;
    nowMs?: number;
  }): { balance: number; transaction: CoinWalletTransaction } {
    return this.withExclusiveTransaction((state) => ({
      result: refundReviveInState(state, params, this.config),
      dirty: true,
    }));
  }

  recordManualAdjustmentAtomically(input: ManualAdjustmentInput): ManualAdjustmentOutcome {
    return this.withExclusiveTransaction((state) => {
      const { outcome, dirty } = recordManualAdjustmentInState(state, input, this.config);
      return { result: outcome, dirty };
    });
  }

  reconcileUserLedger(userId: string): LedgerReconciliationResult {
    return this.withExclusiveTransaction((state) => ({
      result: reconcileUserLedgerInState(state, userId),
      dirty: false,
    }));
  }

  reconcileAllLedgers(): { ok: boolean; checkedUsers: number; mismatches: LedgerReconciliationResult[] } {
    return this.withExclusiveTransaction((state) => ({
      result: reconcileAllLedgersInState(state),
      dirty: false,
    }));
  }
}

export const coinWalletStore = new FileBackedCoinWalletStore();
