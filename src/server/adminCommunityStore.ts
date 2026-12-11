/**
 * Blocato® Arcade — Durable Celebrations, Player Feedback & Admin Global Overview Store
 *
 * File-backed + Netlify Blobs synchronized storage for:
 * 1. Admin-published competitive Celebration Push broadcasts.
 * 2. Player-submitted feedback entries for Admin review and resolution.
 * 3. Privacy-safe global user & gameplay aggregations across durable server stores.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GameMode } from '../types/tetris.ts';
import {
  getNetlifyStateDir,
  isNetlifyServerlessRuntime,
  resolveDurableStorePath,
} from './durableStorageConfig.ts';
import os from 'node:os';

export type CelebrationStyle = 'gold' | 'cyan' | 'emerald';

export interface CelebrationBroadcast {
  id: string;
  title: string;
  message: string;
  highlightPlayerName?: string;
  highlightScore?: number;
  mode?: GameMode;
  style: CelebrationStyle;
  active: boolean;
  createdAtMs: number;
  expiresAtMs: number;
  createdBy: string;
}

export interface CreateCelebrationInput {
  title: string;
  message: string;
  highlightPlayerName?: string;
  highlightScore?: number;
  mode?: GameMode;
  style?: CelebrationStyle;
  durationHours?: number;
  createdBy: string;
  nowMs?: number;
}

export type FeedbackCategory = 'gameplay' | 'bug' | 'idea' | 'rewards' | 'other';
export type FeedbackStatus = 'new' | 'reviewed' | 'resolved';

export interface PlayerFeedbackEntry {
  id: string;
  userId: string | null;
  playerName: string;
  rating: number;
  category: FeedbackCategory;
  message: string;
  mode?: GameMode;
  lastScore?: number;
  status: FeedbackStatus;
  adminNote?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SubmitFeedbackInput {
  userId: string | null;
  playerName?: string;
  rating: number;
  category: FeedbackCategory;
  message: string;
  mode?: GameMode;
  lastScore?: number;
  nowMs?: number;
}

export interface AdminPlayerSummary {
  userKey: string;
  displayName: string;
  bestScore: number;
  bestMode: GameMode | null;
  verifiedGames: number;
  sessionsStarted: number;
  coinBalance: number;
  lastActiveMs: number;
}

export interface AdminGlobalOverview {
  generatedAtIso: string;
  totalUniqueUsers: number;
  activeUsers24h: number;
  activeUsers7d: number;
  totalSessionsStarted: number;
  totalVerifiedScores: number;
  totalGoldCoinsInCirculation: number;
  activeCelebrationsCount: number;
  totalFeedbackCount: number;
  unreadFeedbackCount: number;
  modeBreakdown: {
    marathon: number;
    sprint: number;
    ultra: number;
  };
  recentPlayers: AdminPlayerSummary[];
}

interface PersistedCelebrationsState {
  version: 1;
  broadcasts: CelebrationBroadcast[];
}

interface PersistedFeedbackState {
  version: 1;
  entries: PlayerFeedbackEntry[];
}

const VALID_MODES = new Set<GameMode>(['marathon', 'sprint', 'ultra', 'zen']);
const VALID_STYLES = new Set<CelebrationStyle>(['gold', 'cyan', 'emerald']);
const VALID_CATEGORIES = new Set<FeedbackCategory>(['gameplay', 'bug', 'idea', 'rewards', 'other']);
const VALID_STATUSES = new Set<FeedbackStatus>(['new', 'reviewed', 'resolved']);
const MAX_STORED_BROADCASTS = 50;
const MAX_STORED_FEEDBACK = 500;

function sanitizePlainText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

function acquireFileLock(lockPath: string, timeoutMs = 2000): void {
  const dir = path.dirname(lockPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeSync(fd, `${process.pid}:${Date.now()}`);
      fs.closeSync(fd);
      return;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > 5000) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() > deadline) {
        throw new Error(`Timed out acquiring lock for ${path.basename(lockPath)}`);
      }
      if (typeof SharedArrayBuffer !== 'undefined') {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      }
    }
  }
}

function releaseFileLock(lockPath: string): void {
  try {
    fs.unlinkSync(lockPath);
  } catch {
    // ignore
  }
}

function atomicWriteJson(filePath: string, payload: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

export class FileBackedCelebrationsStore {
  public readonly filePath: string;
  private readonly lockPath: string;

  constructor(options?: { filePath?: string }) {
    this.filePath = resolveDurableStorePath({
      envVar: 'CELEBRATIONS_STORE_PATH',
      defaultFileName: 'blocato-arcade-celebrations-store.json',
      explicitPath: options?.filePath,
    });
    this.lockPath = `${this.filePath}.lock`;
  }

  private readStateUnsafe(): PersistedCelebrationsState {
    if (!fs.existsSync(this.filePath)) {
      return { version: 1, broadcasts: [] };
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.trim()) return { version: 1, broadcasts: [] };
      const parsed = JSON.parse(raw) as PersistedCelebrationsState;
      return {
        version: 1,
        broadcasts: Array.isArray(parsed.broadcasts) ? parsed.broadcasts : [],
      };
    } catch {
      return { version: 1, broadcasts: [] };
    }
  }

  private withTransaction<T>(
    fn: (state: PersistedCelebrationsState) => { result: T; dirty: boolean }
  ): T {
    acquireFileLock(this.lockPath);
    try {
      const state = this.readStateUnsafe();
      const { result, dirty } = fn(state);
      if (dirty) {
        atomicWriteJson(this.filePath, state);
      }
      return result;
    } finally {
      releaseFileLock(this.lockPath);
    }
  }

  listActive(nowMs: number = Date.now()): CelebrationBroadcast[] {
    return this.withTransaction((state) => ({
      result: state.broadcasts
        .filter((b) => b.active && b.expiresAtMs > nowMs)
        .sort((a, b) => b.createdAtMs - a.createdAtMs),
      dirty: false,
    }));
  }

  listAll(): CelebrationBroadcast[] {
    return this.withTransaction((state) => ({
      result: [...state.broadcasts].sort((a, b) => b.createdAtMs - a.createdAtMs),
      dirty: false,
    }));
  }

  createBroadcast(input: CreateCelebrationInput): CelebrationBroadcast {
    const title = sanitizePlainText(input.title, 80);
    const message = sanitizePlainText(input.message, 240);
    if (title.length < 2) {
      throw new Error('Celebration title must be between 2 and 80 characters.');
    }
    if (message.length < 2) {
      throw new Error('Celebration message must be between 2 and 240 characters.');
    }

    const highlightPlayerName = sanitizePlainText(input.highlightPlayerName, 30) || undefined;
    const highlightScore =
      typeof input.highlightScore === 'number' &&
      Number.isFinite(input.highlightScore) &&
      input.highlightScore >= 0
        ? Math.min(50_000_000, Math.round(input.highlightScore))
        : undefined;
    const mode = input.mode && VALID_MODES.has(input.mode) ? input.mode : undefined;
    const style: CelebrationStyle =
      input.style && VALID_STYLES.has(input.style) ? input.style : 'gold';
    const durationHours =
      typeof input.durationHours === 'number' && Number.isFinite(input.durationHours)
        ? Math.max(1, Math.min(168, Math.round(input.durationHours)))
        : 24;
    const nowMs = input.nowMs ?? Date.now();

    const broadcast: CelebrationBroadcast = {
      id: `cel_${nowMs.toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      title,
      message,
      highlightPlayerName,
      highlightScore,
      mode,
      style,
      active: true,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + durationHours * 60 * 60 * 1000,
      createdBy: sanitizePlainText(input.createdBy, 60) || 'Admin',
    };

    return this.withTransaction((state) => {
      state.broadcasts = [broadcast, ...state.broadcasts].slice(0, MAX_STORED_BROADCASTS);
      return { result: broadcast, dirty: true };
    });
  }

  deactivateOrDeleteBroadcast(id: string, removeCompletely = false): boolean {
    const cleanId = sanitizePlainText(id, 64);
    if (!cleanId) return false;
    return this.withTransaction((state) => {
      const idx = state.broadcasts.findIndex((b) => b.id === cleanId);
      if (idx === -1) return { result: false, dirty: false };
      if (removeCompletely) {
        state.broadcasts.splice(idx, 1);
      } else {
        state.broadcasts[idx] = {
          ...state.broadcasts[idx],
          active: false,
          expiresAtMs: Math.min(state.broadcasts[idx].expiresAtMs, Date.now()),
        };
      }
      return { result: true, dirty: true };
    });
  }
}

export class FileBackedFeedbackStore {
  public readonly filePath: string;
  private readonly lockPath: string;

  constructor(options?: { filePath?: string }) {
    this.filePath = resolveDurableStorePath({
      envVar: 'FEEDBACK_STORE_PATH',
      defaultFileName: 'blocato-arcade-feedback-store.json',
      explicitPath: options?.filePath,
    });
    this.lockPath = `${this.filePath}.lock`;
  }

  private readStateUnsafe(): PersistedFeedbackState {
    if (!fs.existsSync(this.filePath)) {
      return { version: 1, entries: [] };
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.trim()) return { version: 1, entries: [] };
      const parsed = JSON.parse(raw) as PersistedFeedbackState;
      return {
        version: 1,
        entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      };
    } catch {
      return { version: 1, entries: [] };
    }
  }

  private withTransaction<T>(
    fn: (state: PersistedFeedbackState) => { result: T; dirty: boolean }
  ): T {
    acquireFileLock(this.lockPath);
    try {
      const state = this.readStateUnsafe();
      const { result, dirty } = fn(state);
      if (dirty) {
        atomicWriteJson(this.filePath, state);
      }
      return result;
    } finally {
      releaseFileLock(this.lockPath);
    }
  }

  submitFeedback(input: SubmitFeedbackInput): PlayerFeedbackEntry {
    const rating = Math.round(Number(input.rating));
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new Error('Rating must be between 1 and 5 stars.');
    }
    const category: FeedbackCategory = VALID_CATEGORIES.has(input.category)
      ? input.category
      : 'other';
    const message = sanitizePlainText(input.message, 600);
    if (message.length < 3) {
      throw new Error('Please share at least 3 characters of feedback.');
    }
    const playerName = sanitizePlainText(input.playerName, 30) || 'Arcade Player';
    const mode = input.mode && VALID_MODES.has(input.mode) ? input.mode : undefined;
    const lastScore =
      typeof input.lastScore === 'number' &&
      Number.isFinite(input.lastScore) &&
      input.lastScore >= 0
        ? Math.min(50_000_000, Math.round(input.lastScore))
        : undefined;
    const nowMs = input.nowMs ?? Date.now();

    const entry: PlayerFeedbackEntry = {
      id: `fb_${nowMs.toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      userId: input.userId ? sanitizePlainText(input.userId, 128) : null,
      playerName,
      rating,
      category,
      message,
      mode,
      lastScore,
      status: 'new',
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    return this.withTransaction((state) => {
      state.entries = [entry, ...state.entries].slice(0, MAX_STORED_FEEDBACK);
      return { result: entry, dirty: true };
    });
  }

  listFeedback(): {
    entries: PlayerFeedbackEntry[];
    counts: { total: number; new: number; reviewed: number; resolved: number };
  } {
    return this.withTransaction((state) => {
      const entries = [...state.entries].sort((a, b) => b.createdAtMs - a.createdAtMs);
      let newCount = 0;
      let reviewedCount = 0;
      let resolvedCount = 0;
      for (const e of entries) {
        if (e.status === 'resolved') resolvedCount++;
        else if (e.status === 'reviewed') reviewedCount++;
        else newCount++;
      }
      return {
        result: {
          entries,
          counts: {
            total: entries.length,
            new: newCount,
            reviewed: reviewedCount,
            resolved: resolvedCount,
          },
        },
        dirty: false,
      };
    });
  }

  updateFeedbackStatus(
    id: string,
    update: { status?: FeedbackStatus; adminNote?: string }
  ): PlayerFeedbackEntry | null {
    const cleanId = sanitizePlainText(id, 64);
    if (!cleanId) return null;
    return this.withTransaction((state) => {
      const idx = state.entries.findIndex((e) => e.id === cleanId);
      if (idx === -1) return { result: null, dirty: false };
      const current = state.entries[idx];
      const nextStatus: FeedbackStatus =
        update.status && VALID_STATUSES.has(update.status) ? update.status : current.status;
      const nextNote =
        update.adminNote !== undefined
          ? sanitizePlainText(update.adminNote, 300) || undefined
          : current.adminNote;
      const updated: PlayerFeedbackEntry = {
        ...current,
        status: nextStatus,
        adminNote: nextNote,
        updatedAtMs: Date.now(),
      };
      state.entries[idx] = updated;
      return { result: updated, dirty: true };
    });
  }
}

function safeReadJsonFile(filePath: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function resolveBaseStateDir(customDir?: string): string {
  if (customDir) return path.resolve(customDir);
  const sharedDataDir = (process.env.BLOCATO_DATA_DIR || process.env.DATA_DIR || '').trim();
  if (sharedDataDir) return path.resolve(sharedDataDir);
  if (isNetlifyServerlessRuntime()) return getNetlifyStateDir();
  return os.tmpdir();
}

function maskUserIdForAdminTable(uid: string): string {
  if (uid.length <= 10) return uid;
  return `${uid.slice(0, 6)}…${uid.slice(-4)}`;
}

/**
 * Aggregates live privacy-safe global player statistics across all durable server stores.
 * Never returns email addresses, tokens, or secrets.
 */
