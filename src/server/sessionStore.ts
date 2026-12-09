/**
 * Blocato® Arcade - Durable Shared Session & Idempotency Store (BR-005, SEC-A06, SEC-A07, SEC-A08)
 *
 * Provides a storage-agnostic DurableSessionStore contract with:
 * - FileBackedDurableSessionStore: crash-safe, lockfile-synchronized, atomic temp-file-rename
 *   persistence suitable for restart survival and multi-process / shared-volume deployments.
 * - MemorySessionStore: lightweight in-memory store for isolated unit tests.
 *
 * Retention & cleanup policy:
 * - Expired or consumed sessions older than SESSION_RETENTION_GRACE_MS are pruned deterministically.
 * - Idempotency receipts are retained for IDEMPOTENCY_TTL_MS (24h) and capped at maxIdempotencyEntries.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { CompetitiveSession, VerificationResult } from './antiCheat.ts';
import type { GameMode } from '../types/tetris.ts';
import { resolveDurableStorePath } from './durableStorageConfig.ts';

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const CONSUMED_SESSION_RETENTION_MS = 60 * 60 * 1000; // Keep consumed marker 1h for replay rejection
export const DEFAULT_MAX_SESSIONS = 4000;
export const DEFAULT_MAX_IDEMPOTENCY = 4000;

export interface StoredIdempotencyRecord {
  result: VerificationResult;
  createdAtMs: number;
  expiresAtMs: number;
}

export type AtomicConsumeOutcome =
  | { ok: true; session: CompetitiveSession }
  | {
      ok: false;
      reason:
        | 'SESSION_NOT_FOUND'
        | 'SESSION_OWNER_MISMATCH'
        | 'INVALID_SESSION_NONCE'
        | 'SESSION_ALREADY_CONSUMED'
        | 'SESSION_EXPIRED'
        | 'SESSION_MODE_MISMATCH';
    };

export type AtomicReviveOutcome =
  | { ok: true; session: CompetitiveSession; duplicate: boolean }
  | {
      ok: false;
      reason:
        | 'SESSION_NOT_FOUND'
        | 'SESSION_OWNER_MISMATCH'
        | 'INVALID_SESSION_NONCE'
        | 'SESSION_ALREADY_CONSUMED'
        | 'SESSION_EXPIRED'
        | 'REVIVE_NOT_ELIGIBLE_MODE'
        | 'REVIVE_ALREADY_USED';
    };

export interface DurableSessionStore {
  saveSession(session: CompetitiveSession, nowMs: number): void;
  getSession(sessionId: string): CompetitiveSession | undefined;
  recordSessionReviveAtomically(params: {
    sessionId: string;
    userId: string;
    nonce?: string;
    transactionId: string;
    placementSeq: number;
    nowMs: number;
  }): AtomicReviveOutcome;
  consumeSessionAtomically(params: {
    sessionId: string;
    userId: string;
    nonce?: string;
    mode: GameMode;
    nowMs: number;
  }): AtomicConsumeOutcome;
  getIdempotencyReceipt(compositeKey: string, nowMs: number): VerificationResult | undefined;
  saveIdempotencyReceipt(compositeKey: string, result: VerificationResult, nowMs: number): void;
  pruneExpired(nowMs: number): { removedSessions: number; removedReceipts: number };
}

interface PersistedState {
  version: 1;
  sessions: Record<string, CompetitiveSession & { consumedAtMs?: number }>;
  idempotency: Record<string, StoredIdempotencyRecord>;
}

function emptyState(): PersistedState {
  return { version: 1, sessions: {}, idempotency: {} };
}

function pruneStateInPlace(
  state: PersistedState,
  nowMs: number,
  maxSessions: number,
  maxIdempotency: number
): { removedSessions: number; removedReceipts: number } {
  let removedSessions = 0;
  let removedReceipts = 0;

  for (const [id, sess] of Object.entries(state.sessions)) {
    const expiredPastGrace = nowMs > sess.expiresAtMs + CONSUMED_SESSION_RETENTION_MS;
    const consumedPastGrace =
      sess.consumed &&
      typeof sess.consumedAtMs === 'number' &&
      nowMs > sess.consumedAtMs + CONSUMED_SESSION_RETENTION_MS;
    if (expiredPastGrace || consumedPastGrace) {
      delete state.sessions[id];
      removedSessions++;
    }
  }

  for (const [key, rec] of Object.entries(state.idempotency)) {
    if (nowMs > rec.expiresAtMs) {
      delete state.idempotency[key];
      removedReceipts++;
    }
  }

  // Enforce bounded capacity deterministically (oldest first)
  const sessionEntries = Object.entries(state.sessions);
  if (sessionEntries.length > maxSessions) {
    sessionEntries.sort((a, b) => a[1].startedAtMs - b[1].startedAtMs);
    const excess = sessionEntries.length - maxSessions;
    for (let i = 0; i < excess; i++) {
      delete state.sessions[sessionEntries[i][0]];
      removedSessions++;
    }
  }

  const receiptEntries = Object.entries(state.idempotency);
  if (receiptEntries.length > maxIdempotency) {
    receiptEntries.sort((a, b) => a[1].createdAtMs - b[1].createdAtMs);
    const excess = receiptEntries.length - maxIdempotency;
    for (let i = 0; i < excess; i++) {
      delete state.idempotency[receiptEntries[i][0]];
      removedReceipts++;
    }
  }

  return { removedSessions, removedReceipts };
}

function validateAndConsumeInState(
  state: PersistedState,
  params: {
    sessionId: string;
    userId: string;
    nonce?: string;
    mode: GameMode;
    nowMs: number;
  }
): AtomicConsumeOutcome {
  const session = state.sessions[params.sessionId];
  if (!session) {
    return { ok: false, reason: 'SESSION_NOT_FOUND' };
  }
  if (session.userId !== params.userId) {
    return { ok: false, reason: 'SESSION_OWNER_MISMATCH' };
  }
  if (!params.nonce || session.nonce !== params.nonce) {
    return { ok: false, reason: 'INVALID_SESSION_NONCE' };
  }
  if (session.consumed) {
    return { ok: false, reason: 'SESSION_ALREADY_CONSUMED' };
  }
  if (params.nowMs > session.expiresAtMs) {
    return { ok: false, reason: 'SESSION_EXPIRED' };
  }
  if (session.mode !== params.mode) {
    return { ok: false, reason: 'SESSION_MODE_MISMATCH' };
  }

  session.consumed = true;
  session.consumedAtMs = params.nowMs;
  return { ok: true, session: { ...session } };
}

function validateAndRecordReviveInState(
  state: PersistedState,
  params: {
    sessionId: string;
    userId: string;
    nonce?: string;
    transactionId: string;
    placementSeq: number;
    nowMs: number;
  }
): AtomicReviveOutcome {
  const session = state.sessions[params.sessionId];
  if (!session) {
    return { ok: false, reason: 'SESSION_NOT_FOUND' };
  }
  if (session.userId !== params.userId) {
    return { ok: false, reason: 'SESSION_OWNER_MISMATCH' };
  }
  if (!params.nonce || session.nonce !== params.nonce) {
    return { ok: false, reason: 'INVALID_SESSION_NONCE' };
  }
  if (session.consumed) {
    return { ok: false, reason: 'SESSION_ALREADY_CONSUMED' };
  }
  if (params.nowMs > session.expiresAtMs) {
    return { ok: false, reason: 'SESSION_EXPIRED' };
  }
  if (session.mode === 'zen') {
    return { ok: false, reason: 'REVIVE_NOT_ELIGIBLE_MODE' };
  }
  if (session.reviveUsed) {
    if (session.reviveTransactionId === params.transactionId) {
      return { ok: true, session: { ...session }, duplicate: true };
    }
    return { ok: false, reason: 'REVIVE_ALREADY_USED' };
  }

  session.reviveUsed = true;
  session.reviveCount = 1;
  session.reviveTransactionId = params.transactionId;
  session.revivePlacementSeq = Math.max(0, Math.floor(params.placementSeq));
  return { ok: true, session: { ...session }, duplicate: false };
}

/**
 * In-memory implementation (useful for unit tests that want isolated ephemeral state)
 */
