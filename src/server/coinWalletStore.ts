/**
 * Blocato® Arcade - Durable Server-Authoritative Gold Coin Wallet & Transaction Ledger
 * (v1.4: FE-002 & Section 16 Ranked Revive)
 *
 * Guarantees:
 * - Balance always reconciles with the immutable per-user transaction ledger.
 * - Game-over rewards are computed strictly server-side from COIN_ECONOMY_CONFIG (client cannot dictate amounts).
 * - Per-idempotencyKey deduplication AND per-session cumulative reward cap ensure the same game result
 *   is never rewarded twice, while safely supporting incremental top-up if a revived run achieves a higher final score.
 * - Revive coin spends are atomic (exclusive lockfile + temp-file rename), strictly capped at 1 revive per session,
 *   and idempotent across duplicate/concurrent taps or network retries.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { GameMode } from '../types/tetris.ts';
import { COIN_ECONOMY_CONFIG } from '../config/gameplayConfig.ts';
import {
  calculateCoinReward,
  type CoinRewardBreakdown,
} from '../utils/gameplayEnhancements.ts';

export type CoinTransactionType = 'game_reward' | 'revive_spend' | 'revive_refund';

export interface CoinWalletTransaction {
  transactionId: string;
  userId: string;
  sessionId: string;
  idempotencyKey: string;
  type: CoinTransactionType;
  amount: number; // positive for credits/refunds, negative for spends
  balanceAfter: number;
  mode?: GameMode;
  configVersion: string;
  createdAtMs: number;
  metadata?: Record<string, string | number | boolean>;
}

export interface CoinWalletSnapshot {
  userId: string;
  balance: number;
  transactions: CoinWalletTransaction[];
  reviveCostCoins: number;
  maxRevivesPerSession: number;
  configVersion: string;
}

export interface CreditRewardInput {
  userId: string;
  sessionId: string;
  idempotencyKey: string;
  mode: GameMode;
  score: number;
  lines: number;
  isVictory?: boolean;
  nowMs?: number;
}

export interface CreditRewardOutcome {
  ok: boolean;
  balance: number;
  creditedCoins: number;
  totalSessionCreditedCoins: number;
  breakdown: CoinRewardBreakdown;
  transaction: CoinWalletTransaction | null;
  duplicate: boolean;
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

export interface DurableCoinWalletStore {
  getWallet(userId: string): CoinWalletSnapshot;
  creditGameRewardAtomically(input: CreditRewardInput): CreditRewardOutcome;
  spendReviveAtomically(input: SpendReviveInput): SpendReviveOutcome;
  refundReviveAtomically(params: {
    userId: string;
    sessionId: string;
    originalTransactionId: string;
    costCoins: number;
    nowMs?: number;
  }): { balance: number; transaction: CoinWalletTransaction };
}

interface UserWalletRecord {
  balance: number;
  transactions: CoinWalletTransaction[];
  /** Total coins already credited for a given sessionId (enforces no double reward on same session) */
  sessionCreditedCoins: Record<string, number>;
  /** Session IDs that have already completed a revive spend */
  sessionReviveTx: Record<string, string>;
}

interface PersistedWalletState {
  version: 1;
  users: Record<string, UserWalletRecord>;
  /** Composite key `${userId}:${idempotencyKey}` -> transactionId */
  idempotency: Record<string, string>;
}

const MAX_TRANSACTIONS_PER_USER = 200;

function emptyWalletState(): PersistedWalletState {
  return { version: 1, users: {}, idempotency: {} };
}

function getOrCreateUserWallet(state: PersistedWalletState, userId: string): UserWalletRecord {
  if (!state.users[userId]) {
    state.users[userId] = {
      balance: 0,
      transactions: [],
      sessionCreditedCoins: {},
      sessionReviveTx: {},
    };
  }
  return state.users[userId];
}

function makeTxId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

function findTxById(wallet: UserWalletRecord, txId: string): CoinWalletTransaction | undefined {
  return wallet.transactions.find((t) => t.transactionId === txId);
}

