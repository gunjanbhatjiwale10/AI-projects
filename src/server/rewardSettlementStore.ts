/**
 * Blocato® Arcade - Durable Server-Side Reward Settlement Outbox & Policy Engine
 * (v2.5: PO-009..PO-012, Section 37.2, FIX-001, FIX-003, FIX-004, DEV-055..DEV-058, Section 41)
 *
 * Guarantees:
 * - Every verified score session persists an immutable settlement intent keyed by
 *   `userId + sessionId + policyVersion` BEFORE wallet crediting.
 * - Evaluates repeatable gameplay retention eligibility strictly from backend-verified
 *   terminal state (top-out, Sprint 40L completion, Ultra 2M wall-clock completion) and
 *   centrally configured anti-abuse thresholds (placements & verified duration).
 * - Processes the intent idempotently into `DurableCoinWalletStore` using atomic combined
 *   retention + milestone + daily cap calculation.
 * - If wallet persistence fails or is temporarily unavailable (AT-RWD-016), retains the
 *   intent as `pending` with retry metadata so backend restart / client reconcile completes
 *   settlement without requiring gameplay replay (AT-RWD-013, AT-RWD-014).
 * - Fails closed in `NODE_ENV === 'production'` when coin economy configuration is not
 *   explicitly approved (`FIX-004`), preserving gameplay & score submission.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { GameMode } from '../types/tetris.ts';
import {
  ACTIVE_COIN_ECONOMY_CONFIG,
  evaluateProductionCoinIssuanceGate,
  type CoinEconomyConfigBundle,
} from '../config/coinEconomyConfig.ts';
import {
  coinWalletStore as defaultCoinWalletStore,
  type AwardedMilestoneRecord,
  type DurableCoinWalletStore,
  type LedgerReconciliationResult,
} from './coinWalletStore.ts';
import { StoreCorruptionError, resolveDurableStorePath } from './durableStorageConfig.ts';
import { formatDateKeyInTimezone } from '../utils/gameplayEnhancements.ts';
import { observability } from './observability.ts';

export type RewardSettlementStatus =
  | 'pending'
  | 'credited'
  | 'no_reward_eligible'
  | 'rejected';

export interface VerifiedSessionSettlementFacts {
  userId: string;
  sessionId: string;
  idempotencyKey: string;
  mode: GameMode;
  verifiedScore: number;
  verifiedLines: number;
  piecesProcessed: number;
  elapsedMs: number;
  wallClockMs: number;
  terminalStateVerified: boolean;
  terminalReason: 'top_out' | 'sprint_complete' | 'ultra_timeout' | 'none';
  isSprint40Complete: boolean;
  isUltra2MComplete: boolean;
  nowMs?: number;
}

export interface RewardSettlementIntent {
  intentKey: string; // `${userId}:${sessionId}:${policyVersion}`
  intentId: string;
  userId: string;
  sessionId: string;
  idempotencyKey: string;
  policyVersion: string;
  approvalStatus: 'illustrative_unapproved' | 'approved_production';
  mode: GameMode;
  verifiedScore: number;
  verifiedLines: number;
  piecesProcessed: number;
  elapsedMs: number;
  wallClockMs: number;
  terminalStateVerified: boolean;
  terminalReason: 'top_out' | 'sprint_complete' | 'ultra_timeout' | 'none';
  isSprint40Complete: boolean;
  isUltra2MComplete: boolean;
  retentionEligible: boolean;
  retentionIneligibleReason?: string;
  status: RewardSettlementStatus;
  creditedCoins: number;
  retentionCoins: number;
  milestoneCoins: number;
  awardedMilestones: AwardedMilestoneRecord[];
  transactionIds: string[];
  authoritativeBalance: number | null;
  reasonCodes: string[];
  retryCount: number;
  lastError: string | null;
  createdAtMs: number;
  updatedAtMs: number;
  settledAtMs: number | null;
}

export interface RewardSettlementPublicSummary {
  intentId: string;
  sessionId: string;
  idempotencyKey: string;
  policyVersion: string;
  approvalStatus: 'illustrative_unapproved' | 'approved_production';
  status: RewardSettlementStatus;
  creditedCoins: number;
  retentionCoins: number;
  milestoneCoins: number;
  awardedMilestones: AwardedMilestoneRecord[];
  transactionIds: string[];
  authoritativeBalance: number | null;
  reasonCodes: string[];
  retryCount: number;
  createdAtMs: number;
  settledAtMs: number | null;
  duplicate: boolean;
}

export interface SettlementReconciliationReport {
  generatedAt: string;
  totalIntents: number;
  pendingCount: number;
  creditedCount: number;
  noRewardEligibleCount: number;
  rejectedCount: number;
  deadLetterCount: number;
  oldestPendingAgeMs: number;
  totalRetryCount: number;
  verifiedSessionsMissingSettlement: string[];
  pendingIntentsMissingLedgerTx: Array<{
    intentId: string;
    sessionId: string;
    retryCount: number;
    ageMs: number;
    lastError: string | null;
  }>;
  walletLedgerReconciliation: {
    ok: boolean;
    checkedUsers: number;
    mismatches: LedgerReconciliationResult[];
  };
}

export interface DurableRewardSettlementStore {
  getByKey(intentKey: string): RewardSettlementIntent | null;
  getBySession(userId: string, sessionId: string): RewardSettlementIntent | null;
  getByIdempotencyKey(userId: string, idempotencyKey: string): RewardSettlementIntent | null;
  listForUser(userId: string, statusFilter?: RewardSettlementStatus): RewardSettlementIntent[];
  listAll(): RewardSettlementIntent[];
  recordVerifiedSession(sessionId: string): void;
  listVerifiedSessions(): string[];
  createIntentIfAbsent(intent: RewardSettlementIntent): {
    intent: RewardSettlementIntent;
    created: boolean;
  };
  updateIntent(
    intentKey: string,
    updater: (current: RewardSettlementIntent) => RewardSettlementIntent
  ): RewardSettlementIntent | null;
}

export interface RetentionQualificationCheck {
  eligible: boolean;
  reasonCode: string | null;
}

/**
 * Section 37.2: Backend-verifiable terminal-state + anti-abuse qualification check.
 * A replay with `piecesProcessed >= 1` is NEVER sufficient by itself for a retention reward.
 */
