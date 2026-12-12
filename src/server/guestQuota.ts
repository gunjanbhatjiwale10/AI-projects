/**
 * Blocato® Arcade — Server-Signed Guest Quota Cookie Helper
 *
 * Enforces the 2-free-guest-games limit with a tamper-evident HttpOnly cookie
 * (`blocato_gq`) signed via HMAC-SHA256 so clearing localStorage/IndexedDB or
 * refreshing the browser cannot reset the guest quota.
 */

import crypto from 'node:crypto';
import type { Request, Response } from 'express';

export const MAX_FREE_GUEST_GAMES = 2;
export const GUEST_QUOTA_COOKIE_NAME = 'blocato_gq';
const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60; // 1 year

let cachedEphemeralSecret: string | null = null;

function getCookieSigningSecret(): string {
  const configured =
    process.env.GUEST_QUOTA_COOKIE_SECRET?.trim() ||
    process.env.OFFLINE_ENTITLEMENT_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (!cachedEphemeralSecret) {
    cachedEphemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return cachedEphemeralSecret;
}

export interface GuestQuotaServerSnapshot {
  guestGamesUsed: number;
  maxFreeGames: number;
  remainingFreeGames: number;
  blocked: boolean;
}

export function buildGuestQuotaSnapshot(count: number): GuestQuotaServerSnapshot {
  const clamped = Math.max(0, Math.min(MAX_FREE_GUEST_GAMES, Math.floor(count)));
  return {
    guestGamesUsed: clamped,
    maxFreeGames: MAX_FREE_GUEST_GAMES,
    remainingFreeGames: Math.max(0, MAX_FREE_GUEST_GAMES - clamped),
    blocked: clamped >= MAX_FREE_GUEST_GAMES,
  };
}

function signPayload(payload: string): string {
  return crypto.createHmac('sha256', getCookieSigningSecret()).update(payload).digest('hex');
}

export function createSignedGuestQuotaCookieValue(
  count: number,
  issuedAtMs: number = Date.now()
): string {
  const clamped = Math.max(0, Math.min(MAX_FREE_GUEST_GAMES, Math.floor(count)));
  const payload = `v1.${clamped}.${Math.floor(issuedAtMs)}`;
  const sig = signPayload(payload);
  return `${payload}.${sig}`;
}

export function parseSignedGuestQuotaCookieValue(raw: string | undefined | null): {
  valid: boolean;
  tampered: boolean;
  count: number;
} {
  if (!raw || typeof raw !== 'string') {
    return { valid: false, tampered: false, count: 0 };
  }

  const trimmed = raw.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    return { valid: false, tampered: true, count: 0 };
  }

  const [version, countStr, tsStr, providedSig] = parts;
  if (!/^[0-9]+$/.test(countStr) || !/^[0-9]+$/.test(tsStr) || !/^[0-9a-f]{64}$/i.test(providedSig)) {
    return { valid: false, tampered: true, count: 0 };
  }

  const count = Number.parseInt(countStr, 10);
  if (!Number.isInteger(count) || count < 0 || count > MAX_FREE_GUEST_GAMES) {
    return { valid: false, tampered: true, count: 0 };
  }

  const payload = `${version}.${countStr}.${tsStr}`;
  const expectedSig = signPayload(payload);

  const a = Buffer.from(providedSig.toLowerCase(), 'hex');
  const b = Buffer.from(expectedSig.toLowerCase(), 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, tampered: true, count: 0 };
  }

  return { valid: true, tampered: false, count };
}

export function extractCookieFromHeader(
  cookieHeader: string | undefined,
  cookieName: string
): string | null {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = pair.slice(0, eqIdx).trim();
    if (key === cookieName) {
      const rawVal = pair.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return null;
}

export function readGuestQuotaFromRequest(req: Request): {
  valid: boolean;
  tampered: boolean;
  count: number;
} {
  const rawCookie = extractCookieFromHeader(req.headers.cookie, GUEST_QUOTA_COOKIE_NAME);
  return parseSignedGuestQuotaCookieValue(rawCookie);
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return forwardedProto === 'https';
}

export function setSignedGuestQuotaCookie(req: Request, res: Response, count: number): string {
  const signedVal = createSignedGuestQuotaCookieValue(count);
  const secure = isHttpsRequest(req);
  const attributes = [
    `${GUEST_QUOTA_COOKIE_NAME}=${encodeURIComponent(signedVal)}`,
    'Path=/',
    `Max-Age=${COOKIE_MAX_AGE_SECONDS}`,
    'HttpOnly',
    ...(secure ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
  ];
  const cookieString = attributes.join('; ');
  res.append('Set-Cookie', cookieString);
  return cookieString;
}

export function hasTrustedGuestQuotaMutationOrigin(
  req: Request,
  allowedOrigins: ReadonlySet<string>
): boolean {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (origin) {
    if (allowedOrigins.has(origin)) {
      return true;
    }
    try {
      const parsedOrigin = new URL(origin);
      const forwardedHost = String(req.headers['x-forwarded-host'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      const host = String(req.headers.host || '').trim().toLowerCase();
      const originHost = parsedOrigin.host.toLowerCase();
      return Boolean((forwardedHost && originHost === forwardedHost) || (host && originHost === host));
    } catch {
      return false;
    }
  }

  // No Origin header (same-origin GET/direct client/test requests): allow when custom header or non-browser caller
  return true;
}