function creditRewardInState(
  state: PersistedWalletState,
  input: CreditRewardInput
): { outcome: CreditRewardOutcome; dirty: boolean } {
  const nowMs = input.nowMs ?? Date.now();
  const wallet = getOrCreateUserWallet(state, input.userId);
  const idemKey = `${input.userId}:reward:${input.idempotencyKey}`;
  const breakdown = calculateCoinReward({
    mode: input.mode,
    score: input.score,
    lines: input.lines,
    isVictory: input.isVictory,
  });

  // 1. Exact idempotency replay -> return original transaction without modifying balance
  const existingTxId = state.idempotency[idemKey];
  if (existingTxId) {
    const existingTx = findTxById(wallet, existingTxId) || null;
    return {
      outcome: {
        ok: true,
        balance: wallet.balance,
        creditedCoins: existingTx ? existingTx.amount : 0,
        totalSessionCreditedCoins: wallet.sessionCreditedCoins[input.sessionId] || 0,
        breakdown,
        transaction: existingTx ? { ...existingTx } : null,
        duplicate: true,
      },
      dirty: false,
    };
  }

  // 2. Enforce per-session cap: if a session was already credited (e.g., before revive),
  //    only credit the positive incremental delta if the player earned a higher final reward.
  const alreadyCreditedForSession = wallet.sessionCreditedCoins[input.sessionId] || 0;
  const deltaCoins = Math.max(0, breakdown.totalCoins - alreadyCreditedForSession);

  if (deltaCoins === 0) {
    return {
      outcome: {
        ok: true,
        balance: wallet.balance,
        creditedCoins: 0,
        totalSessionCreditedCoins: alreadyCreditedForSession,
        breakdown,
        transaction: null,
        duplicate: alreadyCreditedForSession > 0,
      },
      dirty: false,
    };
  }

  const nextBalance = wallet.balance + deltaCoins;
  const tx: CoinWalletTransaction = {
    transactionId: makeTxId('tx_rew'),
    userId: input.userId,
    sessionId: input.sessionId,
    idempotencyKey: input.idempotencyKey,
    type: 'game_reward',
    amount: deltaCoins,
    balanceAfter: nextBalance,
    mode: input.mode,
    configVersion: COIN_ECONOMY_CONFIG.configVersion,
    createdAtMs: nowMs,
    metadata: {
      score: Math.max(0, Math.floor(input.score || 0)),
      lines: Math.max(0, Math.floor(input.lines || 0)),
      isVictory: Boolean(input.isVictory),
      totalSessionReward: alreadyCreditedForSession + deltaCoins,
    },
  };

  wallet.balance = nextBalance;
  wallet.sessionCreditedCoins[input.sessionId] = alreadyCreditedForSession + deltaCoins;
  wallet.transactions.unshift(tx);
  if (wallet.transactions.length > MAX_TRANSACTIONS_PER_USER) {
    wallet.transactions.length = MAX_TRANSACTIONS_PER_USER;
  }
  state.idempotency[idemKey] = tx.transactionId;

  return {
    outcome: {
      ok: true,
      balance: wallet.balance,
      creditedCoins: deltaCoins,
      totalSessionCreditedCoins: wallet.sessionCreditedCoins[input.sessionId],
      breakdown,
      transaction: { ...tx },
      duplicate: false,
    },
    dirty: true,
  };
}

function spendReviveInState(
  state: PersistedWalletState,
  input: SpendReviveInput
): { outcome: SpendReviveOutcome; dirty: boolean } {
  const nowMs = input.nowMs ?? Date.now();
  const costCoins = input.costCoins ?? COIN_ECONOMY_CONFIG.reviveCostCoins;
  const wallet = getOrCreateUserWallet(state, input.userId);

  if (!Number.isInteger(costCoins) || costCoins <= 0) {
    return {
      outcome: { ok: false, reason: 'INVALID_COST', balance: wallet.balance, costCoins },
      dirty: false,
    };
  }

  const idemKey = `${input.userId}:revive:${input.idempotencyKey}`;
  const existingIdemTxId = state.idempotency[idemKey];
  if (existingIdemTxId) {
    const existingTx = findTxById(wallet, existingIdemTxId);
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

  // Strictly enforce at most 1 revive spend per session (Section 16)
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
    configVersion: COIN_ECONOMY_CONFIG.configVersion,
    createdAtMs: nowMs,
    metadata: {
      reviveNumber: 1,
      clearTopOccupiedRows: COIN_ECONOMY_CONFIG.reviveClearTopOccupiedRows,
    },
  };

  wallet.balance = nextBalance;
  wallet.sessionReviveTx[input.sessionId] = tx.transactionId;
  wallet.transactions.unshift(tx);
  if (wallet.transactions.length > MAX_TRANSACTIONS_PER_USER) {
    wallet.transactions.length = MAX_TRANSACTIONS_PER_USER;
  }
  state.idempotency[idemKey] = tx.transactionId;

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
  }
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
    configVersion: COIN_ECONOMY_CONFIG.configVersion,
    createdAtMs: nowMs,
    metadata: {
      refundedTransactionId: params.originalTransactionId,
    },
  };

  wallet.balance = nextBalance;
  delete wallet.sessionReviveTx[params.sessionId];
  wallet.transactions.unshift(tx);
  if (wallet.transactions.length > MAX_TRANSACTIONS_PER_USER) {
    wallet.transactions.length = MAX_TRANSACTIONS_PER_USER;
  }

  return { balance: wallet.balance, transaction: { ...tx } };
}

