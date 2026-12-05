/**
 * Blocato® Arcade - v2.0 Engagement, Retention, Cosmetic & Competitive Configuration
 *
 * Covers:
 * - FE-009: Server-validated Achievements catalogue (mode milestones, line clears, high scores, skill events)
 * - FE-010: Rotating Daily Missions pool with explicit UTC reset timezone & non-excessive objectives
 * - FE-013: Cosmetic-only Shop catalogue purchasable strictly with earned Gold Coins (no gameplay advantage)
 * - Phase 5: Competitive leaderboard cycles (All-Time, Weekly UTC, Monthly UTC)
 */

import type { GameMode, ThemeId } from '../types/tetris';

// ============================================================================
// FE-009: Achievements Catalogue
// ============================================================================

export type AchievementCategory = 'mode' | 'lines' | 'score' | 'skill';

export type AchievementMetric =
  | 'games_completed'
  | 'total_lines'
  | 'best_score'
  | 'sprint_best_ms'
  | 'ultra_completed'
  | 'quads_total'
  | 'tspins_total'
  | 'max_combo';

export interface AchievementDefinition {
  id: string;
  name: string;
  description: string;
  category: AchievementCategory;
  metric: AchievementMetric;
  target: number;
  /** For sprint_best_ms, lower-or-equal is better; all others are greater-or-equal */
  comparison: 'gte' | 'lte';
  eligibleModes: readonly GameMode[];
  rewardCoins: number;
  rewardXp: number;
}

export const ACHIEVEMENT_CATALOGUE: readonly AchievementDefinition[] = [
  {
    id: 'ach_first_verified_run',
    name: 'Arcade Debut',
    description: 'Complete your first verified ranked run in Marathon, Sprint 40L, or Ultra 2M.',
    category: 'mode',
    metric: 'games_completed',
    target: 1,
    comparison: 'gte',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 15,
    rewardXp: 50,
  },
  {
    id: 'ach_line_sweeper_50',
    name: 'Line Sweeper',
    description: 'Clear 50 verified lines across ranked arcade modes.',
    category: 'lines',
    metric: 'total_lines',
    target: 50,
    comparison: 'gte',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 20,
    rewardXp: 75,
  },
  {
    id: 'ach_century_clear_100',
    name: 'Century Architect',
    description: 'Clear 100 cumulative verified lines across ranked modes.',
    category: 'lines',
    metric: 'total_lines',
    target: 100,
    comparison: 'gte',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 35,
    rewardXp: 150,
  },
  {
    id: 'ach_high_scorer_5k',
    name: 'Cabinet Contender',
    description: 'Reach a verified score of 5,000+ points in a single ranked run.',
    category: 'score',
    metric: 'best_score',
    target: 5000,
    comparison: 'gte',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 25,
    rewardXp: 100,
  },
  {
    id: 'ach_high_scorer_20k',
    name: 'Grandmaster Stacker',
    description: 'Reach a verified score of 20,000+ points in a single ranked run.',
    category: 'score',
    metric: 'best_score',
    target: 20000,
    comparison: 'gte',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 50,
    rewardXp: 250,
  },
  {
    id: 'ach_sprint_sub_3m',
    name: 'Velocity Sprinter',
    description: 'Complete Sprint 40L in under 3 minutes (180s) in a verified run.',
    category: 'mode',
    metric: 'sprint_best_ms',
    target: 180_000,
    comparison: 'lte',
    eligibleModes: ['sprint'],
    rewardCoins: 40,
    rewardXp: 180,
  },
  {
    id: 'ach_ultra_finisher',
    name: 'Two-Minute Tactician',
    description: 'Finish a full verified Ultra 2M round.',
    category: 'mode',
    metric: 'ultra_completed',
    target: 1,
    comparison: 'gte',
    eligibleModes: ['ultra'],
    rewardCoins: 20,
    rewardXp: 100,
  },
  {
    id: 'ach_first_quad',
    name: 'Blocato Quad',
    description: 'Execute a verified 4-line Blocato wipe in ranked play.',
    category: 'skill',
    metric: 'quads_total',
    target: 1,
    comparison: 'gte',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 20,
    rewardXp: 90,
  },
  {
    id: 'ach_tspin_specialist',
    name: 'T-Spin Specialist',
    description: 'Land a verified 3-corner T-Spin line clear in ranked play.',
    category: 'skill',
    metric: 'tspins_total',
    target: 1,
    comparison: 'gte',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 30,
    rewardXp: 140,
  },
  {
    id: 'ach_combo_streak_4',
    name: 'Chain Reaction',
    description: 'Build a verified 4+ consecutive line-clear combo streak.',
    category: 'skill',
    metric: 'max_combo',
    target: 4,
    comparison: 'gte',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 25,
    rewardXp: 120,
  },
] as const;

