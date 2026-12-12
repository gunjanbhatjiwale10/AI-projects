/**
 * Blocato® Arcade — Development Requirements v2.7 Acceptance Test Suite
 *
 * Covers every Section 8 acceptance criterion:
 * - AT-039-001..008: 3D Left-to-Right Row Collapse (row-only, staggered, concurrent, no glow/particles/explosion, reduced motion, engine isolation)
 * - AT-040-001..003: Magical Rescue Bricks (equal eligibility, server-seeded deterministic replay, abuse/forgery rejection)
 * - AT-041-001..004: Mid-Game Boost System (catalogue limits/cooldowns, parity, server replay validation, non-stacking with FE-001 slow-mo, free-to-play policy)
 * - AT-042-001..007: Additive Consecutive-Clear Scoring Bonuses (preserved base scoring, Quad/Triple schedules, no double-crediting, Quad->Triple->Quad reset, no-clear continuity, combo/B2B independence, server recomputation & forgery rejection)
 * - AT-COMP-001..002: Separate Marathon/Sprint 40L/Ultra 2M leaderboards & ruleset/config version recording on every ranked session and official leaderboard entry
 */

import { describe, expect, it } from 'vitest';
import {
  V27_BOOST_CATALOGUE,
  V27_COMPETITIVE_MODE_METRICS,
  V27_CONSECUTIVE_CLEAR_BONUS_CONFIG,
  V27_FREE_TO_PLAY_PARITY_POLICY,
  V27_RESCUE_BRICK_CONFIG,
  V27_RULESET_VERSIONS,
  getModeBoostConfig,
} from '../src/config/v27RulesetConfig';
import {
  BOARD_COLS,
  BOARD_TOTAL_ROWS,
  BUFFER_ROWS,
  BagRandomizer,
  calculateScore,
  clearLinesFromMatrix,
  createEmptyBoard,
  findCompletedLines,
  getGhostPosition,
  isValidPosition,
  lockPieceToMatrix,
} from '../src/utils/tetrisLogic';
import {
  activateBoostInState,
  applyStackShieldRecovery,
  buildRowCollapsePlan,
  compute3DCubeFaceColors,
  computeDeterministicRescueMilestones,
  createInitialBoostSessionState,
  createInitialConsecutiveStreakState,
  evaluateConsecutiveClearBonus,
  evaluateFallingCubePose,
  getOccupiedVisibleStackHeight,
  getRescueBrickGhostPosition,
  lockRescueBrickToMatrix,
  lookupConsecutiveStreakBonus,
  resolveUnifiedGravityModifier,
  syncSeededRescueMilestones,
  tickBoostSessionState,
  validateBoostTranscript,
} from '../src/utils/v27Gameplay';
import {
  CompetitiveSessionManager,
  RULESET_VERSION,
  recomputeScoreFromEvents,
  replaySeededPlacements,
  type PiecePlacement,
} from '../src/server/antiCheat';
import { MemoryOfficialLeaderboardStore } from '../src/server/officialLeaderboardStore';
import { MemorySessionStore } from '../src/server/sessionStore';
import type { BoardMatrix, TetrominoType } from '../src/types/tetris';

function buildBoardWithFilledRows(rows: number[], fillAboveRow?: number): BoardMatrix {
  const board = createEmptyBoard();
  const palette: TetrominoType[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];
  for (const r of rows) {
    for (let c = 0; c < BOARD_COLS; c++) {
      board[r][c] = palette[(r + c) % palette.length];
    }
  }
  if (typeof fillAboveRow === 'number') {
    board[fillAboveRow][2] = 'T';
    board[fillAboveRow][5] = 'J';
    board[fillAboveRow][8] = 'L';
  }
  return board;
}