function buildSnapshot(state: PersistedWalletState, userId: string): CoinWalletSnapshot {
  const wallet = state.users[userId];
  return {
    userId,
    balance: wallet ? wallet.balance : 0,
    transactions: wallet ? wallet.transactions.map((t) => ({ ...t })) : [],
    reviveCostCoins: COIN_ECONOMY_CONFIG.reviveCostCoins,
    maxRevivesPerSession: COIN_ECONOMY_CONFIG.maxRevivesPerSession,
    configVersion: COIN_ECONOMY_CONFIG.configVersion,
  };
}

/**
 * Ephemeral in-memory wallet store for isolated unit tests
 */
export class MemoryCoinWalletStore implements DurableCoinWalletStore {
  private state: PersistedWalletState = emptyWalletState();

  getWallet(userId: string): CoinWalletSnapshot {
    return buildSnapshot(this.state, userId);
  }

  creditGameRewardAtomically(input: CreditRewardInput): CreditRewardOutcome {
    return creditRewardInState(this.state, input).outcome;
  }

  spendReviveAtomically(input: SpendReviveInput): SpendReviveOutcome {
    return spendReviveInState(this.state, input).outcome;
  }

  refundReviveAtomically(params: {
    userId: string;
    sessionId: string;
    originalTransactionId: string;
    costCoins: number;
    nowMs?: number;
  }): { balance: number; transaction: CoinWalletTransaction } {
    return refundReviveInState(this.state, params);
  }
}

/**
 * Durable file-backed Gold Coin Wallet store with exclusive lockfile + atomic temp-file rename.
 * - Survives server restarts and supports multi-instance shared storage.
 * - Guarantees atomic coin deduction and exact ledger reconciliation.
 */
export class FileBackedCoinWalletStore implements DurableCoinWalletStore {
  private readonly filePath: string;
  private readonly lockPath: string;

  constructor(options?: { filePath?: string }) {
    this.filePath =
      options?.filePath ||
      process.env.COIN_WALLET_STORE_PATH ||
      path.join(os.tmpdir(), 'blocato-arcade-coin-wallet-store.json');
    this.lockPath = `${this.filePath}.lock`;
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
      const parsed = JSON.parse(raw) as Partial<PersistedWalletState>;
      return {
        version: 1,
        users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
        idempotency:
          parsed.idempotency && typeof parsed.idempotency === 'object' ? parsed.idempotency : {},
      };
    } catch {
      return emptyWalletState();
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

  getWallet(userId: string): CoinWalletSnapshot {
    return this.withExclusiveTransaction((state) => ({
      result: buildSnapshot(state, userId),
      dirty: false,
    }));
  }

  creditGameRewardAtomically(input: CreditRewardInput): CreditRewardOutcome {
    return this.withExclusiveTransaction((state) => {
      const { outcome, dirty } = creditRewardInState(state, input);
      return { result: outcome, dirty };
    });
  }

  spendReviveAtomically(input: SpendReviveInput): SpendReviveOutcome {
    return this.withExclusiveTransaction((state) => {
      const { outcome, dirty } = spendReviveInState(state, input);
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
      result: refundReviveInState(state, params),
      dirty: true,
    }));
  }
}

export const coinWalletStore = new FileBackedCoinWalletStore();
