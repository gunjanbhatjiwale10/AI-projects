/**
 * Blocato® Arcade — Netlify Blobs Durable Serverless Storage Bridge
 *
 * Keeps all server-authoritative JSON stores (wallet ledger, Live Ops Daily Draw claims,
 * verified sessions, idempotency receipts, reward settlements, progression, and official
 * leaderboards) durable across Netlify Functions cold starts and concurrent invocations
 * on Netlify's free tier without requiring Firebase Admin IAM grants.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getStore } from '@netlify/blobs';
import {
  getNetlifyStateDir,
  isNetlifyServerlessRuntime,
  NETLIFY_PERSISTED_STORE_FILES,
  type NetlifyPersistedStoreFile,
} from './durableStorageConfig.ts';
import {
  getSigningSecretSource,
  hasSufficientSecretEntropy,
  setRuntimeBootstrappedSigningSecret,
  type SigningSecretSource,
} from './security.ts';

export const NETLIFY_BLOB_STORE_NAME = 'blocato-arcade-state';
export const NETLIFY_SITE_SIGNING_SECRET_BLOB_KEY = 'blocato-arcade-site-signing-secret.json';

export interface BlobStoreAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export interface HydrationSnapshot {
  stateDir: string;
  hydratedFiles: string[];
  baselineHashes: Map<string, string>;
  blobsAvailable: boolean;
  storeFiles: readonly string[];
}

export interface FlushResult {
  flushedFiles: string[];
  failedFiles: string[];
}

export interface SigningSecretBootstrapResult {
  configured: boolean;
  source: SigningSecretSource;
  createdNew: boolean;
}

const SESSION_STORE_FILE: NetlifyPersistedStoreFile = 'blocato-arcade-session-store.json';
const WALLET_STORE_FILE: NetlifyPersistedStoreFile = 'blocato-arcade-coin-wallet-store.json';
const SETTLEMENTS_STORE_FILE: NetlifyPersistedStoreFile = 'blocato-arcade-reward-settlements.json';
const PROGRESSION_STORE_FILE: NetlifyPersistedStoreFile = 'blocato-arcade-progression-store.json';
const LIVEOPS_STORE_FILE: NetlifyPersistedStoreFile = 'blocato-arcade-liveops-store.json';
const LEADERBOARD_STORE_FILE: NetlifyPersistedStoreFile = 'blocato-arcade-official-leaderboard.json';
const OFFLINE_STORE_FILE: NetlifyPersistedStoreFile = 'blocato-offline-entitlements.json';
const CELEBRATIONS_STORE_FILE: NetlifyPersistedStoreFile = 'blocato-arcade-celebrations-store.json';
const FEEDBACK_STORE_FILE: NetlifyPersistedStoreFile = 'blocato-arcade-feedback-store.json';

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function atomicWriteFile(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, content, 'utf8');
  fs.renameSync(tempPath, filePath);
}

/**
 * Inspects the active Netlify Blobs runtime context (`globalThis.netlifyBlobsContext` or
 * `process.env.NETLIFY_BLOBS_CONTEXT`) to determine whether `uncachedEdgeURL` is present.
 *
 * Strong consistency (`consistency: 'strong'`) requires `uncachedEdgeURL` (automatically
 * injected by Netlify Functions v2). Checking this up front guarantees we ALWAYS use strong
 * consistency on Netlify Functions v2 while NEVER throwing `BlobsConsistencyError` if invoked
 * in a v1/local fallback environment without `uncachedEdgeURL`.
 */
export function hasStrongConsistencyBlobsContext(
  env: Record<string, string | undefined> = process.env,
  globalContextRaw: unknown = (globalThis as { netlifyBlobsContext?: unknown }).netlifyBlobsContext
): boolean {
  const raw =
    typeof globalContextRaw === 'string' && globalContextRaw.trim().length > 0
      ? globalContextRaw
      : typeof env.NETLIFY_BLOBS_CONTEXT === 'string' && env.NETLIFY_BLOBS_CONTEXT.trim().length > 0
      ? env.NETLIFY_BLOBS_CONTEXT
      : '';
  if (!raw) return false;
  try {
    const decoded = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as {
      uncachedEdgeURL?: unknown;
    };
    return typeof decoded?.uncachedEdgeURL === 'string' && decoded.uncachedEdgeURL.length > 0;
  } catch {
    return false;
  }
}

