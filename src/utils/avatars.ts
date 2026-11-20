/**
 * Blocato® Arcade - Pixel Art Avatar System
 * Hand-crafted 10x10 retro presets, grid serialization, and User Profile storage.
 */

import { UserProfile } from '../types/tetris';
import { idbSetKv } from '../storage/indexedDb';

export interface PresetAvatarDef {
  id: string;
  name: string;
  category: string;
  grid: string[][]; // 10 rows x 10 cols of hex color strings or ''
}

const T = ''; // Transparent
const K = '#0f172a'; // Dark slate / outline
const W = '#f8fafc'; // White
const C = '#38bdf8'; // Cyan
const G = '#22c55e'; // Green
const Y = '#eab308'; // Yellow
const P = '#a855f7'; // Purple
const R = '#f43f5e'; // Rose / Red
const O = '#f97316'; // Orange
const S = '#94a3b8'; // Silver / Gray
const D = '#475569'; // Dark silver

export const PRESET_AVATARS: Record<string, PresetAvatarDef> = {
  ninja: {
    id: 'preset:ninja',
    name: 'Shadow Ninja',
    category: 'Fighter',
    grid: [
      [T, T, K, K, K, K, K, K, T, T],
      [T, K, K, K, K, K, K, K, K, T],
      [K, K, R, R, R, R, R, R, K, K], // Red headband
      [K, K, K, K, K, K, K, K, K, K],
      [K, K, C, W, K, K, W, C, K, K], // Glowing cyan eyes
      [K, K, K, K, K, K, K, K, K, K],
      [T, K, K, D, D, D, D, K, K, T], // Mask fold
      [T, T, K, K, K, K, K, K, T, T],
      [T, K, D, K, K, K, K, D, K, T],
      [K, K, D, D, D, D, D, D, K, K],
    ],
  },
  robot: {
    id: 'preset:robot',
    name: 'Cyber Bot 8000',
    category: 'Mecha',
    grid: [
      [T, T, T, T, Y, Y, T, T, T, T], // Antenna tip
      [T, T, T, T, S, S, T, T, T, T], // Antenna stem
      [T, K, S, S, S, S, S, S, K, T], // Head top
      [K, S, K, K, K, K, K, K, S, K],
      [K, S, K, G, K, K, G, K, S, K], // Glowing green CRT eyes
      [K, S, K, K, K, K, K, K, S, K],
      [K, S, S, C, C, C, C, S, S, K], // Cyan mouth grille
      [T, K, S, S, S, S, S, S, K, T],
      [T, T, K, S, S, S, S, K, T, T], // Neck
      [T, K, D, D, D, D, D, D, K, T], // Shoulders
    ],
  },
  cat: {
    id: 'preset:cat',
    name: 'Neon Neko',
    category: 'Animal',
    grid: [
      [T, P, P, T, T, T, T, P, P, T], // Pointy ears
      [T, P, R, P, T, T, P, R, P, T], // Inner pink ear
      [K, P, P, P, P, P, P, P, P, K],
      [K, P, Y, K, P, P, K, Y, P, K], // Big yellow eyes
      [K, W, Y, K, P, P, K, Y, W, K],
      [K, P, P, P, R, R, P, P, P, K], // Cute pink nose
      [W, K, P, W, K, K, W, P, K, W], // Whiskers & mouth
      [T, K, P, P, P, P, P, P, K, T],
      [T, T, K, C, C, C, C, K, T, T], // Cyan collar
      [T, T, T, K, Y, Y, K, T, T, T], // Gold bell
    ],
  },
  wizard: {
    id: 'preset:wizard',
    name: 'Chrono Mage',
    category: 'Magic',
    grid: [
      [T, T, T, T, P, P, T, T, T, T], // Hat tip
      [T, T, T, P, P, P, P, T, T, T],
      [T, T, P, Y, P, P, Y, P, T, T], // Stars on hat
      [T, P, P, P, P, P, P, P, P, T],
      [P, P, P, P, P, P, P, P, P, P], // Hat brim
      [T, K, W, C, K, K, C, W, K, T], // Glowing cyan eyes
      [T, K, W, W, W, W, W, W, K, T], // White beard
      [T, K, W, W, W, W, W, W, K, T],
      [T, T, K, W, W, W, W, K, T, T],
      [T, T, T, K, W, W, K, T, T, T],
    ],
  },
  alien: {
    id: 'preset:alien',
    name: 'Space Invader',
    category: 'Arcade',
    grid: [
      [T, T, G, T, T, T, T, G, T, T], // Antennae
      [T, T, T, G, T, T, G, T, T, T],
      [T, T, G, G, G, G, G, G, T, T], // Head top
      [T, G, G, G, G, G, G, G, G, T],
      [G, G, K, K, G, G, K, K, G, G], // Dark eye sockets
      [G, G, K, R, G, G, R, K, G, G], // Red pupils
      [G, G, G, G, G, G, G, G, G, G],
      [T, G, K, G, G, G, G, K, G, T],
      [G, T, G, K, K, K, K, G, T, G], // Claws/arms
      [T, T, T, G, T, T, G, T, T, T], // Feet
    ],
  },
  champion: {
    id: 'preset:champion',
    name: 'Arcade King',
    category: 'Royalty',
    grid: [
      [T, Y, T, Y, T, Y, T, Y, T, T], // Crown tips
      [T, Y, Y, Y, Y, Y, Y, Y, T, T], // Crown body
      [T, Y, R, Y, C, Y, R, Y, T, T], // Crown gems (ruby, diamond)
      [K, K, K, K, K, K, K, K, K, K], // Hair
      [K, O, W, K, O, O, K, W, O, K], // Face & eyes
      [K, O, O, O, O, O, O, O, O, K],
      [K, O, O, R, R, R, O, O, O, K], // Confident smile
      [T, K, O, O, O, O, O, O, K, T],
      [T, R, R, Y, Y, Y, Y, R, R, T], // Red cape & gold chain
      [R, R, R, Y, Y, Y, Y, R, R, R],
    ],
  },
  skull: {
    id: 'preset:skull',
    name: 'Retro Reaper',
    category: 'Undead',
    grid: [
      [T, T, W, W, W, W, W, W, T, T],
      [T, W, W, W, W, W, W, W, W, T],
      [W, W, W, W, W, W, W, W, W, W],
      [W, W, K, K, W, W, K, K, W, W], // Giant eye sockets
      [W, W, K, C, W, W, C, K, W, W], // Teal glint
      [T, W, W, W, K, K, W, W, W, T], // Nose cavity
      [T, T, W, W, W, W, W, W, T, T],
      [T, T, W, K, W, K, W, K, T, T], // Teeth
      [T, T, W, K, W, K, W, K, T, T],
      [T, T, T, W, W, W, W, T, T, T],
    ],
  },
  cyborg: {
    id: 'preset:cyborg',
    name: 'Vortex Cyborg',
    category: 'Sci-Fi',
    grid: [
      [T, K, K, K, S, S, S, S, K, T],
      [K, K, K, K, S, S, S, S, S, K],
      [K, D, K, K, S, S, S, S, S, K],
      [K, O, W, K, S, R, R, S, S, K], // Human eye left, Laser red optic right
      [K, O, O, K, S, R, R, S, S, K],
      [K, O, O, O, S, S, S, S, S, K],
      [T, K, O, R, S, C, C, S, K, T], // Half cyber-jaw
      [T, T, K, K, S, S, S, K, T, T],
      [T, K, D, D, S, S, S, S, K, T],
      [K, D, D, D, S, S, S, S, S, K],
    ],
  },
};

