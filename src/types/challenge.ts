/**
 * Blocato® Arcade - Daily Challenge & Digital Badge System Types
 */

export interface Badge {
  id: string;
  name: string;
  description: string;
  icon: string; // emoji or visual symbol
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
  unlockedAt?: string;
  color: string;
}

export type ChallengeGoalType =
  | 'reach_level'
  | 'clear_lines'
  | 'reach_score'
  | 'quad_clears'
  | 't_spins'
  | 'max_combo';

export interface DailyChallenge {
  date: string; // YYYY-MM-DD
  id: string;
  title: string;
  description: string;
  goalType: ChallengeGoalType;
  targetValue: number;
  currentValue: number;
  completed: boolean;
  completedAt?: string;
  badgeReward: Badge;
  xpReward: number;
}
