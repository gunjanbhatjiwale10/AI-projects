/**
 * Blocato® Arcade - Durable Storage Path & Production Fail-Closed Guard (v2.4: DEV-015, TR-004)
 *
 * Ensures production deployments NEVER silently fall back to ephemeral OS temporary
 * directories (`os.tmpdir()`) for sessions, coin wallet, progression, live-ops, or
 * official verified leaderboards.
 */

import os from 'node:os';
import path from 'node:path';

/**
 * Typed persistence corruption error (v2.5 FIX-006 / AT-LO-004).
 * Thrown whenever persisted JSON storage is malformed/unreadable so callers trigger an
 * observable health alert and safe recovery flow instead of silently wiping player state.
 */
export class StoreCorruptionError extends Error {
  public readonly storeName: string;
  public readonly filePath: string;
  public readonly code = 'STORE_CORRUPTED';

  constructor(storeName: string, filePath: string, detail?: string) {
    super(
      `PERSISTENCE CORRUPTION (${storeName}): Stored state at ${filePath} is malformed or unreadable${
        detail ? ` (${detail})` : ''
      }. Refusing to silently reset player state.`
    );
    this.name = 'StoreCorruptionError';
    this.storeName = storeName;
    this.filePath = filePath;
  }
}

export interface DurableStorePathOptions {
  /** Specific environment variable for this store (e.g. 'COIN_WALLET_STORE_PATH') */
  envVar: string;
  /** Default filename inside DATA_DIR (or os.tmpdir() in dev/test only) */
  defaultFileName: string;
  /** Optional explicit override path (primarily for isolated tests) */
  explicitPath?: string;
  /** Optional environment map override (for testing production fail-closed behavior) */
  env?: Record<string, string | undefined>;
}

/**
 * Checks whether a resolved filesystem path resides inside the OS temporary directory.
 */
export function isPathInsideTempDir(targetPath: string, tmpDir: string = os.tmpdir()): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedTmp = path.resolve(tmpDir);
  return (
    resolvedTarget === resolvedTmp ||
    resolvedTarget.startsWith(resolvedTmp + path.sep)
  );
}

export const NETLIFY_STATE_DIR_NAME = 'blocato-netlify-state';

export const NETLIFY_PERSISTED_STORE_FILES = [
  'blocato-arcade-session-store.json',
  'blocato-arcade-coin-wallet-store.json',
  'blocato-arcade-reward-settlements.json',
  'blocato-arcade-progression-store.json',
  'blocato-arcade-liveops-store.json',
  'blocato-arcade-official-leaderboard.json',
  'blocato-offline-entitlements.json',
  'blocato-arcade-celebrations-store.json',
  'blocato-arcade-feedback-store.json',
] as const;

export type NetlifyPersistedStoreFile = (typeof NETLIFY_PERSISTED_STORE_FILES)[number];

/**
 * Detects whether the API is executing inside Netlify Functions / AWS Lambda.
 */
export function isNetlifyServerlessRuntime(
  env: Record<string, string | undefined> = process.env
): boolean {
  return Boolean(
    env.NETLIFY === 'true' ||
      env.NETLIFY_LOCAL === 'true' ||
      env.AWS_LAMBDA_FUNCTION_NAME ||
      env.NETLIFY_BLOBS_CONTEXT
  );
}

/**
 * Local scratch directory used by Netlify Functions before/after syncing durable state
 * to Netlify Blobs (`src/server/netlifyBlobBridge.ts`).
 */
export function getNetlifyStateDir(tmpDir: string = os.tmpdir()): string {
  return path.resolve(path.join(tmpDir, NETLIFY_STATE_DIR_NAME));
}

/**
 * Resolves a durable JSON store path with fail-closed enforcement in production (TR-004 / DEV-015):
 * - Priority 1: `explicitPath` (must not be inside `os.tmpdir()` when `NODE_ENV === 'production'` on standalone servers).
 * - Priority 2: `env[envVar]`.
 * - Priority 3: `path.join(env.BLOCATO_DATA_DIR || env.DATA_DIR, defaultFileName)`.
 * - On Netlify Functions: resolves into the Netlify Blob-synchronized state directory (`getNetlifyStateDir()`).
 * - In standalone `NODE_ENV === 'production'`: throws a fatal configuration error if no persistent path
 *   is configured or if the configured path resolves inside `os.tmpdir()`.
 * - Outside production (dev/test): falls back to `path.join(os.tmpdir(), defaultFileName)`.
 */
export function resolveDurableStorePath(options: DurableStorePathOptions): string {
  const env = options.env ?? process.env;
  const isProduction = env.NODE_ENV === 'production';
  const isNetlify = isNetlifyServerlessRuntime(env);

  const explicit = options.explicitPath?.trim();
  const specificEnv = env[options.envVar]?.trim();
  const sharedDataDir = (env.BLOCATO_DATA_DIR || env.DATA_DIR || '').trim();

  let chosenPath =
    explicit ||
    specificEnv ||
    (sharedDataDir ? path.join(sharedDataDir, options.defaultFileName) : '');

  if (!chosenPath) {
    if (isNetlify) {
      chosenPath = path.join(getNetlifyStateDir(), options.defaultFileName);
    } else if (isProduction) {
      throw new Error(
        `FATAL STORAGE CONFIG (DEV-015/TR-004): ${options.envVar} or BLOCATO_DATA_DIR must be configured to a persistent volume in production. Ephemeral os.tmpdir() storage is forbidden in production.`
      );
    } else {
      chosenPath = path.join(os.tmpdir(), options.defaultFileName);
    }
  }

  const resolved = path.resolve(chosenPath);
  const insideNetlifySyncDir =
    isNetlify && resolved.startsWith(getNetlifyStateDir() + path.sep);

  if (isProduction && !insideNetlifySyncDir && isPathInsideTempDir(resolved)) {
    throw new Error(
      `FATAL STORAGE CONFIG (DEV-015/TR-004): ${options.envVar} (${resolved}) resolves inside ephemeral OS temp storage (${os.tmpdir()}), which is forbidden in production.`
    );
  }

  return resolved;
}
