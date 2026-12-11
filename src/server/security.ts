/**
 * Blocato® Arcade - Backend Security Middleware, Cryptographic Secret Validation,
 * Bounded LRU/TTL Cache, & Shared Rate Limiting (BR-006, BR-010, SEC-A09)
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { verifyFirebaseIdToken } from '../lib/firebase-admin.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export const MIN_SIGNING_SECRET_LENGTH = 32;
export const MIN_SIGNING_SECRET_UNIQUE_CHARS = 10;

export function hasSufficientSecretEntropy(secret: string): boolean {
  if (secret.length < MIN_SIGNING_SECRET_LENGTH) return false;
  const uniqueChars = new Set(secret.split('')).size;
  return uniqueChars >= MIN_SIGNING_SECRET_UNIQUE_CHARS;
}

export type SigningSecretSource =
  | 'env'
  | 'netlify_blobs'
  | 'netlify_ephemeral_fallback'
  | 'dev_ephemeral'
  | 'unconfigured';

let runtimeBootstrappedSigningSecret: string | null = null;
let runtimeBootstrappedSigningSource: 'netlify_blobs' | 'netlify_ephemeral_fallback' | null = null;
let cachedDevEphemeralSecret: string | null = null;

/**
 * Registers a server-side signing secret hydrated from durable serverless storage
 * (e.g., Netlify Blobs). Never accepts low-entropy values.
 */
export function setRuntimeBootstrappedSigningSecret(
  secret: string,
  source: 'netlify_blobs' | 'netlify_ephemeral_fallback' = 'netlify_blobs'
): void {
  const trimmed = typeof secret === 'string' ? secret.trim() : '';
  if (!hasSufficientSecretEntropy(trimmed)) {
    throw new Error('Bootstrapped signing secret failed minimum entropy validation.');
  }
  runtimeBootstrappedSigningSecret = trimmed;
  runtimeBootstrappedSigningSource = source;
}

export function clearRuntimeBootstrappedSigningSecret(): void {
  runtimeBootstrappedSigningSecret = null;
  runtimeBootstrappedSigningSource = null;
}

export function getSigningSecretSource(
  env: Record<string, string | undefined> = process.env
): SigningSecretSource {
  const configured =
    typeof env.SESSION_SIGNING_SECRET === 'string'
      ? env.SESSION_SIGNING_SECRET.trim()
      : '';
  if (configured.length > 0 && hasSufficientSecretEntropy(configured)) {
    return 'env';
  }
  if (runtimeBootstrappedSigningSecret && runtimeBootstrappedSigningSource) {
    return runtimeBootstrappedSigningSource;
  }
  return env.NODE_ENV === 'production' ? 'unconfigured' : 'dev_ephemeral';
}

/**
 * Resolves the HMAC session signing secret with fail-closed enforcement in production (BR-006, SEC-A09).
 * - Priority 1: explicit `SESSION_SIGNING_SECRET` environment variable (always wins if valid).
 * - Priority 2: server-side secret bootstrapped from Netlify Blobs (when running on Netlify Functions).
 * - Standalone production (`NODE_ENV === 'production'`): throws a fatal error if neither is set.
 * - Outside production: generates and caches a per-process ephemeral 256-bit secret.
 */