const PROFILE_STORAGE_KEY = 'blocato_user_profile_v1';

export const DEFAULT_USER_PROFILE: UserProfile = {
  name: 'Arcade Player',
  avatar: 'preset:ninja',
  title: 'Arcade Novice',
  countryCode: 'IN',
  countryName: 'India',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  badges: [],
  xp: 0,
  version: 1,
};

/**
 * Get the stored user profile or default
 */
export function getUserProfile(): UserProfile {
  if (typeof window === 'undefined') return DEFAULT_USER_PROFILE;
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) {
      // Check legacy player name key if exists
      const legacyName = localStorage.getItem('tetris_arcade_saved_player_name');
      const initial: UserProfile = {
        ...DEFAULT_USER_PROFILE,
        name: legacyName || 'Arcade Player',
      };
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(initial));
      void idbSetKv('profile', initial);
      return initial;
    }
    const parsed = JSON.parse(raw);
    const countryCode =
      typeof parsed.countryCode === 'string' && /^[A-Z]{2}$/.test(parsed.countryCode.trim().toUpperCase())
        ? parsed.countryCode.trim().toUpperCase()
        : 'IN';
    const countryName =
      typeof parsed.countryName === 'string' && parsed.countryName.trim().length > 0
        ? parsed.countryName.trim().slice(0, 60)
        : 'India';

    return {
      name: parsed.name || 'Arcade Player',
      avatar: parsed.avatar || 'preset:ninja',
      title: parsed.title || 'Arcade Novice',
      countryCode,
      countryName,
      createdAt: parsed.createdAt || new Date().toISOString(),
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      badges: Array.isArray(parsed.badges) ? parsed.badges : [],
      xp: typeof parsed.xp === 'number' ? parsed.xp : 0,
      version: typeof parsed.version === 'number' ? parsed.version : 1,
    };
  } catch {
    return DEFAULT_USER_PROFILE;
  }
}