export function evaluateRetentionQualification(
  facts: Pick<
    VerifiedSessionSettlementFacts,
    | 'mode'
    | 'piecesProcessed'
    | 'elapsedMs'
    | 'wallClockMs'
    | 'terminalStateVerified'
    | 'terminalReason'
    | 'isSprint40Complete'
    | 'isUltra2MComplete'
  >,
  config: CoinEconomyConfigBundle = ACTIVE_COIN_ECONOMY_CONFIG
): RetentionQualificationCheck {
  if (facts.mode === 'zen' && !config.zenCoinEligible) {
    return { eligible: false, reasonCode: 'ZEN_NOT_COIN_ELIGIBLE' };
  }

  const rp = config.retentionPolicy;
  if (!rp || !rp.enabled) {
    return { eligible: false, reasonCode: 'RETENTION_REWARDS_DISABLED' };
  }
  if (!rp.eligibleModes.includes(facts.mode)) {
    return { eligible: false, reasonCode: 'MODE_NOT_RETENTION_ELIGIBLE' };
  }

  // Must prove a genuine backend-verifiable terminal state (top-out, Sprint 40L, or Ultra 2M completion)
  const verifiedTerminal =
    facts.terminalStateVerified ||
    (facts.mode === 'sprint' && facts.isSprint40Complete) ||
    (facts.mode === 'ultra' && facts.isUltra2MComplete);

  if (!verifiedTerminal) {
    return { eligible: false, reasonCode: 'TERMINAL_STATE_NOT_VERIFIED' };
  }

  // Anti-abuse threshold: verified placement count AND verified duration
  // (wall-clock OR verified active duration bounded by wall clock)
  const effectiveVerifiedDurationMs = Math.min(
    Math.max(0, facts.elapsedMs),
    Math.max(facts.wallClockMs, 0)
  );

  const meetsPlacements = facts.piecesProcessed >= rp.minVerifiedPlacements;
  const meetsDuration =
    rp.minVerifiedActiveDurationMs <= 0 ||
    effectiveVerifiedDurationMs >= rp.minVerifiedActiveDurationMs ||
    (facts.mode === 'sprint' && facts.isSprint40Complete) ||
    (facts.mode === 'ultra' && facts.isUltra2MComplete);

  if (!meetsPlacements) {
    if (facts.terminalReason === 'top_out' && rp.allowEarlyTopOutQualification) {
      return { eligible: true, reasonCode: null };
    }
    return { eligible: false, reasonCode: 'BELOW_MIN_VERIFIED_PLACEMENTS' };
  }

  if (!meetsDuration) {
    if (facts.terminalReason === 'top_out' && rp.allowEarlyTopOutQualification) {
      return { eligible: true, reasonCode: null };
    }
    return { eligible: false, reasonCode: 'BELOW_MIN_VERIFIED_DURATION' };
  }

  return { eligible: true, reasonCode: null };
}