export class MemorySessionStore implements DurableSessionStore {
  private state: PersistedState = emptyState();

  constructor(
    private readonly maxSessions = DEFAULT_MAX_SESSIONS,
    private readonly maxIdempotency = DEFAULT_MAX_IDEMPOTENCY
  ) {}

  saveSession(session: CompetitiveSession, nowMs: number): void {
    pruneStateInPlace(this.state, nowMs, this.maxSessions, this.maxIdempotency);
    this.state.sessions[session.sessionId] = { ...session };
  }

  getSession(sessionId: string): CompetitiveSession | undefined {
    const found = this.state.sessions[sessionId];
    return found ? { ...found } : undefined;
  }

  recordSessionReviveAtomically(params: {
    sessionId: string;
    userId: string;
    nonce?: string;
    transactionId: string;
    placementSeq: number;
    nowMs: number;
  }): AtomicReviveOutcome {
    return validateAndRecordReviveInState(this.state, params);
  }

  consumeSessionAtomically(params: {
    sessionId: string;
    userId: string;
    nonce?: string;
    mode: GameMode;
    nowMs: number;
  }): AtomicConsumeOutcome {
    return validateAndConsumeInState(this.state, params);
  }

  getIdempotencyReceipt(compositeKey: string, nowMs: number): VerificationResult | undefined {
    const rec = this.state.idempotency[compositeKey];
    if (!rec) return undefined;
    if (nowMs > rec.expiresAtMs) {
      delete this.state.idempotency[compositeKey];
      return undefined;
    }
    return { ...rec.result };
  }

