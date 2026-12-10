/**
 * Blocato® Arcade — Built-In Netlify Functions Serverless API Entrypoint
 *
 * Imports the serverless-safe Express API core (`src/server/apiApp.ts`) with zero Vite
 * or `import.meta.url` dependencies, normalizes both `/api/*` and `/.netlify/functions/api/*`
 * paths identically, auto-bootstraps the durable server signing secret in Netlify Blobs
 * (honoring an explicit `SESSION_SIGNING_SECRET` env override when provided), hydrates
 * durable JSON stores before handling requests, and flushes only mutated stores afterward.
 */

import serverless from 'serverless-http';
import { connectLambda } from '@netlify/blobs';
import type { Handler, HandlerContext, HandlerEvent, HandlerResponse } from '@netlify/functions';
import { app } from '../../src/server/apiApp.ts';
import { getNetlifyStateDir } from '../../src/server/durableStorageConfig.ts';
import {
  ensureNetlifySigningSecret,
  flushChangedStoresToBlobs,
  getDefaultNetlifyBlobAdapter,
  hydrateStoresFromBlobs,
  type BlobStoreAdapter,
} from '../../src/server/netlifyBlobBridge.ts';
import { observability } from '../../src/server/observability.ts';
import { createCorrelationId } from '../../src/contracts/scoreSubmissionContract.ts';

/**
 * Normalizes direct Netlify function invocation paths (`/.netlify/functions/api/...`)
 * into canonical `/api/...` paths expected by the Express router.
 */
export function normalizeNetlifyApiPath(rawPath: string | undefined): string {
  const pathStr = (rawPath || '/').trim() || '/';
  if (pathStr === '/.netlify/functions/api' || pathStr === '/.netlify/functions/api/') {
    return '/api';
  }
  if (pathStr.startsWith('/.netlify/functions/api/')) {
    return `/api/${pathStr.slice('/.netlify/functions/api/'.length)}`;
  }
  return pathStr;
}

export interface CreateNetlifyHandlerOptions {
  blobAdapterFactory?: () => BlobStoreAdapter | null;
  stateDir?: string;
}

export function createNetlifyApiHandler(options: CreateNetlifyHandlerOptions = {}): Handler {
  const serverlessFn =
    typeof serverless === 'function'
      ? serverless
      : (serverless as unknown as { default?: typeof serverless }).default;
  if (typeof serverlessFn !== 'function') {
    throw new Error('serverless-http adapter failed to resolve as a callable function.');
  }
  const serverlessApp = serverlessFn(app);

  return async (event: HandlerEvent, context: HandlerContext): Promise<HandlerResponse> => {
    const correlationId = createCorrelationId('nf');

    try {
      // Enable @netlify/blobs context for Netlify Functions v1 Lambda compatibility
      try {
        connectLambda(event as unknown as Parameters<typeof connectLambda>[0]);
      } catch {
        // Safe no-op in non-Lambda test invocations
      }

      const normalizedEvent: HandlerEvent = {
        ...event,
        path: normalizeNetlifyApiPath(event.path),
      };

      const blobAdapter = options.blobAdapterFactory
        ? options.blobAdapterFactory()
        : getDefaultNetlifyBlobAdapter();
      const stateDir = options.stateDir ?? getNetlifyStateDir();

      // 1. Ensure high-entropy server signing secret is active (env override -> Netlify Blobs)
      const signingStatus = await ensureNetlifySigningSecret(blobAdapter);

      // 2. Hydrate durable JSON stores from Netlify Blobs before handling the request
      const hydration = await hydrateStoresFromBlobs(blobAdapter, stateDir);

      // 3. Publish non-secret runtime/storage readiness to /api/health
      observability.setRuntimeStorageStatus({
        runtime: 'netlify_functions',
        storageMode: 'netlify_blobs',
        blobsReady: Boolean(blobAdapter && hydration.blobsAvailable),
        signingSecretSource: signingStatus.source,
        lastHydratedAt: new Date().toISOString(),
      });

      const response = (await serverlessApp(normalizedEvent, context)) as HandlerResponse;

      // 4. Flush only mutated stores back to Netlify Blobs before returning the response
      await flushChangedStoresToBlobs(blobAdapter, hydration);

      return response;
    } catch (error: unknown) {
      console.error(
        `[NetlifyApiHandler] Unhandled invocation error (${correlationId}):`,
        error instanceof Error ? error.message : String(error)
      );
      return {
        statusCode: 500,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Correlation-Id': correlationId,
          'X-Blocato-Api-Version': observability.getApiVersion(),
          'X-Blocato-Build-Id': observability.getBuildId(),
        },
        body: JSON.stringify({
          ok: false,
          code: 'SERVERLESS_INVOCATION_ERROR',
          error: 'The Blocato API encountered an unexpected server error. Please retry shortly.',
          correlationId,
        }),
      };
    }
  };
}

export const handler: Handler = createNetlifyApiHandler();