interface PersistedSettlementState {
  version: 1;
  intents: Record<string, RewardSettlementIntent>;
  verifiedSessionIds: string[];
}

function emptySettlementState(): PersistedSettlementState {
  return { version: 1, intents: {}, verifiedSessionIds: [] };
}

function cloneIntent(intent: RewardSettlementIntent): RewardSettlementIntent {
  return {
    ...intent,
    awardedMilestones: intent.awardedMilestones.map((m) => ({ ...m })),
    transactionIds: [...intent.transactionIds],
    reasonCodes: [...intent.reasonCodes],
  };
}

export function toPublicSettlementSummary(
  intent: RewardSettlementIntent,
  duplicate = false
): RewardSettlementPublicSummary {
  return {
    intentId: intent.intentId,
    sessionId: intent.sessionId,
    idempotencyKey: intent.idempotencyKey,
    policyVersion: intent.policyVersion,
    approvalStatus: intent.approvalStatus,
    status: intent.status,
    creditedCoins: intent.creditedCoins,
    retentionCoins: intent.retentionCoins,
    milestoneCoins: intent.milestoneCoins,
    awardedMilestones: intent.awardedMilestones.map((m) => ({ ...m })),
    transactionIds: [...intent.transactionIds],
    authoritativeBalance: intent.authoritativeBalance,
    reasonCodes: [...intent.reasonCodes],
    retryCount: intent.retryCount,
    createdAtMs: intent.createdAtMs,
    settledAtMs: intent.settledAtMs,
    duplicate,
  };
}

export class MemoryRewardSettlementStore implements DurableRewardSettlementStore {
  private state: PersistedSettlementState = emptySettlementState();

  getByKey(intentKey: string): RewardSettlementIntent | null {
    const found = this.state.intents[intentKey];
    return found ? cloneIntent(found) : null;
  }

  getBySession(userId: string, sessionId: string): RewardSettlementIntent | null {
    for (const intent of Object.values(this.state.intents)) {
      if (intent.userId === userId && intent.sessionId === sessionId) {
        return cloneIntent(intent);
      }
    }
    return null;
  }

  getByIdempotencyKey(userId: string, idempotencyKey: string): RewardSettlementIntent | null {
    for (const intent of Object.values(this.state.intents)) {
      if (intent.userId === userId && intent.idempotencyKey === idempotencyKey) {
        return cloneIntent(intent);
      }
    }
    return null;
  }

  listForUser(userId: string, statusFilter?: RewardSettlementStatus): RewardSettlementIntent[] {
    return Object.values(this.state.intents)
      .filter((i) => i.userId === userId && (!statusFilter || i.status === statusFilter))
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map(cloneIntent);
  }

  listAll(): RewardSettlementIntent[] {
    return Object.values(this.state.intents)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map(cloneIntent);
  }

  recordVerifiedSession(sessionId: string): void {
    if (!this.state.verifiedSessionIds.includes(sessionId)) {
      this.state.verifiedSessionIds.push(sessionId);
      if (this.state.verifiedSessionIds.length > 5000) {
        this.state.verifiedSessionIds.shift();
      }
    }
  }

  listVerifiedSessions(): string[] {
    return [...this.state.verifiedSessionIds];
  }

  createIntentIfAbsent(intent: RewardSettlementIntent): {
    intent: RewardSettlementIntent;
    created: boolean;
  } {
    const existing = this.state.intents[intent.intentKey];
    if (existing) {
      return { intent: cloneIntent(existing), created: false };
    }
    const copy = cloneIntent(intent);
    this.state.intents[copy.intentKey] = copy;
    return { intent: cloneIntent(copy), created: true };
  }

  updateIntent(
    intentKey: string,
    updater: (current: RewardSettlementIntent) => RewardSettlementIntent
  ): RewardSettlementIntent | null {
    const current = this.state.intents[intentKey];
    if (!current) return null;
    const next = cloneIntent(updater(cloneIntent(current)));
    this.state.intents[intentKey] = next;
    return cloneIntent(next);
  }
}

