import { describe, it, expect } from 'vitest';
import {
  BOARD_COLS,
  BOARD_TOTAL_ROWS,
  BASE_LINE_WIPE_POINTS,
  LINE_WIPE_MULTIPLIERS,
  BagRandomizer,
  calculateScore,
  clearLinesFromMatrix,
  createEmptyBoard,
  findCompletedLines,
  getDropInterval,
  getGhostPosition,
  getSpawnPosition,
  isTSpinMove,
  isValidPosition,
  lockPieceToMatrix,
  tryRotate,
} from '../src/utils/tetrisLogic';
import { ActivePiece, TetrominoType } from '../src/types/tetris';

describe('Blocato® Arcade Core Engine & Line-Wipe Scoring (US-002)', () => {
  describe('Line-Wipe-Only Scoring Rules (1L=1x, 2L=2x, 3L=3x, 4L=4x, 0 on no wipe)', () => {
    it('awards strictly 0 points when 0 lines are cleared (no drop or lock points)', () => {
      const noWipe = calculateScore(0, 1, false, false, -1);
      expect(noWipe.points).toBe(0);
      expect(noWipe.wipeMultiplier).toBe(0);
      expect(noWipe.isB2B).toBe(false);

      // Even with T-Spin or active B2B/combo, 0 lines cleared MUST award 0 points
      const tSpinNoWipe = calculateScore(0, 5, true, true, 3);
      expect(tSpinNoWipe.points).toBe(0);
      expect(tSpinNoWipe.wipeMultiplier).toBe(0);
      expect(tSpinNoWipe.isB2B).toBe(true);
    });

    it('awards exact 1x, 2x, 3x, 4x multipliers scaled by level', () => {
      expect(LINE_WIPE_MULTIPLIERS).toEqual({ 1: 1, 2: 2, 3: 3, 4: 4 });

      const single = calculateScore(1, 1, false, false, 0);
      expect(single.points).toBe(1 * BASE_LINE_WIPE_POINTS * 1);
      expect(single.wipeMultiplier).toBe(1);
      expect(single.isB2B).toBe(false);

      const double = calculateScore(2, 2, false, false, 0);
      expect(double.points).toBe(2 * BASE_LINE_WIPE_POINTS * 2);
      expect(double.wipeMultiplier).toBe(2);

      const triple = calculateScore(3, 3, false, false, 0);
      expect(triple.points).toBe(3 * BASE_LINE_WIPE_POINTS * 3);
      expect(triple.wipeMultiplier).toBe(3);

      const quad = calculateScore(4, 4, false, false, 0);
      expect(quad.points).toBe(4 * BASE_LINE_WIPE_POINTS * 4);
      expect(quad.wipeMultiplier).toBe(4);
      expect(quad.isB2B).toBe(true);
    });

    it('applies Back-to-Back 1.5x bonus on consecutive 4-line wipes and T-Spin wipes', () => {
      const b2bQuad = calculateScore(4, 2, false, true, 0);
      // 4 * 100 * 2 = 800 -> * 1.5 = 1200
      expect(b2bQuad.points).toBe(1200);
      expect(b2bQuad.isB2B).toBe(true);

      const tSpinDouble = calculateScore(2, 3, true, false, 0);
      // (2 * 100 + 400) * 3 = 1800
      expect(tSpinDouble.points).toBe(1800);
      expect(tSpinDouble.isB2B).toBe(true);

      const b2bTSpinDouble = calculateScore(2, 3, true, true, 0);
      // floor(1800 * 1.5) = 2700
      expect(b2bTSpinDouble.points).toBe(2700);
      expect(b2bTSpinDouble.isB2B).toBe(true);
    });

    it('adds combo bonus only on consecutive line wipes', () => {
      const combo2 = calculateScore(1, 2, false, false, 2);
      // base 1*100*2 = 200 + combo 50*2*2 = 200 => 400
      expect(combo2.points).toBe(400);
    });
  });

  describe('7-Bag Randomizer Distribution', () => {
    it('deals every tetromino exactly once per 7-piece bag', () => {
      const bag = new BagRandomizer();
      const expected: TetrominoType[] = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];

      for (let round = 0; round < 5; round++) {
        const drawn: TetrominoType[] = [];
        for (let i = 0; i < 7; i++) {
          drawn.push(bag.next());
        }
        expect([...drawn].sort()).toEqual([...expected].sort());
      }
    });
  });

  describe('Board Geometry, Collision, Ghost, Locking & Line Clearing', () => {
    it('creates a 24x10 empty matrix and validates boundaries', () => {
      const board = createEmptyBoard();
      expect(board.length).toBe(BOARD_TOTAL_ROWS);
      expect(board[0].length).toBe(BOARD_COLS);

      expect(isValidPosition(board, 'T', 0, getSpawnPosition('T'))).toBe(true);
      expect(isValidPosition(board, 'T', 0, { x: -1, y: 5 })).toBe(false);
      expect(isValidPosition(board, 'T', 0, { x: 9, y: 5 })).toBe(false);
      expect(isValidPosition(board, 'T', 0, { x: 3, y: BOARD_TOTAL_ROWS })).toBe(false);
    });

    it('computes ghost position resting on bottom row or stack', () => {
      const board = createEmptyBoard();
      const piece: ActivePiece = { type: 'O', rotation: 0, position: { x: 4, y: 2 } };
      const ghost = getGhostPosition(board, piece);
      expect(ghost).toEqual({ x: 4, y: BOARD_TOTAL_ROWS - 2 });

      // Block row 20 at x=4 -> ghost must stop at y=18
      board[20][4] = 'I';
      const ghostAboveStack = getGhostPosition(board, piece);
      expect(ghostAboveStack).toEqual({ x: 4, y: 18 });
    });

    it('locks pieces, detects completed lines, and shifts remaining rows downward', () => {
      let board = createEmptyBoard();
      // Fill bottom row except columns 4 and 5
      for (let c = 0; c < BOARD_COLS; c++) {
        if (c !== 4 && c !== 5) {
          board[BOARD_TOTAL_ROWS - 1][c] = 'J';
          board[BOARD_TOTAL_ROWS - 2][c] = 'L';
        }
      }
      // Drop an O piece into columns 4-5 at bottom two rows
      const piece: ActivePiece = {
        type: 'O',
        rotation: 0,
        position: { x: 4, y: BOARD_TOTAL_ROWS - 2 },
      };
      board = lockPieceToMatrix(board, piece);

      const completed = findCompletedLines(board);
      expect(completed).toEqual([BOARD_TOTAL_ROWS - 2, BOARD_TOTAL_ROWS - 1]);

      const cleared = clearLinesFromMatrix(board, completed);
      expect(cleared.length).toBe(BOARD_TOTAL_ROWS);
      expect(findCompletedLines(cleared)).toEqual([]);
      expect(cleared[BOARD_TOTAL_ROWS - 1].every((cell) => cell === null)).toBe(true);
    });
  });

  describe('SRS Wall Kicks & T-Spin Detection', () => {
    it('performs SRS wall kick when rotating I-piece against the left wall', () => {
      const board = createEmptyBoard();
      // Vertical I-piece (rotation 3) hugging left wall at x=-1 (column 0 occupied)
      const verticalI: ActivePiece = { type: 'I', rotation: 3, position: { x: -1, y: 10 } };
      expect(isValidPosition(board, verticalI.type, verticalI.rotation, verticalI.position)).toBe(true);

      const rotated = tryRotate(board, verticalI, 1);
      expect(rotated).not.toBeNull();
      expect(rotated!.newRotation).toBe(0);
      expect(rotated!.newPosition.x).toBeGreaterThanOrEqual(0);
    });

    it('detects 3-corner T-Spin only when last move was a rotation', () => {
      const board = createEmptyBoard();
      // Place 3 corners around T-piece center at (5, 21) -> piece position (4, 20)
      board[20][4] = 'Z';
      board[20][6] = 'Z';
      board[22][4] = 'Z';

      const tPiece: ActivePiece = { type: 'T', rotation: 2, position: { x: 4, y: 20 } };
      expect(isTSpinMove(board, tPiece, true)).toBe(true);
      expect(isTSpinMove(board, tPiece, false)).toBe(false);
    });
  });

  describe('Mode Gravity & Level Curves', () => {
    it('keeps Zen mode at constant 800ms gravity and speeds up Marathon with level', () => {
      expect(getDropInterval(1, 'zen')).toBe(800);
      expect(getDropInterval(15, 'zen')).toBe(800);

      const lvl1 = getDropInterval(1, 'marathon');
      const lvl10 = getDropInterval(10, 'marathon');
      const lvl20 = getDropInterval(20, 'marathon');
      expect(lvl1).toBeGreaterThan(lvl10);
      expect(lvl10).toBeGreaterThan(lvl20);
      expect(lvl20).toBeGreaterThanOrEqual(20);
    });
  });
});
