/**
 * Blocato® Arcade - PRS v1.2 Milestone 1 Verification Test Suite
 * Tests deterministic seeded-bag replay anti-cheat, fail-closed signing secret,
 * multi-provider auth error formatting, and strict Cricket eligibility & offline freshness rules.
 */

import { describe, it, expect } from 'vitest';
import {
  BagRandomizer,
  createEmptyBoard,
  getGhostPosition,
  getSpawnPosition,
  lockPieceToMatrix,
  findCompletedLines,
  clearLinesFromMatrix,
  isValidPosition,
} from '../src/utils/tetrisLogic';
import {
  CompetitiveSessionManager,
  replaySeededPlacements,
  type PiecePlacement,
} from '../src/server/antiCheat';
import { resolveSessionSigningSecret } from '../src/server/security';
import {
  CricketFeedService,
  isEligibleCricketMatch,
  type CricketProviderAdapter,
} from '../src/server/cricketService';
import {
  DEFAULT_CRICKET_PREFERENCES,
  type CricketMatch,
} from '../src/types/cricket';
import { buildOfflineCricketFallback } from '../src/services/cricketService';
import { formatFirebaseAuthError } from '../src/utils/auth';

function makeCricketMatch(overrides: Partial<CricketMatch>): CricketMatch {
  return {
    id: 'match_1',
    competitionId: 'ipl',
    competitionName: 'Indian Premier League',
    competitionShortName: 'IPL',
    teamA: { id: 'csk', name: 'Chennai Super Kings', shortName: 'CSK', score: '162/4', overs: '17.2' },
    teamB: { id: 'mi', name: 'Mumbai Indians', shortName: 'MI' },
    status: 'live',
    statusText: 'CSK batting · 17.2 overs',
    lastUpdatedAt: '2026-04-12T15:30:00.000Z',
    sourceProvider: 'test_adapter',
    ...overrides,
  };
}

describe('Seeded 7-Bag Deterministic Replay Anti-Cheat (SEC-005)', () => {
  it('produces identical piece sequences for identical seeds and diverges across different seeds', () => {
    const bagA = new BagRandomizer(424242);
    const bagB = new BagRandomizer(424242);
    const bagC = new BagRandomizer(999999);

    const seqA = Array.from({ length: 28 }, () => bagA.next());
    const seqB = Array.from({ length: 28 }, () => bagB.next());
    const seqC = Array.from({ length: 28 }, () => bagC.next());

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
  });

  it('replays a legitimate seeded Marathon sequence including Hold and verifies score deterministically', () => {
    const manager = new CompetitiveSessionManager();
    const startMs = 1_750_000_000_000;
    const session = manager.startSession('uid_seeded_1', 'marathon', startMs);
    expect(session.seed).toBeGreaterThan(0);

    // Simulate 5 valid grounded placements directly against session.seed (with Hold on piece #2)
    const bag = new BagRandomizer(session.seed);
    let board = createEmptyBoard();
    let activeType = bag.next();
    let holdType: typeof activeType | null = null;
    const placements: PiecePlacement[] = [];

    for (let i = 0; i < 5; i++) {
      let usedHold = false;
      if (i === 1) {
        usedHold = true;
        if (holdType === null) {
          holdType = activeType;
          activeType = bag.next();
        } else {
          const tmp = holdType;
          holdType = activeType;
          activeType = tmp;
        }
      }

      const spawn = getSpawnPosition(activeType);
      // Spread x slightly across columns so pieces don't immediately top out
      const candidateX = Math.max(0, Math.min(6, (i * 2) % 7));
      const startPos = isValidPosition(board, activeType, 0, { x: candidateX, y: spawn.y })
        ? { x: candidateX, y: spawn.y }
        : spawn;
      const ghost = getGhostPosition(board, {
        type: activeType,
        rotation: 0,
        position: startPos,
      });

      placements.push({
        seq: i,
        pieceType: activeType,
        rotation: 0,
        x: ghost.x,
        y: ghost.y,
        usedHold,
        isTSpin: false,
        elapsedMs: (i + 1) * 1200,
      });

      board = lockPieceToMatrix(board, {
        type: activeType,
        rotation: 0,
        position: ghost,
      });
      const completed = findCompletedLines(board);
      if (completed.length > 0) {
        board = clearLinesFromMatrix(board, completed);
      }
      activeType = bag.next();
    }

    const replay = replaySeededPlacements(session.seed, 'marathon', placements);
    expect(replay.valid).toBe(true);
    expect(replay.piecesProcessed).toBe(5);
    expect(replay.reasonCodes).toEqual([]);

    const result = manager.verifySubmission(
      {
        userId: 'uid_seeded_1',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'seeded_ok_1',
        mode: 'marathon',
        claimedScore: replay.score,
        claimedLines: replay.lines,
        claimedLevel: replay.level,
        elapsedMs: 6500,
        piecesDropped: 5,
        events: [],
        placements,
      },
      startMs + 7000
    );

    expect(result.accepted).toBe(true);
    expect(result.validationStatus).toBe('verified');
    expect(result.replayVerified).toBe(true);
    expect(result.reasonCodes).toEqual([]);
  });

  it('flags tampered piece sequences, floating placements, and forged T-Spins', () => {
    const seed = 777123;
    const bag = new BagRandomizer(seed);
    const firstPiece = bag.next();
    const wrongPiece = firstPiece === 'I' ? 'T' : 'I';

    // 1. Wrong piece type (cherry-picking pieces out of seeded 7-bag)
    const wrongSeq = replaySeededPlacements(seed, 'marathon', [
      {
        seq: 0,
        pieceType: wrongPiece,
        rotation: 0,
        x: 3,
        y: 22,
        usedHold: false,
        isTSpin: false,
        elapsedMs: 500,
      },
    ]);
    expect(wrongSeq.valid).toBe(false);
    expect(wrongSeq.reasonCodes).toContain('ILLEGAL_PIECE_SEQUENCE');

    // 2. Floating placement in mid-air (not grounded)
    const floating = replaySeededPlacements(seed, 'marathon', [
      {
        seq: 0,
        pieceType: firstPiece,
        rotation: 0,
        x: 3,
        y: 10,
        usedHold: false,
        isTSpin: false,
        elapsedMs: 500,
      },
    ]);
    expect(floating.valid).toBe(false);
    expect(floating.reasonCodes).toContain('FLOATING_PLACEMENT_DETECTED');

    // 3. Forged T-Spin claim on an empty floor
    const board = createEmptyBoard();
    const spawn = getSpawnPosition(firstPiece);
    const ghost = getGhostPosition(board, { type: firstPiece, rotation: 0, position: spawn });
    const forgedTSpin = replaySeededPlacements(seed, 'marathon', [
      {
        seq: 0,
        pieceType: firstPiece,
        rotation: 0,
        x: ghost.x,
        y: ghost.y,
        usedHold: false,
        isTSpin: true,
        elapsedMs: 500,
      },
    ]);
    expect(forgedTSpin.valid).toBe(false);
    expect(forgedTSpin.reasonCodes).toContain('FORGED_TSPIN_CLAIMED');
  });
});