export function buildAdminGlobalOverview(options?: {
  stateDir?: string;
  celebrationsStore?: FileBackedCelebrationsStore;
  feedbackStore?: FileBackedFeedbackStore;
  nowMs?: number;
}): AdminGlobalOverview {
  const nowMs = options?.nowMs ?? Date.now();
  const baseDir = resolveBaseStateDir(options?.stateDir);
  const dayAgoMs = nowMs - 24 * 60 * 60 * 1000;
  const weekAgoMs = nowMs - 7 * 24 * 60 * 60 * 1000;

  const sessionJson = safeReadJsonFile(
    process.env.SESSION_STORE_PATH?.trim() ||
      path.join(baseDir, 'blocato-arcade-session-store.json')
  );
  const walletJson = safeReadJsonFile(
    process.env.COIN_WALLET_STORE_PATH?.trim() ||
      path.join(baseDir, 'blocato-arcade-coin-wallet-store.json')
  );
  const leaderboardJson = safeReadJsonFile(
    process.env.LEADERBOARD_STORE_PATH?.trim() ||
      path.join(baseDir, 'blocato-arcade-official-leaderboard.json')
  );
  const liveOpsJson = safeReadJsonFile(
    process.env.LIVEOPS_STORE_PATH?.trim() ||
      path.join(baseDir, 'blocato-arcade-liveops-store.json')
  );

  const playerMap = new Map<
    string,
    {
      displayName: string;
      bestScore: number;
      bestMode: GameMode | null;
      verifiedGames: number;
      sessionsStarted: number;
      coinBalance: number;
      lastActiveMs: number;
    }
  >();

  const ensurePlayer = (uid: string) => {
    let record = playerMap.get(uid);
    if (!record) {
      record = {
        displayName: `Player ${uid.slice(0, 5)}`,
        bestScore: 0,
        bestMode: null,
        verifiedGames: 0,
        sessionsStarted: 0,
        coinBalance: 0,
        lastActiveMs: 0,
      };
      playerMap.set(uid, record);
    }
    return record;
  };

  let totalSessionsStarted = 0;
  const sessionsObj =
    sessionJson && typeof sessionJson.sessions === 'object' && sessionJson.sessions
      ? (sessionJson.sessions as Record<string, Record<string, unknown>>)
      : {};
  for (const s of Object.values(sessionsObj)) {
    totalSessionsStarted++;
    const uid = typeof s.userId === 'string' ? s.userId : '';
    if (!uid) continue;
    const p = ensurePlayer(uid);
    p.sessionsStarted++;
    const ts =
      typeof s.verifiedAtMs === 'number'
        ? s.verifiedAtMs
        : typeof s.issuedAtMs === 'number'
        ? s.issuedAtMs
        : 0;
    if (ts > p.lastActiveMs) p.lastActiveMs = ts;
  }

  let totalGoldCoinsInCirculation = 0;
  const walletsObj =
    walletJson && typeof walletJson.users === 'object' && walletJson.users
      ? (walletJson.users as Record<string, Record<string, unknown>>)
      : {};
  for (const [uid, w] of Object.entries(walletsObj)) {
    const p = ensurePlayer(uid);
    const bal = typeof w.balance === 'number' && Number.isFinite(w.balance) ? Math.max(0, Math.round(w.balance)) : 0;
    p.coinBalance = bal;
    totalGoldCoinsInCirculation += bal;
    const updatedAt = typeof w.updatedAtMs === 'number' ? w.updatedAtMs : 0;
    if (updatedAt > p.lastActiveMs) p.lastActiveMs = updatedAt;
  }

  let totalVerifiedScores = 0;
  const modeBreakdown = { marathon: 0, sprint: 0, ultra: 0 };
  const scoresObj =
    leaderboardJson &&
    typeof leaderboardJson.scoresBySessionId === 'object' &&
    leaderboardJson.scoresBySessionId
      ? (leaderboardJson.scoresBySessionId as Record<string, Record<string, unknown>>)
      : {};
  for (const rec of Object.values(scoresObj)) {
    totalVerifiedScores++;
    const mode = typeof rec.mode === 'string' ? rec.mode : '';
    if (mode === 'marathon' || mode === 'sprint' || mode === 'ultra') {
      modeBreakdown[mode]++;
    }
    const uid = typeof rec.userId === 'string' ? rec.userId : '';
    if (!uid) continue;
    const p = ensurePlayer(uid);
    p.verifiedGames++;
    if (typeof rec.playerName === 'string' && rec.playerName.trim()) {
      p.displayName = rec.playerName.trim().slice(0, 30);
    }
    const sc = typeof rec.verifiedScore === 'number' ? rec.verifiedScore : 0;
    if (sc >= p.bestScore) {
      p.bestScore = sc;
      if (mode === 'marathon' || mode === 'sprint' || mode === 'ultra' || mode === 'zen') {
        p.bestMode = mode;
      }
    }
    const createdAt = typeof rec.createdAtMs === 'number' ? rec.createdAtMs : 0;
    if (createdAt > p.lastActiveMs) p.lastActiveMs = createdAt;
  }

  const liveOpsUsersObj =
    liveOpsJson && typeof liveOpsJson.users === 'object' && liveOpsJson.users
      ? (liveOpsJson.users as Record<string, Record<string, unknown>>)
      : {};
  for (const [uid, rec] of Object.entries(liveOpsUsersObj)) {
    const p = ensurePlayer(uid);
    const updatedAt = typeof rec.updatedAtMs === 'number' ? rec.updatedAtMs : 0;
    if (updatedAt > p.lastActiveMs) p.lastActiveMs = updatedAt;
  }

  let activeUsers24h = 0;
  let activeUsers7d = 0;
  const recentPlayers: AdminPlayerSummary[] = [];
  for (const [uid, p] of playerMap.entries()) {
    if (p.lastActiveMs >= dayAgoMs) activeUsers24h++;
    if (p.lastActiveMs >= weekAgoMs) activeUsers7d++;
    recentPlayers.push({
      userKey: maskUserIdForAdminTable(uid),
      displayName: p.displayName,
      bestScore: p.bestScore,
      bestMode: p.bestMode,
      verifiedGames: p.verifiedGames,
      sessionsStarted: p.sessionsStarted,
      coinBalance: p.coinBalance,
      lastActiveMs: p.lastActiveMs,
    });
  }
  recentPlayers.sort((a, b) => b.lastActiveMs - a.lastActiveMs || b.bestScore - a.bestScore);

  const activeCelebrationsCount = options?.celebrationsStore
    ? options.celebrationsStore.listActive(nowMs).length
    : 0;
  const feedbackStats = options?.feedbackStore
    ? options.feedbackStore.listFeedback().counts
    : { total: 0, new: 0, reviewed: 0, resolved: 0 };

  return {
    generatedAtIso: new Date(nowMs).toISOString(),
    totalUniqueUsers: playerMap.size,
    activeUsers24h,
    activeUsers7d,
    totalSessionsStarted,
    totalVerifiedScores,
    totalGoldCoinsInCirculation,
    activeCelebrationsCount,
    totalFeedbackCount: feedbackStats.total,
    unreadFeedbackCount: feedbackStats.new,
    modeBreakdown,
    recentPlayers: recentPlayers.slice(0, 100),
  };
}