export class FileBackedRewardSettlementStore implements DurableRewardSettlementStore {
  private readonly filePath: string;
  private readonly lockPath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.lockPath = `${filePath}.lock`;
  }

  private ensureDir(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private acquireLock(timeoutMs = 2500): void {
    this.ensureDir();
    const deadline = Date.now() + timeoutMs;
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
          if (Date.now() - stat.mtimeMs > 5000) {
            fs.unlinkSync(this.lockPath);
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() > deadline) {
          throw new Error('Timed out acquiring reward settlement store lock.');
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
      // Ignore already released lock
    }
  }

  private readStateUnsafe(): PersistedSettlementState {
    if (!fs.existsSync(this.filePath)) {
      return emptySettlementState();
    }
    const raw = fs.readFileSync(this.filePath, 'utf8');
    if (!raw.trim()) {
      return emptySettlementState();
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new StoreCorruptionError(
        'RewardSettlementStore',
        this.filePath,
        err instanceof Error ? err.message : 'Malformed JSON'
      );
    }
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof (parsed as PersistedSettlementState).intents !== 'object' ||
      (parsed as PersistedSettlementState).intents === null
    ) {
      throw new StoreCorruptionError(
        'RewardSettlementStore',
        this.filePath,
        'Persisted settlement payload missing required intents map'
      );
    }
    const typed = parsed as Partial<PersistedSettlementState>;
    return {
      version: 1,
      intents: typed.intents || {},
      verifiedSessionIds: Array.isArray(typed.verifiedSessionIds) ? typed.verifiedSessionIds : [],
    };
  }

  private writeStateUnsafe(state: PersistedSettlementState): void {
    this.ensureDir();
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  private withRead<T>(fn: (state: PersistedSettlementState) => T): T {
    this.acquireLock();
    try {
      return fn(this.readStateUnsafe());
    } finally {
      this.releaseLock();
    }
  }

  private withWrite<T>(fn: (state: PersistedSettlementState) => { result: T; dirty: boolean }): T {
    this.acquireLock();
    try {
      const state = this.readStateUnsafe();
      const { result, dirty } = fn(state);
      if (dirty) {
        this.writeStateUnsafe(state);
      }
      return result;
    } finally {
      this.releaseLock();
    }
  }

  getByKey(intentKey: string): RewardSettlementIntent | null {
    return this.withRead((state) => {
      const found = state.intents[intentKey];
      return found ? cloneIntent(found) : null;
    });
  }

  getBySession(userId: string, sessionId: string): RewardSettlementIntent | null {
    return this.withRead((state) => {
      for (const intent of Object.values(state.intents)) {
        if (intent.userId === userId && intent.sessionId === sessionId) {
          return cloneIntent(intent);
        }
      }
      return null;
    });
  }

  getByIdempotencyKey(userId: string, idempotencyKey: string): RewardSettlementIntent | null {
    return this.withRead((state) => {
      for (const intent of Object.values(state.intents)) {
        if (intent.userId === userId && intent.idempotencyKey === idempotencyKey) {
          return cloneIntent(intent);
        }
      }
      return null;
    });
  }

  listForUser(userId: string, statusFilter?: RewardSettlementStatus): RewardSettlementIntent[] {
    return this.withRead((state) =>
      Object.values(state.intents)
        .filter((i) => i.userId === userId && (!statusFilter || i.status === statusFilter))
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .map(cloneIntent)
    );
  }

  listAll(): RewardSettlementIntent[] {
    return this.withRead((state) =>
      Object.values(state.intents)
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .map(cloneIntent)
    );
  }

  recordVerifiedSession(sessionId: string): void {
    this.withWrite((state) => {
      if (state.verifiedSessionIds.includes(sessionId)) {
        return { result: undefined, dirty: false };
      }
      state.verifiedSessionIds.push(sessionId);
      if (state.verifiedSessionIds.length > 5000) {
        state.verifiedSessionIds.shift();
      }
      return { result: undefined, dirty: true };
    });
  }

  listVerifiedSessions(): string[] {
    return this.withRead((state) => [...state.verifiedSessionIds]);
  }

  createIntentIfAbsent(intent: RewardSettlementIntent): {
    intent: RewardSettlementIntent;
    created: boolean;
  } {
    return this.withWrite<{ intent: RewardSettlementIntent; created: boolean }>((state) => {
      const existing = state.intents[intent.intentKey];
      if (existing) {
        return { result: { intent: cloneIntent(existing), created: false }, dirty: false };
      }
      const copy = cloneIntent(intent);
      state.intents[copy.intentKey] = copy;
      return { result: { intent: cloneIntent(copy), created: true }, dirty: true };
    });
  }

  updateIntent(
    intentKey: string,
    updater: (current: RewardSettlementIntent) => RewardSettlementIntent
  ): RewardSettlementIntent | null {
    return this.withWrite((state) => {
      const current = state.intents[intentKey];
      if (!current) {
        return { result: null, dirty: false };
      }
      const next = cloneIntent(updater(cloneIntent(current)));
      state.intents[intentKey] = next;
      return { result: cloneIntent(next), dirty: true };
    });
  }
}