// ============================================================================
// FE-010: Rotating Daily Missions Configuration (UTC)
// ============================================================================

export type DailyMissionMetric =
  | 'daily_games_completed'
  | 'daily_lines_cleared'
  | 'daily_score_accumulated'
  | 'daily_quads_cleared'
  | 'daily_sprint_completed'
  | 'daily_ultra_completed';

export interface DailyMissionDefinition {
  id: string;
  title: string;
  description: string;
  metric: DailyMissionMetric;
  target: number;
  eligibleModes: readonly GameMode[];
  rewardCoins: number;
  rewardXp: number;
}

export const DAILY_MISSIONS_TIMEZONE = 'UTC';
export const DAILY_MISSIONS_PER_DAY = 3;

export const DAILY_MISSION_POOL: readonly DailyMissionDefinition[] = [
  {
    id: 'dm_play_2_ranked',
    title: 'Warm-Up Duo',
    description: 'Finish 2 verified ranked games today.',
    metric: 'daily_games_completed',
    target: 2,
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 15,
    rewardXp: 40,
  },
  {
    id: 'dm_clear_15_lines',
    title: 'Precision Sweep',
    description: 'Clear 15 verified lines across ranked modes today.',
    metric: 'daily_lines_cleared',
    target: 15,
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 20,
    rewardXp: 50,
  },
  {
    id: 'dm_score_2500',
    title: 'Score Chaser',
    description: 'Accumulate 2,500 verified points across ranked runs today.',
    metric: 'daily_score_accumulated',
    target: 2500,
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 20,
    rewardXp: 60,
  },
  {
    id: 'dm_land_1_quad',
    title: 'Clean Quad',
    description: 'Score 1 verified 4-line Blocato wipe today.',
    metric: 'daily_quads_cleared',
    target: 1,
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    rewardCoins: 25,
    rewardXp: 70,
  },
  {
    id: 'dm_finish_sprint',
    title: '40-Line Dash',
    description: 'Complete 1 verified Sprint 40L run today.',
    metric: 'daily_sprint_completed',
    target: 1,
    eligibleModes: ['sprint'],
    rewardCoins: 25,
    rewardXp: 75,
  },
  {
    id: 'dm_finish_ultra',
    title: 'Two-Minute Blitz',
    description: 'Finish 1 verified Ultra 2M round today.',
    metric: 'daily_ultra_completed',
    target: 1,
    eligibleModes: ['ultra'],
    rewardCoins: 20,
    rewardXp: 65,
  },
] as const;

/**
 * Deterministically selects `DAILY_MISSIONS_PER_DAY` missions for a given UTC YYYY-MM-DD date key.
 */