/**
 * Resolves the exact subset of durable store files needed by a given `/api/*` route.
 *
 * Scoping hydration and flushing per route:
 * - Cuts `/api/sessions/start` and `/api/leaderboards/official` Blob round-trips from 7 down to 1.
 * - Eliminates cross-endpoint race windows on unrelated stores.
 * - Keeps `/api/health`, `/api/version`, `/api/cricket/*`, `/api/ai-voice`, and `/api/telemetry`
 *   at zero game-state store reads/writes.
 */
export function resolveStoreFilesForApiPath(
  apiPath: string
): readonly NetlifyPersistedStoreFile[] {
  const normalized = (apiPath || '/').split('?')[0].replace(/\/+$/, '') || '/';

  if (
    normalized === '/api' ||
    normalized === '/api/health' ||
    normalized === '/api/version' ||
    normalized === '/api/ai-voice' ||
    normalized === '/api/telemetry' ||
    normalized.startsWith('/api/cricket')
  ) {
    return [];
  }

  if (normalized === '/api/sessions/start') {
    return [SESSION_STORE_FILE];
  }

  if (normalized === '/api/sessions/verify') {
    return [
      SESSION_STORE_FILE,
      WALLET_STORE_FILE,
      SETTLEMENTS_STORE_FILE,
      PROGRESSION_STORE_FILE,
      LIVEOPS_STORE_FILE,
      LEADERBOARD_STORE_FILE,
    ];
  }

  if (normalized === '/api/sessions/reconcile-check') {
    return [SESSION_STORE_FILE, SETTLEMENTS_STORE_FILE, LEADERBOARD_STORE_FILE];
  }

  if (normalized.startsWith('/api/leaderboards')) {
    return [LEADERBOARD_STORE_FILE];
  }

  if (normalized.startsWith('/api/wallet') || normalized.startsWith('/api/rewards')) {
    return [SESSION_STORE_FILE, WALLET_STORE_FILE, SETTLEMENTS_STORE_FILE];
  }

  if (normalized.startsWith('/api/progression')) {
    return [PROGRESSION_STORE_FILE, WALLET_STORE_FILE];
  }

  if (normalized.startsWith('/api/liveops')) {
    return [LIVEOPS_STORE_FILE, WALLET_STORE_FILE, PROGRESSION_STORE_FILE];
  }

  if (normalized.startsWith('/api/offline')) {
    return [OFFLINE_STORE_FILE, LIVEOPS_STORE_FILE, WALLET_STORE_FILE, PROGRESSION_STORE_FILE];
  }

  if (normalized === '/api/admin/me') {
    return [];
  }

  if (normalized.startsWith('/api/celebrations') || normalized.startsWith('/api/admin/celebrations')) {
    return [CELEBRATIONS_STORE_FILE];
  }

  if (normalized.startsWith('/api/feedback') || normalized.startsWith('/api/admin/feedback')) {
    return [FEEDBACK_STORE_FILE];
  }

  return NETLIFY_PERSISTED_STORE_FILES;
}

/**
 * Returns the live Netlify Blobs store adapter for the current serverless invocation.
 * Uses `consistency: 'strong'` whenever Netlify Functions v2 provides `uncachedEdgeURL`
 * (guaranteeing immediate read-after-write across containers), and safely falls back to
 * standard consistency if `uncachedEdgeURL` is unavailable so `BlobsConsistencyError`
 * can never silently discard reads or writes.
 * Returns null if running outside a Blobs-enabled Netlify environment (e.g. plain local dev).
 */