export class RewardSettlementService {
  private readonly store: DurableRewardSettlementStore;
  private readonly walletStore: DurableCoinWalletStore;
  private readonly config: CoinEconomyConfigBundle;
  private readonly env: Record<string, string | undefined>;

  constructor(deps?: {
    store?: DurableRewardSettlementStore;
    walletStore?: DurableCoinWalletStore;
    config?: CoinEconomyConfigBundle;
    env?: Record<string, string | undefined>;
  }) {
    this.store = deps?.store || rewardSettlementStore;
    this.walletStore = deps?.walletStore || defaultCoinWalletStore;
    this.config = deps?.config || ACTIVE_COIN_ECONOMY_CONFIG;
    this.env = deps?.env || process.env;
  }

  /**
   * FIX-001: Called directly from `POST /api/sessions/verify` after replay verification succeeds.
   * Persists an immutable settlement intent keyed by `userId:sessionId:policyVersion` first,
   * then attempts atomic wallet settlement. If wallet write fails, intent stays `pending`.
   */
  createAndSettleFromVerifiedSession(
    facts: VerifiedSessionSettlementFacts,
    options?: { deferWalletCommit?: boolean }
  ): RewardSettlementPublicSummary {
    const nowMs = facts.nowMs ?? Date.now();
    this.store.recordVerifiedSession(facts.sessionId);

    const policyVersion = this.config.configVersion;
    const intentKey = `${facts.userId}:${facts.sessionId}:${policyVersion}`;

    // 1. Check existing intent by exact key or idempotencyKey (AT-RWD-006, AT-RWD-007)
    const existingByKey = this.store.getByKey(intentKey);
    if (existingByKey) {
      if (existingByKey.status === 'pending' && !options?.deferWalletCommit) {
        return this.processIntent(existingByKey.intentKey, nowMs, true);
      }
      observability.recordRewardEvent('reward_reconciled', {
        policyVersion,
        mode: existingByKey.mode,
        reasonCode: 'IDEMPOTENT_REPLAY',
        duplicate: true,
      });
      return toPublicSettlementSummary(existingByKey, true);
    }

    const existingByIdem = this.store.getByIdempotencyKey(facts.userId, facts.idempotencyKey);
    if (existingByIdem) {
      if (existingByIdem.status === 'pending' && !options?.deferWalletCommit) {
        return this.processIntent(existingByIdem.intentKey, nowMs, true);
      }
      observability.recordRewardEvent('reward_reconciled', {
        policyVersion: existingByIdem.policyVersion,
        mode: existingByIdem.mode,
        reasonCode: 'IDEMPOTENT_REPLAY',
        duplicate: true,
      });
      return toPublicSettlementSummary(existingByIdem, true);
    }

    // 2. FIX-004 Production configuration gate — fail closed in production if unapproved
    const gate = evaluateProductionCoinIssuanceGate(this.config, this.env);
    if (!gate.issuanceAllowed) {
      const rejectedIntent: RewardSettlementIntent = {
        intentKey,
        intentId: `stl_${crypto.randomBytes(8).toString('hex')}`,
        userId: facts.userId,
        sessionId: facts.sessionId,
        idempotencyKey: facts.idempotencyKey,
        policyVersion,
        approvalStatus: this.config.approvalStatus,
        mode: facts.mode,
        verifiedScore: facts.verifiedScore,
        verifiedLines: facts.verifiedLines,
        piecesProcessed: facts.piecesProcessed,
        elapsedMs: facts.elapsedMs,
        wallClockMs: facts.wallClockMs,
        terminalStateVerified: facts.terminalStateVerified,
        terminalReason: facts.terminalReason,
        isSprint40Complete: facts.isSprint40Complete,
        isUltra2MComplete: facts.isUltra2MComplete,
        retentionEligible: false,
        retentionIneligibleReason: gate.reason || 'COIN_ISSUANCE_DISABLED',
        status: 'no_reward_eligible',
        creditedCoins: 0,
        retentionCoins: 0,
        milestoneCoins: 0,
        awardedMilestones: [],
        transactionIds: [],
        authoritativeBalance: null,
        reasonCodes: [gate.reason || 'COIN_ISSUANCE_DISABLED'],
        retryCount: 0,
        lastError: null,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
        settledAtMs: nowMs,
      };
      const { intent } = this.store.createIntentIfAbsent(rejectedIntent);
      observability.recordRewardEvent('reward_rejected', {
        policyVersion,
        mode: facts.mode,
        reasonCode: gate.reason || 'COIN_ISSUANCE_DISABLED',
      });
      return toPublicSettlementSummary(intent, false);
    }

    // 3. Evaluate Section 37.2 retention qualification strictly from verified backend facts
    const retentionCheck = evaluateRetentionQualification(facts, this.config);
    if (retentionCheck.eligible) {
      observability.recordRewardEvent('reward_eligible', {
        rewardType: 'retention_reward',
        policyVersion,
        mode: facts.mode,
      });
    }

    // 4. Persist durable immutable pending settlement intent BEFORE wallet write (FIX-001)
    const pendingIntent: RewardSettlementIntent = {
      intentKey,
      intentId: `stl_${crypto.randomBytes(8).toString('hex')}`,
      userId: facts.userId,
      sessionId: facts.sessionId,
      idempotencyKey: facts.idempotencyKey,
      policyVersion,
      approvalStatus: this.config.approvalStatus,
      mode: facts.mode,
      verifiedScore: facts.verifiedScore,
      verifiedLines: facts.verifiedLines,
      piecesProcessed: facts.piecesProcessed,
      elapsedMs: facts.elapsedMs,
      wallClockMs: facts.wallClockMs,
      terminalStateVerified: facts.terminalStateVerified,
      terminalReason: facts.terminalReason,
      isSprint40Complete: facts.isSprint40Complete,
      isUltra2MComplete: facts.isUltra2MComplete,
      retentionEligible: retentionCheck.eligible,
      retentionIneligibleReason: retentionCheck.reasonCode || undefined,
      status: 'pending',
      creditedCoins: 0,
      retentionCoins: 0,
      milestoneCoins: 0,
      awardedMilestones: [],
      transactionIds: [],
      authoritativeBalance: null,
      reasonCodes: retentionCheck.reasonCode ? [retentionCheck.reasonCode] : [],
      retryCount: 0,
      lastError: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      settledAtMs: null,
    };

    const { intent, created } = this.store.createIntentIfAbsent(pendingIntent);
    if (created) {
      observability.recordRewardEvent('reward_pending', {
        policyVersion,
        mode: facts.mode,
        reasonCode: retentionCheck.reasonCode || undefined,
      });
    }

    // Allows AT-RWD-014 tests to simulate backend restart between intent persist & wallet commit
    if (options?.deferWalletCommit) {
      return toPublicSettlementSummary(intent, !created);
    }

    return this.processIntent(intent.intentKey, nowMs, !created);
  }