describe('Security Hardening (SEC-004)', () => {
  it('fails closed in production when SESSION_SIGNING_SECRET is missing or too short', () => {
    expect(() =>
      resolveSessionSigningSecret({ NODE_ENV: 'production', SESSION_SIGNING_SECRET: '' })
    ).toThrow(/SESSION_SIGNING_SECRET/);

    expect(() =>
      resolveSessionSigningSecret({ NODE_ENV: 'production', SESSION_SIGNING_SECRET: 'too_short_123' })
    ).toThrow(/SESSION_SIGNING_SECRET/);

    expect(() =>
      resolveSessionSigningSecret({ NODE_ENV: 'production', SESSION_SIGNING_SECRET: 'a'.repeat(32) })
    ).toThrow(/SESSION_SIGNING_SECRET/);

    const strongSecret = 'BlocatoProdSecret_2026!9a8b7c6d5e4f3g2h';
    expect(
      resolveSessionSigningSecret({ NODE_ENV: 'production', SESSION_SIGNING_SECRET: strongSecret })
    ).toBe(strongSecret);
  });

  it('generates a secure ephemeral signing secret in non-production when unset', () => {
    const devSecret = resolveSessionSigningSecret({ NODE_ENV: 'development' });
    expect(devSecret.length).toBeGreaterThanOrEqual(32);
  });
});