export function resolveSessionSigningSecret(
  env: Record<string, string | undefined> = process.env
): string {
  const configured =
    typeof env.SESSION_SIGNING_SECRET === 'string'
      ? env.SESSION_SIGNING_SECRET.trim()
      : '';

  if (configured.length > 0 && hasSufficientSecretEntropy(configured)) {
    return configured;
  }

  // Only honor Netlify Blobs bootstrapped secret when caller did not pass a custom test env map
  // explicitly testing missing production secrets.
  if (env === process.env && runtimeBootstrappedSigningSecret) {
    return runtimeBootstrappedSigningSecret;
  }

  if (env.NODE_ENV === 'production') {
    throw new Error(
      `FATAL SECURITY CONFIG: SESSION_SIGNING_SECRET must be set to at least ${MIN_SIGNING_SECRET_LENGTH} high-entropy characters (>= ${MIN_SIGNING_SECRET_UNIQUE_CHARS} unique characters) in production.`
    );
  }

  if (configured.length > 0 && !hasSufficientSecretEntropy(configured)) {
    auditSecurityEvent('session_signing_secret_weak_dev', {
      minLength: MIN_SIGNING_SECRET_LENGTH,
      minUniqueChars: MIN_SIGNING_SECRET_UNIQUE_CHARS,
    });
  }

  if (!cachedDevEphemeralSecret) {
    cachedDevEphemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return cachedDevEphemeralSecret;
}

/**
 * Resolves optional previous signing secret used solely for verifying receipts
 * during zero-downtime key rotation windows (BR-006).
 */
export function resolvePreviousSessionSigningSecret(
  env: Record<string, string | undefined> = process.env
): string | null {
  const configured =
    typeof env.SESSION_SIGNING_SECRET_PREVIOUS === 'string'
      ? env.SESSION_SIGNING_SECRET_PREVIOUS.trim()
      : '';
  if (!configured) return null;
  if (!hasSufficientSecretEntropy(configured)) {
    if (env.NODE_ENV === 'production') {
      throw new Error(
        `FATAL SECURITY CONFIG: SESSION_SIGNING_SECRET_PREVIOUS does not meet minimum entropy requirements.`
      );
    }
    return null;
  }
  return configured;
}

/**
 * Bounded LRU + TTL Cache to prevent unbounded memory growth on /api/ai-voice and cricket feed
 */
export class BoundedTtlCache<V> {
  private map = new Map<string, { value: V; expiresAt: number }>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number
  ) {}

  get(key: string): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    // Refresh LRU order
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, customTtlMs?: number): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, { value, expiresAt: Date.now() + (customTtlMs ?? this.ttlMs) });
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

export interface RateLimitConsumeResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export interface RateLimitStore {
  consume(
    bucketKey: string,
    windowMs: number,
    maxRequests: number,
    nowMs?: number
  ): RateLimitConsumeResult;
}

/**
 * Process-local sliding-window rate-limit store (default for single-instance dev/unit tests)
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private buckets = new Map<string, number[]>();

  consume(
    bucketKey: string,
    windowMs: number,
    maxRequests: number,
    nowMs: number = Date.now()
  ): RateLimitConsumeResult {
    const windowStart = nowMs - windowMs;
    const history = (this.buckets.get(bucketKey) || []).filter((ts) => ts > windowStart);

    if (history.length >= maxRequests) {
      const oldestInWindow = history[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + windowMs - nowMs) / 1000));
      this.buckets.set(bucketKey, history);
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    history.push(nowMs);
    this.buckets.set(bucketKey, history);

    if (this.buckets.size > 5000) {
      for (const [k, timestamps] of this.buckets.entries()) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= windowStart) {
          this.buckets.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - history.length),
      retryAfterSec: 0,
    };
  }
}

/**
 * File-backed shared rate-limit store with exclusive lockfile + atomic temp-rename (BR-010).
 * Allows multiple Express backend instances sharing a volume/path to enforce unified limits.
 */