  /**
   * Process a single durable settlement intent into the wallet ledger idempotently.
   * On transient wallet failure (AT-RWD-016), keeps status `pending` and records retry telemetry.
   */
  processIntent(
    intentKey: string,
    nowMs = Date.now(),
    isRetry = false
  ): RewardSettlementPublicSummary {
    const current = this.store.getByKey(intentKey);
    if (!current) {
      throw new Error(`Settlement intent not found: ${intentKey}`);
    }

    if (current.status !== 'pending') {
      return toPublicSettlementSummary(current, true);
    }

    // Re-check production gate before wallet commit
    const gate = evaluateProductionCoinIssuanceGate(this.config, this.env);
    if (!gate.issuanceAllowed) {
      const closed = this.store.updateIntent(intentKey, (prev) => ({
        ...prev,
        status: 'no_reward_eligible',
        reasonCodes: Array.from(
          new Set([...prev.reasonCodes, gate.reason || 'COIN_ISSUANCE_DISABLED'])
        ),
        updatedAtMs: nowMs,
        settledAtMs: nowMs,
      }))!;
      return toPublicSettlementSummary(closed, false);
    }

    if (isRetry) {
      observability.recordRewardEvent('reward_retry', {
        policyVersion: current.policyVersion,
        mode: current.mode,
      });
    }

    try {
      const walletOutcome = this.walletStore.creditCombinedSessionRewardsAtomically({
        userId: current.userId,
        sessionId: current.sessionId,
        idempotencyKey: current.idempotencyKey,
        mode: current.mode,
        verifiedScore: current.verifiedScore,
        verifiedLines: current.verifiedLines,
        piecesProcessed: current.piecesProcessed,
        elapsedMs: current.elapsedMs,
        completedGame: current.terminalStateVerified || current.piecesProcessed >= 1,
        isSprint40Complete: current.isSprint40Complete,
        isUltra2MComplete: current.isUltra2MComplete,
        retentionEligible: current.retentionEligible,
        retentionIneligibleReason: current.retentionIneligibleReason,
        nowMs,
      });

      const finalStatus: RewardSettlementStatus =
        walletOutcome.creditedCoins > 0 ? 'credited' : 'no_reward_eligible';
      const mergedReasons = Array.from(
        new Set([
          ...walletOutcome.reasonCodes,
          ...(finalStatus === 'no_reward_eligible' && current.retentionIneligibleReason
            ? [current.retentionIneligibleReason]
            : []),
        ])
      );

      const settled = this.store.updateIntent(intentKey, (prev) => ({
        ...prev,
        status: finalStatus,
        creditedCoins: walletOutcome.creditedCoins,
        retentionCoins: walletOutcome.retentionCoins,
        milestoneCoins: walletOutcome.milestoneCoins,
        awardedMilestones: walletOutcome.awardedMilestones,
        transactionIds: walletOutcome.transactions.map((t) => t.transactionId),
        authoritativeBalance: walletOutcome.balance,
        reasonCodes: mergedReasons,
        retryCount: isRetry ? prev.retryCount + 1 : prev.retryCount,
        lastError: null,
        updatedAtMs: nowMs,
        settledAtMs: nowMs,
      }))!;

      // Verify ledger invariant immediately after commit (Section 41 / AT-RWD-017)
      const ledgerCheck = this.walletStore.reconcileUserLedger(current.userId);
      if (!ledgerCheck.ok) {
        observability.recordRewardEvent('wallet_ledger_mismatch', {
          policyVersion: current.policyVersion,
          mode: current.mode,
          reasonCode: `DISCREPANCY_${ledgerCheck.discrepancy}`,
        });
      }

      const resetTz =
        this.config.retentionPolicy?.resetTimezone ||
        this.config.defaultResetTimezone ||
        'Asia/Kolkata';
      const istDayKey = formatDateKeyInTimezone(nowMs, resetTz);

      if (finalStatus === 'credited') {
        if (walletOutcome.retentionCoins > 0) {
          observability.recordRewardEvent('reward_credited', {
            rewardType: 'retention_reward',
            policyVersion: current.policyVersion,
            mode: current.mode,
            coins: walletOutcome.retentionCoins,
            duplicate: walletOutcome.duplicate,
            istDayKey,
          });
        }
        if (walletOutcome.milestoneCoins > 0) {
          observability.recordRewardEvent('reward_credited', {
            rewardType: 'milestone_reward',
            policyVersion: current.policyVersion,
            mode: current.mode,
            coins: walletOutcome.milestoneCoins,
            duplicate: walletOutcome.duplicate,
            istDayKey,
          });
        }
      } else {
        observability.recordRewardEvent('reward_rejected', {
          policyVersion: current.policyVersion,
          mode: current.mode,
          reasonCode: mergedReasons[0] || 'NO_REWARD_ELIGIBLE',
          duplicate: walletOutcome.duplicate,
        });
      }

      if (isRetry) {
        observability.recordRewardEvent('reward_reconciled', {
          policyVersion: current.policyVersion,
          mode: current.mode,
          reasonCode: finalStatus.toUpperCase(),
        });
      }

      return toPublicSettlementSummary(settled, walletOutcome.duplicate);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'WALLET_STORE_UNAVAILABLE';
      observability.recordStoreWriteFailure('CoinWalletStore', 'SETTLEMENT_COMMIT_FAILED');
      const retained = this.store.updateIntent(intentKey, (prev) => ({
        ...prev,
        status: 'pending',
        retryCount: prev.retryCount + 1,
        lastError: errorMsg.slice(0, 180),
        reasonCodes: Array.from(new Set([...prev.reasonCodes, 'WALLET_COMMIT_PENDING_RETRY'])),
        updatedAtMs: nowMs,
      }))!;

      observability.recordRewardEvent('reward_pending', {
        policyVersion: current.policyVersion,
        mode: current.mode,
        reasonCode: 'WALLET_COMMIT_PENDING_RETRY',
      });

      return toPublicSettlementSummary(retained, false);
    }
  }