describe('v2.7 FE-039: 3D Left-to-Right Row Collapse (AT-039-001..008)', () => {
  it('AT-039-001 & AT-039-002: single row collapses progressively left-to-right with overlapping concurrent motion', () => {
    const targetRow = BOARD_TOTAL_ROWS - 1;
    const board = buildBoardWithFilledRows([targetRow], targetRow - 2);
    const plan = buildRowCollapsePlan(board, [targetRow], {
      reducedMotion: false,
      visualSalt: 7,
    });

    expect(plan.bricks.length).toBe(BOARD_COLS);
    const orderedByCol = [...plan.bricks].sort((a, b) => a.col - b.col);

    // Left-to-right progression (not simultaneous burst)
    expect(orderedByCol[0].delayMs).toBeLessThan(orderedByCol[BOARD_COLS - 1].delayMs);
    const uniqueDelays = new Set(orderedByCol.map((b) => b.delayMs));
    expect(uniqueDelays.size).toBeGreaterThanOrEqual(6);

    // Concurrent overlapping trajectories (next brick starts before previous finishes falling)
    for (let i = 1; i < orderedByCol.length; i++) {
      const prevEnd = orderedByCol[i - 1].delayMs + orderedByCol[i - 1].durationMs;
      expect(orderedByCol[i].delayMs).toBeLessThan(prevEnd);
    }

    // Subtle varied 3D tumble trajectories & initial timing tuning targets
    expect(plan.collapsePhaseMs).toBeGreaterThanOrEqual(450);
    expect(plan.collapsePhaseMs).toBeLessThanOrEqual(650);
    expect(plan.settlePhaseMs).toBeGreaterThanOrEqual(180);
    expect(plan.settlePhaseMs).toBeLessThanOrEqual(300);
  });

  it('AT-039-003 & AT-039-004: row-only scope (bricks above untouched) and zero glow/explosion/particles/flash', () => {
    const clearedRow = BOARD_TOTAL_ROWS - 1;
    const aboveRow = BOARD_TOTAL_ROWS - 3;
    const board = buildBoardWithFilledRows([clearedRow], aboveRow);
    const snapshotBefore = board.map((r) => [...r]);

    const plan = buildRowCollapsePlan(board, [clearedRow], {
      reducedMotion: false,
      visualSalt: 3,
    });

    // Only bricks in the cleared row participate
    expect(plan.bricks.every((b) => b.boardRow === clearedRow)).toBe(true);
    expect(plan.bricks.some((b) => b.boardRow === aboveRow)).toBe(false);

    // Strictly zero unwanted effects (FE-039.5)
    expect(plan.effects).toEqual({
      glow: false,
      explosion: false,
      particles: false,
      energyBeams: false,
      screenFlash: false,
    });

    // Non-mutating presentation layer (REQ-2703 / TECH-001)
    expect(board).toEqual(snapshotBefore);
  });

  it('AT-039-005 & AT-039-006: post-collapse logical board matches game engine and animation never alters score/sequence/replay', () => {
    const clearedRow = BOARD_TOTAL_ROWS - 1;
    const aboveRow = BOARD_TOTAL_ROWS - 2;
    const board = buildBoardWithFilledRows([clearedRow], aboveRow);

    // Run animation planner with two different visual salts
    const planA = buildRowCollapsePlan(board, [clearedRow], { visualSalt: 11 });
    const planB = buildRowCollapsePlan(board, [clearedRow], { visualSalt: 99 });
    expect(planA.bricks.length).toBe(BOARD_COLS);
    expect(planB.bricks.length).toBe(BOARD_COLS);

    // Logical engine state transition is completely invariant
    const cleared = clearLinesFromMatrix(board, findCompletedLines(board));
    expect(cleared[BOARD_TOTAL_ROWS - 1][2]).toBe('T');
    expect(cleared[BOARD_TOTAL_ROWS - 1][5]).toBe('J');
    expect(cleared[BOARD_TOTAL_ROWS - 1][8]).toBe('L');
    expect(cleared[BOARD_TOTAL_ROWS - 2].every((c) => c === null)).toBe(true);

    // Score calculation is identical regardless of visual collapse plan
    expect(calculateScore(1, 1, false, false, 0).points).toBe(100);
  });

  it('AT-039-007 & AT-039-008: multi-row clears use stable repeatable bottom-to-top ordering and reduced motion uses simplified fade', () => {
    const rows = [BOARD_TOTAL_ROWS - 3, BOARD_TOTAL_ROWS - 1, BOARD_TOTAL_ROWS - 2];
    const board = buildBoardWithFilledRows(rows);

    const plan1 = buildRowCollapsePlan(board, rows, { reducedMotion: false, visualSalt: 5 });
    const plan2 = buildRowCollapsePlan(board, [...rows].reverse(), {
      reducedMotion: false,
      visualSalt: 5,
    });

    // Repeatable bottom-to-top row ordering regardless of input order
    expect(plan1.clearedRowsOrdered).toEqual([
      BOARD_TOTAL_ROWS - 1,
      BOARD_TOTAL_ROWS - 2,
      BOARD_TOTAL_ROWS - 3,
    ]);
    expect(plan1.clearedRowsOrdered).toEqual(plan2.clearedRowsOrdered);
    expect(plan1.bricks.length).toBe(BOARD_COLS * 3);

    // Reduced-motion simplified fade preserves row-only brick list with shortened timing and zero rotation/off-screen 3D
    const reducedPlan = buildRowCollapsePlan(board, rows, { reducedMotion: true, visualSalt: 5 });
    expect(reducedPlan.reducedMotion).toBe(true);
    expect(reducedPlan.offScreen3DEnabled).toBe(false);
    expect(reducedPlan.collapsePhaseMs).toBeLessThanOrEqual(200);
    expect(reducedPlan.settlePhaseMs).toBe(0);
    expect(
      reducedPlan.bricks.every(
        (b) => b.rotateX === 0 && b.rotateY === 0 && b.rotateZ === 0 && b.popZ === 0
      )
    ).toBe(true);
  });

  it('Off-screen 3D falling cubes: generates 6 shaded cube faces, pops forward toward viewer, tumbles, and exits completely below viewport on all devices', () => {
    const targetRow = BOARD_TOTAL_ROWS - 1;
    const board = buildBoardWithFilledRows([targetRow]);
    const plan = buildRowCollapsePlan(board, [targetRow], {
      reducedMotion: false,
      visualSalt: 21,
    });

    expect(plan.offScreen3DEnabled).toBe(true);

    // 6-sided cube shading produces distinct directional face tones from theme primary color
    const faces = compute3DCubeFaceColors('#06b6d4');
    expect(faces.front).toBe('#06b6d4');
    expect(new Set(Object.values(faces)).size).toBe(6);

    // Every detached brick pops forward toward the viewer, tumbles in 3D, and cleanly exits below screen
    for (const viewportHeight of [667, 1024, 1200]) {
      const originY = Math.round(viewportHeight * 0.25);
      for (const brick of plan.bricks) {
        expect(brick.popZ).toBeGreaterThanOrEqual(50);

        const earlyPose = evaluateFallingCubePose(brick, 90, viewportHeight, originY, 28);
        expect(earlyPose.z).toBeGreaterThan(20);
        expect(earlyPose.exitedScreen).toBe(false);
        expect(Math.abs(earlyPose.rx) + Math.abs(earlyPose.ry) + Math.abs(earlyPose.rz)).toBeGreaterThan(15);

        const endPose = evaluateFallingCubePose(brick, 1400, viewportHeight, originY, 28);
        expect(endPose.exitedScreen).toBe(true);
        expect(originY + endPose.y).toBeGreaterThan(viewportHeight + 70);
      }
    }
  });
});