export function getRotatingDailyMissions(utcDateKey: string): DailyMissionDefinition[] {
  let hash = 2166136261;
  for (let i = 0; i < utcDateKey.length; i++) {
    hash ^= utcDateKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const pool = [...DAILY_MISSION_POOL];
  const selected: DailyMissionDefinition[] = [];
  let cursor = Math.abs(hash);
  while (selected.length < Math.min(DAILY_MISSIONS_PER_DAY, pool.length)) {
    const idx = cursor % pool.length;
    selected.push(pool.splice(idx, 1)[0]);
    cursor = Math.abs(Math.imul(cursor + 31, 1103515245) + 12345);
  }
  return selected;
}

// ============================================================================
// FE-013: Cosmetic-Only Shop Catalogue (Earned Gold Coins Only — Zero Pay-to-Win)
// ============================================================================

export type CosmeticCategory = 'theme' | 'block_skin' | 'board_effect';
export type CosmeticBlockSkinId = 'standard' | 'crystal' | 'wireframe' | 'holo';
export type CosmeticBoardEffectId = 'none' | 'scanlines' | 'ambient_glow';

export interface CosmeticShopItem {
  id: string;
  name: string;
  description: string;
  category: CosmeticCategory;
  /** Target theme/skin/effect key applied when equipped */
  applyKey: ThemeId | CosmeticBlockSkinId | CosmeticBoardEffectId;
  priceCoins: number;
  previewSwatches: readonly [string, string, string];
  /** Always false: enforced cosmetic-only policy (FE-013, FE-015) */
  gameplayAdvantage: false;
}

export const COSMETIC_SHOP_CATALOGUE: readonly CosmeticShopItem[] = [
  {
    id: 'cos_theme_ember',
    name: 'Ember Forge Theme',
    description: 'Molten volcanic charcoal matrix with warm amber and crimson tetrominoes.',
    category: 'theme',
    applyKey: 'ember',
    priceCoins: 60,
    previewSwatches: ['#1a0d0a', '#f97316', '#facc15'],
    gameplayAdvantage: false,
  },
  {
    id: 'cos_theme_aurora',
    name: 'Aurora Borealis Theme',
    description: 'Deep polar night board with luminous emerald, teal, and ice-blue blocks.',
    category: 'theme',
    applyKey: 'aurora',
    priceCoins: 75,
    previewSwatches: ['#071418', '#10b981', '#38bdf8'],
    gameplayAdvantage: false,
  },
  {
    id: 'cos_theme_obsidian',
    name: 'Obsidian Gold Theme',
    description: 'High-contrast matte onyx cabinet with championship gold trim.',
    category: 'theme',
    applyKey: 'obsidian',
    priceCoins: 100,
    previewSwatches: ['#09090b', '#f59e0b', '#fef08a'],
    gameplayAdvantage: false,
  },
  {
    id: 'cos_skin_crystal',
    name: 'Crystal Bevel Skin',
    description: 'Faceted specular glass highlights on every active and locked tetromino.',
    category: 'block_skin',
    applyKey: 'crystal',
    priceCoins: 45,
    previewSwatches: ['#38bdf8', '#e0f2fe', '#0284c7'],
    gameplayAdvantage: false,
  },
  {
    id: 'cos_skin_wireframe',
    name: 'Vector Wireframe Skin',
    description: 'Crisp hollow CRT vector outlines with high-contrast core accents.',
    category: 'block_skin',
    applyKey: 'wireframe',
    priceCoins: 50,
    previewSwatches: ['#0f172a', '#22d3ee', '#a855f7'],
    gameplayAdvantage: false,
  },
  {
    id: 'cos_skin_holo',
    name: 'Prism Foil Skin',
    description: 'Diagonal iridescent sheen across placed blocks (purely visual).',
    category: 'block_skin',
    applyKey: 'holo',
    priceCoins: 80,
    previewSwatches: ['#ec4899', '#38bdf8', '#facc15'],
    gameplayAdvantage: false,
  },
  {
    id: 'cos_fx_scanlines',
    name: 'CRT Scanlines Frame',
    description: 'Subtle horizontal arcade monitor scanlines layered behind the matrix.',
    category: 'board_effect',
    applyKey: 'scanlines',
    priceCoins: 35,
    previewSwatches: ['#020617', '#334155', '#94a3b8'],
    gameplayAdvantage: false,
  },
  {
    id: 'cos_fx_ambient_glow',
    name: 'Cabinet Rim Glow',
    description: 'Soft reactive outer halo around the playfield frame matching your active theme.',
    category: 'board_effect',
    applyKey: 'ambient_glow',
    priceCoins: 40,
    previewSwatches: ['#0f172a', '#38bdf8', '#f59e0b'],
    gameplayAdvantage: false,
  },
] as const;

export const ENGAGEMENT_CONFIG_VERSION = 'v2.0-engagement-1';
