/**
 * Blocato Arcade - Core Type Definitions & Guidelines
 */

import { Badge } from './challenge';

export type TetrominoType = 'I' | 'J' | 'L' | 'O' | 'S' | 'T' | 'Z';

export type Rotation = 0 | 1 | 2 | 3; // 0 = 0°, 1 = 90° CW, 2 = 180°, 3 = 270° CCW

export interface Point {
  x: number;
  y: number;
}

export type CellValue = TetrominoType | null;

export type BoardMatrix = CellValue[][]; // 24 rows x 10 cols (rows 0-3 hidden buffer, 4-23 visible)

export interface ActivePiece {
  type: TetrominoType;
  rotation: Rotation;
  position: Point; // Top-left anchor in the 24x10 grid
  /** v2.7 FE-040: True when this active piece is a 1x1 Magical Rescue Brick */
  isRescueBrick?: boolean;
}

export type GameMode = 'marathon' | 'sprint' | 'ultra' | 'zen';

export type GameStatus = 'idle' | 'playing' | 'paused' | 'gameover' | 'victory';

export interface LineClearEvent {
  count: number;
  lines: number[]; // row indices cleared
  isTetris: boolean;
  isTSpin: boolean;
  isBackToBack: boolean;
  combo: number;
  pointsEarned: number;
}

export type ScoreValidationStatus =
  | 'verified'
  | 'flagged'
  | 'local_migrated'
  | 'local_unverified'
  | 'sample_demo';

export interface ScoreEntry {
  id: string;
  playerName: string;
  score: number;
  lines: number;
  level: number;
  mode: GameMode;
  timeMs: number;
  date: string;
  isLocalPlayer?: boolean;
  isSample?: boolean;
  avatar?: string; // preset ID like 'preset:ninja' or serialized JSON grid 'grid:[[...]]'
  userId?: string;
  sessionId?: string;
  validationStatus?: ScoreValidationStatus;
  reasonCodes?: string[];
  rulesetVersion?: string;
  scoringConfigVersion?: string;
  boostConfigVersion?: string;
  rescueBrickConfigVersion?: string;
  consecutiveBonusTotal?: number;
  revived?: boolean;
  reviveCount?: number;
  reviveTransactionId?: string;
}

export interface UserProfile {
  name: string;
  avatar: string;
  title?: string;
  countryCode?: string;
  countryName?: string;
  createdAt?: string;
  updatedAt?: string;
  badges?: Badge[];
  xp?: number;
  version?: number;
}

export type ThemeId =
  | 'neon'
  | 'arcade'
  | 'gameboy'
  | 'midnight'
  | 'minimal'
  | 'ember'
  | 'aurora'
  | 'obsidian';

export interface GameSettings {
  soundVolume: number; // 0 to 1
  musicVolume: number; // 0 to 1
  soundEnabled: boolean;
  musicEnabled: boolean;
  musicMode: 'menu_only' | 'always' | 'off'; // 'menu_only' = BGM while game is running in menu, button sounds only while playing
  aiVoiceEnabled: boolean;
  ghostPiece: boolean;
  enablePersonalBestGhost?: boolean;
  gridLines: boolean;
  screenShake: boolean;
  hapticFeedback: boolean;
  theme: ThemeId;
  das: number; // Delayed Auto Shift (ms)
  arr: number; // Auto Repeat Rate (ms)
  touchLayout: 'compact' | 'split' | 'classic';
  touchControlsVisibility?: 'auto' | 'always' | 'hidden';
  gestureControls: boolean;
  highContrast?: boolean;
  largeText?: boolean;
  reducedMotion?: 'system' | 'on' | 'off';
  keyBindings: {
    moveLeft: string;
    moveRight: string;
    softDrop: string;
    hardDrop: string;
    rotateCW: string;
    rotateCCW: string;
    hold: string;
    pause: string;
    restart: string;
  };
}

export interface GameStats {
  score: number;
  lines: number;
  level: number;
  combo: number;
  backToBack: boolean;
  singles: number;
  doubles: number;
  triples: number;
  tetrises: number;
  tSpins: number;
  maxCombo: number;
  piecesDropped: number;
  timeElapsed: number; // milliseconds
  /** v2.7 FE-042: Separately tracked additive consecutive-clear streak metrics */
  consecutiveBonusTotal?: number;
  quadStreak?: number;
  tripleStreak?: number;
  maxQuadStreak?: number;
  maxTripleStreak?: number;
  rescueBricksUsed?: number;
  boostsUsed?: number;
}