export function getDefaultNetlifyBlobAdapter(): BlobStoreAdapter | null {
  try {
    const useStrong = hasStrongConsistencyBlobsContext();
    const store = useStrong
      ? getStore({
          name: NETLIFY_BLOB_STORE_NAME,
          consistency: 'strong',
        })
      : getStore({
          name: NETLIFY_BLOB_STORE_NAME,
        });
    return {
      async get(key: string): Promise<string | null> {
        const value = await store.get(key, { type: 'text' });
        return typeof value === 'string' ? value : null;
      },
      async set(key: string, value: string): Promise<void> {
        await store.set(key, value);
      },
    };
  } catch {
    return null;
  }
}

/**
 * Ensures the Netlify serverless runtime has an active high-entropy 256-bit signing secret.
 *
 * Resolution order:
 * 1. Explicit `SESSION_SIGNING_SECRET` environment variable (always takes precedence).
 * 2. Already-cached Netlify Blobs secret in this warm container (avoids redundant Blob reads).
 * 3. Durable server-side secret stored in Netlify Blobs (`NETLIFY_SITE_SIGNING_SECRET_BLOB_KEY`).
 *    Auto-generated once via `crypto.randomBytes(32)` and stored atomically on first Netlify request.
 * 4. If Netlify Blobs is temporarily unavailable inside a Netlify runtime, falls back to an
 *    in-memory CSPRNG secret so health checks and diagnostics remain observable rather than 502.
 *
 * The secret value is NEVER logged or returned to any client.
 */
