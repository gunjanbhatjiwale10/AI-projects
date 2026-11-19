/**
 * Blocato® Arcade - Deterministic Multi-Device Conflict Resolution Policy (US-012)
 * Protects server-owned / monotonic progression fields (XP, earned badges, version)
 * and resolves concurrent profile/settings edits deterministically.
 */

import type { GameSettings } from '../types/tetris';

export interface CloudProfileSnapshot {
  displayName: string;
  avatar: string;
  title: string;
  badges: string[]; // badge IDs
  xp: number;
  version: number;
  updatedAtMs: number;
}

export interface ConflictMergeResult<T> {
  merged: T;
  conflictDetected: boolean;
  winner: 'local' | 'remote' | 'merged';
}

/**
 * Deterministic merge for Player Profile edits from two devices:
 * 1. `xp` is strictly monotonic (Math.max) — never loses earned XP or allows client downgrade.
 * 2. `badges` is a deduplicated set union (capped at 20 per schema) — never loses earned badges.
 * 3. `version` advances monotonically: Math.max(local.version, remote.version) + 1 when changes differ.
 * 4. Editable fields (`displayName`, `avatar`, `title`) resolve by higher `version`, then newer `updatedAtMs`
 *    (with remote winning exact ties for server consistency).
 */
export function resolveProfileConflict(
  local: CloudProfileSnapshot,
  remote: CloudProfileSnapshot
): ConflictMergeResult<CloudProfileSnapshot> {
  const mergedBadges = Array.from(new Set([...remote.badges, ...local.badges])).slice(0, 20);
  const mergedXp = Math.max(remote.xp || 0, local.xp || 0);

  const editableDiffers =
    local.displayName !== remote.displayName ||
    local.avatar !== remote.avatar ||
    local.title !== remote.title;

  let localWinsEditable = false;
  if (local.version > remote.version) {
    localWinsEditable = true;
  } else if (local.version === remote.version) {
    localWinsEditable = local.updatedAtMs > remote.updatedAtMs;
  }

  const chosen = localWinsEditable ? local : remote;
  const hasAnyDiff =
    editableDiffers ||
    mergedXp !== remote.xp ||
    mergedBadges.length !== remote.badges.length;

  const nextVersion = hasAnyDiff
    ? Math.max(local.version, remote.version) + 1
    : Math.max(local.version, remote.version);

  return {
    merged: {
      displayName: chosen.displayName.trim().slice(0, 30) || 'Arcade Player',
      avatar: chosen.avatar.slice(0, 2500) || 'preset:ninja',
      title: chosen.title.trim().slice(0, 40) || 'Arcade Novice',
      badges: mergedBadges,
      xp: mergedXp,
      version: nextVersion,
      updatedAtMs: Math.max(local.updatedAtMs, remote.updatedAtMs),
    },
    conflictDetected: editableDiffers && local.version <= remote.version,
    winner: editableDiffers ? (localWinsEditable ? 'local' : 'remote') : 'merged',
  };
}

/**
 * Deterministic merge for Player Settings:
 * Higher version wins; ties break by newer `updatedAtMs` (remote wins exact tie).
 */
export function resolveSettingsConflict(
  local: { data: GameSettings; version: number; updatedAtMs: number },
  remote: { data: GameSettings; version: number; updatedAtMs: number }
): ConflictMergeResult<{ data: GameSettings; version: number; updatedAtMs: number }> {
  const localWins =
    local.version > remote.version ||
    (local.version === remote.version && local.updatedAtMs > remote.updatedAtMs);

  const winnerData = localWins ? local.data : remote.data;
  const nextVersion = Math.max(local.version, remote.version) + (localWins ? 1 : 0);

  return {
    merged: {
      data: { ...remote.data, ...winnerData },
      version: nextVersion,
      updatedAtMs: Math.max(local.updatedAtMs, remote.updatedAtMs),
    },
    conflictDetected: local.version <= remote.version && JSON.stringify(local.data) !== JSON.stringify(remote.data),
    winner: localWins ? 'local' : 'remote',
  };
}
