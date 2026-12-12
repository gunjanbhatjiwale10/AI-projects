import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RELEASE_FEATURES } from '../src/config/releaseFeatures';
import { Header } from '../src/components/Header';
import { HomeScreen } from '../src/components/HomeScreen';
import { GameOverModal } from '../src/components/GameOverModal';
import { ProfileModal } from '../src/components/ProfileModal';
import { ProgressionHubModal } from '../src/components/ProgressionHubModal';
import { THEMES } from '../src/utils/themes';
import type { GameStats, UserProfile } from '../src/types/tetris';
import type { DailyChallenge } from '../src/types/challenge';

const SAMPLE_PROFILE: UserProfile = {
  name: 'ArcadeAce',
  avatar: 'preset:ninja',
  title: 'Arcade Novice',
  countryCode: 'IN',
  badges: [],
  xp: 0,
};

const SAMPLE_CHALLENGE: DailyChallenge = {
  id: 'daily_test',
  date: '2026-12-12',
  title: 'Clear 20 Lines',
  description: 'Clear 20 lines in Marathon mode.',
  goalType: 'clear_lines',
  targetValue: 20,
  currentValue: 0,
  completed: false,
  xpReward: 100,
  badgeReward: {
    id: 'badge_1',
    name: 'Daily Finisher',
    description: 'Finished daily goal',
    icon: 'trophy',
    rarity: 'common',
    color: '#38bdf8',
  },
};

const SAMPLE_STATS: GameStats = {
  score: 12400,
  lines: 24,
  level: 3,
  combo: 0,
  backToBack: false,
  singles: 10,
  doubles: 4,
  triples: 2,
  tetrises: 0,
  tSpins: 0,
  maxCombo: 2,
  piecesDropped: 68,
  timeElapsed: 95000,
};

describe('Open Free-to-Play Release (External Login Removed Until Upcoming Update)', () => {
  it('disables external login and the 2-game guest cap via RELEASE_FEATURES', () => {
    expect(RELEASE_FEATURES.externalLoginEnabled).toBe(false);
    expect(RELEASE_FEATURES.enforceGuestGameLimit).toBe(false);
  });

  it('renders Header with local player profile button and zero Sign In controls', () => {
    const html = renderToStaticMarkup(
      React.createElement(Header, {
        currentMode: 'marathon',
        onSelectMode: () => {},
        gameStatus: 'idle',
        onTogglePause: () => {},
        onRestart: () => {},
        soundEnabled: true,
        onToggleSound: () => {},
        musicEnabled: true,
        onToggleMusic: () => {},
        onOpenLeaderboard: () => {},
        onOpenSettings: () => {},
        onOpenHelp: () => {},
        onOpenInstall: () => {},
        userProfile: SAMPLE_PROFILE,
        onOpenProfile: () => {},
        currentUser: null,
        onOpenAuth: () => {},
        onSignOut: () => {},
        onOpenShare: () => {},
        theme: 'neon',
      })
    );

    expect(html).toContain('ArcadeAce');
    expect(html).not.toContain('Sign In');
    expect(html).not.toContain('Sign Out');
  });

  it('renders HomeScreen as unlimited Free-to-Play even after >= 2 previous guest games', () => {
    const html = renderToStaticMarkup(
      React.createElement(HomeScreen, {
        onPlayMode: () => {},
        onOpenDailyChallenge: () => {},
        onOpenLeaderboard: () => {},
        onOpenProfile: () => {},
        onOpenHowToPlay: () => {},
        onOpenTerms: () => {},
        onOpenAuth: () => {},
        currentUser: null,
        guestGamesPlayed: 5,
        userProfile: SAMPLE_PROFILE,
        dailyChallenge: SAMPLE_CHALLENGE,
        themeConfig: THEMES.neon,
        topScore: 18500,
      })
    );

    expect(html).toContain('PLAY NOW');
    expect(html).toContain('Free to Play');
    expect(html).toContain('ArcadeAce');
    expect(html).not.toContain('SIGN IN TO PLAY');
    expect(html).not.toContain('Guest Pass');
    expect(html).not.toContain('Sign in to keep playing');
  });

  it('renders GameOverModal with Play Again and never shows Guest Limit Reached', () => {
    const html = renderToStaticMarkup(
      React.createElement(GameOverModal, {
        isOpen: true,
        isVictory: false,
        gameOverReason: 'top_out',
        stats: SAMPLE_STATS,
        mode: 'marathon',
        themeConfig: THEMES.neon,
        onPlayAgain: () => {},
        onSaveScoreAndOpenLeaderboard: () => {},
        userProfile: SAMPLE_PROFILE,
        isGuestLimitReached: true,
        onOpenAuth: () => {},
      })
    );

    expect(html).toContain('Play Again');
    expect(html).not.toContain('Guest Limit Reached');
    expect(html).not.toContain('Sign In to Play');
  });

  it('renders ProfileModal and ProgressionHubModal without Sign In prompts in Free-to-Play mode', () => {
    const profileHtml = renderToStaticMarkup(
      React.createElement(ProfileModal, {
        isOpen: true,
        onClose: () => {},
        userProfile: SAMPLE_PROFILE,
        onProfileUpdated: () => {},
        themeConfig: THEMES.neon,
        currentUser: null,
        onOpenAuth: () => {},
      })
    );
    expect(profileHtml).toContain('Free-to-Play');
    expect(profileHtml).not.toContain('Sign in for cloud sync');
    expect(profileHtml).not.toContain('Sign In / Create Account');

    const hubHtml = renderToStaticMarkup(
      React.createElement(ProgressionHubModal, {
        isOpen: true,
        initialTab: 'lucky_draw',
        onClose: () => {},
        isAuthenticated: false,
        onOpenAuth: () => {},
        coinBalance: 0,
        progression: null,
        localScores: [],
        onProgressionUpdated: () => {},
      })
    );
    expect(hubHtml).toContain('UPCOMING UPDATE');
    expect(hubHtml).not.toContain('>Sign In<');
  });
});