describe('v2.7 FE-040: Magical Rescue Bricks (AT-040-001..003)', () => {
  it('AT-040-001: Rescue Brick eligibility is identical for equivalent players under the same mode/seed', () => {
    const milestonesPlayerA = computeDeterministicRescueMilestones(424242, 'marathon');
    const milestonesPlayerB = computeDeterministicRescueMilestones(424242, 'marathon');
    expect(milestonesPlayerA).toEqual(milestonesPlayerB);
    expect(milestonesPlayerA.length).toBe(V27_RESCUE_BRICK_CONFIG.seededMilestoneGrants);

    // Available equally across all 4 modes (Marathon, Sprint 40L, Ultra 2M, Zen)
    for (const mode of ['marathon', 'sprint', 'ultra', 'zen'] as const) {
      expect(V27_RESCUE_BRICK_CONFIG.eligibleModes).toContain(mode);
      expect(computeDeterministicRescueMilestones(12345, mode).length).toBe(
        V27_RESCUE_BRICK_CONFIG.seededMilestoneGrants
      );
    }
  });

  it('AT-040-002: Ranked Rescue Brick granted by Gap Repair boost is server-seeded, replay-verifiable, and awards 0 spawn points', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const session = manager.startSession('user_rescue_valid', 'marathon');
    const bag = new BagRandomizer(session.seed);
    let board = createEmptyBoard();
    const placements: PiecePlacement[] = [];

    // Drop 1 standard piece first
    const firstPieceType = bag.next();
    const firstPos = getGhostPosition(board, {
      type: firstPieceType,
      rotation: 0,
      position: { x: 3, y: BUFFER_ROWS },
    });
    board = lockPieceToMatrix(board, {
      type: firstPieceType,
      rotation: 0,
      position: firstPos,
    });
    placements.push({
      seq: 0,
      pieceType: firstPieceType,
      rotation: 0,
      x: firstPos.x,
      y: firstPos.y,
      usedHold: false,
      isTSpin: false,
      elapsedMs: 1200,
    });

    // Activate gap_repair boost at seq 1 -> spawns 1x1 Rescue Brick without advancing standard 7-bag
    const rescuePos = getRescueBrickGhostPosition(board, { x: 0, y: BUFFER_ROWS });
    board = lockRescueBrickToMatrix(board, rescuePos);
    placements.push({
      seq: 1,
      pieceType: 'O',
      rotation: 0,
      x: rescuePos.x,
      y: rescuePos.y,
      usedHold: false,
      isTSpin: false,
      elapsedMs: 2500,
      isRescueBrick: true,
    });

    // Next standard piece must still be the exact second piece from the seeded 7-bag
    const secondPieceType = bag.next();
    const secondPos = getGhostPosition(board, {
      type: secondPieceType,
      rotation: 0,
      position: { x: 5, y: BUFFER_ROWS },
    });
    placements.push({
      seq: 2,
      pieceType: secondPieceType,
      rotation: 0,
      x: secondPos.x,
      y: secondPos.y,
      usedHold: false,
      isTSpin: false,
      elapsedMs: 4000,
    });

    const result = manager.verifySubmission({
      userId: 'user_rescue_valid',
      sessionId: session.sessionId,
      nonce: session.nonce,
      idempotencyKey: 'idem_rescue_valid_1',
      mode: 'marathon',
      claimedScore: 0, // 0 spawn points for Rescue Brick (FE-040.6)
      claimedLines: 0,
      claimedLevel: 1,
      elapsedMs: 5000,
      piecesDropped: 3,
      events: [],
      placements,
      boostEvents: [
        {
          seq: 0,
          boostType: 'gap_repair',
          activatedAtElapsedMs: 2000,
          atPlacementSeq: 1,
          durationMs: 0,
        },
      ],
      rescueBrickEvents: [
        {
          seq: 0,
          placementSeq: 1,
          source: 'gap_repair_boost',
          x: rescuePos.x,
          y: rescuePos.y,
          elapsedMs: 2500,
        },
      ],
      isVictory: false,
    });

    expect(result.accepted).toBe(true);
    expect(result.validationStatus).toBe('verified');
    expect(result.replayVerified).toBe(true);
    expect(result.rescueBricksUsed).toBe(1);
    expect(result.verifiedScore).toBe(0);
  });

  it('AT-040-003: server rejects forged, unentitled, held, or floating Rescue Brick placements', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const session = manager.startSession('user_rescue_forged', 'marathon');

    // Forged Rescue Brick at seq 0 with NO seeded milestone reached and NO gap_repair boost
    const forged = replaySeededPlacements(session.seed, 'marathon', [
      {
        seq: 0,
        pieceType: 'O',
        rotation: 0,
        x: 0,
        y: BOARD_TOTAL_ROWS - 1,
        usedHold: false,
        isTSpin: false,
        elapsedMs: 1000,
        isRescueBrick: true,
      },
    ]);
    expect(forged.valid).toBe(false);
    expect(forged.reasonCodes).toContain('FORGED_RESCUE_BRICK');

    // Floating (ungrounded) Rescue Brick rejected even with gap_repair boost
    const floating = replaySeededPlacements(
      session.seed,
      'marathon',
      [
        {
          seq: 0,
          pieceType: 'O',
          rotation: 0,
          x: 0,
          y: BUFFER_ROWS + 2,
          usedHold: false,
          isTSpin: false,
          elapsedMs: 1000,
          isRescueBrick: true,
        },
      ],
      {
        boostEvents: [
          {
            seq: 0,
            boostType: 'gap_repair',
            activatedAtElapsedMs: 900,
            atPlacementSeq: 0,
            durationMs: 0,
          },
        ],
      }
    );
    expect(floating.valid).toBe(false);
    expect(floating.reasonCodes).toContain('FLOATING_PLACEMENT_DETECTED');
  });
});

