/**
 * Blocato® Arcade - v2.4 Gap Closure, Offline-First Sync, Active-Game Cricket Ticker & Governance Acceptance Suite
 * Covers:
 * - WS-01 / DEV-011: Backend-only OfficialLeaderboardStore (Zen exclusion, signature checks, deterministic ranking/tie-breaks, restart persistence)
 * - WS-01 / DEV-015: Fail-closed production storage configuration (rejects unset / os.tmpdir() in NODE_ENV=production)
 * - WS-03 / FE-030..FE-037: Signed offline config verification, expiry, single-use signed Lucky Draw entitlement,
 *   atomic session+outbox commit, same-device offline revive reservation, dependency-ordered sync, Auto-Sync toggle without queue loss
 * - WS-06 / FE-038: Cricket series/match adapter normalization, zero fabricated scores, provider-confirmed event flash deduplication,
 *   reconnect burst suppression, offline/stale labels (never LIVE)
 * - WS-00 / GOV-001..GOV-009: Free-access binding invariants & 1x/5x/10x cost/usage report separation
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  isPathInsideTempDir,
  resolveDurableStorePath,
} from '../src/server/durableStorageConfig';
import {
  FileBackedOfficialLeaderboardStore,
  MemoryOfficialLeaderboardStore,
} from '../src/server/officialLeaderboardStore';
import {
  MemoryOfflineEntitlementStore,
  createSignedOfflineBootstrap,
  issueSignedLuckyDrawEntitlement,
  verifySignedLuckyDrawEntitlement,
  verifySignedOfflineBootstrap,
} from '../src/server/offlineSignedConfig';
import {
  computeProvisionalAvailableBalance,
  idbCommitSessionAndOutboxAtomically,
  idbGetAllSessions,
  idbGetAllSyncItems,
  idbReconcileConfirmedWallet,
  idbReserveOfflineRevive,
  idbClearAllSyncItems,
} from '../src/storage/indexedDb';
import { evaluateOfflineConfig } from '../src/services/offlineConfigService';
import {
  deriveSyncUiState,
  sortOutboxByDependencyOrder,
  syncQueue,
} from '../src/sync/syncQueue';
import {
  CricketFeedService,
  UnconfiguredCricketAdapter,
  type CricketProviderAdapter,
} from '../src/server/cricketService';
import {
  evaluateScoreFlashTransition,
  resolveTickerFreshnessBadge,
} from '../src/services/cricketService';
import type { CricketMatch, CricketSeries } from '../src/types/cricket';
import {
  FREE_ACCESS_BINDING_POLICY,
  ILLUSTRATIVE_COST_SCENARIOS,
} from '../src/config/governanceConfig';
import { observability } from '../src/server/observability';

const TEST_SECRET = 'blocato_v24_test_signing_secret_9a8b7c6d5e4f3a2b1c0d';

describe('WS-01 / DEV-015: Production Fail-Closed Durable Storage', () => {
  it('detects paths inside os.tmpdir() accurately', () => {
    const tmpFile = path.join(os.tmpdir(), 'blocato-test-store.json');
    expect(isPathInsideTempDir(tmpFile)).toBe(true);
    expect(isPathInsideTempDir('/var/lib/blocato/sessions.json')).toBe(false);
  });

  it('throws in NODE_ENV=production when no persistent path or BLOCATO_DATA_DIR is configured', () => {
    expect(() =>
      resolveDurableStorePath({
        envVar: 'SESSION_STORE_PATH',
        defaultFileName: 'blocato-sessions.json',
        env: { NODE_ENV: 'production' },
      })
    ).toThrow(/DEV-015/);
  });

  it('throws in NODE_ENV=production when configured path points inside os.tmpdir()', () => {
    expect(() =>
      resolveDurableStorePath({
        envVar: 'SESSION_STORE_PATH',
        defaultFileName: 'blocato-sessions.json',
        env: {
          NODE_ENV: 'production',
          SESSION_STORE_PATH: path.join(os.tmpdir(), 'unsafe.json'),
        },
      })
    ).toThrow(/ephemeral OS temp storage/i);
  });

  it('resolves cleanly in NODE_ENV=production when persistent BLOCATO_DATA_DIR is configured', () => {
    const resolved = resolveDurableStorePath({
      envVar: 'SESSION_STORE_PATH',
      defaultFileName: 'blocato-sessions.json',
      env: {
        NODE_ENV: 'production',
        BLOCATO_DATA_DIR: '/var/lib/blocato-data',
      },
    });
    expect(resolved).toBe(path.resolve('/var/lib/blocato-data', 'blocato-sessions.json'));
  });
});

describe('WS-01 / DEV-011: Backend-Only Official Leaderboard Store', () => {
  it('excludes Zen, rejects invalid 64-hex signatures, ranks Marathon/Sprint deterministically, and preserves revive disclosure', () => {
    const store = new MemoryOfficialLeaderboardStore();
    const validSig = 'a'.repeat(64);

    // Zen mode is always rejected
    const zen = store.recordVerifiedScore({
      sessionId: 'sess_zen_1',
      userId: 'u1',
      playerName: 'ZenUser',
      avatar: 'preset:ninja',
      mode: 'zen',
      verifiedScore: 5000,
      lines: 20,
      level: 3,
      elapsedMs: 60000,
      verificationSignature: validSig,
      rulesetVersion: 'line-wipe-v1',
      date: '2026-05-01',
    });
    expect(zen.saved).toBe(false);

    // Invalid signature rejected
    const badSig = store.recordVerifiedScore({
      sessionId: 'sess_bad_sig',
      userId: 'u1',
      playerName: 'BadSig',
      avatar: 'preset:ninja',
      mode: 'marathon',
      verifiedScore: 5000,
      lines: 20,
      level: 3,
      elapsedMs: 60000,
      verificationSignature: 'short_sig',
      rulesetVersion: 'line-wipe-v1',
      date: '2026-05-01',
    });
    expect(badSig.saved).toBe(false);

    // Two Marathon runs with equal score: earlier createdAtMs wins tie-breaker
    store.recordVerifiedScore({
      sessionId: 'sess_m_late',
      userId: 'u2',
      playerName: 'PlayerLate',
      avatar: 'preset:ninja',
      mode: 'marathon',
      verifiedScore: 10000,
      lines: 40,
      level: 5,
      elapsedMs: 90000,
      verificationSignature: validSig,
      rulesetVersion: 'line-wipe-v1',
      date: '2026-05-01',
      revived: true,
      reviveCount: 1,
      reviveTransactionId: 'tx_rev_1',
      createdAtMs: 2_000_000,
    });
    store.recordVerifiedScore({
      sessionId: 'sess_m_early',
      userId: 'u1',
      playerName: 'PlayerEarly',
      avatar: 'preset:ninja',
      mode: 'marathon',
      verifiedScore: 10000,
      lines: 40,
      level: 5,
      elapsedMs: 95000,
      verificationSignature: validSig,
      rulesetVersion: 'line-wipe-v1',
      date: '2026-05-01',
      revived: false,
      createdAtMs: 1_000_000,
    });

    const board = store.queryLeaderboard({ mode: 'marathon', cycle: 'all_time' });
    expect(board.entries.length).toBe(2);
    expect(board.entries[0].sessionId).toBe('sess_m_early');
    expect(board.entries[1].sessionId).toBe('sess_m_late');
    expect(board.entries[1].revived).toBe(true);
    expect(board.entries[1].reviveCount).toBe(1);

    // Sprint requires >= 40 lines and sorts by fastest timeMs
    store.recordVerifiedScore({
      sessionId: 'sess_sp_incomplete',
      userId: 'u3',
      playerName: 'Incomplete',
      avatar: 'preset:ninja',
      mode: 'sprint',
      verifiedScore: 3000,
      lines: 25,
      level: 3,
      elapsedMs: 30000,
      verificationSignature: validSig,
      rulesetVersion: 'line-wipe-v1',
      date: '2026-05-01',
    });
    store.recordVerifiedScore({
      sessionId: 'sess_sp_fast',
      userId: 'u4',
      playerName: 'Speedster',
      avatar: 'preset:ninja',
      mode: 'sprint',
      verifiedScore: 6000,
      lines: 40,
      level: 5,
      elapsedMs: 55000,
      verificationSignature: validSig,
      rulesetVersion: 'line-wipe-v1',
      date: '2026-05-01',
    });
    const sprintBoard = store.queryLeaderboard({ mode: 'sprint', cycle: 'all_time' });
    expect(sprintBoard.entries.length).toBe(1);
    expect(sprintBoard.entries[0].playerName).toBe('Speedster');
  });

  it('persists verified scores across store restarts via FileBackedOfficialLeaderboardStore', () => {
    const tmpFile = path.join(os.tmpdir(), `blocato-lb-test-${Date.now()}.json`);
    try {
      const storeA = new FileBackedOfficialLeaderboardStore({ filePath: tmpFile });
      storeA.recordVerifiedScore({
        sessionId: 'sess_persist_1',
        userId: 'u_persist',
        playerName: 'DurableAce',
        avatar: 'preset:ninja',
        mode: 'ultra',
        verifiedScore: 14200,
        lines: 36,
        level: 4,
        elapsedMs: 120000,
        verificationSignature: 'b'.repeat(64),
        rulesetVersion: 'line-wipe-v1',
        date: '2026-05-01',
      });

      const storeB = new FileBackedOfficialLeaderboardStore({ filePath: tmpFile });
      const board = storeB.queryLeaderboard({ mode: 'ultra', cycle: 'all_time' });
      expect(board.entries.length).toBe(1);
      expect(board.entries[0].playerName).toBe('DurableAce');
      expect(storeB.getUserVerifiedScores('u_persist').length).toBe(1);
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });
});

describe('WS-03 / FE-030..FE-037: Signed Offline Config, Lucky Draw Entitlements, Wallet & Sync', () => {
  beforeEach(async () => {
    await idbClearAllSyncItems();
  });

  it('FE-037: verifies signed offline config, detects tampering, and disables only dependent rewards on expiry', async () => {
    const nowMs = Date.UTC(2026, 4, 10, 12, 0, 0);
    const pkg = createSignedOfflineBootstrap({
      userId: 'user_offline_1',
      nowMs,
      ttlMs: 60_000,
      secret: TEST_SECRET,
    });

    expect(verifySignedOfflineBootstrap(pkg, { nowMs: nowMs + 1000, secret: TEST_SECRET })).toEqual({
      valid: true,
      expired: false,
    });

    // Tampered payload rejected
    const tampered = {
      ...pkg,
      payload: {
        ...pkg.payload,
        economy: { ...pkg.payload.economy, reviveCostCoins: 0 },
      },
    };
    const tamperResult = verifySignedOfflineBootstrap(tampered, { nowMs, secret: TEST_SECRET });
    expect(tamperResult.valid).toBe(false);

    // Expired config disables dependent rewards but ALWAYS allows core gameplay
    const evalExpired = await evaluateOfflineConfig(pkg, nowMs + 120_000);
    expect(evalExpired.expired).toBe(true);
    expect(evalExpired.coreGameplayAllowed).toBe(true);
    expect(evalExpired.dependentRewardsAllowed).toBe(false);
  });

  it('FE-033: validates single-use signed Lucky Draw entitlement and rejects owner mismatch, tamper, expiry, and reuse', () => {
    const nowMs = Date.UTC(2026, 4, 10, 12, 0, 0);
    const ent = issueSignedLuckyDrawEntitlement({
      userId: 'u_ld_1',
      nowMs,
      secret: TEST_SECRET,
    });

    expect(
      verifySignedLuckyDrawEntitlement(ent, { expectedUserId: 'u_ld_1', nowMs: nowMs + 5000, secret: TEST_SECRET }).valid
    ).toBe(true);
    expect(
      verifySignedLuckyDrawEntitlement(ent, { expectedUserId: 'u_other', nowMs, secret: TEST_SECRET }).valid
    ).toBe(false);
    expect(
      verifySignedLuckyDrawEntitlement(
        { ...ent, signature: 'f'.repeat(64) },
        { expectedUserId: 'u_ld_1', nowMs, secret: TEST_SECRET }
      ).valid
    ).toBe(false);
    expect(
      verifySignedLuckyDrawEntitlement(ent, {
        expectedUserId: 'u_ld_1',
        nowMs: ent.expiresAtMs + 1,
        secret: TEST_SECRET,
      }).valid
    ).toBe(false);

    // Single-use consumption prevents double redemption
    const store = new MemoryOfflineEntitlementStore();
    const first = store.markConsumed({
      entitlementId: ent.entitlementId,
      userId: 'u_ld_1',
      istDateKey: ent.istDateKey,
      consumedAtMs: nowMs,
      rewardSummary: { coinsAwarded: 25 },
    });
    const second = store.markConsumed({
      entitlementId: ent.entitlementId,
      userId: 'u_ld_1',
      istDateKey: ent.istDateKey,
      consumedAtMs: nowMs + 1000,
      rewardSummary: { coinsAwarded: 100 },
    });
    expect(first.newlyConsumed).toBe(true);
    expect(second.newlyConsumed).toBe(false);
    expect(second.record.rewardSummary).toEqual({ coinsAwarded: 25 });
  });

  it('FE-030 & FE-032: commits session+outbox atomically and prevents same-device offline revive double-spend', async () => {
    const committed = await idbCommitSessionAndOutboxAtomically({
      session: {
        id: 'local_sess_1',
        accountScope: 'u_wallet_1',
        mode: 'marathon',
        rulesConfigVersion: '2026.05.v24',
        appVersion: '2.4.0-rc1',
        score: 4800,
        lines: 24,
        level: 3,
        elapsedMs: 75000,
        piecesDropped: 62,
        isVictory: false,
        revived: false,
        reviveCount: 0,
        events: [],
        syncStatus: 'pending_verification',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      outboxItem: {
        id: 'idem_local_sess_1',
        type: 'submit_score',
        payload: { localScoreId: 'local_sess_1' },
        createdAt: Date.now(),
        attempts: 0,
        nextRetryAt: Date.now(),
        sessionId: 'local_sess_1',
      },
    });
    expect(committed).toBe(true);
    expect((await idbGetAllSessions('u_wallet_1')).length).toBeGreaterThanOrEqual(1);
    expect((await idbGetAllSyncItems()).some((i) => i.id === 'idem_local_sess_1')).toBe(true);

    // Offline revive reservation against confirmed balance (60 coins, revive cost = 50)
    await idbReconcileConfirmedWallet({ accountScope: 'u_wallet_1', confirmedBalance: 60 });
    const r1 = await idbReserveOfflineRevive({
      accountScope: 'u_wallet_1',
      sessionId: 'sess_rev_a',
      costCoins: 50,
    });
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.availableAfter).toBe(10);
      expect(computeProvisionalAvailableBalance(r1.wallet).reservedCoins).toBe(50);
    }

    // Same session second revive denied
    const rSame = await idbReserveOfflineRevive({
      accountScope: 'u_wallet_1',
      sessionId: 'sess_rev_a',
      costCoins: 50,
    });
    expect(rSame.ok).toBe(false);
    if (!rSame.ok) expect(rSame.reason).toBe('ALREADY_REVIVED_SESSION');

    // Second session offline double-spend denied because only 10 unreserved confirmed coins remain
    const rDouble = await idbReserveOfflineRevive({
      accountScope: 'u_wallet_1',
      sessionId: 'sess_rev_b',
      costCoins: 50,
    });
    expect(rDouble.ok).toBe(false);
    if (!rDouble.ok) expect(rDouble.reason).toBe('INSUFFICIENT_CONFIRMED_BALANCE');
  });

  it('FE-031 & FE-036: preserves queue when Auto-Sync is disabled, sorts dependency order, and derives all 6 UI states', async () => {
    await syncQueue.setAutoSyncEnabled(false);
    expect(syncQueue.getStatus().autoSyncEnabled).toBe(false);

    await syncQueue.enqueue('sync_profile', { profile: { name: 'OfflineHero' } }, 'op_prof_1');
    await syncQueue.enqueue('submit_score', { localScoreId: 's1' }, 'op_score_1');
    await syncQueue.enqueue('sync_config_bootstrap', {}, 'op_cfg_1');

    const queued = await idbGetAllSyncItems();
    expect(queued.length).toBe(3);

    const ordered = sortOutboxByDependencyOrder(queued);
    expect(ordered.map((i) => i.type)).toEqual([
      'sync_config_bootstrap',
      'submit_score',
      'sync_profile',
    ]);

    // All 6 UI states cleanly derived
    expect(deriveSyncUiState({ online: true, apiReachable: true, syncing: true, pendingCount: 1, lastError: null, permanentFailures: [] })).toBe('syncing');
    expect(deriveSyncUiState({ online: false, apiReachable: false, syncing: false, pendingCount: 2, lastError: null, permanentFailures: [] })).toBe('offline');
    expect(deriveSyncUiState({ online: true, apiReachable: true, syncing: false, pendingCount: 2, lastError: null, permanentFailures: [] })).toBe('pending_sync');
    expect(deriveSyncUiState({ online: true, apiReachable: true, syncing: false, pendingCount: 0, lastError: null, permanentFailures: [] })).toBe('online');
    expect(deriveSyncUiState({ online: true, apiReachable: true, syncing: false, pendingCount: 0, lastError: 'err', permanentFailures: [{ id: '1', idempotencyKey: 'idem_1', type: 'submit_score', state: 'needs_review', payload: {}, createdAt: 1, reason: 'denied', failedAt: 1, attempts: 1, errorCategory: 'auth_required', errorCode: 'PERMISSION_DENIED', nextAction: 'Sign in and retry.' }] })).toBe('sync_failed');
    expect(deriveSyncUiState({ online: true, apiReachable: true, syncing: false, pendingCount: 0, lastError: 'conflict', permanentFailures: [{ id: '1', idempotencyKey: 'idem_2', type: 'redeem_offline_lucky_draw', state: 'needs_review', payload: {}, createdAt: 1, reason: 'conflict', failedAt: 1, attempts: 1, isConflict: true, errorCategory: 'conflict', errorCode: 'CONFLICT', nextAction: 'Run Reconcile All.' }] })).toBe('conflict_needs_review');

    // Restore Auto-Sync default ON
    await syncQueue.setAutoSyncEnabled(true);
  });
});

describe('WS-06 / FE-038: Independent Selectable Live Cricket Ticker', () => {
  const sampleMatchA: CricketMatch = {
    id: 'm_ipl_1',
    seriesId: 'series_ipl_2026',
    seriesName: 'IPL 2026',
    competitionId: 'ipl',
    competitionName: 'Indian Premier League',
    competitionShortName: 'IPL',
    teamA: { id: 'mi', name: 'Mumbai Indians', shortName: 'MI', score: '142/3', overs: '15.2' },
    teamB: { id: 'csk', name: 'Chennai Super Kings', shortName: 'CSK' },
    status: 'live',
    statusText: 'MI batting',
    lastUpdatedAt: '2026-05-10T14:00:00.000Z',
    sourceProvider: 'test-adapter',
  };

  it('returns zero fabricated series/matches when unconfigured (DEV-061)', async () => {
    const svc = new CricketFeedService(new UnconfiguredCricketAdapter());
    const status = svc.getTickerStatus();
    expect(status.providerConfigured).toBe(false);
    const seriesRes = await svc.getSeriesList();
    expect(seriesRes.series).toEqual([]);
    const matchRes = await svc.getSeriesMatches('series_ipl_2026');
    expect(matchRes.matches).toEqual([]);
  });

  it('supports series -> match browsing when an approved adapter is plugged in', async () => {
    const mockAdapter: CricketProviderAdapter = {
      name: 'approved-test-provider',
      isConfigured: () => true,
      fetchLiveMatches: async () => [sampleMatchA],
      fetchMatchSummary: async (id) => (id === sampleMatchA.id ? sampleMatchA : null),
      fetchSeries: async (): Promise<CricketSeries[]> => [
        {
          id: 'series_ipl_2026',
          name: 'IPL 2026',
          shortName: 'IPL',
          competitionId: 'ipl',
          status: 'live',
          matchCount: 1,
        },
      ],
      fetchSeriesMatches: async (sid) => (sid === 'series_ipl_2026' ? [sampleMatchA] : []),
    };
    const svc = new CricketFeedService(mockAdapter);
    const seriesRes = await svc.getSeriesList();
    expect(seriesRes.providerConfigured).toBe(true);
    expect(seriesRes.series[0].id).toBe('series_ipl_2026');

    const matchesRes = await svc.getSeriesMatches('series_ipl_2026');
    expect(matchesRes.matches.length).toBe(1);
    expect(matchesRes.matches[0].id).toBe('m_ipl_1');
  });

  it('flashes only on confirmed score changes, suppresses duplicates & reconnect bursts, and never guesses four/six/wicket from score delta', () => {
    // 1. Initial load / reconnect suppresses flash
    expect(
      evaluateScoreFlashTransition({
        previousMatch: sampleMatchA,
        nextMatch: { ...sampleMatchA, teamA: { ...sampleMatchA.teamA, score: '148/3', overs: '15.3' } },
        wasOfflineOrInitial: true,
      }).shouldFlash
    ).toBe(false);

    // 2. Identical duplicate payload never flashes
    expect(
      evaluateScoreFlashTransition({
        previousMatch: sampleMatchA,
        nextMatch: { ...sampleMatchA },
        wasOfflineOrInitial: false,
      }).shouldFlash
    ).toBe(false);

    // 3. Score +6 WITHOUT provider-confirmed event flashes generic 'runs', NEVER inferred 'six'
    const unconfirmedSix = evaluateScoreFlashTransition({
      previousMatch: sampleMatchA,
      nextMatch: { ...sampleMatchA, teamA: { ...sampleMatchA.teamA, score: '148/3', overs: '15.3' } },
      wasOfflineOrInitial: false,
    });
    expect(unconfirmedSix.shouldFlash).toBe(true);
    expect(unconfirmedSix.eventType).toBe('runs');

    // 4. Provider-confirmed SIX flashes 'six'
    const confirmedSix = evaluateScoreFlashTransition({
      previousMatch: sampleMatchA,
      nextMatch: {
        ...sampleMatchA,
        teamA: { ...sampleMatchA.teamA, score: '148/3', overs: '15.3' },
        lastEvent: {
          id: 'evt_15_3_six',
          type: 'six',
          confirmedByProvider: true,
          timestamp: '2026-05-10T14:01:00.000Z',
        },
      },
      wasOfflineOrInitial: false,
    });
    expect(confirmedSix.shouldFlash).toBe(true);
    expect(confirmedSix.eventType).toBe('six');
  });

  it('never labels offline, cached, or stale cricket scores as LIVE', () => {
    expect(resolveTickerFreshnessBadge({ match: sampleMatchA, dataFreshness: 'fresh', isOnline: true })).toBe('LIVE');
    expect(resolveTickerFreshnessBadge({ match: sampleMatchA, dataFreshness: 'fresh', isOnline: false })).toBe('OFFLINE');
    expect(resolveTickerFreshnessBadge({ match: sampleMatchA, dataFreshness: 'cached', isOnline: true })).toBe('LAST_UPDATED');
    expect(resolveTickerFreshnessBadge({ match: sampleMatchA, dataFreshness: 'stale', isOnline: true })).toBe('LAST_UPDATED');
    expect(resolveTickerFreshnessBadge({ match: null, dataFreshness: 'unavailable', isOnline: true })).toBe('UNAVAILABLE');
  });
});

describe('WS-00 / GOV-001..GOV-009: Free-Access Binding Policy & Cost/Usage Transparency', () => {
  it('enforces free-for-everyone policy and separates free-tier vs cash spend in 1x/5x/10x scenarios', () => {
    expect(FREE_ACCESS_BINDING_POLICY.freeForEveryone).toBe(true);
    expect(FREE_ACCESS_BINDING_POLICY.paymentGatewaysAllowed).toBe(false);
    expect(FREE_ACCESS_BINDING_POLICY.paidCoinsAllowed).toBe(false);
    expect(FREE_ACCESS_BINDING_POLICY.subscriptionsAllowed).toBe(false);
    expect(FREE_ACCESS_BINDING_POLICY.advertisingMonetizationAllowed).toBe(false);
    expect(FREE_ACCESS_BINDING_POLICY.publicStoreReleaseAuthorized).toBe(false);

    expect(ILLUSTRATIVE_COST_SCENARIOS.map((s) => s.scenarioId)).toEqual([
      '1x_baseline',
      '5x_growth',
      '10x_peak',
    ]);

    const usageReport = observability.getUsageAndCostReport();
    expect(usageReport.policy.freeForEveryone).toBe(true);
    expect(usageReport.illustrativeScenarios.length).toBe(3);
  });
});