  /**
   * Reconciles a specific session/idempotencyKey for a signed-in verified user (FIX-002).
   * Never creates rewards from client claims; only looks up & retries server-persisted intents.
   */
  reconcileForUser(params: {
    userId: string;
    sessionId?: string;
    idempotencyKey?: string;
    nowMs?: number;
  }): RewardSettlementPublicSummary | null {
    const nowMs = params.nowMs ?? Date.now();
    let intent: RewardSettlementIntent | null = null;

    if (params.idempotencyKey) {
      intent = this.store.getByIdempotencyKey(params.userId, params.idempotencyKey);
    }
    if (!intent && params.sessionId) {
      intent = this.store.getBySession(params.userId, params.sessionId);
    }
    if (!intent) return null;

    if (intent.status === 'pending') {
      return this.processIntent(intent.intentKey, nowMs, true);
    }

    // Refresh authoritative balance for already-settled intents if wallet is readable
    let authBalance = intent.authoritativeBalance;
    try {
      authBalance = this.walletStore.getWallet(params.userId, nowMs).balance;
    } catch {
      // Keep stored authoritativeBalance if wallet read fails transiently
    }

    observability.recordRewardEvent('reward_reconciled', {
      policyVersion: intent.policyVersion,
      mode: intent.mode,
      reasonCode: 'ALREADY_TERMINAL',
      duplicate: true,
    });

    return {
      ...toPublicSettlementSummary(intent, true),
      authoritativeBalance: authBalance,
    };
  }

