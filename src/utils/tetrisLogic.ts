/**
 * Tetris Arcade - Core Mechanics, SRS Kicks, and Collision Rules
 */

import {
  ActivePiece,
  BoardMatrix,
  CellValue,
  Point,
  Rotation,
  TetrominoType,
} from '../types/tetris';

export const BOARD_COLS = 10;
export const BOARD_VISIBLE_ROWS = 20;
export const BUFFER_ROWS = 4;
export const BOARD_TOTAL_ROWS = BOARD_VISIBLE_ROWS + BUFFER_ROWS; // 24 rows total

// Standard 7 tetromino shapes represented as binary matrices for each rotation [0, 1, 2, 3]
export const TETROMINO_SHAPES: Record<TetrominoType, number[][][]> = {
  I: [
    [
      [0, 0, 0, 0],
      [1, 1, 1, 1],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ],
    [
      [0, 0, 1, 0],
      [0, 0, 1, 0],
      [0, 0, 1, 0],
      [0, 0, 1, 0],
    ],
    [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [1, 1, 1, 1],
      [0, 0, 0, 0],
    ],
    [
      [0, 1, 0, 0],
      [0, 1, 0, 0],
      [0, 1, 0, 0],
      [0, 1, 0, 0],
    ],
  ],
  J: [
    [
      [1, 0, 0],
      [1, 1, 1],
      [0, 0, 0],
    ],
    [
      [0, 1, 1],
      [0, 1, 0],
      [0, 1, 0],
    ],
    [
      [0, 0, 0],
      [1, 1, 1],
      [0, 0, 1],
    ],
    [
      [0, 1, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
  ],
  L: [
    [
      [0, 0, 1],
      [1, 1, 1],
      [0, 0, 0],
    ],
    [
      [0, 1, 0],
      [0, 1, 0],
      [0, 1, 1],
    ],
    [
      [0, 0, 0],
      [1, 1, 1],
      [1, 0, 0],
    ],
    [
      [1, 1, 0],
      [0, 1, 0],
      [0, 1, 0],
    ],
  ],
  O: [
    [
      [1, 1],
      [1, 1],
    ],
    [
      [1, 1],
      [1, 1],
    ],
    [
      [1, 1],
      [1, 1],
    ],
    [
      [1, 1],
      [1, 1],
    ],
  ],
  S: [
    [
      [0, 1, 1],
      [1, 1, 0],
      [0, 0, 0],
    ],
    [
      [0, 1, 0],
      [0, 1, 1],
      [0, 0, 1],
    ],
    [
      [0, 0, 0],
      [0, 1, 1],
      [1, 1, 0],
    ],
    [
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
    ],
  ],
  T: [
    [
      [0, 1, 0],
      [1, 1, 1],
      [0, 0, 0],
    ],
    [
      [0, 1, 0],
      [0, 1, 1],
      [0, 1, 0],
    ],
    [
      [0, 0, 0],
      [1, 1, 1],
      [0, 1, 0],
    ],
    [
      [0, 1, 0],
      [1, 1, 0],
      [0, 1, 0],
    ],
  ],
  Z: [
    [
      [1, 1, 0],
      [0, 1, 1],
      [0, 0, 0],
    ],
    [
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    [
      [0, 0, 0],
      [1, 1, 0],
      [0, 1, 1],
    ],
    [
      [0, 1, 0],
      [1, 1, 0],
      [1, 0, 0],
    ],
  ],
};

// Spawn positions (anchored at top buffer)
export function getSpawnPosition(type: TetrominoType): Point {
  if (type === 'O') {
    return { x: 4, y: 2 };
  }
  if (type === 'I') {
    return { x: 3, y: 1 };
  }
  return { x: 3, y: 2 };
}

/**
 * Deterministic 32-bit PRNG (Mulberry32) used for server-seeded 7-bag replay verification.
 */
export function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 7-Bag Randomizer (supports optional deterministic seed for anti-cheat replay)
export class BagRandomizer {
  private bag: TetrominoType[] = [];
  private readonly rng: () => number;
  public readonly seed: number | null;

  constructor(seed?: number) {
    if (typeof seed === 'number' && Number.isFinite(seed)) {
      const normalizedSeed = (seed >>> 0) || 1;
      this.seed = normalizedSeed;
      this.rng = createSeededRng(normalizedSeed);
    } else {
      this.seed = null;
      this.rng = Math.random;
    }
  }

  private refill() {
    const pieces: TetrominoType[] = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];
    // Fisher-Yates shuffle
    for (let i = pieces.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [pieces[i], pieces[j]] = [pieces[j], pieces[i]];
    }
    this.bag = pieces;
  }

  next(): TetrominoType {
    if (this.bag.length === 0) {
      this.refill();
    }
    return this.bag.pop()!;
  }
}

// Create an empty 24x10 board matrix
export function createEmptyBoard(): BoardMatrix {
  return Array.from({ length: BOARD_TOTAL_ROWS }, () =>
    Array(BOARD_COLS).fill(null)
  );
}

// Check if position + rotation is valid
export function isValidPosition(
  matrix: BoardMatrix,
  type: TetrominoType,
  rotation: Rotation,
  position: Point
): boolean {
  const shape = TETROMINO_SHAPES[type][rotation];
  const size = shape.length;

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (shape[r][c]) {
        const boardX = position.x + c;
        const boardY = position.y + r;

        // Check horizontal bounds
        if (boardX < 0 || boardX >= BOARD_COLS) {
          return false;
        }

        // Check vertical bounds (bottom)
        if (boardY >= BOARD_TOTAL_ROWS) {
          return false;
        }

        // Check collision with locked cells
        if (boardY >= 0 && matrix[boardY][boardX] !== null) {
          return false;
        }
      }
    }
  }

  return true;
}