export class FileBackedRateLimitStore implements RateLimitStore {
  private readonly filePath: string;
  private readonly lockPath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.lockPath = `${filePath}.lock`;
  }

  private ensureDir(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private acquireLock(timeoutMs = 1500): void {
    this.ensureDir();
    const deadline = Date.now() + timeoutMs;
    while (true) {
      try {
        const fd = fs.openSync(this.lockPath, 'wx');
        fs.writeSync(fd, `${process.pid}:${Date.now()}`);
        fs.closeSync(fd);
        return;
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EEXIST') throw err;
        try {
          const stat = fs.statSync(this.lockPath);
          if (Date.now() - stat.mtimeMs > 4000) {
            fs.unlinkSync(this.lockPath);
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() > deadline) {
          throw new Error('Timed out acquiring rate limit store lock.');
        }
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
      // Ignore already released lock
    }
  }

  consume(
    bucketKey: string,
    windowMs: number,
    maxRequests: number,
    nowMs: number = Date.now()
  ): RateLimitConsumeResult {
    this.acquireLock();
    try {
      let buckets: Record<string, number[]> = {};
      if (fs.existsSync(this.filePath)) {
        try {
          const raw = fs.readFileSync(this.filePath, 'utf8');
          if (raw.trim()) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
              buckets = parsed as Record<string, number[]>;
            }
          }
        } catch {
          buckets = {};
        }
      }

      const windowStart = nowMs - windowMs;
      const history = (Array.isArray(buckets[bucketKey]) ? buckets[bucketKey] : []).filter(
        (ts) => typeof ts === 'number' && ts > windowStart
      );

      let result: RateLimitConsumeResult;
      if (history.length >= maxRequests) {
        const oldestInWindow = history[0] ?? nowMs;
        const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + windowMs - nowMs) / 1000));
        buckets[bucketKey] = history;
        result = { allowed: false, remaining: 0, retryAfterSec };
      } else {
        history.push(nowMs);
        buckets[bucketKey] = history;
        result = {
          allowed: true,
          remaining: Math.max(0, maxRequests - history.length),
          retryAfterSec: 0,
        };
      }

      // Prune stale keys periodically
      const keys = Object.keys(buckets);
      if (keys.length > 2500) {
        for (const k of keys) {
          const arr = buckets[k];
          if (!Array.isArray(arr) || arr.length === 0 || arr[arr.length - 1] <= windowStart) {
            delete buckets[k];
          }
        }
      }

      const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(buckets), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, this.filePath);
      return result;
    } finally {
      this.releaseLock();
    }
  }
}

let sharedDefaultRateLimitStore: RateLimitStore | null = null;

function resolveDefaultRateLimitStore(): RateLimitStore {
  if (sharedDefaultRateLimitStore) return sharedDefaultRateLimitStore;
  const configuredPath = process.env.RATE_LIMIT_STORE_PATH?.trim();
  sharedDefaultRateLimitStore = configuredPath
    ? new FileBackedRateLimitStore(configuredPath)
    : new MemoryRateLimitStore();
  return sharedDefaultRateLimitStore;
}

/**
 * Sliding-window rate limiter keyed by endpoint label + verified user UID or proxy-aware req.ip (BR-010).
 * Never trusts arbitrary raw X-Forwarded-For headers directly; relies strictly on Express `trust proxy`.
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  label: string;
  store?: RateLimitStore;
}) {
  const store = options.store || resolveDefaultRateLimitStore();

  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const principal = req.user?.uid ? `uid:${req.user.uid}` : `ip:${clientIp}`;
    const bucketKey = `${options.label}:${principal}`;

    const outcome = store.consume(bucketKey, options.windowMs, options.maxRequests);

    if (!outcome.allowed) {
      auditSecurityEvent('rate_limit_exceeded', {
        endpoint: options.label,
        keyType: req.user?.uid ? 'uid' : 'ip',
      });
      res.setHeader('Retry-After', String(outcome.retryAfterSec));
      return res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
      });
    }

    return next();
  };
}

/**
 * Firebase ID Token Authentication Middleware (never trusts client-declared UID — SEC-A02)
 */
export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    auditSecurityEvent('auth_missing_token', { path: req.path });
    return res.status(401).json({ error: 'Authentication required.' });
  }

  const token = authHeader.slice(7).trim();
  if (!token || token.length > 4096) {
    auditSecurityEvent('auth_malformed_token', { path: req.path });
    return res.status(401).json({ error: 'Invalid authentication token.' });
  }

  try {
    const decoded = await verifyFirebaseIdToken(token);
    req.user = decoded;
    return next();
  } catch {
    auditSecurityEvent('auth_invalid_token', { path: req.path });
    return res.status(401).json({ error: 'Invalid or expired authentication session.' });
  }
}