  saveIdempotencyReceipt(compositeKey: string, result: VerificationResult, nowMs: number): void {
    pruneStateInPlace(this.state, nowMs, this.maxSessions, this.maxIdempotency);
    this.state.idempotency[compositeKey] = {
      result: { ...result },
      createdAtMs: nowMs,
      expiresAtMs: nowMs + IDEMPOTENCY_TTL_MS,
    };
  }

  pruneExpired(nowMs: number): { removedSessions: number; removedReceipts: number } {
    return pruneStateInPlace(this.state, nowMs, this.maxSessions, this.maxIdempotency);
  }
}

/**
 * File-backed durable shared store with exclusive lockfile + atomic temp-file rename.
 * - Survives backend process restarts (SEC-A08).
 * - Multiple backend instances pointing to the same file path observe atomic single-use consumption (SEC-A06)
 *   and identical idempotency receipts (SEC-A07).
 */
export class FileBackedDurableSessionStore implements DurableSessionStore {
  private readonly filePath: string;
  private readonly lockPath: string;
  private readonly maxSessions: number;
  private readonly maxIdempotency: number;

  constructor(options?: {
    filePath?: string;
    maxSessions?: number;
    maxIdempotency?: number;
  }) {
    this.filePath = resolveDurableStorePath({
      envVar: 'SESSION_STORE_PATH',
      defaultFileName: 'blocato-arcade-session-store.json',
      explicitPath: options?.filePath,
    });
    this.lockPath = `${this.filePath}.lock`;
    this.maxSessions = options?.maxSessions ?? DEFAULT_MAX_SESSIONS;
    this.maxIdempotency = options?.maxIdempotency ?? DEFAULT_MAX_IDEMPOTENCY;
  }

  getFilePath(): string {
    return this.filePath;
  }

  private ensureDirectory(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private acquireLock(timeoutMs = 2000): void {
    this.ensureDirectory();
    const deadline = Date.now() + timeoutMs;
    const staleThresholdMs = 5000;

    while (true) {
      try {
        const fd = fs.openSync(this.lockPath, 'wx');
        fs.writeSync(fd, `${process.pid}:${Date.now()}`);
        fs.closeSync(fd);
        return;
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EEXIST') {
          throw err;
        }
        // Recover cleanly from crashed lock holder
        try {
          const stat = fs.statSync(this.lockPath);
          if (Date.now() - stat.mtimeMs > staleThresholdMs) {
            fs.unlinkSync(this.lockPath);
            continue;
          }
        } catch {
          // Lock was released concurrently; retry immediately
          continue;
        }
        if (Date.now() > deadline) {
          throw new Error('Timed out acquiring durable session store lock.');
        }
        // Short synchronous backoff using Atomics.wait on a private SharedArrayBuffer if available
        if (typeof SharedArrayBuffer !== 'undefined') {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
        }
      }
    }
  }

