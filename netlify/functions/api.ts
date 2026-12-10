/**
 * Blocato® Arcade — Built-In Netlify Functions Serverless API Entrypoint
 *
 * Wraps the shared Express application (`server.ts`) using `serverless-http`,
 * normalizes both `/api/*` and `/.netlify/functions/api/*` paths identically,
 * and synchronizes server-authoritative stores with Netlify Blobs on every request.
 */

import serverless from 'serverless-http';
import { connectLambda } from '@netlify/blobs';
import type { Handler, HandlerContext, HandlerEvent, HandlerResponse } from '@netlify/functions';
import { app } from '../../server.ts';
import { getNetlifyStateDir } from '../../src/server/durableStorageConfig.ts';
import {
  flushChangedStoresToBlobs,
  getDefaultNetlifyBlobAdapter,
  hydrateStoresFromBlobs,
  type BlobStoreAdapter,
} from '../../src/server/netlifyBlobBridge.ts';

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
  const serverlessApp = serverless(app);

  return async (event: HandlerEvent, context: HandlerContext): Promise<HandlerResponse> => {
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

    // Hydrate durable stores from Netlify Blobs before handling the request
    const hydration = await hydrateStoresFromBlobs(blobAdapter, stateDir);

    const response = (await serverlessApp(normalizedEvent, context)) as HandlerResponse;

    // Flush only mutated stores back to Netlify Blobs before returning the response
    await flushChangedStoresToBlobs(blobAdapter, hydration);

    return response;
  };
}

export const handler: Handler = createNetlifyApiHandler();