// SRS (Super Rotation System) Kick offsets
// Note: SRS standard has Y positive upwards. Since matrix Y is downwards, we flip dy: (x, -y)
const JLSTZ_KICK_DATA: Record<string, Point[]> = {
  '0->1': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: -1, y: -1 }, { x: 0, y: 2 }, { x: -1, y: 2 }],
  '1->0': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: -2 }, { x: 1, y: -2 }],
  '1->2': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: -2 }, { x: 1, y: -2 }],
  '2->1': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: -1, y: -1 }, { x: 0, y: 2 }, { x: -1, y: 2 }],
  '2->3': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: -1 }, { x: 0, y: 2 }, { x: 1, y: 2 }],
  '3->2': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: -1, y: 1 }, { x: 0, y: -2 }, { x: -1, y: -2 }],
  '3->0': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: -1, y: 1 }, { x: 0, y: -2 }, { x: -1, y: -2 }],
  '0->3': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: -1 }, { x: 0, y: 2 }, { x: 1, y: 2 }],
};

const I_KICK_DATA: Record<string, Point[]> = {
  '0->1': [{ x: 0, y: 0 }, { x: -2, y: 0 }, { x: 1, y: 0 }, { x: -2, y: 1 }, { x: 1, y: -2 }],
  '1->0': [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: -1, y: 0 }, { x: 2, y: -1 }, { x: -1, y: 2 }],
  '1->2': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: 2, y: 0 }, { x: -1, y: -2 }, { x: 2, y: 1 }],
  '2->1': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: -2, y: 0 }, { x: 1, y: 2 }, { x: -2, y: -1 }],
  '2->3': [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: -1, y: 0 }, { x: 2, y: -1 }, { x: -1, y: 2 }],
  '3->2': [{ x: 0, y: 0 }, { x: -2, y: 0 }, { x: 1, y: 0 }, { x: -2, y: 1 }, { x: 1, y: -2 }],
  '3->0': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: -2, y: 0 }, { x: 1, y: 2 }, { x: -2, y: -1 }],
  '0->3': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: 2, y: 0 }, { x: -1, y: -2 }, { x: 2, y: 1 }],
};

// Attempt rotation with SRS kicks
export function tryRotate(
  matrix: BoardMatrix,
  piece: ActivePiece,
  direction: 1 | -1 // 1 for CW, -1 for CCW
): { newRotation: Rotation; newPosition: Point } | null {
  if (piece.type === 'O') {
    return { newRotation: piece.rotation, newPosition: piece.position };
  }

  const fromRot = piece.rotation;
  const toRot = ((fromRot + direction + 4) % 4) as Rotation;
  const kickKey = `${fromRot}->${toRot}`;

  const kickList =
    piece.type === 'I' ? I_KICK_DATA[kickKey] : JLSTZ_KICK_DATA[kickKey];

  if (!kickList) {
    if (isValidPosition(matrix, piece.type, toRot, piece.position)) {
      return { newRotation: toRot, newPosition: piece.position };
    }
    return null;
  }

  for (const kick of kickList) {
    const candidatePos: Point = {
      x: piece.position.x + kick.x,
      y: piece.position.y + kick.y,
    };

    if (isValidPosition(matrix, piece.type, toRot, candidatePos)) {
      return { newRotation: toRot, newPosition: candidatePos };
    }
  }

  return null;
}

// Calculate the ghost piece position
export function getGhostPosition(
  matrix: BoardMatrix,
  piece: ActivePiece
): Point {
  let ghostY = piece.position.y;

  while (
    isValidPosition(matrix, piece.type, piece.rotation, {
      x: piece.position.x,
      y: ghostY + 1,
    })
  ) {
    ghostY++;
  }

  return { x: piece.position.x, y: ghostY };
}

// Lock a piece into the matrix
export function lockPieceToMatrix(
  matrix: BoardMatrix,
  piece: ActivePiece
): BoardMatrix {
  const newMatrix = matrix.map((row) => [...row]);
  const shape = TETROMINO_SHAPES[piece.type][piece.rotation];
  const size = shape.length;

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (shape[r][c]) {
        const boardX = piece.position.x + c;
        const boardY = piece.position.y + r;
        if (
          boardY >= 0 &&
          boardY < BOARD_TOTAL_ROWS &&
          boardX >= 0 &&
          boardX < BOARD_COLS
        ) {
          newMatrix[boardY][boardX] = piece.type;
        }
      }
    }
  }

  return newMatrix;
}

