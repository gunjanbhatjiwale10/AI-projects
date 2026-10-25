/**
 * Blocato® Arcade - Daily Challenge & Digital Badge System
 * 24-hour rotating player goals with persistent progress and digital badge profile rewards.
 */

import { DailyChallenge, Badge } from '../types/challenge';
import { GameMode, GameStats } from '../types/tetris';
import { getUserProfile, saveUserProfile } from './avatars';

const CHALLENGE_STORAGE_KEY = 'blocato_daily_challenge_v1';

export const CHALLENGE_POOL: Omit<DailyChallenge, 'date' | 'currentValue' | 'completed' | 'completedAt'>[] = [
  {
    id: 'ch-reach-level-10',
    title: 'Ascension to Level 10',
    description: 'Survive gravity and reach Level 10 in Marathon mode.',
    goalType: 'reach_level',
    targetValue: 10,
    xpReward: 500,
    badgeReward: {
      id: 'badge-ascended-master',
      name: 'Ascended Master',
      description: 'Reached Level 10 in the Blocato Daily Challenge.',
      icon: '🏆',
      rarity: 'epic',
      color: '#eab308',
    },
  },
  {
    id: 'ch-clear-150-lines',
    title: 'Centurion 150 Lines',
    description: 'Clear a cumulative total of 150 lines across any game runs today.',
    goalType: 'clear_lines',
    targetValue: 150,
    xpReward: 450,
    badgeReward: {
      id: 'badge-centurion-clearer',
      name: 'Centurion Clearer',
      description: 'Cleared 150 lines in a single 24-hour period.',
      icon: '⚡',
      rarity: 'rare',
      color: '#38bdf8',
    },
  },
  {
    id: 'ch-score-120k',
    title: 'High Roller Jackpot',
    description: 'Score 120,000 points or more in a single game of Marathon.',
    goalType: 'reach_score',
    targetValue: 120000,
    xpReward: 600,
    badgeReward: {
      id: 'badge-golden-high-roller',
      name: 'Golden High Roller',
      description: 'Scored 120,000+ points in a single daily challenge run.',
      icon: '💎',
      rarity: 'legendary',
      color: '#f59e0b',
    },
  },
  {
    id: 'ch-quad-destroyer',
    title: 'Quad Blocato Master',
    description: 'Clear 4 Quad Clears (4-line Blocatos) in your arcade games today.',
    goalType: 'quad_clears',
    targetValue: 4,
    xpReward: 550,
    badgeReward: {
      id: 'badge-quad-commander',
      name: 'Quad Commander',
      description: 'Executed 4 Quad Clears in the 24-hour challenge.',
      icon: '👑',
      rarity: 'epic',
      color: '#ec4899',
    },
  },
  {
    id: 'ch-tspin-alchemist',
    title: 'T-Spin Alchemist',
    description: 'Execute 3 T-Spins (Single, Double, or Triple) today.',
    goalType: 't_spins',
    targetValue: 3,
    xpReward: 650,
    badgeReward: {
      id: 'badge-tspin-alchemist',
      name: 'T-Spin Alchemist',
      description: 'Mastered SRS rotation kicks to execute 3 T-Spins.',
      icon: '🔮',
      rarity: 'legendary',
      color: '#a855f7',
    },
  },
  {
    id: 'ch-combo-virtuoso',
    title: 'Combo Virtuoso',
    description: 'Achieve a sequential Combo multiplier of x5 or higher.',
    goalType: 'max_combo',
    targetValue: 5,
    xpReward: 500,
    badgeReward: {
      id: 'badge-combo-virtuoso',
      name: 'Combo Virtuoso',
      description: 'Chained a 5x or higher combo sequence.',
      icon: '🔥',
      rarity: 'rare',
      color: '#f97316',
    },
  },
];

export function getTodayDateString(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Get remaining milliseconds until midnight (reset of daily challenge)
 */
export function getTimeUntilNextReset(): number {
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
  return Math.max(0, tomorrow.getTime() - now.getTime());
}

/**
 * Format remaining reset time as HH:MM:SS
 */
export function formatTimeUntilReset(): string {
  const ms = getTimeUntilNextReset();
  const totalSecs = Math.floor(ms / 1000);
  const hours = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  return `${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

/**
 * Retrieve or generate today's Daily Challenge
 */
export function getDailyChallenge(): DailyChallenge {
  const today = getTodayDateString();

  if (typeof window !== 'undefined') {
    try {
      const stored = localStorage.getItem(CHALLENGE_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as DailyChallenge;
        if (parsed.date === today) {
          return parsed;
        }
      }
    } catch {
      // fallback
    }
  }

  // Derive challenge deterministically from date hash
  let dateHash = 0;
  for (let i = 0; i < today.length; i++) {
    dateHash = (dateHash * 31 + today.charCodeAt(i)) >>> 0;
  }
  const template = CHALLENGE_POOL[dateHash % CHALLENGE_POOL.length];

  const newChallenge: DailyChallenge = {
    ...template,
    date: today,
    currentValue: 0,
    completed: false,
  };

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(CHALLENGE_STORAGE_KEY, JSON.stringify(newChallenge));
    } catch {
      // ignore
    }
  }

  return newChallenge;
}

/**
 * Update challenge progress during gameplay and reward badges when completed
 */
export function recordChallengeProgress(
  currentStats: GameStats,
  gameMode: GameMode,
  delta?: { linesCleared?: number; isTetris?: boolean; isTSpin?: boolean }
): { challenge: DailyChallenge; justUnlockedBadge: Badge | null } {
  const challenge = getDailyChallenge();
  let justUnlockedBadge: Badge | null = null;

  if (challenge.completed) {
    return { challenge, justUnlockedBadge: null };
  }

  let nextValue = challenge.currentValue;

  switch (challenge.goalType) {
    case 'reach_level':
      nextValue = Math.max(challenge.currentValue, currentStats.level);
      break;

    case 'clear_lines':
      if (delta?.linesCleared) {
        nextValue = challenge.currentValue + delta.linesCleared;
      }
      break;

    case 'reach_score':
      nextValue = Math.max(challenge.currentValue, currentStats.score);
      break;

    case 'quad_clears':
      if (delta?.isTetris) {
        nextValue = challenge.currentValue + 1;
      }
      break;

    case 't_spins':
      if (delta?.isTSpin) {
        nextValue = challenge.currentValue + 1;
      }
      break;

    case 'max_combo':
      nextValue = Math.max(challenge.currentValue, currentStats.combo);
      break;
  }

  const isNowCompleted = nextValue >= challenge.targetValue;
  const updated: DailyChallenge = {
    ...challenge,
    currentValue: nextValue,
    completed: isNowCompleted,
    completedAt: isNowCompleted ? new Date().toISOString() : challenge.completedAt,
  };

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(CHALLENGE_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // ignore
    }
  }

  // If newly completed, grant the digital badge to the user's profile!
  if (isNowCompleted && !challenge.completed) {
    justUnlockedBadge = {
      ...challenge.badgeReward,
      unlockedAt: new Date().toISOString(),
    };
    const profile = getUserProfile();
    const existingBadges = profile.badges || [];
    if (!existingBadges.some((b) => b.id === justUnlockedBadge!.id)) {
      saveUserProfile({
        badges: [...existingBadges, justUnlockedBadge],
        xp: (profile.xp || 0) + challenge.xpReward,
      });
    }
  }

  return { challenge: updated, justUnlockedBadge };
}
