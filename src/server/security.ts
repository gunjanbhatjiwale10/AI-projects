/**
 * Blocato® Arcade - Backend Security Middleware, Bounded LRU/TTL Cache, & Rate Limiting (US-004, US-005)
 */

import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { verifyFirebaseIdToken } from '../lib/firebase-admin.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

/**
 * Bounded LRU + TTL Cache to prevent unbounded memory growth on /api/ai-voice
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

  set(key: string, value: V): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  get size(): number {
    return this.map.size;
  }
}

/**
 * Sliding-window in-memory rate limiter keyed by user UID or IP address
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  label: string;
}) {
  const buckets = new Map<string, number[]>();

  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key =
      req.user?.uid ||
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0].trim()
        : req.ip) ||
      'unknown';

    const windowStart = now - options.windowMs;
    const history = (buckets.get(key) || []).filter((ts) => ts > windowStart);

    if (history.length >= options.maxRequests) {
      auditSecurityEvent('rate_limit_exceeded', {
        endpoint: options.label,
        keyType: req.user?.uid ? 'uid' : 'ip',
      });
      res.setHeader('Retry-After', String(Math.ceil(options.windowMs / 1000)));
      return res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
      });
    }

    history.push(now);
    buckets.set(key, history);

    // Opportunistic cleanup to keep bucket count bounded
    if (buckets.size > 5000) {
      for (const [k, timestamps] of buckets.entries()) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= windowStart) {
          buckets.delete(k);
        }
      }
    }

    return next();
  };
}

/**
 * Firebase ID Token Authentication Middleware (never trusts client-declared UID)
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