describe('Cricket Eligibility, Central Caching & Offline Freshness (PRS v1.2)', () => {
  it('enforces strict IPL + India-in-ICC-events live eligibility and excludes bilateral/other teams', () => {
    const liveIpl = makeCricketMatch({ competitionId: 'ipl', status: 'live' });
    const upcomingIpl = makeCricketMatch({ competitionId: 'ipl', status: 'upcoming' });
    const completedIpl = makeCricketMatch({ competitionId: 'ipl', status: 'completed' });

    const liveIndiaIcc = makeCricketMatch({
      id: 'icc_ind',
      competitionId: 'icc_events',
      competitionShortName: 'ICC',
      teamA: { id: 'india', name: 'India', shortName: 'IND', score: '245/5', overs: '41.0' },
      teamB: { id: 'australia', name: 'Australia', shortName: 'AUS' },
      status: 'live',
    });

    const liveAusEngIcc = makeCricketMatch({
      id: 'icc_aus_eng',
      competitionId: 'icc_events',
      competitionShortName: 'ICC',
      teamA: { id: 'australia', name: 'Australia', shortName: 'AUS', score: '180/3', overs: '32.0' },
      teamB: { id: 'england', name: 'England', shortName: 'ENG' },
      status: 'live',
    });

    const liveIndiaBilateral = makeCricketMatch({
      id: 'bil_ind',
      competitionId: 'bilateral',
      teamA: { id: 'india', name: 'India', shortName: 'IND', score: '110/2', overs: '14.0' },
      teamB: { id: 'england', name: 'England', shortName: 'ENG' },
      status: 'live',
    });

    const liveDomesticOther = makeCricketMatch({
      id: 'dom_bbl',
      competitionId: 'domestic_other',
      status: 'live',
    });

    expect(isEligibleCricketMatch(liveIpl, DEFAULT_CRICKET_PREFERENCES)).toBe(true);
    expect(isEligibleCricketMatch(upcomingIpl, DEFAULT_CRICKET_PREFERENCES)).toBe(false);
    expect(isEligibleCricketMatch(completedIpl, DEFAULT_CRICKET_PREFERENCES)).toBe(false);
    expect(isEligibleCricketMatch(liveIndiaIcc, DEFAULT_CRICKET_PREFERENCES)).toBe(true);
    expect(isEligibleCricketMatch(liveAusEngIcc, DEFAULT_CRICKET_PREFERENCES)).toBe(false);
    expect(isEligibleCricketMatch(liveIndiaBilateral, DEFAULT_CRICKET_PREFERENCES)).toBe(false);
    expect(isEligibleCricketMatch(liveDomesticOther, DEFAULT_CRICKET_PREFERENCES)).toBe(false);
  });

  it('returns zero fabricated matches and hides ticker when provider is unconfigured', async () => {
    const service = new CricketFeedService();
    const res = await service.getFeaturedMatches();
    expect(res.providerConfigured).toBe(false);
    expect(res.displayTicker).toBe(false);
    expect(res.matches).toEqual([]);
    expect(res.dataFreshness).toBe('unavailable');
  });

  it('caches provider live matches centrally and filters strictly', async () => {
    let fetchCalls = 0;
    const mockAdapter: CricketProviderAdapter = {
      name: 'mock_commercial_provider',
      isConfigured: () => true,
      async fetchLiveMatches() {
        fetchCalls += 1;
        return [
          makeCricketMatch({ id: 'ipl_1', competitionId: 'ipl', status: 'live' }),
          makeCricketMatch({
            id: 'icc_aus_eng',
            competitionId: 'icc_events',
            teamA: { id: 'australia', name: 'Australia', shortName: 'AUS' },
            teamB: { id: 'england', name: 'England', shortName: 'ENG' },
            status: 'live',
          }),
        ];
      },
      async fetchMatchSummary() {
        return null;
      },
    };

    const service = new CricketFeedService(mockAdapter);
    const first = await service.getFeaturedMatches();
    const second = await service.getFeaturedMatches();

    expect(fetchCalls).toBe(1); // Central TTL cache hit on second call
    expect(first.displayTicker).toBe(true);
    expect(first.dataFreshness).toBe('fresh');
    expect(first.matches.map((m) => m.id)).toEqual(['ipl_1']);
    expect(second.matches.map((m) => m.id)).toEqual(['ipl_1']);
  });

  it('labels offline cached matches as CACHED (never fresh/LIVE) and hides ticker when no cache exists', () => {
    const sample = makeCricketMatch({ id: 'cached_ipl' });
    const offlineWithCache = buildOfflineCricketFallback(DEFAULT_CRICKET_PREFERENCES, {
      matches: [sample],
      lastUpdatedAt: sample.lastUpdatedAt,
      cachedAtMs: Date.now() - 60000,
    });
    expect(offlineWithCache.displayTicker).toBe(true);
    expect(offlineWithCache.dataFreshness).toBe('cached');
    expect(offlineWithCache.lastUpdatedAt).toBe(sample.lastUpdatedAt);

    const offlineWithoutCache = buildOfflineCricketFallback(DEFAULT_CRICKET_PREFERENCES, null);
    expect(offlineWithoutCache.displayTicker).toBe(false);
    expect(offlineWithoutCache.dataFreshness).toBe('unavailable');
  });
});

describe('Multi-Provider Auth Error Guidance (OD-01)', () => {
  it('formats provider conflict and disabled provider errors cleanly', () => {
    const conflict = formatFirebaseAuthError(
      { code: 'auth/account-exists-with-different-credential' },
      'Facebook'
    );
    expect(conflict).toContain('different sign-in provider');

    const disabled = formatFirebaseAuthError(
      { code: 'auth/operation-not-allowed' },
      'Apple'
    );
    expect(disabled).toContain('Apple sign-in');
    expect(disabled).toContain('Firebase Console');
  });
});