  private releaseLock(): void {
    try {
      fs.unlinkSync(this.lockPath);
    } catch {
      // Already released
    }
  }

  private readStateUnsafe(): PersistedState {
    if (!fs.existsSync(this.filePath)) {
      return emptyState();
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.trim()) return emptyState();
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      return {
        version: 1,
        sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
        idempotency:
          parsed.idempotency && typeof parsed.idempotency === 'object' ? parsed.idempotency : {},
      };
    } catch {
      return emptyState();
    }
  }

  private writeStateAtomicUnsafe(state: PersistedState): void {
    this.ensureDirectory();
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  private withExclusiveTransaction<T>(fn: (state: PersistedState) => { result: T; dirty: boolean }): T {
    this.acquireLock();
    try {
      const state = this.readStateUnsafe();
      const { result, dirty } = fn(state);
      if (dirty) {
        this.writeStateAtomicUnsafe(state);
      }
      return result;
    } finally {
      this.releaseLock();
    }
  }

  saveSession(session: CompetitiveSession, nowMs: number): void {
    this.withExclusiveTransaction((state) => {
      pruneStateInPlace(state, nowMs, this.maxSessions, this.maxIdempotency);
      state.sessions[session.sessionId] = { ...session };
      return { result: undefined, dirty: true };
    });
  }

  getSession(sessionId: string): CompetitiveSession | undefined {
    return this.withExclusiveTransaction((state) => {
      const found = state.sessions[sessionId];
      return { result: found ? { ...found } : undefined, dirty: false };
    });
  }

  recordSessionReviveAtomically(params: {
    sessionId: string;
    userId: string;
    nonce?: string;
    transactionId: string;
    placementSeq: number;
    nowMs: number;
  }): AtomicReviveOutcome {
    return this.withExclusiveTransaction((state) => {
      const outcome = validateAndRecordReviveInState(state, params);
      return { result: outcome, dirty: outcome.ok && !outcome.duplicate };
    });
  }

  consumeSessionAtomically(params: {
    sessionId: string;
    userId: string;
    nonce?: string;
    mode: GameMode;
    nowMs: number;
  }): AtomicConsumeOutcome {
    return this.withExclusiveTransaction((state) => {
      const outcome = validateAndConsumeInState(state, params);
      return { result: outcome, dirty: outcome.ok };
    });
  }

  getIdempotencyReceipt(compositeKey: string, nowMs: number): VerificationResult | undefined {
    return this.withExclusiveTransaction((state) => {
      const rec = state.idempotency[compositeKey];
      if (!rec) return { result: undefined, dirty: false };
      if (nowMs > rec.expiresAtMs) {
        delete state.idempotency[compositeKey];
        return { result: undefined, dirty: true };
      }
      return { result: { ...rec.result }, dirty: false };
    });
  }

  saveIdempotencyReceipt(compositeKey: string, result: VerificationResult, nowMs: number): void {
    this.withExclusiveTransaction((state) => {
      pruneStateInPlace(state, nowMs, this.maxSessions, this.maxIdempotency);
      state.idempotency[compositeKey] = {
        result: { ...result },
        createdAtMs: nowMs,
        expiresAtMs: nowMs + IDEMPOTENCY_TTL_MS,
      };
      return { result: undefined, dirty: true };
    });
  }

  pruneExpired(nowMs: number): { removedSessions: number; removedReceipts: number } {
    return this.withExclusiveTransaction((state) => {
      const counts = pruneStateInPlace(state, nowMs, this.maxSessions, this.maxIdempotency);
      return {
        result: counts,
        dirty: counts.removedSessions > 0 || counts.removedReceipts > 0,
      };
    });
  }
}