  /**
   * Processes all pending settlement intents for a user (e.g., on app launch, foreground, reconnect,
   * or after backend restart — AT-RWD-013, AT-RWD-014).
   */
  processPendingForUser(userId: string, nowMs = Date.now()): RewardSettlementPublicSummary[] {
    const pending = this.store.listForUser(userId, 'pending');
    return pending.map((intent) => this.processIntent(intent.intentKey, nowMs, true));
  }

  listUserSettlements(userId: string): RewardSettlementPublicSummary[] {
    return this.store.listForUser(userId).map((i) => toPublicSettlementSummary(i, false));
  }

  /**
   * Section 41: Reconciliation report exposing verified sessions missing settlement records,
   * pending settlements missing ledger transactions, backlog age, retry counts, and ledger audit.
   */
  getReconciliationReport(nowMs = Date.now()): SettlementReconciliationReport {
    const allIntents = this.store.listAll();
    const settledSessionIds = new Set(allIntents.map((i) => i.sessionId));
    const verifiedSessionsMissingSettlement = this.store
      .listVerifiedSessions()
      .filter((sid) => !settledSessionIds.has(sid));

    let pendingCount = 0;
    let creditedCount = 0;
    let noRewardEligibleCount = 0;
    let rejectedCount = 0;
    let deadLetterCount = 0;
    let oldestPendingAgeMs = 0;
    let totalRetryCount = 0;

    const pendingIntentsMissingLedgerTx: SettlementReconciliationReport['pendingIntentsMissingLedgerTx'] =
      [];

    for (const intent of allIntents) {
      totalRetryCount += intent.retryCount;
      if (intent.status === 'pending') {
        pendingCount += 1;
        const ageMs = Math.max(0, nowMs - intent.createdAtMs);
        if (ageMs > oldestPendingAgeMs) oldestPendingAgeMs = ageMs;
        if (intent.retryCount >= 5) deadLetterCount += 1;
        if (intent.transactionIds.length === 0) {
          pendingIntentsMissingLedgerTx.push({
            intentId: intent.intentId,
            sessionId: intent.sessionId,
            retryCount: intent.retryCount,
            ageMs,
            lastError: intent.lastError,
          });
        }
      } else if (intent.status === 'credited') {
        creditedCount += 1;
      } else if (intent.status === 'no_reward_eligible') {
        noRewardEligibleCount += 1;
      } else {
        rejectedCount += 1;
      }
    }

    if (pendingCount >= 10) {
      observability.recordHealthAlert(
        'SETTLEMENT_BACKLOG_GROWTH',
        'warning',
        `Pending reward settlement backlog reached ${pendingCount} intents.`
      );
    }

    const walletLedgerReconciliation = this.walletStore.reconcileAllLedgers();
    if (!walletLedgerReconciliation.ok) {
      observability.recordHealthAlert(
        'WALLET_LEDGER_MISMATCH',
        'critical',
        `Detected ${walletLedgerReconciliation.mismatches.length} wallet ledger mismatch(es).`
      );
    }

    return {
      generatedAt: new Date(nowMs).toISOString(),
      totalIntents: allIntents.length,
      pendingCount,
      creditedCount,
      noRewardEligibleCount,
      rejectedCount,
      deadLetterCount,
      oldestPendingAgeMs,
      totalRetryCount,
      verifiedSessionsMissingSettlement,
      pendingIntentsMissingLedgerTx,
      walletLedgerReconciliation,
    };
  }
}

export function createDefaultRewardSettlementStore(): DurableRewardSettlementStore {
  const storePath = resolveDurableStorePath({
    envVar: 'REWARD_SETTLEMENT_STORE_PATH',
    defaultFileName: 'blocato-arcade-reward-settlements.json',
  });
  return new FileBackedRewardSettlementStore(storePath);
}

export const rewardSettlementStore: DurableRewardSettlementStore =
  createDefaultRewardSettlementStore();

export const rewardSettlementService = new RewardSettlementService({
  store: rewardSettlementStore,
  walletStore: defaultCoinWalletStore,
  config: ACTIVE_COIN_ECONOMY_CONFIG,
});