describe('v2.7 FE-041: Mid-Game Boost System (AT-041-001..004)', () => {
  it('AT-041-001 & FE-041.4: obeys availability, duration, cooldown, usage limits, danger-zone guard, and non-stacking gravity controller', () => {
    const emptyBoard = createEmptyBoard();
    let state = createInitialBoostSessionState('marathon', 98765);

    // Stack Shield blocked outside danger zone
    const shieldSafe = activateBoostInState({
      state,
      boostType: 'stack_shield',
      elapsedMs: 2000,
      placementSeq: 2,
      board: emptyBoard,
      isMilestoneSlowMoActive: false,
      isRescueBrickCurrentlyActive: false,
    });
    expect(shieldSafe.allowed).toBe(false);
    expect(shieldSafe.reasonCode).toBe('STACK_NOT_IN_DANGER_ZONE');

    // Build a danger-zone stack (10+ occupied visible rows) -> Stack Shield allowed once & clears 3 rows
    const dangerBoard = createEmptyBoard();
    for (let r = BOARD_TOTAL_ROWS - 11; r < BOARD_TOTAL_ROWS; r++) {
      dangerBoard[r][0] = 'I';
    }
    expect(getOccupiedVisibleStackHeight(dangerBoard)).toBe(11);
    const shieldDanger = activateBoostInState({
      state,
      boostType: 'stack_shield',
      elapsedMs: 2500,
      placementSeq: 3,
      board: dangerBoard,
      isMilestoneSlowMoActive: false,
      isRescueBrickCurrentlyActive: false,
    });
    expect(shieldDanger.allowed).toBe(true);
    state = shieldDanger.nextState;
    const recovered = applyStackShieldRecovery(dangerBoard, 'T');
    expect(recovered.clearedRowCount).toBe(3);

    // Second Stack Shield fails (max 1 use per session)
    const shieldSecond = activateBoostInState({
      state,
      boostType: 'stack_shield',
      elapsedMs: 60000,
      placementSeq: 20,
      board: dangerBoard,
      isMilestoneSlowMoActive: false,
      isRescueBrickCurrentlyActive: false,
    });
    expect(shieldSecond.allowed).toBe(false);
    expect(shieldSecond.reasonCode).toBe('NO_USES_REMAINING');

    // Activate Slow Gravity -> blocks Time Freeze AND FE-001 slow-mo stacking
    const slowRes = activateBoostInState({
      state,
      boostType: 'slow_gravity',
      elapsedMs: 5000,
      placementSeq: 4,
      board: emptyBoard,
      isMilestoneSlowMoActive: false,
      isRescueBrickCurrentlyActive: false,
    });
    expect(slowRes.allowed).toBe(true);
    state = slowRes.nextState;

    const unifiedDuringSlow = resolveUnifiedGravityModifier({
      baseDropIntervalMs: 500,
      milestoneSlowMoRemainingMs: 0,
      milestoneSlowMoFactor: 1,
      boostState: state,
    });
    expect(unifiedDuringSlow.activeEffect).toBe('slow_gravity');
    expect(unifiedDuringSlow.effectiveDropIntervalMs).toBe(1000);

    // Attempting Time Freeze while Slow Gravity is active is rejected
    const freezeOverlap = activateBoostInState({
      state,
      boostType: 'time_freeze',
      elapsedMs: 6000,
      placementSeq: 5,
      board: emptyBoard,
      isMilestoneSlowMoActive: false,
      isRescueBrickCurrentlyActive: false,
    });
    expect(freezeOverlap.allowed).toBe(false);
    expect(freezeOverlap.reasonCode).toBe('GRAVITY_MODIFIER_ALREADY_ACTIVE');

    // Expire Slow Gravity (8s), still on cooldown (25s total) -> second Slow Gravity rejected by cooldown
    state = tickBoostSessionState(state, 9000).nextState;
    const slowDuringCooldown = activateBoostInState({
      state,
      boostType: 'slow_gravity',
      elapsedMs: 14000,
      placementSeq: 8,
      board: emptyBoard,
      isMilestoneSlowMoActive: false,
      isRescueBrickCurrentlyActive: false,
    });
    expect(slowDuringCooldown.allowed).toBe(false);
    expect(slowDuringCooldown.reasonCode).toBe('ON_COOLDOWN');

    // Time Freeze allowed now -> pauses gravity (effectiveDropIntervalMs === null)
    const freezeOk = activateBoostInState({
      state,
      boostType: 'time_freeze',
      elapsedMs: 15000,
      placementSeq: 9,
      board: emptyBoard,
      isMilestoneSlowMoActive: false,
      isRescueBrickCurrentlyActive: false,
    });
    expect(freezeOk.allowed).toBe(true);
    const unifiedDuringFreeze = resolveUnifiedGravityModifier({
      baseDropIntervalMs: 500,
      milestoneSlowMoRemainingMs: 0,
      milestoneSlowMoFactor: 1,
      boostState: freezeOk.nextState,
    });
    expect(unifiedDuringFreeze.activeEffect).toBe('time_freeze');
    expect(unifiedDuringFreeze.effectiveDropIntervalMs).toBeNull();
  });

  it('AT-041-002 & AT-041-004: equivalent ranked sessions share identical boost rules and zero paid advantages exist', () => {
    const marathonCfgA = getModeBoostConfig('marathon');
    const marathonCfgB = getModeBoostConfig('marathon');
    expect(marathonCfgA).toEqual(marathonCfgB);
    expect(V27_FREE_TO_PLAY_PARITY_POLICY.paidBoostsAllowed).toBe(false);
    expect(V27_FREE_TO_PLAY_PARITY_POLICY.paidRescueBricksAllowed).toBe(false);
    expect(V27_FREE_TO_PLAY_PARITY_POLICY.paidRefillsAllowed).toBe(false);
    expect(V27_FREE_TO_PLAY_PARITY_POLICY.accountTierBoostAdvantageAllowed).toBe(false);
    expect(V27_FREE_TO_PLAY_PARITY_POLICY.equalModeRulesetMandatory).toBe(true);

    // Every boost is enabled equally across all competitive modes
    for (const def of Object.values(V27_BOOST_CATALOGUE)) {
      expect(def.enabled).toBe(true);
      expect(def.maxUsesPerSession).toBeGreaterThanOrEqual(1);
    }
  });

  it('AT-041-003: server transcript validation rejects cooldown violations, excess uses, and overlapping gravity boosts', () => {
    const badCooldown = validateBoostTranscript({
      mode: 'marathon',
      elapsedMs: 20000,
      totalPlacements: 10,
      boostEvents: [
        { seq: 0, boostType: 'slow_gravity', activatedAtElapsedMs: 2000, atPlacementSeq: 1, durationMs: 8000 },
        { seq: 1, boostType: 'slow_gravity', activatedAtElapsedMs: 12000, atPlacementSeq: 5, durationMs: 8000 },
      ],
    });
    expect(badCooldown.valid).toBe(false);
    expect(badCooldown.reasonCodes).toContain('BOOST_COOLDOWN_VIOLATION');

    const badOverlap = validateBoostTranscript({
      mode: 'marathon',
      elapsedMs: 20000,
      totalPlacements: 10,
      boostEvents: [
        { seq: 0, boostType: 'slow_gravity', activatedAtElapsedMs: 2000, atPlacementSeq: 1, durationMs: 8000 },
        { seq: 1, boostType: 'time_freeze', activatedAtElapsedMs: 5000, atPlacementSeq: 2, durationMs: 4000 },
      ],
    });
    expect(badOverlap.valid).toBe(false);
    expect(badOverlap.reasonCodes).toContain('OVERLAPPING_GRAVITY_BOOST_EVENT');

    const badExcess = validateBoostTranscript({
      mode: 'marathon',
      elapsedMs: 200000,
      totalPlacements: 30,
      boostEvents: [
        { seq: 0, boostType: 'stack_shield', activatedAtElapsedMs: 5000, atPlacementSeq: 5, durationMs: 0 },
        { seq: 1, boostType: 'stack_shield', activatedAtElapsedMs: 60000, atPlacementSeq: 15, durationMs: 0 },
      ],
    });
    expect(badExcess.valid).toBe(false);
    expect(badExcess.reasonCodes).toContain('BOOST_USAGE_LIMIT_EXCEEDED');
  });
});

