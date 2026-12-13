import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Header } from '../src/components/Header';
import { HomeScreen } from '../src/components/HomeScreen';
import { LoadingScreen } from '../src/components/LoadingScreen';
import { GameOverModal } from '../src/components/GameOverModal';
import { ScoreShareModal } from '../src/components/ScoreShareModal';
import { SettingsModal } from '../src/components/SettingsModal';
import { HowToPlayModal } from '../src/components/HowToPlayModal';
import { ProfileModal } from '../src/components/ProfileModal';
import { THEMES } from '../src/utils/themes';
import { DEFAULT_SCORES } from '../src/utils/leaderboard';
import type { GameSettings, GameStats, UserProfile } from '../src/types/tetris';
import type { DailyChallenge } from '../src/types/challenge';

const ROOT = process.cwd();

const SAMPLE_PROFILE: UserProfile = {
  name: 'ArcadeAce',
  avatar: 'preset:ninja',
  title: 'Arcade Novice',
  countryCode: 'IN',
  badges: [],
  xp: 0,
};

const SAMPLE_CHALLENGE: DailyChallenge = {
  id: 'daily_brand_test',
  date: '2026-12-13',
  title: 'Clear 20 Lines',
  description: 'Clear 20 lines in Marathon mode.',
  goalType: 'clear_lines',
  targetValue: 20,
  currentValue: 0,
  completed: false,
  xpReward: 100,
  badgeReward: {
    id: 'badge_brand',
    name: 'Daily Finisher',
    description: 'Finished daily goal',
    icon: 'trophy',
    rarity: 'common',
    color: '#38bdf8',
  },
};

const SAMPLE_STATS: GameStats = {
  score: 18400,
  lines: 32,
  level: 4,
  combo: 0,
  backToBack: false,
  singles: 12,
  doubles: 6,
  triples: 2,
  tetrises: 1,
  tSpins: 0,
  maxCombo: 3,
  piecesDropped: 84,
  timeElapsed: 112000,
};

const SAMPLE_SETTINGS: GameSettings = {
  soundVolume: 0.7,
  musicVolume: 0.5,
  soundEnabled: true,
  musicEnabled: true,
  musicMode: 'always',
  aiVoiceEnabled: true,
  ghostPiece: true,
  gridLines: true,
  screenShake: true,
  hapticFeedback: true,
  theme: 'neon',
  das: 150,
  arr: 35,
  touchLayout: 'classic',
  gestureControls: true,
  highContrast: false,
  largeText: false,
  reducedMotion: 'off',
  keyBindings: {
    moveLeft: 'ArrowLeft',
    moveRight: 'ArrowRight',
    softDrop: 'ArrowDown',
    hardDrop: 'Space',
    rotateCW: 'ArrowUp',
    rotateCCW: 'KeyZ',
    hold: 'KeyC',
    pause: 'KeyP',
    restart: 'KeyR',
  },
};

