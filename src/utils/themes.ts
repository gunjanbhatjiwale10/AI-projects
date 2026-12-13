/**
 * Blocato Arcade - Theme Palettes & Block Visual Styles
 */

import { TetrominoType, ThemeId } from '../types/tetris';

export interface ThemeConfig {
  id: ThemeId;
  name: string;
  description: string;
  boardBg: string;
  gridLineColor: string;
  ghostColor: string;
  emptyCellBg: string;
  panelBg: string;
  accentColor: string;
  colors: Record<TetrominoType, {
    primary: string;
    border: string;
    glow?: string;
  }>;
}

export const THEMES: Record<ThemeId, ThemeConfig> = {
  neon: {
    id: 'neon',
    name: 'Cyber Neon',
    description: 'Electrifying neon blocks on a deep slate matrix',
    boardBg: '#090d16',
    gridLineColor: 'rgba(56, 189, 248, 0.08)',
    ghostColor: 'rgba(255, 255, 255, 0.22)',
    emptyCellBg: 'rgba(15, 23, 42, 0.4)',
    panelBg: '#0f172a',
    accentColor: '#38bdf8',
    colors: {
      I: { primary: '#06b6d4', border: '#67e8f9', glow: 'rgba(6, 182, 212, 0.6)' },
      J: { primary: '#2563eb', border: '#60a5fa', glow: 'rgba(37, 99, 235, 0.6)' },
      L: { primary: '#f97316', border: '#fdba74', glow: 'rgba(249, 115, 22, 0.6)' },
      O: { primary: '#eab308', border: '#fef08a', glow: 'rgba(234, 179, 8, 0.6)' },
      S: { primary: '#10b981', border: '#6ee7b7', glow: 'rgba(16, 185, 129, 0.6)' },
      T: { primary: '#a855f7', border: '#d8b4fe', glow: 'rgba(168, 85, 247, 0.6)' },
      Z: { primary: '#ef4444', border: '#fca5a5', glow: 'rgba(239, 68, 68, 0.6)' },
    },
  },
  arcade: {
    id: 'arcade',
    name: 'Classic Arcade',
    description: 'Saturated coin-op arcade cabinet blocks with crisp bevel highlights',
    boardBg: '#020617',
    gridLineColor: 'rgba(255, 255, 255, 0.06)',
    ghostColor: 'rgba(255, 255, 255, 0.25)',
    emptyCellBg: 'rgba(15, 23, 42, 0.6)',
    panelBg: '#090d16',
    accentColor: '#f59e0b',
    colors: {
      I: { primary: '#00d2d3', border: '#ffffff' },
      J: { primary: '#2e86de', border: '#ffffff' },
      L: { primary: '#ff9f43', border: '#ffffff' },
      O: { primary: '#feca57', border: '#ffffff' },
      S: { primary: '#1dd1a1', border: '#ffffff' },
      T: { primary: '#5f27cd', border: '#ffffff' },
      Z: { primary: '#ee5253', border: '#ffffff' },
    },
  },
  gameboy: {
    id: 'gameboy',
    name: 'Retro Pocket LCD',
    description: 'Nostalgic 4-shade green dot-matrix LCD handheld aesthetic',
    boardBg: '#8b956d',
    gridLineColor: 'rgba(43, 56, 32, 0.15)',
    ghostColor: 'rgba(43, 56, 32, 0.35)',
    emptyCellBg: 'rgba(155, 168, 123, 0.4)',
    panelBg: '#9ba87b',
    accentColor: '#2b3820',
    colors: {
      I: { primary: '#2b3820', border: '#1e2816' },
      J: { primary: '#3d4f2d', border: '#2b3820' },
      L: { primary: '#3d4f2d', border: '#2b3820' },
      O: { primary: '#2b3820', border: '#1e2816' },
      S: { primary: '#51683c', border: '#3d4f2d' },
      T: { primary: '#2b3820', border: '#1e2816' },
      Z: { primary: '#51683c', border: '#3d4f2d' },
    },
  },
  midnight: {
    id: 'midnight',
    name: 'Midnight Synth',
    description: 'Synthwave dreamscape with deep purple and electric pastels',
    boardBg: '#0d0714',
    gridLineColor: 'rgba(236, 72, 153, 0.1)',
    ghostColor: 'rgba(255, 255, 255, 0.25)',
    emptyCellBg: 'rgba(29, 15, 45, 0.5)',
    panelBg: '#170b28',
    accentColor: '#ec4899',
    colors: {
      I: { primary: '#38bdf8', border: '#bae6fd', glow: 'rgba(56, 189, 248, 0.5)' },
      J: { primary: '#6366f1', border: '#c7d2fe', glow: 'rgba(99, 102, 241, 0.5)' },
      L: { primary: '#f43f5e', border: '#fecdd3', glow: 'rgba(244, 63, 94, 0.5)' },
      O: { primary: '#fbbf24', border: '#fef3c7', glow: 'rgba(251, 191, 36, 0.5)' },
      S: { primary: '#2dd4bf', border: '#99f6e4', glow: 'rgba(45, 212, 191, 0.5)' },
      T: { primary: '#d946ef', border: '#f5d0fe', glow: 'rgba(217, 70, 239, 0.5)' },
      Z: { primary: '#f87171', border: '#fee2e2', glow: 'rgba(248, 113, 113, 0.5)' },
    },
  },
  minimal: {
    id: 'minimal',
    name: 'Monochrome Minimal',
    description: 'Clean dark slate architectural look with crisp contrast',
    boardBg: '#0a0a0a',
    gridLineColor: 'rgba(255, 255, 255, 0.05)',
    ghostColor: 'rgba(255, 255, 255, 0.18)',
    emptyCellBg: 'rgba(23, 23, 23, 0.6)',
    panelBg: '#141414',
    accentColor: '#f43f5e',
    colors: {
      I: { primary: '#38bdf8', border: '#7dd3fc' },
      J: { primary: '#3b82f6', border: '#93c5fd' },
      L: { primary: '#f97316', border: '#fdba74' },
      O: { primary: '#eab308', border: '#fde047' },
      S: { primary: '#22c55e', border: '#86efac' },
      T: { primary: '#a855f7', border: '#d8b4fe' },
      Z: { primary: '#ef4444', border: '#fca5a5' },
    },
  },
  ember: {
    id: 'ember',
    name: 'Ember Forge',
    description: 'Molten volcanic charcoal cabinet with incandescent ember blocks (Cosmetic Unlock)',
    boardBg: '#140906',
    gridLineColor: 'rgba(249, 115, 22, 0.12)',
    ghostColor: 'rgba(254, 215, 170, 0.25)',
    emptyCellBg: 'rgba(38, 16, 10, 0.5)',
    panelBg: '#1c0c08',
    accentColor: '#f97316',
    colors: {
      I: { primary: '#fbbf24', border: '#fef08a', glow: 'rgba(251, 191, 36, 0.5)' },
      J: { primary: '#ea580c', border: '#fdba74', glow: 'rgba(234, 88, 12, 0.5)' },
      L: { primary: '#f97316', border: '#fed7aa', glow: 'rgba(249, 115, 22, 0.55)' },
      O: { primary: '#fde047', border: '#fef9c3', glow: 'rgba(253, 224, 71, 0.5)' },
      S: { primary: '#f59e0b', border: '#fde68a', glow: 'rgba(245, 158, 11, 0.5)' },
      T: { primary: '#dc2626', border: '#fca5a5', glow: 'rgba(220, 38, 38, 0.55)' },
      Z: { primary: '#b91c1c', border: '#f87171', glow: 'rgba(185, 28, 28, 0.5)' },
    },
  },
  aurora: {
    id: 'aurora',
    name: 'Aurora Borealis',
    description: 'Polar night playfield illuminated by northern emerald and glacier tones (Cosmetic Unlock)',
    boardBg: '#061217',
    gridLineColor: 'rgba(16, 185, 129, 0.11)',
    ghostColor: 'rgba(167, 243, 208, 0.24)',
    emptyCellBg: 'rgba(12, 32, 40, 0.5)',
    panelBg: '#0a1c24',
    accentColor: '#10b981',
    colors: {
      I: { primary: '#38bdf8', border: '#bae6fd', glow: 'rgba(56, 189, 248, 0.55)' },
      J: { primary: '#0284c7', border: '#7dd3fc', glow: 'rgba(2, 132, 199, 0.5)' },
      L: { primary: '#2dd4bf', border: '#99f6e4', glow: 'rgba(45, 212, 191, 0.55)' },
      O: { primary: '#34d399', border: '#a7f3d0', glow: 'rgba(52, 211, 153, 0.55)' },
      S: { primary: '#10b981', border: '#6ee7b7', glow: 'rgba(16, 185, 129, 0.55)' },
      T: { primary: '#818cf8', border: '#c7d2fe', glow: 'rgba(129, 140, 248, 0.55)' },
      Z: { primary: '#c084fc', border: '#e9d5ff', glow: 'rgba(192, 132, 252, 0.5)' },
    },
  },
  obsidian: {
    id: 'obsidian',
    name: 'Obsidian Gold',
    description: 'Championship matte onyx cabinet finished in metallic gold accents (Cosmetic Unlock)',
    boardBg: '#070709',
    gridLineColor: 'rgba(245, 158, 11, 0.1)',
    ghostColor: 'rgba(253, 230, 138, 0.22)',
    emptyCellBg: 'rgba(24, 24, 27, 0.55)',
    panelBg: '#101014',
    accentColor: '#f59e0b',
    colors: {
      I: { primary: '#f59e0b', border: '#fef08a', glow: 'rgba(245, 158, 11, 0.5)' },
      J: { primary: '#d97706', border: '#fcd34d', glow: 'rgba(217, 119, 6, 0.45)' },
      L: { primary: '#eab308', border: '#fef9c3', glow: 'rgba(234, 179, 8, 0.5)' },
      O: { primary: '#fbbf24', border: '#ffffff', glow: 'rgba(251, 191, 36, 0.55)' },
      S: { primary: '#a1a1aa', border: '#f4f4f5' },
      T: { primary: '#71717a', border: '#e4e4e7' },
      Z: { primary: '#ca8a04', border: '#fde047', glow: 'rgba(202, 138, 4, 0.45)' },
    },
  },
};

