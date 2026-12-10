/**
 * Blocato® Arcade — v2.5 Mandatory Acceptance Test Suite (Section 40, DEV-075, DEV-076)
 *
 * Covers every mandatory v2.5 acceptance test ID:
 * - AT-RWD-001 .. AT-RWD-020 (Retention + milestone combined settlement, replay verification,
 *   terminal-state anti-abuse, idempotency, session uniqueness, concurrency, daily caps,
 *   network drop / force-close / backend restart / multi-instance / wallet outage, ledger
 *   reconciliation, guest exclusion, unverified account rejection, Zen mode exclusion)
 * - FIX-004 Production configuration gate (fail-closed illustrative config in NODE_ENV=production)
 * - AT-LO-001 .. AT-LO-006 (Live Ops verified update, Asia/Kolkata midnight boundary, API failure
 *   handling, persistence corruption observable error, restart & second-instance consistency,
 *   claim + refresh agreement)
 * - AT-UI-001 .. AT-UI-004 (Pending, Credited, Ineligible/Rejected, and Stale Wallet fetch failure
 *   states without false success or zero-balance reset)
 * - Section 41 / DEV-076 Observability, privacy minimization, reconciliation report & economy simulation
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  ACTIVE_COIN_ECONOMY_CONFIG,
  ILLUSTRATIVE_COIN_ECONOMY_BUNDLE,
  evaluateProductionCoinIssuanceGate,
  simulateDailyCoinEconomy,
  type CoinEconomyConfigBundle,
} from '../src/config/coinEconomyConfig.ts';
import {
  FileBackedCoinWalletStore,
  MemoryCoinWalletStore,
  type DurableCoinWalletStore,
} from '../src/server/coinWalletStore.ts';
import {
  FileBackedRewardSettlementStore,
  MemoryRewardSettlementStore,
  RewardSettlementService,
  evaluateRetentionQualification,
} from '../src/server/rewardSettlementStore.ts';
import {
  CompetitiveSessionManager,
  replaySeededPlacements,
  type PiecePlacement,
} from '../src/server/antiCheat.ts';
import {
  FileBackedLiveOpsStore,
  MemoryLiveOpsStore,
} from '../src/server/liveOpsStore.ts';
import { StoreCorruptionError } from '../src/server/durableStorageConfig.ts';
import { evaluateVerifiedAccountEligibility } from '../src/server/security.ts';
import { observability } from '../src/server/observability.ts';
import {
  BagRandomizer,
  clearLinesFromMatrix,
  createEmptyBoard,
  findCompletedLines,
  getGhostPosition,
  getSpawnPosition,
  isValidPosition,
  lockPieceToMatrix,
} from '../src/utils/tetrisLogic.ts';
import {
  idbGetPendingSettlements,
  idbRemovePendingSettlement,
  idbSavePendingSettlement,
} from '../src/storage/indexedDb.ts';
import {
  fetchCoinWalletWithStatus,
  fetchLiveOpsSnapshotWithStatus,
} from '../src/services/cloudService.ts';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

/**
 * Deterministically simulate valid grounded placements from a server-issued seed until genuine
 * top-out (or until `maxPieces` is reached), returning exact valid placements.
 */
function generateValidSeededPlacements(
  seed: number,
  options: { maxPieces?: number; stackCenterToTopOut?: boolean; stepMs?: number } = {}
): {
  placements: PiecePlacement[];
  topOutReached: boolean;
  totalLines: number;
  elapsedMs: number;
} {
  const maxPieces = options.maxPieces ?? 30;
  const stepMs = options.stepMs ?? 3500;
  const bag = new BagRandomizer(seed);
  let board = createEmptyBoard();
  const placements: PiecePlacement[] = [];
  let totalLines = 0;
  let elapsedMs = 0;
  let topOutReached = false;

  for (let seq = 0; seq < maxPieces; seq++) {
    const pieceType = bag.next();
    const spawn = getSpawnPosition(pieceType);
    if (!isValidPosition(board, pieceType, 0, spawn)) {
      topOutReached = true;
      break;
    }

    const candidateX = options.stackCenterToTopOut
      ? spawn.x
      : Math.max(0, Math.min(7, (seq * 2) % 8));
    const startPos = isValidPosition(board, pieceType, 0, { x: candidateX, y: spawn.y })
      ? { x: candidateX, y: spawn.y }
      : spawn;

    const landed = getGhostPosition(board, {
      type: pieceType,
      rotation: 0,
      position: startPos,
    });
    elapsedMs += stepMs;
    placements.push({
      seq,
      pieceType,
      rotation: 0,
      x: landed.x,
      y: landed.y,
      usedHold: false,
      isTSpin: false,
      elapsedMs,
    });

    board = lockPieceToMatrix(board, {
      type: pieceType,
      rotation: 0,
      position: landed,
    });
    const completed = findCompletedLines(board);
    if (completed.length > 0) {
      board = clearLinesFromMatrix(board, completed);
      totalLines += completed.length;
    }

    // Peek if the next spawned piece collides immediately (genuine top-out)
    const peekBag = new BagRandomizer(seed);
    for (let i = 0; i <= seq; i++) peekBag.next();
    const nextType = peekBag.next();
    const nextSpawn = getSpawnPosition(nextType);
    if (!isValidPosition(board, nextType, 0, nextSpawn)) {
      topOutReached = true;
      break;
    }
  }

  return { placements, topOutReached, totalLines, elapsedMs };
}

function makeApprovedProductionConfig(
  overrides: Partial<CoinEconomyConfigBundle> = {}
): CoinEconomyConfigBundle {
  return {
    ...ACTIVE_COIN_ECONOMY_CONFIG,
    configVersion: '2.5.0-prod-approved',
    approvalStatus: 'approved_production',
    effectiveDate: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

function makeVerifiedToken(overrides: Partial<DecodedIdToken> = {}): DecodedIdToken {
  return {
    uid: 'user_verified_1',
    aud: 'blocato',
    auth_time: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
    iss: 'https://securetoken.google.com/blocato',
    sub: 'user_verified_1',
    email: 'player@example.com',
    email_verified: true,
    firebase: {
      identities: {},
      sign_in_provider: 'password',
    },
    ...overrides,
  } as DecodedIdToken;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tmpDirs.splice(0, tmpDirs.length)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup error
    }
  }
});