/**
 * Save / update the user profile
 */
export function saveUserProfile(updates: Partial<UserProfile>): UserProfile {
  const current = getUserProfile();
  const nextCountryCode =
    typeof updates.countryCode === 'string' && /^[A-Z]{2}$/.test(updates.countryCode.trim().toUpperCase())
      ? updates.countryCode.trim().toUpperCase()
      : current.countryCode || 'IN';
  const nextCountryName =
    typeof updates.countryName === 'string' && updates.countryName.trim().length > 0
      ? updates.countryName.trim().slice(0, 60)
      : current.countryName || 'India';

  const next: UserProfile = {
    ...current,
    ...updates,
    name: updates.name?.trim() ? updates.name.trim().slice(0, 30) : current.name,
    title: updates.title?.trim() ? updates.title.trim().slice(0, 40) : current.title,
    countryCode: nextCountryCode,
    countryName: nextCountryName,
    badges: updates.badges ?? current.badges ?? [],
    xp: typeof updates.xp === 'number' ? Math.max(0, updates.xp) : current.xp ?? 0,
    version:
      typeof updates.version === 'number'
        ? updates.version
        : (current.version || 1) + 1,
    updatedAt: updates.updatedAt || new Date().toISOString(),
  };

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(next));
      // keep legacy key in sync for backwards compatibility
      localStorage.setItem('tetris_arcade_saved_player_name', next.name);
      void idbSetKv('profile', next);
    } catch (e) {
      console.warn('Failed to save profile to localStorage:', e);
    }
  }

  return next;
}

/**
 * Create an empty 10x10 grid of transparent pixels
 */
export function createEmptyAvatarGrid(): string[][] {
  return Array.from({ length: 10 }, () => Array(10).fill(''));
}

/**
 * Encode a 10x10 grid matrix to a compact string for storage
 */
export function encodeAvatarGrid(grid: string[][]): string {
  try {
    return 'grid:' + JSON.stringify(grid);
  } catch {
    return 'preset:ninja';
  }
}

/**
 * Decode a serialized grid string or fallback to null
 */
export function decodeAvatarGrid(str: string): string[][] | null {
  if (!str || !str.startsWith('grid:')) return null;
  try {
    const json = str.slice(5);
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed) && parsed.length === 10 && Array.isArray(parsed[0])) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolve any avatar string (preset ID or grid string) into a ready-to-render 10x10 matrix
 */
export function resolveAvatarGrid(avatarString?: string): string[][] {
  if (!avatarString) {
    return PRESET_AVATARS.ninja.grid;
  }

  if (avatarString.startsWith('grid:')) {
    const decoded = decodeAvatarGrid(avatarString);
    if (decoded) return decoded;
  }

  // Check preset IDs
  const cleanId = avatarString.startsWith('preset:')
    ? avatarString.slice(7)
    : avatarString;

  if (PRESET_AVATARS[cleanId]) {
    return PRESET_AVATARS[cleanId].grid;
  }

  // Fallback
  return PRESET_AVATARS.ninja.grid;
}

/**
 * Palette colors for custom pixel art editor
 */
export const RETRO_PALETTE: { name: string; hex: string }[] = [
  { name: 'Transparent', hex: '' },
  { name: 'Slate Dark', hex: '#0f172a' },
  { name: 'Charcoal', hex: '#334155' },
  { name: 'Silver', hex: '#94a3b8' },
  { name: 'Pure White', hex: '#f8fafc' },
  { name: 'Neon Cyan', hex: '#38bdf8' },
  { name: 'Electric Blue', hex: '#2563eb' },
  { name: 'Laser Purple', hex: '#a855f7' },
  { name: 'Arcade Pink', hex: '#f43f5e' },
  { name: 'Neon Green', hex: '#22c55e' },
  { name: 'Retro Gold', hex: '#eab308' },
  { name: 'Fire Orange', hex: '#f97316' },
  { name: 'Warm Amber', hex: '#d97706' },
  { name: 'Deep Crimson', hex: '#991b1b' },
];