export async function ensureNetlifySigningSecret(
  adapter: BlobStoreAdapter | null,
  env: Record<string, string | undefined> = process.env
): Promise<SigningSecretBootstrapResult> {
  const configured =
    typeof env.SESSION_SIGNING_SECRET === 'string'
      ? env.SESSION_SIGNING_SECRET.trim()
      : '';
  if (configured.length > 0 && hasSufficientSecretEntropy(configured)) {
    return { configured: true, source: 'env', createdNew: false };
  }

  // Warm container fast path: reuse durable secret already bootstrapped from Netlify Blobs
  if (env === process.env && getSigningSecretSource(env) === 'netlify_blobs') {
    return { configured: true, source: 'netlify_blobs', createdNew: false };
  }

  if (adapter) {
    try {
      const existingRaw = await adapter.get(NETLIFY_SITE_SIGNING_SECRET_BLOB_KEY);
      if (typeof existingRaw === 'string' && existingRaw.trim().length > 0) {
        const parsed = JSON.parse(existingRaw) as { secret?: unknown };
        if (typeof parsed?.secret === 'string' && hasSufficientSecretEntropy(parsed.secret)) {
          setRuntimeBootstrappedSigningSecret(parsed.secret, 'netlify_blobs');
          return { configured: true, source: 'netlify_blobs', createdNew: false };
        }
      }

      const generated = crypto.randomBytes(32).toString('hex');
      const payload = JSON.stringify({
        version: 1,
        secret: generated,
        createdAtIso: new Date().toISOString(),
      });
      await adapter.set(NETLIFY_SITE_SIGNING_SECRET_BLOB_KEY, payload);
      setRuntimeBootstrappedSigningSecret(generated, 'netlify_blobs');
      return { configured: true, source: 'netlify_blobs', createdNew: true };
    } catch (err) {
      console.warn(
        '[NetlifyBlobBridge] Could not load/store site signing secret in Netlify Blobs:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  if (isNetlifyServerlessRuntime(env)) {
    const ephemeralFallback = crypto.randomBytes(32).toString('hex');
    setRuntimeBootstrappedSigningSecret(ephemeralFallback, 'netlify_ephemeral_fallback');
    return { configured: true, source: 'netlify_ephemeral_fallback', createdNew: true };
  }

  return {
    configured: env.NODE_ENV !== 'production',
    source: env.NODE_ENV === 'production' ? 'unconfigured' : 'dev_ephemeral',
    createdNew: false,
  };
}

/**
 * Hydrates the requested durable store JSON files from Netlify Blobs into the local
 * invocation state dir before Express processes an API request, recording content hashes
 * so only mutated files are flushed back after the request completes.
 */
export async function hydrateStoresFromBlobs(
  adapter: BlobStoreAdapter | null,
  stateDir: string = getNetlifyStateDir(),
  storeFiles: readonly string[] = NETLIFY_PERSISTED_STORE_FILES
): Promise<HydrationSnapshot> {
  fs.mkdirSync(stateDir, { recursive: true });
  const baselineHashes = new Map<string, string>();
  const hydratedFiles: string[] = [];

  if (!adapter) {
    for (const fileName of storeFiles) {
      const targetPath = path.join(stateDir, fileName);
      if (fs.existsSync(targetPath)) {
        try {
          baselineHashes.set(fileName, sha256(fs.readFileSync(targetPath, 'utf8')));
        } catch {
          // Ignore unreadable local scratch file
        }
      }
    }
    return { stateDir, hydratedFiles, baselineHashes, blobsAvailable: false, storeFiles };
  }

  let blobsAvailable = true;

  await Promise.all(
    storeFiles.map(async (fileName) => {
      const targetPath = path.join(stateDir, fileName);
      try {
        const remote = await adapter.get(fileName);
        if (typeof remote === 'string' && remote.trim().length > 0) {
          // Validate JSON before overwriting local scratch file
          JSON.parse(remote);
          const remoteHash = sha256(remote);
          const localHash = fs.existsSync(targetPath)
            ? sha256(fs.readFileSync(targetPath, 'utf8'))
            : null;
          if (localHash !== remoteHash) {
            atomicWriteFile(targetPath, remote);
          }
          baselineHashes.set(fileName, remoteHash);
          hydratedFiles.push(fileName);
        } else if (fs.existsSync(targetPath)) {
          baselineHashes.set(fileName, sha256(fs.readFileSync(targetPath, 'utf8')));
        }
      } catch (err) {
        blobsAvailable = false;
        console.warn(
          `[NetlifyBlobBridge] Could not hydrate ${fileName}:`,
          err instanceof Error ? err.message : String(err)
        );
        if (fs.existsSync(targetPath)) {
          try {
            baselineHashes.set(fileName, sha256(fs.readFileSync(targetPath, 'utf8')));
          } catch {
            // Ignore
          }
        }
      }
    })
  );

  return { stateDir, hydratedFiles, baselineHashes, blobsAvailable, storeFiles };
}

/**
 * Flushes only store files whose contents changed during the request back to Netlify Blobs.
 * Zero writes occur on read-only requests (GET /api/liveops, GET /api/version, GET /api/health).
 */
export async function flushChangedStoresToBlobs(
  adapter: BlobStoreAdapter | null,
  snapshot: HydrationSnapshot,
  storeFiles: readonly string[] = snapshot.storeFiles
): Promise<FlushResult> {
  const flushedFiles: string[] = [];
  const failedFiles: string[] = [];

  if (!adapter || storeFiles.length === 0) {
    return { flushedFiles, failedFiles };
  }

  await Promise.all(
    storeFiles.map(async (fileName) => {
      const targetPath = path.join(snapshot.stateDir, fileName);
      if (!fs.existsSync(targetPath)) {
        return;
      }
      try {
        const content = fs.readFileSync(targetPath, 'utf8');
        if (!content.trim()) return;
        const currentHash = sha256(content);
        const previousHash = snapshot.baselineHashes.get(fileName);
        if (currentHash === previousHash) {
          return;
        }
        // Validate JSON integrity before writing to durable cloud blob
        JSON.parse(content);
        await adapter.set(fileName, content);
        snapshot.baselineHashes.set(fileName, currentHash);
        flushedFiles.push(fileName);
      } catch (err) {
        failedFiles.push(fileName);
        console.error(
          `[NetlifyBlobBridge] Failed to flush ${fileName} to Netlify Blobs:`,
          err instanceof Error ? err.message : String(err)
        );
      }
    })
  );

  return { flushedFiles, failedFiles };
}