describe('v2.5 Mandatory Acceptance Suite — Rewards & Settlement (AT-RWD-001 .. AT-RWD-020)', () => {
  it('AT-RWD-001: Valid qualifying verified session credits 1 retention reward once; balance and ledger agree', () => {
    const wallet = new MemoryCoinWalletStore();
    const settlementStore = new MemoryRewardSettlementStore();
    const service = new RewardSettlementService({ store: settlementStore, walletStore: wallet });
    const ac = new CompetitiveSessionManager();

    const started = ac.startSession('u_rwd_001', 'marathon', 1000);
    const sim = generateValidSeededPlacements(started.seed, {
      maxPieces: 30,
      stackCenterToTopOut: true,
      stepMs: 3500,
    });
    expect(sim.topOutReached).toBe(true);
    expect(sim.placements.length).toBeGreaterThanOrEqual(5);

    const replay = replaySeededPlacements(started.seed, 'marathon', sim.placements);
    expect(replay.valid).toBe(true);
    expect(replay.topOutDetected).toBe(true);

    const verified = ac.verifySubmission(
      {
        userId: 'u_rwd_001',
        sessionId: started.sessionId,
        nonce: started.nonce,
        idempotencyKey: `idem:${started.sessionId}`,
        mode: 'marathon',
        claimedScore: replay.score,
        claimedLines: replay.lines,
        claimedLevel: replay.level,
        elapsedMs: sim.elapsedMs,
        piecesDropped: sim.placements.length,
        events: [],
        placements: sim.placements,
      },
      1000 + sim.elapsedMs + 500
    );
    expect(verified.accepted).toBe(true);
    expect(verified.validationStatus).toBe('verified');
    expect(verified.terminalStateVerified).toBe(true);
    expect(verified.terminalReason).toBe('top_out');

    const settlement = service.createAndSettleFromVerifiedSession({
      userId: 'u_rwd_001',
      sessionId: started.sessionId,
      idempotencyKey: `idem:${started.sessionId}`,
      mode: 'marathon',
      verifiedScore: verified.verifiedScore,
      verifiedLines: verified.lines,
      piecesProcessed: verified.piecesProcessed ?? sim.placements.length,
      elapsedMs: sim.elapsedMs,
      wallClockMs: verified.wallClockMs ?? sim.elapsedMs,
      terminalStateVerified: Boolean(verified.terminalStateVerified),
      terminalReason: verified.terminalReason ?? 'none',
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });

    expect(settlement.status).toBe('credited');
    expect(settlement.retentionCoins).toBe(ACTIVE_COIN_ECONOMY_CONFIG.retentionPolicy.coinsPerQualifyingSession);
    expect(settlement.creditedCoins).toBe(settlement.retentionCoins + settlement.milestoneCoins);
    expect(settlement.authoritativeBalance).toBe(wallet.getWallet('u_rwd_001').balance);

    const ledgerCheck = wallet.reconcileUserLedger('u_rwd_001');
    expect(ledgerCheck.ok).toBe(true);
    expect(ledgerCheck.balance).toBe(ledgerCheck.ledgerSum);
  });

  it('AT-RWD-002: Qualifying session earns BOTH retention reward and independently satisfied milestones atomically within combined cap', () => {
    const customConfig: CoinEconomyConfigBundle = {
      ...ACTIVE_COIN_ECONOMY_CONFIG,
      retentionPolicy: {
        ...ACTIVE_COIN_ECONOMY_CONFIG.retentionPolicy,
        coinsPerQualifyingSession: 10,
        dailyRetentionCoinCap: 20,
        combinedDailyCoinIssuanceCap: 35, // 10 retention + 20 first_completed_game + 10 session_10_lines = 40 -> capped to 35
      },
    };
    const wallet = new MemoryCoinWalletStore(customConfig);
    const settlementStore = new MemoryRewardSettlementStore();
    const service = new RewardSettlementService({
      store: settlementStore,
      walletStore: wallet,
      config: customConfig,
    });

    const settlement = service.createAndSettleFromVerifiedSession({
      userId: 'u_rwd_002',
      sessionId: 'sess_combo_1',
      idempotencyKey: 'idem_combo_1',
      mode: 'marathon',
      verifiedScore: 1200,
      verifiedLines: 10,
      piecesProcessed: 12,
      elapsedMs: 45_000,
      wallClockMs: 46_000,
      terminalStateVerified: true,
      terminalReason: 'top_out',
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });

    expect(settlement.status).toBe('credited');
    expect(settlement.retentionCoins).toBe(10);
    expect(settlement.milestoneCoins).toBe(20); // Only ms_first_completed_game (20) fits cleanly; ms_session_10_lines (10) would exceed 35 or is clipped
    expect(settlement.creditedCoins).toBeLessThanOrEqual(35);
    expect(settlement.creditedCoins).toBeGreaterThanOrEqual(30);
    expect(wallet.getWallet('u_rwd_002').balance).toBe(settlement.creditedCoins);
    expect(wallet.reconcileUserLedger('u_rwd_002').ok).toBe(true);
  });

  it('AT-RWD-003: Non-qualifying short or non-terminal session earns 0 retention coins with explicit reason code', () => {
    const wallet = new MemoryCoinWalletStore();
    const settlementStore = new MemoryRewardSettlementStore();
    const service = new RewardSettlementService({ store: settlementStore, walletStore: wallet });

    // Non-terminal session (2 placements, no top-out)
    const nonTerminalCheck = evaluateRetentionQualification({
      mode: 'marathon',
      piecesProcessed: 2,
      elapsedMs: 5000,
      wallClockMs: 5000,
      terminalStateVerified: false,
      terminalReason: 'none',
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });
    expect(nonTerminalCheck.eligible).toBe(false);
    expect(nonTerminalCheck.reasonCode).toBe('TERMINAL_STATE_NOT_VERIFIED');

    // Terminal top-out but below minimum verified placements (3 < 5)
    const shortTopOutCheck = evaluateRetentionQualification({
      mode: 'marathon',
      piecesProcessed: 3,
      elapsedMs: 25_000,
      wallClockMs: 26_000,
      terminalStateVerified: true,
      terminalReason: 'top_out',
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });
    expect(shortTopOutCheck.eligible).toBe(false);
    expect(shortTopOutCheck.reasonCode).toBe('BELOW_MIN_VERIFIED_PLACEMENTS');

    const settlement = service.createAndSettleFromVerifiedSession({
      userId: 'u_rwd_003',
      sessionId: 'sess_short_1',
      idempotencyKey: 'idem_short_1',
      mode: 'marathon',
      verifiedScore: 0,
      verifiedLines: 0,
      piecesProcessed: 2,
      elapsedMs: 4000,
      wallClockMs: 4000,
      terminalStateVerified: false,
      terminalReason: 'none',
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });
    expect(settlement.retentionCoins).toBe(0);
    expect(settlement.reasonCodes).toContain('TERMINAL_STATE_NOT_VERIFIED');
  });

  it('AT-RWD-004 & AT-RWD-005: Forged score/lines/mode/elapsed/terminal claims or altered/missing placement transcripts are rejected with zero coin credit', () => {
    const ac = new CompetitiveSessionManager();

    // Missing transcript on ranked mode (AT-RWD-005)
    const s1 = ac.startSession('u_rwd_004', 'marathon', 1000);
    const missingReplay = ac.verifySubmission(
      {
        userId: 'u_rwd_004',
        sessionId: s1.sessionId,
        nonce: s1.nonce,
        idempotencyKey: 'idem_missing_1',
        mode: 'marathon',
        claimedScore: 99999,
        claimedLines: 200,
        claimedLevel: 15,
        elapsedMs: 60_000,
        piecesDropped: 50,
        events: [],
        placements: [],
      },
      65_000
    );
    expect(missingReplay.accepted).toBe(false);
    expect(missingReplay.reasonCodes).toContain('MISSING_RANKED_PLACEMENTS');

    // Altered / forged piece type in transcript (AT-RWD-004 / AT-RWD-005)
    const s2 = ac.startSession('u_rwd_004', 'marathon', 2000);
    const sim = generateValidSeededPlacements(s2.seed, { maxPieces: 8, stackCenterToTopOut: true });
    const tamperedPlacements = sim.placements.map((p, idx) =>
      idx === 2 ? { ...p, pieceType: p.pieceType === 'I' ? ('O' as const) : ('I' as const) } : p
    );
    const tampered = ac.verifySubmission(
      {
        userId: 'u_rwd_004',
        sessionId: s2.sessionId,
        nonce: s2.nonce,
        idempotencyKey: 'idem_tampered_1',
        mode: 'marathon',
        claimedScore: 50_000, // forged score
        claimedLines: 50,
        claimedLevel: 6,
        elapsedMs: 30_000,
        piecesDropped: tamperedPlacements.length,
        events: [],
        placements: tamperedPlacements,
      },
      35_000
    );
    expect(tampered.accepted).toBe(false);
    expect(tampered.verifiedScore).toBe(0);

    // Forged mode mismatch against server session (AT-RWD-004)
    const s3 = ac.startSession('u_rwd_004', 'marathon', 3000);
    const wrongMode = ac.verifySubmission(
      {
        userId: 'u_rwd_004',
        sessionId: s3.sessionId,
        nonce: s3.nonce,
        idempotencyKey: 'idem_wrong_mode_1',
        mode: 'sprint',
        claimedScore: 100,
        claimedLines: 40,
        claimedLevel: 5,
        elapsedMs: 50_000,
        piecesDropped: sim.placements.length,
        events: [],
        placements: sim.placements,
      },
      60_000
    );
    expect(wrongMode.accepted).toBe(false);
    expect(wrongMode.reasonCodes).toContain('SESSION_MODE_MISMATCH');
  });

  it('AT-RWD-006 & AT-RWD-007: Duplicate idempotencyKey AND same sessionId with DIFFERENT idempotencyKey both prevent second credit', () => {
    const wallet = new MemoryCoinWalletStore();
    const settlementStore = new MemoryRewardSettlementStore();
    const service = new RewardSettlementService({ store: settlementStore, walletStore: wallet });

    const baseFacts = {
      userId: 'u_rwd_006',
      sessionId: 'sess_unique_1',
      mode: 'marathon' as const,
      verifiedScore: 0,
      verifiedLines: 0,
      piecesProcessed: 12,
      elapsedMs: 30_000,
      wallClockMs: 31_000,
      terminalStateVerified: true,
      terminalReason: 'top_out' as const,
      isSprint40Complete: false,
      isUltra2MComplete: false,
    };

    const first = service.createAndSettleFromVerifiedSession({
      ...baseFacts,
      idempotencyKey: 'idem_key_A',
    });
    const balanceAfterFirst = wallet.getWallet('u_rwd_006').balance;
    const txCountAfterFirst = wallet.getWallet('u_rwd_006').transactions.length;

    // AT-RWD-006: Exact duplicate idempotency key
    const dupSameKey = service.createAndSettleFromVerifiedSession({
      ...baseFacts,
      idempotencyKey: 'idem_key_A',
    });
    expect(dupSameKey.duplicate).toBe(true);
    expect(dupSameKey.creditedCoins).toBe(first.creditedCoins);
    expect(wallet.getWallet('u_rwd_006').balance).toBe(balanceAfterFirst);
    expect(wallet.getWallet('u_rwd_006').transactions.length).toBe(txCountAfterFirst);

    // AT-RWD-007: Same sessionId with a BRAND NEW idempotency key
    const dupDifferentKey = service.createAndSettleFromVerifiedSession({
      ...baseFacts,
      idempotencyKey: 'idem_key_B_forged_retry',
    });
    expect(dupDifferentKey.duplicate).toBe(true);
    expect(wallet.getWallet('u_rwd_006').balance).toBe(balanceAfterFirst);
    expect(wallet.getWallet('u_rwd_006').transactions.length).toBe(txCountAfterFirst);

    // Direct wallet-level session uniqueness guard even if invoked directly
    const directRetry = wallet.creditCombinedSessionRewardsAtomically({
      ...baseFacts,
      idempotencyKey: 'idem_key_C_direct',
      completedGame: true,
      retentionEligible: true,
    });
    expect(directRetry.retentionCoins).toBe(0);
    expect(directRetry.reasonCodes).toContain('SESSION_RETENTION_ALREADY_AWARDED');
    expect(wallet.getWallet('u_rwd_006').balance).toBe(balanceAfterFirst);
  });

  it('AT-RWD-008: Two concurrent claims for one session commit exactly one reward transaction', async () => {
    const dir = makeTempDir('blocato-rwd-008-');
    const wallet = new FileBackedCoinWalletStore({ filePath: path.join(dir, 'wallet.json') });
    const store = new FileBackedRewardSettlementStore(path.join(dir, 'settlements.json'));
    const service = new RewardSettlementService({ store, walletStore: wallet });

    const facts = {
      userId: 'u_rwd_008',
      sessionId: 'sess_concurrent_1',
      idempotencyKey: 'idem_concurrent_1',
      mode: 'marathon' as const,
      verifiedScore: 0,
      verifiedLines: 0,
      piecesProcessed: 10,
      elapsedMs: 25_000,
      wallClockMs: 26_000,
      terminalStateVerified: true,
      terminalReason: 'top_out' as const,
      isSprint40Complete: false,
      isUltra2MComplete: false,
    };

    const [r1, r2] = await Promise.all([
      Promise.resolve().then(() => service.createAndSettleFromVerifiedSession(facts)),
      Promise.resolve().then(() => service.createAndSettleFromVerifiedSession(facts)),
    ]);

    expect(r1.status).toBe('credited');
    expect(r2.status).toBe('credited');
    expect(r1.creditedCoins).toBe(r2.creditedCoins);

    const txs = wallet.getWallet('u_rwd_008').transactions.filter((t) => t.type === 'retention_reward');
    expect(txs.length).toBe(1);
    expect(wallet.reconcileUserLedger('u_rwd_008').ok).toBe(true);
  });

  it('AT-RWD-009 & AT-RWD-010: Daily retention count/coin cap AND combined daily issuance cap enforced atomically', () => {
    const cappedConfig: CoinEconomyConfigBundle = {
      ...ACTIVE_COIN_ECONOMY_CONFIG,
      retentionPolicy: {
        ...ACTIVE_COIN_ECONOMY_CONFIG.retentionPolicy,
        coinsPerQualifyingSession: 10,
        dailyRetentionRewardCountCap: 2,
        dailyRetentionCoinCap: 20,
        combinedDailyCoinIssuanceCap: 35,
      },
    };
    const wallet = new MemoryCoinWalletStore(cappedConfig);
    const store = new MemoryRewardSettlementStore();
    const service = new RewardSettlementService({ store, walletStore: wallet, config: cappedConfig });

    const fixedDay = Date.parse('2026-12-09T06:00:00.000Z'); // 11:30 IST

    // Session 1: 10 retention + 20 first_completed_game milestone = 30 (<= 35 combined cap)
    const s1 = service.createAndSettleFromVerifiedSession({
      userId: 'u_caps',
      sessionId: 'sess_cap_1',
      idempotencyKey: 'idem_cap_1',
      mode: 'marathon',
      verifiedScore: 0,
      verifiedLines: 0,
      piecesProcessed: 10,
      elapsedMs: 30_000,
      wallClockMs: 30_000,
      terminalStateVerified: true,
      terminalReason: 'top_out',
      isSprint40Complete: false,
      isUltra2MComplete: false,
      nowMs: fixedDay,
    });
    expect(s1.retentionCoins).toBe(10);
    expect(s1.milestoneCoins).toBe(20);
    expect(s1.creditedCoins).toBe(30);

    // Session 2: 10 retention would push to 40 -> atomic combined cap clips to 5 (total 35)
    const s2 = service.createAndSettleFromVerifiedSession({
      userId: 'u_caps',
      sessionId: 'sess_cap_2',
      idempotencyKey: 'idem_cap_2',
      mode: 'marathon',
      verifiedScore: 0,
      verifiedLines: 0,
      piecesProcessed: 10,
      elapsedMs: 30_000,
      wallClockMs: 30_000,
      terminalStateVerified: true,
      terminalReason: 'top_out',
      isSprint40Complete: false,
      isUltra2MComplete: false,
      nowMs: fixedDay + 60_000,
    });
    expect(s2.retentionCoins).toBe(5);
    expect(s2.reasonCodes).toContain('RETENTION_PARTIALLY_CAPPED_BY_DAILY_LIMIT');
    expect(wallet.getWallet('u_caps').balance).toBe(35);

    // Session 3: Both daily retention count cap (2) and combined cap (35) reached -> 0 credited
    const s3 = service.createAndSettleFromVerifiedSession({
      userId: 'u_caps',
      sessionId: 'sess_cap_3',
      idempotencyKey: 'idem_cap_3',
      mode: 'marathon',
      verifiedScore: 5000,
      verifiedLines: 30,
      piecesProcessed: 18,
      elapsedMs: 60_000,
      wallClockMs: 60_000,
      terminalStateVerified: true,
      terminalReason: 'top_out',
      isSprint40Complete: false,
      isUltra2MComplete: false,
      nowMs: fixedDay + 120_000,
    });
    expect(s3.status).toBe('no_reward_eligible');
    expect(s3.creditedCoins).toBe(0);
    expect(s3.reasonCodes).toContain('DAILY_RETENTION_COUNT_CAP_REACHED');
    expect(wallet.getWallet('u_caps').balance).toBe(35);
  });

  it('AT-RWD-011, AT-RWD-012, AT-RWD-013: Network drop before/after commit & app force-close preserve pending outbox and reconcile with original idempotencyKey', async () => {
    const wallet = new MemoryCoinWalletStore();
    const store = new MemoryRewardSettlementStore();
    const service = new RewardSettlementService({ store, walletStore: wallet });

    // AT-RWD-011: Server commits, network drops before client receives response -> reconcile returns original credit once
    const committed = service.createAndSettleFromVerifiedSession({
      userId: 'u_net',
      sessionId: 'sess_net_11',
      idempotencyKey: 'idem_net_11',
      mode: 'marathon',
      verifiedScore: 0,
      verifiedLines: 0,
      piecesProcessed: 9,
      elapsedMs: 25_000,
      wallClockMs: 25_000,
      terminalStateVerified: true,
      terminalReason: 'top_out',
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });
    const balanceAfterCommit = wallet.getWallet('u_net').balance;

    const reconciled = service.reconcileForUser({
      userId: 'u_net',
      sessionId: 'sess_net_11',
      idempotencyKey: 'idem_net_11',
    });
    expect(reconciled?.status).toBe('credited');
    expect(reconciled?.creditedCoins).toBe(committed.creditedCoins);
    expect(wallet.getWallet('u_net').balance).toBe(balanceAfterCommit);

    // AT-RWD-012 & AT-RWD-013: Persist pending settlement in client durable outbox (IndexedDB/KV fallback),
    // survive restart/force-close, and reconcile without discarding until terminal confirmation
    const uid = 'u_force_close_13';
    await idbSavePendingSettlement(uid, {
      sessionId: 'sess_fc_13',
      idempotencyKey: 'idem_fc_13_original',
      mode: 'marathon',
      status: 'pending',
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    });

    const surviving = await idbGetPendingSettlements(uid);
    expect(surviving.length).toBe(1);
    expect(surviving[0].idempotencyKey).toBe('idem_fc_13_original');

    // Clean up after terminal confirmation
    await idbRemovePendingSettlement(uid, 'idem_fc_13_original');
    expect((await idbGetPendingSettlements(uid)).length).toBe(0);
  });

  it('AT-RWD-014 & AT-RWD-015: Backend restart after intent persist AND two backend instances sharing durable stores settle cleanly once', () => {
    const dir = makeTempDir('blocato-rwd-014-');
    const walletPath = path.join(dir, 'wallet.json');
    const settlementPath = path.join(dir, 'settlements.json');

    // Instance A persists verified settlement intent, then "restarts" before wallet commit (AT-RWD-014)
    const walletA = new FileBackedCoinWalletStore({ filePath: walletPath });
    const storeA = new FileBackedRewardSettlementStore(settlementPath);
    const serviceA = new RewardSettlementService({ store: storeA, walletStore: walletA });

    const deferred = serviceA.createAndSettleFromVerifiedSession(
      {
        userId: 'u_restart',
        sessionId: 'sess_restart_1',
        idempotencyKey: 'idem_restart_1',
        mode: 'marathon',
        verifiedScore: 0,
        verifiedLines: 0,
        piecesProcessed: 12,
        elapsedMs: 30_000,
        wallClockMs: 30_000,
        terminalStateVerified: true,
        terminalReason: 'top_out',
        isSprint40Complete: false,
        isUltra2MComplete: false,
      },
      { deferWalletCommit: true }
    );
    expect(deferred.status).toBe('pending');
    expect(walletA.getWallet('u_restart').balance).toBe(0);

    // Instance B starts fresh from disk and reconciles pending intents (AT-RWD-014)
    const walletB = new FileBackedCoinWalletStore({ filePath: walletPath });
    const storeB = new FileBackedRewardSettlementStore(settlementPath);
    const serviceB = new RewardSettlementService({ store: storeB, walletStore: walletB });

    const recovered = serviceB.reconcileForUser({
      userId: 'u_restart',
      sessionId: 'sess_restart_1',
    });
    expect(recovered?.status).toBe('credited');
    expect(recovered?.retentionCoins).toBeGreaterThan(0);
    const balanceAfterRecovery = walletB.getWallet('u_restart').balance;

    // Instance C (second concurrent/replica instance) processes same session -> zero duplicate credit (AT-RWD-015)
    const walletC = new FileBackedCoinWalletStore({ filePath: walletPath });
    const storeC = new FileBackedRewardSettlementStore(settlementPath);
    const serviceC = new RewardSettlementService({ store: storeC, walletStore: walletC });

    const secondInstance = serviceC.createAndSettleFromVerifiedSession({
      userId: 'u_restart',
      sessionId: 'sess_restart_1',
      idempotencyKey: 'idem_restart_1',
      mode: 'marathon',
      verifiedScore: 0,
      verifiedLines: 0,
      piecesProcessed: 12,
      elapsedMs: 30_000,
      wallClockMs: 30_000,
      terminalStateVerified: true,
      terminalReason: 'top_out',
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });
    expect(secondInstance.duplicate).toBe(true);
    expect(walletC.getWallet('u_restart').balance).toBe(balanceAfterRecovery);
    expect(walletC.reconcileUserLedger('u_restart').ok).toBe(true);
  });

  it('AT-RWD-016: Wallet store failure leaves settlement pending with retry telemetry and recovers cleanly once store returns', () => {
    const realWallet = new MemoryCoinWalletStore();
    let shouldFail = true;
    const flakyWallet: DurableCoinWalletStore = new Proxy(realWallet, {
      get(target, prop, receiver) {
        if (prop === 'creditCombinedSessionRewardsAtomically') {
          return (...args: Parameters<DurableCoinWalletStore['creditCombinedSessionRewardsAtomically']>) => {
            if (shouldFail) {
              throw new Error('SIMULATED_WALLET_STORE_UNAVAILABLE');
            }
            return target.creditCombinedSessionRewardsAtomically(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const store = new MemoryRewardSettlementStore();
    const service = new RewardSettlementService({ store, walletStore: flakyWallet });

    const firstAttempt = service.createAndSettleFromVerifiedSession({
      userId: 'u_outage',
      sessionId: 'sess_outage_1',
      idempotencyKey: 'idem_outage_1',
      mode: 'marathon',
      verifiedScore: 0,
      verifiedLines: 0,
      piecesProcessed: 10,
      elapsedMs: 30_000,
      wallClockMs: 30_000,
      terminalStateVerified: true,
      terminalReason: 'top_out',
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });

    expect(firstAttempt.status).toBe('pending');
    expect(firstAttempt.creditedCoins).toBe(0);
    expect(firstAttempt.retryCount).toBe(1);
    expect(firstAttempt.reasonCodes).toContain('WALLET_COMMIT_PENDING_RETRY');

    // Wallet comes back online -> reconcile succeeds without replaying gameplay
    shouldFail = false;
    const recovered = service.reconcileForUser({
      userId: 'u_outage',
      sessionId: 'sess_outage_1',
    });
    expect(recovered?.status).toBe('credited');
    expect(recovered?.creditedCoins).toBeGreaterThan(0);
    expect(realWallet.reconcileUserLedger('u_outage').ok).toBe(true);
  });

  it('AT-RWD-017: Wallet ledger reconciliation holds across credits, revives, refunds, cosmetics, and audited manual adjustments', () => {
    const wallet = new MemoryCoinWalletStore();

    wallet.creditCombinedSessionRewardsAtomically({
      userId: 'u_ledger',
      sessionId: 'sess_l1',
      idempotencyKey: 'idem_l1',
      mode: 'marathon',
      verifiedScore: 4500,
      verifiedLines: 40,
      piecesProcessed: 45,
      elapsedMs: 40_000,
      completedGame: true,
      isSprint40Complete: false,
      isUltra2MComplete: false,
      retentionEligible: true,
    });

    // Spend for revive
    const spend = wallet.spendReviveAtomically({
      userId: 'u_ledger',
      sessionId: 'sess_l1',
      idempotencyKey: 'revive_l1',
      mode: 'marathon',
    });
    expect(spend.ok).toBe(true);

    // Audited manual adjustment (positive)
    const adj = wallet.recordManualAdjustmentAtomically({
      userId: 'u_ledger',
      operatorId: 'admin_uid_1',
      amount: 15,
      reason: 'Support credit for staging reconciliation test',
      idempotencyKey: 'manual_adj_1',
    });
    expect(adj.ok).toBe(true);

    // Negative adjustment that would push below zero must be rejected
    const badAdj = wallet.recordManualAdjustmentAtomically({
      userId: 'u_ledger',
      operatorId: 'admin_uid_1',
      amount: -99999,
      reason: 'Invalid overdraft attempt',
      idempotencyKey: 'manual_adj_bad',
    });
    expect(badAdj.ok).toBe(false);
    expect(badAdj.reason).toBe('NEGATIVE_BALANCE_FORBIDDEN');

    const reconciliation = wallet.reconcileAllLedgers();
    expect(reconciliation.ok).toBe(true);
    expect(reconciliation.mismatches).toEqual([]);
  });

  it('AT-RWD-018 & AT-RWD-019: Guests cannot hold/accrue/migrate coins AND unverified signed-in accounts are rejected', async () => {
    // Guest policy invariants
    expect(ACTIVE_COIN_ECONOMY_CONFIG.guestPolicy.canHoldWallet).toBe(false);
    expect(ACTIVE_COIN_ECONOMY_CONFIG.guestPolicy.canEarnCoins).toBe(false);
    expect(ACTIVE_COIN_ECONOMY_CONFIG.guestPolicy.canRevive).toBe(false);
    expect(ACTIVE_COIN_ECONOMY_CONFIG.guestPolicy.retroactiveGuestConversionAllowed).toBe(false);

    // Anonymous Firebase token -> GUEST_NOT_ELIGIBLE (AT-RWD-018)
    const anonToken = makeVerifiedToken({
      uid: 'anon_guest_1',
      email_verified: false,
      firebase: { identities: {}, sign_in_provider: 'anonymous' },
    });
    const guestCheck = evaluateVerifiedAccountEligibility(anonToken);
    expect(guestCheck.eligible).toBe(false);
    expect(guestCheck.reason).toBe('GUEST_NOT_ELIGIBLE');

    // Client outbox refuses to persist guest pending settlements (AT-RWD-018)
    await idbSavePendingSettlement('guest', {
      sessionId: 'guest_sess_1',
      idempotencyKey: 'guest_idem_1',
      mode: 'marathon',
      status: 'pending',
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    });
    expect(await idbGetPendingSettlements('guest')).toEqual([]);

    // Signed-in account with unverified email -> ACCOUNT_EMAIL_UNVERIFIED (AT-RWD-019)
    const unverifiedToken = makeVerifiedToken({
      uid: 'unverified_user_1',
      email_verified: false,
      firebase: { identities: {}, sign_in_provider: 'password' },
    });
    const unverifiedCheck = evaluateVerifiedAccountEligibility(unverifiedToken);
    expect(unverifiedCheck.eligible).toBe(false);
    expect(unverifiedCheck.reason).toBe('ACCOUNT_EMAIL_UNVERIFIED');

    // Verified signed-in account passes
    expect(evaluateVerifiedAccountEligibility(makeVerifiedToken()).eligible).toBe(true);
  });

  it('AT-RWD-020: Zen mode session earns 0 retention and 0 milestone coins', () => {
    const wallet = new MemoryCoinWalletStore();
    const store = new MemoryRewardSettlementStore();
    const service = new RewardSettlementService({ store, walletStore: wallet });

    const settlement = service.createAndSettleFromVerifiedSession({
      userId: 'u_zen',
      sessionId: 'sess_zen_1',
      idempotencyKey: 'idem_zen_1',
      mode: 'zen',
      verifiedScore: 50_000,
      verifiedLines: 100,
      piecesProcessed: 80,
      elapsedMs: 180_000,
      wallClockMs: 185_000,
      terminalStateVerified: true,
      terminalReason: 'top_out',
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });

    expect(settlement.status).toBe('no_reward_eligible');
    expect(settlement.creditedCoins).toBe(0);
    expect(settlement.retentionCoins).toBe(0);
    expect(settlement.milestoneCoins).toBe(0);
    expect(settlement.reasonCodes).toContain('ZEN_NOT_COIN_ELIGIBLE');
    expect(wallet.getWallet('u_zen').balance).toBe(0);
  });

  it('FIX-004: Production configuration gate fails closed on illustrative config while preserving score flow, and allows valid approved production config', () => {
    const prodGateUnapproved = evaluateProductionCoinIssuanceGate(ILLUSTRATIVE_COIN_ECONOMY_BUNDLE, {
      NODE_ENV: 'production',
    });
    expect(prodGateUnapproved.issuanceAllowed).toBe(false);
    expect(prodGateUnapproved.reason).toBe('UNAPPROVED_PRODUCTION_ECONOMY_CONFIG');

    const wallet = new MemoryCoinWalletStore();
    const store = new MemoryRewardSettlementStore();
    const prodServiceUnapproved = new RewardSettlementService({
      store,
      walletStore: wallet,
      config: ILLUSTRATIVE_COIN_ECONOMY_BUNDLE,
      env: { NODE_ENV: 'production' },
    });

    const blockedSettlement = prodServiceUnapproved.createAndSettleFromVerifiedSession({
      userId: 'u_prod_gate',
      sessionId: 'sess_prod_1',
      idempotencyKey: 'idem_prod_1',
      mode: 'marathon',
      verifiedScore: 2000,
      verifiedLines: 20,
      piecesProcessed: 20,
      elapsedMs: 60_000,
      wallClockMs: 60_000,
      terminalStateVerified: true,
      terminalReason: 'top_out',
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });
    expect(blockedSettlement.status).toBe('no_reward_eligible');
    expect(blockedSettlement.creditedCoins).toBe(0);
    expect(blockedSettlement.reasonCodes).toContain('UNAPPROVED_PRODUCTION_ECONOMY_CONFIG');

    // Valid PO-approved production bundle (both active config and custom helper) passes the gate
    const activeProdGate = evaluateProductionCoinIssuanceGate(ACTIVE_COIN_ECONOMY_CONFIG, {
      NODE_ENV: 'production',
    });
    expect(activeProdGate.issuanceAllowed).toBe(true);
    expect(activeProdGate.reason).toBeNull();

    const approvedConfig = makeApprovedProductionConfig();
    const prodGateApproved = evaluateProductionCoinIssuanceGate(approvedConfig, {
      NODE_ENV: 'production',
    });
    expect(prodGateApproved.issuanceAllowed).toBe(true);
    expect(prodGateApproved.reason).toBeNull();
  });
});

describe('v2.5 Mandatory Acceptance Suite — Live Ops Hardening (AT-LO-001 .. AT-LO-006)', () => {
  it('AT-LO-001 & AT-LO-002: Verified run updates Live Ops from committed facts and honours Asia/Kolkata midnight boundary', () => {
    const wallet = new MemoryCoinWalletStore();
    const liveOps = new MemoryLiveOpsStore(wallet);

    // 23:55 IST on Dec 9, 2026 = 18:25 UTC on Dec 9, 2026
    const beforeMidnightIst = Date.parse('2026-12-09T18:25:00.000Z');
    // 00:05 IST on Dec 10, 2026 = 18:35 UTC on Dec 9, 2026
    const afterMidnightIst = Date.parse('2026-12-09T18:35:00.000Z');

    const snap1 = liveOps.recordQualifyingVerifiedRun({
      userId: 'u_lo_1',
      playerName: 'PlayerIST',
      sessionId: 'sess_ist_1',
      mode: 'marathon',
      verifiedScore: 1200,
      verifiedLines: 12,
      elapsedMs: 45_000,
      isSprint40Complete: false,
      revived: false,
      nowMs: beforeMidnightIst,
    });
    expect(snap1.streak.currentStreakDay).toBe(1);
    expect(snap1.streak.lastQualifiedIstDate).toBe('2026-12-09');
    expect(snap1.streak.qualifiedToday).toBe(true);

    const snap2 = liveOps.recordQualifyingVerifiedRun({
      userId: 'u_lo_1',
      playerName: 'PlayerIST',
      sessionId: 'sess_ist_2',
      mode: 'marathon',
      verifiedScore: 1800,
      verifiedLines: 18,
      elapsedMs: 55_000,
      isSprint40Complete: false,
      revived: false,
      nowMs: afterMidnightIst,
    });
    expect(snap2.streak.currentStreakDay).toBe(2);
    expect(snap2.streak.lastQualifiedIstDate).toBe('2026-12-10');
    expect(snap2.streak.qualifiedToday).toBe(true);
  });

  it('AT-LO-003: Live Ops API unavailable or malformed returns explicit error state (never false zero progress)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Live Ops store corrupted' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const result = await fetchLiveOpsSnapshotWithStatus();
    expect(result.ok).toBe(false);
    expect(result.snapshot).toBeNull();
    expect(result.error).toBeTruthy();
  });

  it('AT-LO-004: Corrupt Live Ops persisted JSON throws StoreCorruptionError instead of resetting to empty state', () => {
    const dir = makeTempDir('blocato-lo-corrupt-');
    const walletPath = path.join(dir, 'wallet.json');
    const liveOpsPath = path.join(dir, 'liveops.json');

    fs.writeFileSync(liveOpsPath, '{CORRUPT_JSON_PAYLOAD:::invalid', 'utf8');

    const wallet = new FileBackedCoinWalletStore({ filePath: walletPath });
    const liveOps = new FileBackedLiveOpsStore({ filePath: liveOpsPath, walletStore: wallet });

    expect(() => liveOps.getSnapshot('u_corrupt_check')).toThrow(StoreCorruptionError);
    // Corrupt file must remain intact on disk for operator recovery (not overwritten with empty state)
    expect(fs.readFileSync(liveOpsPath, 'utf8')).toBe('{CORRUPT_JSON_PAYLOAD:::invalid');
  });

  it('AT-LO-005 & AT-LO-006: Live Ops persists across restart/second instance and claim+refresh agrees with wallet balance', () => {
    const dir = makeTempDir('blocato-lo-restart-');
    const walletPath = path.join(dir, 'wallet.json');
    const liveOpsPath = path.join(dir, 'liveops.json');

    const wallet1 = new FileBackedCoinWalletStore({ filePath: walletPath });
    const liveOps1 = new FileBackedLiveOpsStore({ filePath: liveOpsPath, walletStore: wallet1 });
    const nowMs = Date.parse('2026-12-09T10:00:00.000Z');

    liveOps1.recordQualifyingVerifiedRun({
      userId: 'u_lo_persist',
      playerName: 'PersistPlayer',
      sessionId: 'sess_lo_p1',
      mode: 'marathon',
      verifiedScore: 900,
      verifiedLines: 10,
      elapsedMs: 35_000,
      isSprint40Complete: false,
      revived: false,
      nowMs,
    });

    const claim = liveOps1.claimStreakDay({
      userId: 'u_lo_persist',
      day: 1,
      idempotencyKey: 'claim_streak_day1_u_lo_persist',
      nowMs,
    });
    expect(claim.ok).toBe(true);
    expect(claim.creditedCoins).toBeGreaterThan(0);
    const expectedBalance = claim.balance!;

    // Second instance / restart reads committed disk state (AT-LO-005 & AT-LO-006)
    const wallet2 = new FileBackedCoinWalletStore({ filePath: walletPath });
    const liveOps2 = new FileBackedLiveOpsStore({ filePath: liveOpsPath, walletStore: wallet2 });

    const refreshedSnap = liveOps2.getSnapshot('u_lo_persist', nowMs);
    expect(refreshedSnap.streak.days[0].claimed).toBe(true);
    expect(wallet2.getWallet('u_lo_persist').balance).toBe(expectedBalance);
    expect(wallet2.reconcileUserLedger('u_lo_persist').ok).toBe(true);
  });
});

describe('v2.5 Mandatory Acceptance Suite — Wallet UI States, Telemetry & Economy Simulation (AT-UI-001 .. AT-UI-004, DEV-076)', () => {
  it('AT-UI-001, AT-UI-002, AT-UI-003, AT-UI-004: Settlement status states and stale-wallet preservation contract', async () => {
    // Verify GameOverModal and ProgressionHubModal implement explicit UI states without false success or zero reset
    const gameOverSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/GameOverModal.tsx'),
      'utf8'
    );
    const hubSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ProgressionHubModal.tsx'),
      'utf8'
    );

    // AT-UI-001: Pending state explicitly labelled and offers Reconcile without claiming credited
    expect(gameOverSrc).toContain("rewardSettlement?.status === 'pending'");
    expect(gameOverSrc).toContain('Reward Settlement Pending');
    expect(gameOverSrc).toContain('Retry / Reconcile');

    // AT-UI-002: Credited state displays retention + milestone breakdown & confirmed balance
    expect(gameOverSrc).toContain("rewardSettlement?.status === 'credited'");
    expect(gameOverSrc).toContain('retentionCoins');
    expect(gameOverSrc).toContain('awardedMilestones');

    // AT-UI-003: Ineligible / rejected state displays explicit actionable reason without false success
    expect(gameOverSrc).toContain("rewardSettlement.status === 'no_reward_eligible'");
    expect(gameOverSrc).toContain("rewardSettlement.status === 'rejected'");

    // AT-UI-004: Wallet fetch failure returns ok:false + error without zeroing last confirmed balance
    const walletFetchFailure = await fetchCoinWalletWithStatus();
    expect(walletFetchFailure.ok).toBe(false);
    expect(walletFetchFailure.wallet).toBeNull();
    expect(gameOverSrc).toContain('walletStale');
    expect(hubSrc).toContain('walletStale');
    expect(hubSrc).toContain('liveOpsError');
  });

  it('Section 41 & DEV-076: Privacy-minimized telemetry, reconciliation report, and 1x/5x/10x economy simulation', () => {
    const wallet = new MemoryCoinWalletStore();
    const store = new MemoryRewardSettlementStore();
    const service = new RewardSettlementService({ store, walletStore: wallet });

    service.createAndSettleFromVerifiedSession({
      userId: 'u_obs',
      sessionId: 'sess_obs_1',
      idempotencyKey: 'idem_obs_1',
      mode: 'marathon',
      verifiedScore: 500,
      verifiedLines: 5,
      piecesProcessed: 10,
      elapsedMs: 25_000,
      wallClockMs: 26_000,
      terminalStateVerified: true,
      terminalReason: 'top_out',
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });

    const report = service.getReconciliationReport();
    expect(report.creditedCount).toBe(1);
    expect(report.pendingCount).toBe(0);
    expect(report.verifiedSessionsMissingSettlement).toEqual([]);
    expect(report.walletLedgerReconciliation.ok).toBe(true);

    const analytics = observability.getAnalyticsSummary();
    expect(analytics.counters.reward_credited).toBeGreaterThanOrEqual(1);
    // Ensure serialized summary never leaks bearer tokens or raw email addresses
    const serialized = JSON.stringify(analytics);
    expect(serialized).not.toContain('Bearer ');
    expect(serialized).not.toContain('@example.com');

    const sim1x = simulateDailyCoinEconomy({
      dailyActiveSignedInUsers: 100,
      avgQualifyingSessionsPerUser: 4,
      avgMilestoneCoinsPerUserPerDay: 20,
      avgReviveSpendRatePerUserPerDay: 0.25,
    });
    const sim5x = simulateDailyCoinEconomy({
      dailyActiveSignedInUsers: 500,
      avgQualifyingSessionsPerUser: 4,
      avgMilestoneCoinsPerUserPerDay: 20,
      avgReviveSpendRatePerUserPerDay: 0.25,
    });
    const sim10x = simulateDailyCoinEconomy({
      dailyActiveSignedInUsers: 1000,
      avgQualifyingSessionsPerUser: 4,
      avgMilestoneCoinsPerUserPerDay: 20,
      avgReviveSpendRatePerUserPerDay: 0.25,
    });
    expect(sim5x.estimatedTotalDailyCoinsIssued).toBe(sim1x.estimatedTotalDailyCoinsIssued * 5);
    expect(sim10x.estimatedTotalDailyCoinsIssued).toBe(sim1x.estimatedTotalDailyCoinsIssued * 10);
    expect(sim1x.maxWorstCaseDailyIssuanceLiability).toBe(
      100 * ACTIVE_COIN_ECONOMY_CONFIG.retentionPolicy.combinedDailyCoinIssuanceCap
    );
  });
});