export interface VerifiedAccountCheckResult {
  eligible: boolean;
  reason: 'AUTH_REQUIRED' | 'GUEST_NOT_ELIGIBLE' | 'ACCOUNT_EMAIL_UNVERIFIED' | null;
}

/**
 * FIX-007 / PO-010 / AT-RWD-018 / AT-RWD-019:
 * Wallet, reward settlement, and coin-bearing Live Ops endpoints require a verified,
 * non-anonymous signed-in account. Guests and unverified accounts are explicitly rejected.
 */
export function evaluateVerifiedAccountEligibility(
  user?: DecodedIdToken
): VerifiedAccountCheckResult {
  if (!user?.uid) {
    return { eligible: false, reason: 'AUTH_REQUIRED' };
  }
  const provider = user.firebase?.sign_in_provider;
  if (provider === 'anonymous') {
    return { eligible: false, reason: 'GUEST_NOT_ELIGIBLE' };
  }
  if (user.email_verified !== true) {
    return { eligible: false, reason: 'ACCOUNT_EMAIL_UNVERIFIED' };
  }
  return { eligible: true, reason: null };
}

export function requireVerifiedAccount(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  const check = evaluateVerifiedAccountEligibility(req.user);
  if (!check.eligible) {
    auditSecurityEvent('verified_account_required_rejected', {
      uid: req.user?.uid,
      path: req.path,
      reason: check.reason || 'UNVERIFIED',
    });
    const status = check.reason === 'AUTH_REQUIRED' ? 401 : 403;
    const message =
      check.reason === 'GUEST_NOT_ELIGIBLE'
        ? 'Guest accounts cannot hold a wallet or earn Gold Coins. Sign in with a verified account.'
        : check.reason === 'ACCOUNT_EMAIL_UNVERIFIED'
        ? 'Please verify your account email before earning or spending Gold Coins.'
        : 'Authentication required.';
    return res.status(status).json({
      ok: false,
      reason: check.reason,
      error: message,
    });
  }
  return next();
}

const DEFAULT_OWNER_ADMIN_EMAIL = 'gunjan.bhatjiwale@gmail.com';

/**
 * Evaluates whether a cryptographically verified Firebase ID token belongs to an authorized
 * Admin Operator. Requires `email_verified === true` and EITHER:
 * - Firebase custom claims (`admin === true` or `role === 'admin'`), OR
 * - Verified email matching the server-side `ADMIN_EMAILS` allowlist (defaults to app owner).
 */
export function isAdminOperatorUser(
  user?: DecodedIdToken,
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!user?.uid || user.email_verified !== true) {
    return false;
  }
  const claimed = user as DecodedIdToken & { admin?: boolean; role?: string };
  if (claimed.admin === true || claimed.role === 'admin') {
    return true;
  }
  const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  if (!email) return false;

  const configured = (env.ADMIN_EMAILS || DEFAULT_OWNER_ADMIN_EMAIL)
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return configured.includes(email);
}

/**
 * TR-006 / Section 41: Privileged operator guard backed by verified Firebase ID token
 * claims or server-configured verified admin email allowlist.
 */
export function requireAdminOperator(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  if (!isAdminOperatorUser(req.user)) {
    auditSecurityEvent('admin_operator_denied', {
      uid: req.user?.uid,
      path: req.path,
    });
    return res.status(403).json({
      ok: false,
      reason: 'ADMIN_ROLE_REQUIRED',
      error: 'Privileged administrator authorization is required.',
    });
  }
  return next();
}

/**
 * Structured security audit logger (never logs tokens, passwords, or secrets)
 */
export function auditSecurityEvent(
  eventType: string,
  metadata: Record<string, string | number | boolean | undefined>
): void {
  const payload = {
    ts: new Date().toISOString(),
    audit: 'blocato_security',
    eventType,
    ...metadata,
  };
  console.info(JSON.stringify(payload));
}