describe('Priority 2 — Global Branding & Naming Standardisation (Blocato Arcade)', () => {
  it('standardises metadata.json, package.json, index.html, and vite.config.ts PWA manifest', () => {
    const metadata = JSON.parse(fs.readFileSync(path.join(ROOT, 'metadata.json'), 'utf8'));
    expect(metadata.name).toBe('Blocato Arcade');
    expect(metadata.description).toContain('Blocato Arcade');
    expect(metadata.description).not.toMatch(/tetris/i);

    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.name).toBe('blocato-arcade');
    expect(pkg.description).toContain('Blocato Arcade');
    expect(pkg.description).not.toMatch(/tetris/i);

    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('<title>Blocato Arcade</title>');
    expect(html).toContain('property="og:title" content="Blocato Arcade"');
    expect(html).toContain('name="twitter:title" content="Blocato Arcade"');
    expect(html).toContain('name="apple-mobile-web-app-title" content="Blocato Arcade"');
    expect(html).toContain('"name": "Blocato Arcade"');
    expect(html).not.toMatch(/tetris/i);

    const viteConfig = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
    expect(viteConfig).toContain("name: 'Blocato Arcade'");
    expect(viteConfig).toContain("short_name: 'Blocato Arcade'");
    expect(viteConfig).not.toMatch(/tetris/i);
  });

  it('standardises vector and raster icon assets without legacy third-party naming', () => {
    const iconSvg = fs.readFileSync(path.join(ROOT, 'public/icon.svg'), 'utf8');
    expect(iconSvg).toContain('BLOCATO ARCADE');
    expect(iconSvg).not.toMatch(/tetris/i);

    const generatedIcons = [
      'public/pwa-192x192.png',
      'public/pwa-512x512.png',
      'public/pwa-maskable-512x512.png',
      'public/apple-touch-icon.png',
      'public/favicon.ico',
    ];
    for (const relPath of generatedIcons) {
      const stat = fs.statSync(path.join(ROOT, relPath));
      expect(stat.size).toBeGreaterThan(0);
    }
  });

  it('removes copyrighted soundtrack and third-party theme/sample references', () => {
    const soundSource = fs.readFileSync(path.join(ROOT, 'src/utils/soundEngine.ts'), 'utf8');
    expect(soundSource).toContain('arcade_pulse');
    expect(soundSource).not.toMatch(/korobeiniki/i);
    expect(soundSource).not.toMatch(/theme a/i);

    expect(THEMES.gameboy.name).toBe('Retro Pocket LCD');
    for (const theme of Object.values(THEMES)) {
      expect(theme.name).not.toMatch(/game boy|1989|tetris/i);
      expect(theme.description).not.toMatch(/game boy|1989|tetris/i);
    }

    for (const entry of DEFAULT_SCORES) {
      expect(entry.playerName).not.toMatch(/alexey|tetramaster|tetris/i);
    }

    const settingsHtml = renderToStaticMarkup(
      React.createElement(SettingsModal, {
        isOpen: true,
        onClose: () => {},
        settings: SAMPLE_SETTINGS,
        onUpdateSettings: () => {},
      })
    );
    expect(settingsHtml).toContain('Original Blocato Arcade chiptune soundtrack');
    expect(settingsHtml).not.toMatch(/korobeiniki|theme a|game boy/i);
  });

  it('displays consistent Blocato Arcade branding across all core player-facing screens', () => {
    const headerHtml = renderToStaticMarkup(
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
    expect(headerHtml).toContain('Blocato Arcade Home');
    expect(headerHtml).toContain('BLOCATO');
    expect(headerHtml).toContain('ARCADE');

    const loadingHtml = renderToStaticMarkup(
      React.createElement(LoadingScreen, {
        onLoaded: () => {},
      })
    );
    expect(loadingHtml).toContain('BLOCATO');
    expect(loadingHtml).toContain('ARCADE');
    expect(loadingHtml).toContain('BOOTING BLOCATO ARCADE ENGINE');

    const homeHtml = renderToStaticMarkup(
      React.createElement(HomeScreen, {
        onPlayMode: () => {},
        onOpenDailyChallenge: () => {},
        onOpenLeaderboard: () => {},
        onOpenProfile: () => {},
        onOpenHowToPlay: () => {},
        onOpenTerms: () => {},
        onOpenAuth: () => {},
        currentUser: null,
        guestGamesPlayed: 0,
        userProfile: SAMPLE_PROFILE,
        dailyChallenge: SAMPLE_CHALLENGE,
        themeConfig: THEMES.neon,
        topScore: 18500,
      })
    );
    expect(homeHtml).toContain('BLOCATO');
    expect(homeHtml).toContain('ARCADE');
    expect(homeHtml).not.toMatch(/tetris/i);

    const gameOverHtml = renderToStaticMarkup(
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
      })
    );
    expect(gameOverHtml).toContain('Blocato Arcade');
    expect(gameOverHtml).not.toMatch(/tetris/i);

    const shareHtml = renderToStaticMarkup(
      React.createElement(ScoreShareModal, {
        isOpen: true,
        onClose: () => {},
        data: {
          playerName: 'ArcadeAce',
          avatar: 'preset:ninja',
          score: 18400,
          lines: 32,
          level: 4,
          mode: 'marathon',
          timeMs: 112000,
        },
        themeConfig: THEMES.neon,
      })
    );
    expect(shareHtml).not.toMatch(/tetris/i);
    const shareSource = fs.readFileSync(path.join(ROOT, 'src/components/ScoreShareModal.tsx'), 'utf8');
    expect(shareSource).toContain('Blocato Arcade');
    expect(shareSource).toContain('BLOCATO ARCADE');
    expect(shareSource).not.toMatch(/\btetris\b/i);

    const helpHtml = renderToStaticMarkup(
      React.createElement(HowToPlayModal, {
        isOpen: true,
        onClose: () => {},
        themeConfig: THEMES.neon,
      })
    );
    expect(helpHtml).toContain('BLOCATO ARCADE GUIDE');
    expect(helpHtml).not.toMatch(/tetris/i);

    const profileHtml = renderToStaticMarkup(
      React.createElement(ProfileModal, {
        isOpen: true,
        onClose: () => {},
        userProfile: SAMPLE_PROFILE,
        onProfileUpdated: () => {},
        themeConfig: THEMES.neon,
        currentUser: null,
      })
    );
    expect(profileHtml).toContain('Block Grandmaster');
    expect(profileHtml).toContain('Blocato Arcade Champion');
    expect(profileHtml).not.toMatch(/tetra grandmaster/i);
  });

  it('standardises README.md and MOBILE_BUILD.md under Blocato Arcade', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    expect(readme.startsWith('# Blocato Arcade')).toBe(true);
    expect(readme).toContain('CrazyGames Submission Title');
    expect(readme).toContain('Retro Pocket LCD');
    expect(readme).not.toMatch(/Game Boy \(1989\)|Classic Arcade \(1989\)/i);

    const mobileGuide = fs.readFileSync(path.join(ROOT, 'MOBILE_BUILD.md'), 'utf8');
    expect(mobileGuide.startsWith('# Blocato Arcade')).toBe(true);
  });
});
