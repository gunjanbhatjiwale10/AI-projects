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
  NETLIFY_PERSISTED_STORE_FILES,
} from './durableStorageConfig.ts';

export const NETLIFY_BLOB_STORE_NAME = 'blocato-arcade-state';

export interface BlobStoreAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export interface HydrationSnapshot {
  stateDir: string;
  hydratedFiles: string[];
  baselineHashes: Map<string, string>;
  blobsAvailable: boolean;
}

export interface FlushResult {
  flushedFiles: string[];
  failedFiles: string[];
}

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
 * Returns the live Netlify Blobs store adapter for the current Lambda invocation.
 * Returns null if running outside a Blobs-enabled Netlify environment (e.g. plain local dev).
 */
export function getDefaultNetlifyBlobAdapter(): BlobStoreAdapter | null {
  try {
    const store = getStore({
      name: NETLIFY_BLOB_STORE_NAME,
      consistency: 'strong',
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
 * Hydrates all durable store JSON files from Netlify Blobs into the local invocation state dir
 * before Express processes an API request, recording content hashes so only mutated files are
 * flushed back after the request completes.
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
    // Still capture existing local hashes so local tests remain consistent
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
    return { stateDir, hydratedFiles, baselineHashes, blobsAvailable: false };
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
        console.warn(`[NetlifyBlobBridge] Could not hydrate ${fileName}:`, err instanceof Error ? err.message : String(err));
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

  return { stateDir, hydratedFiles, baselineHashes, blobsAvailable };
}

/**
 * Flushes only store files whose contents changed during the request back to Netlify Blobs.
 * Zero writes occur on read-only requests (GET /api/liveops, GET /api/version, GET /api/health).
 */
export async function flushChangedStoresToBlobs(
  adapter: BlobStoreAdapter | null,
  snapshot: HydrationSnapshot,
  storeFiles: readonly string[] = NETLIFY_PERSISTED_STORE_FILES
): Promise<FlushResult> {
  const flushedFiles: string[] = [];
  const failedFiles: string[] = [];

  if (!adapter) {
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