// Check for completed lines
export function findCompletedLines(matrix: BoardMatrix): number[] {
  const completed: number[] = [];
  for (let r = 0; r < BOARD_TOTAL_ROWS; r++) {
    const isFull = matrix[r].every((cell) => cell !== null);
    if (isFull) {
      completed.push(r);
    }
  }
  return completed;
}

// Clear specific lines and add empty rows at the top
export function clearLinesFromMatrix(
  matrix: BoardMatrix,
  lineIndices: number[]
): BoardMatrix {
  if (lineIndices.length === 0) return matrix;

  const linesSet = new Set(lineIndices);
  const remainingRows = matrix.filter((_, idx) => !linesSet.has(idx));
  const newRowsCount = lineIndices.length;

  const emptyRows: BoardMatrix = Array.from({ length: newRowsCount }, () =>
    Array(BOARD_COLS).fill(null)
  );

  return [...emptyRows, ...remainingRows];
}

// T-Spin detection (3-corner rule)
export function isTSpinMove(
  matrix: BoardMatrix,
  piece: ActivePiece,
  lastMoveWasRotate: boolean
): boolean {
  if (piece.type !== 'T' || !lastMoveWasRotate) {
    return false;
  }

  const { x, y } = piece.position;
  // T shape center is at (x+1, y+1)
  // Check the 4 corners around center: (x, y), (x+2, y), (x, y+2), (x+2, y+2)
  const corners = [
    { x: x, y: y },
    { x: x + 2, y: y },
    { x: x, y: y + 2 },
    { x: x + 2, y: y + 2 },
  ];

  let occupiedCorners = 0;
  for (const corner of corners) {
    if (
      corner.x < 0 ||
      corner.x >= BOARD_COLS ||
      corner.y >= BOARD_TOTAL_ROWS ||
      (corner.y >= 0 && matrix[corner.y][corner.x] !== null)
    ) {
      occupiedCorners++;
    }
  }

  return occupiedCorners >= 3;
}

// Standard gravity drop speed (in ms per row) based on current level
export function getDropInterval(level: number, mode: string = 'marathon'): number {
  if (mode === 'zen') return 800;
  // Official guideline formula curve approximated:
  // Level 1: 800ms, Level 10: 160ms, Level 15: 35ms, Level 20+: 20ms
  const clampedLevel = Math.min(Math.max(1, level), 25);
  return Math.max(20, Math.floor(Math.pow(0.8 - (clampedLevel - 1) * 0.007, clampedLevel - 1) * 1000));
}

// Revised line wipe scoring multipliers: 1 line = 1x, 2 line = 2x, 3 line = 3x, 4 line = 4x
export const LINE_WIPE_MULTIPLIERS: Record<number, number> = {
  1: 1, // 1 line = 1x
  2: 2, // 2 lines = 2x
  3: 3, // 3 lines = 3x
  4: 4, // 4 lines = 4x
};

export const BASE_LINE_WIPE_POINTS = 100; // Base score per 1x wipe per level

// Scoring calculations: score is calculated after line wipes only (1 line 1x, 2 line 2x, 3 line 3x, 4 line 4x)
export function calculateScore(
  linesCleared: number,
  level: number,
  isTSpin: boolean,
  isBackToBack: boolean,
  combo: number
): { points: number; isB2B: boolean; wipeMultiplier: number } {
  // Score should be calculated after line wipes only! Zero points if no lines wiped.
  if (linesCleared <= 0) {
    return {
      points: 0,
      isB2B: isBackToBack,
      wipeMultiplier: 0,
    };
  }

  const wipeMultiplier =
    linesCleared >= 1 && linesCleared <= 4 ? LINE_WIPE_MULTIPLIERS[linesCleared] : linesCleared;
  let newB2B = false;

  // Base score per line wipe: 1 line = 1x (100*lvl), 2 lines = 2x (200*lvl), 3 lines = 3x (300*lvl), 4 lines = 4x (400*lvl)
  let basePoints = wipeMultiplier * BASE_LINE_WIPE_POINTS * level;

  if (isTSpin) {
    // T-Spin line wipe: wipe multiplier * base points + T-Spin master bonus
    basePoints = (wipeMultiplier * BASE_LINE_WIPE_POINTS + 400) * level;
    newB2B = true;
  } else if (linesCleared === 4) {
    newB2B = true;
  }

  if (newB2B && isBackToBack) {
    basePoints = Math.floor(basePoints * 1.5);
  }

  // Combo bonus on consecutive line wipes
  const comboBonus = combo > 0 ? 50 * combo * level : 0;

  return {
    points: basePoints + comboBonus,
    isB2B: newB2B,
    wipeMultiplier,
  };
}