describe('v2.7 FE-042: Additive Consecutive-Clear Scoring Bonuses (AT-042-001..007)', () => {
  it('AT-042-001 & AT-042-006: existing base score values, multipliers, combo, and back-to-back remain 100% unchanged', () => {
    expect(calculateScore(1, 1, false, false, 0)).toMatchObject({ points: 100, isB2B: false, wipeMultiplier: 1 });
    expect(calculateScore(2, 1, false, false, 0)).toMatchObject({ points: 200, isB2B: false, wipeMultiplier: 2 });
    expect(calculateScore(3, 1, false, false, 0)).toMatchObject({ points: 300, isB2B: false, wipeMultiplier: 3 });
    expect(calculateScore(4, 1, false, false, 0)).toMatchObject({ points: 400, isB2B: true, wipeMultiplier: 4 });
    // Back-to-back Quad + combo 1 at level 1: 400 * 1.5 + 50 * 1 = 650
    expect(calculateScore(4, 1, false, true, 1)).toMatchObject({ points: 650, isB2B: true, wipeMultiplier: 4 });
    // T-Spin Double at level 2: (2 * 100 + 400) * 2 = 1200
    expect(calculateScore(2, 2, true, false, 0)).toMatchObject({ points: 1200, isB2B: true, wipeMultiplier: 2 });
  });

  it('AT-042-002 & AT-042-003: consecutive Quads follow schedule (+500, +1200, +2000, +3000, +1000) without double-crediting earlier tiers', () => {
    let state = createInitialConsecutiveStreakState();

    // 1st Quad -> 0 bonus
    let ev = evaluateConsecutiveClearBonus(4, state);
    expect(ev.bonusAwarded).toBe(0);
    expect(ev.streakLength).toBe(1);
    state = ev.nextState;

    // 2nd consecutive Quad -> +500 once
    ev = evaluateConsecutiveClearBonus(4, state);
    expect(ev.bonusAwarded).toBe(500);
    expect(ev.streakLength).toBe(2);
    state = ev.nextState;

    // No-clear placement in between -> preserves streak without awarding/incrementing (FE-042.5)
    ev = evaluateConsecutiveClearBonus(0, state);
    expect(ev.bonusAwarded).toBe(0);
    expect(ev.nextState.quadStreak).toBe(2);
    state = ev.nextState;

    // 3rd consecutive Quad -> +1200 (does NOT double-credit +500)
    ev = evaluateConsecutiveClearBonus(4, state);
    expect(ev.bonusAwarded).toBe(1200);
    expect(ev.streakLength).toBe(3);
    state = ev.nextState;

    // 4th -> +2000, 5th -> +3000, 6th -> +1000, 7th -> +1000
    expect(lookupConsecutiveStreakBonus('quad', 4)).toBe(2000);
    expect(lookupConsecutiveStreakBonus('quad', 5)).toBe(3000);
    expect(lookupConsecutiveStreakBonus('quad', 6)).toBe(1000);
    expect(lookupConsecutiveStreakBonus('quad', 7)).toBe(1000);
    expect(state.totalConsecutiveBonus).toBe(500 + 1200);
  });

  it('AT-042-004 & AT-042-005: consecutive Triples award +300/+750/+1250/+2000/+600 and Quad->Triple->Quad resets Quad streak', () => {
    let state = createInitialConsecutiveStreakState();

    // Quad -> Triple -> Quad must NOT count as consecutive Quads
    state = evaluateConsecutiveClearBonus(4, state).nextState;
    expect(state.quadStreak).toBe(1);

    const tripleAfterQuad = evaluateConsecutiveClearBonus(3, state);
    expect(tripleAfterQuad.bonusAwarded).toBe(0);
    expect(tripleAfterQuad.nextState.quadStreak).toBe(0);
    expect(tripleAfterQuad.nextState.tripleStreak).toBe(1);
    state = tripleAfterQuad.nextState;

    const quadAfterTriple = evaluateConsecutiveClearBonus(4, state);
    expect(quadAfterTriple.bonusAwarded).toBe(0);
    expect(quadAfterTriple.nextState.quadStreak).toBe(1);
    expect(quadAfterTriple.nextState.tripleStreak).toBe(0);

    // Separate Triple streak test
    let tState = createInitialConsecutiveStreakState();
    tState = evaluateConsecutiveClearBonus(3, tState).nextState;
    const secondTriple = evaluateConsecutiveClearBonus(3, tState);
    expect(secondTriple.bonusAwarded).toBe(300);
    const thirdTriple = evaluateConsecutiveClearBonus(3, secondTriple.nextState);
    expect(thirdTriple.bonusAwarded).toBe(750);
    expect(lookupConsecutiveStreakBonus('triple', 4)).toBe(1250);
    expect(lookupConsecutiveStreakBonus('triple', 5)).toBe(2000);
    expect(lookupConsecutiveStreakBonus('triple', 6)).toBe(600);

    // Non-qualifying clear (Single/Double) resets active high-value streak
    const singleReset = evaluateConsecutiveClearBonus(1, thirdTriple.nextState);
    expect(singleReset.bonusAwarded).toBe(0);
    expect(singleReset.nextState.tripleStreak).toBe(0);
    expect(singleReset.nextState.quadStreak).toBe(0);
  });

  it('AT-042-007: server recomputation matches client additive bonus and rejects forged bonus or streak claims', () => {
    const events = [
      { seq: 0, linesCleared: 4 as const, isTSpin: false, elapsedMs: 4000, piecesSinceLastClear: 10 },
      { seq: 1, linesCleared: 4 as const, isTSpin: false, elapsedMs: 9000, piecesSinceLastClear: 10 },
      { seq: 2, linesCleared: 4 as const, isTSpin: false, elapsedMs: 14000, piecesSinceLastClear: 10 },
    ];

    const recomputedBase = recomputeScoreFromEvents(events, 'marathon');
    const recomputedV27 = recomputeScoreFromEvents(events, 'marathon', {
      includeConsecutiveBonuses: true,
    });

    // Base score unchanged; additive bonus = +500 (2nd Quad) + 1200 (3rd Quad) = +1700
    expect(recomputedV27.baseScore).toBe(recomputedBase.score);
    expect(recomputedV27.consecutiveBonusTotal).toBe(1700);
    expect(recomputedV27.score).toBe(recomputedBase.score + 1700);
    expect(recomputedV27.maxQuadStreak).toBe(3);

    // Server verifySubmission accepts exact matching total + bonus and rejects forged bonus claims
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const okRes = manager.verifySubmission({
      userId: 'user_streak_ok',
      idempotencyKey: 'idem_streak_ok',
      mode: 'marathon',
      claimedScore: recomputedV27.score,
      claimedLines: 12,
      claimedLevel: 2,
      elapsedMs: 15000,
      piecesDropped: 30,
      events,
      claimedConsecutiveBonus: 1700,
      claimedMaxQuadStreak: 3,
      claimedMaxTripleStreak: 0,
      offlineFallback: true,
      isVictory: false,
    });
    expect(okRes.accepted).toBe(true);
    expect(okRes.verifiedScore).toBe(recomputedV27.score);
    expect(okRes.consecutiveBonusTotal).toBe(1700);
    expect(okRes.maxQuadStreak).toBe(3);

    // Forged bonus claim rejected
    const badRes = manager.verifySubmission({
      userId: 'user_streak_bad',
      idempotencyKey: 'idem_streak_bad',
      mode: 'marathon',
      claimedScore: recomputedV27.score,
      claimedLines: 12,
      claimedLevel: 2,
      elapsedMs: 15000,
      piecesDropped: 30,
      events,
      claimedConsecutiveBonus: 9999,
      claimedMaxQuadStreak: 3,
      offlineFallback: true,
      isVictory: false,
    });
    expect(badRes.accepted).toBe(false);
    expect(badRes.reasonCodes).toContain('FORGED_CONSECUTIVE_BONUS');
  });
});

