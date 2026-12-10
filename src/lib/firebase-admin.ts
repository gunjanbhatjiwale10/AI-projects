/**
 * Blocato® Arcade - Server-Side Firebase ID Token Verification
 *
 * Implements Google's official Firebase ID Token RS256 verification specification using
 * Node's built-in `node:crypto` and Google's public X.509 certificates (no IAM permissions
 * and zero heavy native/gRPC `firebase-admin` runtime footprint in serverless functions).
 *
 * Spec: https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
 */

import crypto from 'node:crypto';
import type { DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const DEFAULT_CERT_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour fallback if Cache-Control absent
const CLOCK_SKEW_TOLERANCE_SEC = 60;
const MAX_TOKEN_LENGTH = 8192;

const projectId = firebaseConfig?.projectId;
const isConfigured = Boolean(projectId && projectId !== 'remixed-project-id');

interface CertCacheState {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCacheState | null = null;
let inflightCertFetch: Promise<Record<string, string>> | null = null;

function decodeBase64UrlToBuffer(segment: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error('Malformed base64url JWT segment.');
  }
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function parseJsonObject<T extends Record<string, unknown>>(segment: string, label: string): T {
  const raw = decodeBase64UrlToBuffer(segment).toString('utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid JWT ${label} object.`);
  }
  return parsed as T;
}

function parseCacheControlMaxAgeMs(cacheControlHeader: string | null): number {
  if (!cacheControlHeader) return DEFAULT_CERT_CACHE_TTL_MS;
  const match = /max-age=(\d+)/i.exec(cacheControlHeader);
  if (!match) return DEFAULT_CERT_CACHE_TTL_MS;
  const seconds = Number.parseInt(match[1], 10);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_CERT_CACHE_TTL_MS;
  return Math.min(seconds * 1000, 24 * 60 * 60 * 1000);
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAtMs > now) {
    return certCache.certs;
  }

  if (!forceRefresh && inflightCertFetch) {
    return inflightCertFetch;
  }

  const fetchPromise = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Failed to fetch Google public certificates (HTTP ${response.status}).`);
      }
      const certs = (await response.json()) as Record<string, unknown>;
      const validCerts: Record<string, string> = {};
      for (const [kid, pem] of Object.entries(certs)) {
        if (typeof pem === 'string' && pem.includes('BEGIN CERTIFICATE')) {
          validCerts[kid] = pem;
        }
      }
      if (Object.keys(validCerts).length === 0) {
        throw new Error('Google public certificate response contained no valid certificates.');
      }
      const ttlMs = parseCacheControlMaxAgeMs(response.headers.get('cache-control'));
      certCache = { certs: validCerts, expiresAtMs: Date.now() + ttlMs };
      return validCerts;
    } finally {
      clearTimeout(timeout);
      inflightCertFetch = null;
    }
  })();

  inflightCertFetch = fetchPromise;
  return fetchPromise;
}

/**
 * Cryptographically verifies a Firebase ID token against an explicit PEM certificate/public-key
 * map and project ID. Used directly by `verifyFirebaseIdToken` and deterministic unit tests.
 */
export function verifyFirebaseIdTokenWithCerts(
  token: string,
  certs: Record<string, string>,
  expectedProjectId: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): DecodedIdToken {
  if (typeof token !== 'string' || token.length < 32 || token.length > MAX_TOKEN_LENGTH) {
    throw new Error('Invalid Firebase ID token format.');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Firebase ID token must contain 3 segments.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = parseJsonObject<{ alg?: unknown; kid?: unknown }>(headerB64, 'header');

  if (header.alg !== 'RS256') {
    throw new Error('Firebase ID token must use RS256 algorithm.');
  }
  if (typeof header.kid !== 'string' || header.kid.trim().length === 0) {
    throw new Error('Firebase ID token header missing kid.');
  }

  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error(`Unknown Firebase ID token key ID: ${header.kid}`);
  }

  const signatureBytes = decodeBase64UrlToBuffer(signatureB64);
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const verified = crypto.verify('RSA-SHA256', signingInput, certPem, signatureBytes);
  if (!verified) {
    throw new Error('Firebase ID token signature verification failed.');
  }

  const payload = parseJsonObject<Record<string, unknown>>(payloadB64, 'payload');

  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;
  if (payload.aud !== expectedProjectId) {
    throw new Error('Firebase ID token audience mismatch.');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Firebase ID token issuer mismatch.');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error('Firebase ID token subject (sub) is invalid.');
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
    throw new Error('Firebase ID token has expired.');
  }
  if (
    typeof payload.iat !== 'number' ||
    !Number.isFinite(payload.iat) ||
    payload.iat > nowSec + CLOCK_SKEW_TOLERANCE_SEC
  ) {
    throw new Error('Firebase ID token iat claim is invalid.');
  }
  if (
    payload.auth_time !== undefined &&
    (typeof payload.auth_time !== 'number' ||
      !Number.isFinite(payload.auth_time) ||
      payload.auth_time > nowSec + CLOCK_SKEW_TOLERANCE_SEC)
  ) {
    throw new Error('Firebase ID token auth_time claim is invalid.');
  }

  return {
    ...(payload as unknown as DecodedIdToken),
    uid: payload.sub,
  };
}

export async function verifyFirebaseIdToken(token: string): Promise<DecodedIdToken> {
  if (!isConfigured || !projectId) {
    throw new Error('Authentication service is not configured.');
  }

  // Peek kid so we can refresh Google's public certs once on key rotation
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3) {
    throw new Error('Firebase ID token must contain 3 segments.');
  }
  const header = parseJsonObject<{ kid?: unknown }>(parts[0], 'header');
  const kid = typeof header.kid === 'string' ? header.kid : '';

  let certs = await fetchGooglePublicCerts(false);
  if (kid && !certs[kid]) {
    certs = await fetchGooglePublicCerts(true);
  }

  return verifyFirebaseIdTokenWithCerts(token, certs, projectId);
}

export const adminAuth = isConfigured
  ? {
      verifyIdToken: verifyFirebaseIdToken,
    }
  : null;