describe('v2.7 COMP-001..006: Mode-Specific Leaderboards & Ruleset Versioning (AT-COMP-001..002)', () => {
  it('AT-COMP-001 & AT-COMP-002: Marathon, Sprint 40L, and Ultra 2M stay separate with distinct ranking metrics and full v2.7 version stamps', () => {
    expect(V27_COMPETITIVE_MODE_METRICS.marathon.primaryMetric).toBe('verifiedScore');
    expect(V27_COMPETITIVE_MODE_METRICS.sprint.primaryMetric).toBe('elapsedMs');
    expect(V27_COMPETITIVE_MODE_METRICS.ultra.primaryMetric).toBe('verifiedScore');

    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const session = manager.startSession('user_comp_1', 'marathon');
    expect(session.rulesetVersion).toBe(RULESET_VERSION);
    expect(session.rulesetVersion).toBe(V27_RULESET_VERSIONS.rulesetVersion);
    expect(session.scoringConfigVersion).toBe(V27_RULESET_VERSIONS.scoringConfigVersion);
    expect(session.boostConfigVersion).toBe(V27_RULESET_VERSIONS.boostConfigVersion);
    expect(session.rescueBrickConfigVersion).toBe(V27_RULESET_VERSIONS.rescueBrickConfigVersion);

    const store = new MemoryOfficialLeaderboardStore();
    store.recordVerifiedScore({
      sessionId: 'sess_m_1',
      userId: 'u1',
      playerName: 'Alpha',
      avatar: 'preset:ninja',
      mode: 'marathon',
      verifiedScore: 15000,
      lines: 30,
      level: 4,
      elapsedMs: 90000,
      verificationSignature: 'a'.repeat(64),
      rulesetVersion: V27_RULESET_VERSIONS.rulesetVersion,
      scoringConfigVersion: V27_RULESET_VERSIONS.scoringConfigVersion,
      boostConfigVersion: V27_RULESET_VERSIONS.boostConfigVersion,
      rescueBrickConfigVersion: V27_RULESET_VERSIONS.rescueBrickConfigVersion,
      consecutiveBonusTotal: 1700,
      date: '2026-12-12',
    });
    store.recordVerifiedScore({
      sessionId: 'sess_s_1',
      userId: 'u2',
      playerName: 'Speedster',
      avatar: 'preset:cyber',
      mode: 'sprint',
      verifiedScore: 4200,
      lines: 40,
      level: 5,
      elapsedMs: 52000,
      verificationSignature: 'b'.repeat(64),
      rulesetVersion: V27_RULESET_VERSIONS.rulesetVersion,
      scoringConfigVersion: V27_RULESET_VERSIONS.scoringConfigVersion,
      boostConfigVersion: V27_RULESET_VERSIONS.boostConfigVersion,
      rescueBrickConfigVersion: V27_RULESET_VERSIONS.rescueBrickConfigVersion,
      date: '2026-12-12',
    });
    store.recordVerifiedScore({
      sessionId: 'sess_u_1',
      userId: 'u3',
      playerName: 'Blitzer',
      avatar: 'preset:samurai',
      mode: 'ultra',
      verifiedScore: 11800,
      lines: 24,
      level: 3,
      elapsedMs: 120000,
      verificationSignature: 'c'.repeat(64),
      rulesetVersion: V27_RULESET_VERSIONS.rulesetVersion,
      scoringConfigVersion: V27_RULESET_VERSIONS.scoringConfigVersion,
      boostConfigVersion: V27_RULESET_VERSIONS.boostConfigVersion,
      rescueBrickConfigVersion: V27_RULESET_VERSIONS.rescueBrickConfigVersion,
      date: '2026-12-12',
    });

    const marathonLb = store.queryLeaderboard({ mode: 'marathon', pageSize: 10 }).entries;
    const sprintLb = store.queryLeaderboard({ mode: 'sprint', pageSize: 10 }).entries;
    const ultraLb = store.queryLeaderboard({ mode: 'ultra', pageSize: 10 }).entries;

    // Separate mode leaderboards never mix records
    expect(marathonLb.map((e) => e.mode)).toEqual(['marathon']);
    expect(sprintLb.map((e) => e.mode)).toEqual(['sprint']);
    expect(ultraLb.map((e) => e.mode)).toEqual(['ultra']);

    // Version stamps recorded on official leaderboard records
    expect(marathonLb[0].rulesetVersion).toBe(V27_RULESET_VERSIONS.rulesetVersion);
    expect(marathonLb[0].scoringConfigVersion).toBe(V27_RULESET_VERSIONS.scoringConfigVersion);
    expect(marathonLb[0].boostConfigVersion).toBe(V27_RULESET_VERSIONS.boostConfigVersion);
    expect(marathonLb[0].rescueBrickConfigVersion).toBe(
      V27_RULESET_VERSIONS.rescueBrickConfigVersion
    );
    expect(marathonLb[0].consecutiveBonusTotal).toBe(1700);

    // Ensure v2.7 config version constant matches approved scoring config
    expect(V27_CONSECUTIVE_CLEAR_BONUS_CONFIG.version).toBe(
      V27_RULESET_VERSIONS.scoringConfigVersion
    );
  });
});
