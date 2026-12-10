/**
 * Blocato® Arcade — Built-In Netlify Functions v2 Serverless API Entrypoint
 *
 * Uses Netlify Functions v2 (`export default (req: Request, context: Context)` + `config.path`)
 * so Netlify natively provides `NETLIFY_BLOBS_CONTEXT` with `uncachedEdgeURL` for true strong
 * consistency across all invocations (preventing `BlobsConsistencyError` and container drift).
 *
 * Imports the serverless-safe Express API core (`src/server/apiApp.ts`) with zero Vite
 * or `firebase-admin` runtime dependencies, scopes Blob hydration/flushing per route,
 * and auto-bootstraps the durable 256-bit signing secret in Netlify Blobs.
 */

import serverless from 'serverless-http';
import { connectLambda } from '@netlify/blobs';
import type {
  Config,
  Context,
  Handler,
  HandlerContext,
  HandlerEvent,
  HandlerResponse,
} from '@netlify/functions';
import { app } from '../../src/server/apiApp.ts';
import { getNetlifyStateDir } from '../../src/server/durableStorageConfig.ts';
import {
  ensureNetlifySigningSecret,
  flushChangedStoresToBlobs,
  getDefaultNetlifyBlobAdapter,
  hydrateStoresFromBlobs,
  resolveStoreFilesForApiPath,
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

function resolveServerlessAdapter() {
  const serverlessFn =
    typeof serverless === 'function'
      ? serverless
      : (serverless as unknown as { default?: typeof serverless }).default;
  if (typeof serverlessFn !== 'function') {
    throw new Error('serverless-http adapter failed to resolve as a callable function.');
  }
  return serverlessFn(app);
}

async function webRequestToLambdaEvent(request: Request): Promise<HandlerEvent> {
  const url = new URL(request.url);
  const normalizedPath = normalizeNetlifyApiPath(url.pathname);

  const headers: Record<string, string> = {};
  const multiValueHeaders: Record<string, string[]> = {};
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    headers[lower] = value;
    multiValueHeaders[lower] = [...(multiValueHeaders[lower] || []), value];
  });
  if (!headers.host && url.host) {
    headers.host = url.host;
    multiValueHeaders.host = [url.host];
  }

  const queryStringParameters: Record<string, string> = {};
  const multiValueQueryStringParameters: Record<string, string[]> = {};
  url.searchParams.forEach((value, key) => {
    queryStringParameters[key] = value;
    multiValueQueryStringParameters[key] = [...(multiValueQueryStringParameters[key] || []), value];
  });

  let body: string | null = null;
  let isBase64Encoded = false;
  const method = (request.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    const rawBuffer = Buffer.from(await request.arrayBuffer());
    if (rawBuffer.byteLength > 0) {
      const contentType = (headers['content-type'] || '').toLowerCase();
      const isTextLike =
        !contentType ||
        contentType.includes('json') ||
        contentType.includes('text/') ||
        contentType.includes('application/x-www-form-urlencoded') ||
        contentType.includes('xml');
      if (isTextLike) {
        body = rawBuffer.toString('utf8');
        isBase64Encoded = false;
      } else {
        body = rawBuffer.toString('base64');
        isBase64Encoded = true;
      }
    }
  }

  return {
    rawUrl: request.url,
    rawQuery: url.search.startsWith('?') ? url.search.slice(1) : '',
    path: normalizedPath,
    httpMethod: method,
    headers,
    multiValueHeaders,
    queryStringParameters,
    multiValueQueryStringParameters,
    body,
    isBase64Encoded,
  };
}

function lambdaResponseToWebResponse(res: HandlerResponse): Response {
  const responseHeaders = new Headers();

  if (res.headers) {
    for (const [key, value] of Object.entries(res.headers)) {
      if (value !== undefined) {
        responseHeaders.set(key, String(value));
      }
    }
  }
  if (res.multiValueHeaders) {
    for (const [key, values] of Object.entries(res.multiValueHeaders)) {
      if (Array.isArray(values) && values.length > 0) {
        responseHeaders.delete(key);
        for (const v of values) {
          responseHeaders.append(key, String(v));
        }
      }
    }
  }

  const rawBody = res.body ?? '';
  const bodyPayload =
    res.isBase64Encoded && typeof rawBody === 'string'
      ? Buffer.from(rawBody, 'base64')
      : rawBody;

  return new Response(bodyPayload, {
    status: res.statusCode || 200,
    headers: responseHeaders,
  });
}

function createMinimalLambdaContext(netlifyContext?: Partial<Context>): HandlerContext {
  return {
    callbackWaitsForEmptyEventLoop: false,
    functionName: 'api',
    functionVersion: '2',
    invokedFunctionArn: 'arn:aws:lambda:us-east-1:0:function:api',
    memoryLimitInMB: '1024',
    awsRequestId: netlifyContext?.requestId || createCorrelationId('nf2'),
    logGroupName: '/netlify/functions/api',
    logStreamName: 'v2',
    getRemainingTimeInMillis: () => 25000,
    done: () => {},
    fail: () => {},
    succeed: () => {},
  } as unknown as HandlerContext;
}

/**
 * Shared execution pipeline for both Netlify Functions v2 (Web Request/Response)
 * and compatibility Lambda invocations.
 */
async function executeApiWithBlobs(
  serverlessApp: ReturnType<typeof resolveServerlessAdapter>,
  normalizedEvent: HandlerEvent,
  lambdaContext: HandlerContext,
  options: CreateNetlifyHandlerOptions
): Promise<HandlerResponse> {
  const blobAdapter = options.blobAdapterFactory
    ? options.blobAdapterFactory()
    : getDefaultNetlifyBlobAdapter();
  const stateDir = options.stateDir ?? getNetlifyStateDir();
  const scopedStoreFiles = resolveStoreFilesForApiPath(normalizedEvent.path);

  // 1. Ensure high-entropy server signing secret is active (env override -> cached/Netlify Blobs)
  const signingStatus = await ensureNetlifySigningSecret(blobAdapter);

  // 2. Hydrate only the store files needed for this route from strongly-consistent Netlify Blobs
  const hydration = await hydrateStoresFromBlobs(blobAdapter, stateDir, scopedStoreFiles);

  // 3. Publish non-secret runtime/storage readiness to /api/health
  const blobsReady = Boolean(
    blobAdapter &&
      hydration.blobsAvailable &&
      (scopedStoreFiles.length > 0 ||
        signingStatus.source === 'netlify_blobs' ||
        signingStatus.source === 'env')
  );
  observability.setRuntimeStorageStatus({
    runtime: 'netlify_functions',
    storageMode: 'netlify_blobs',
    blobsReady,
    signingSecretSource: signingStatus.source,
    lastHydratedAt: new Date().toISOString(),
  });

  const response = (await serverlessApp(normalizedEvent, lambdaContext)) as HandlerResponse;

  // 4. Flush only mutated store files back to Netlify Blobs before returning the response
  const flushResult = await flushChangedStoresToBlobs(blobAdapter, hydration, scopedStoreFiles);
  if (flushResult.failedFiles.length > 0) {
    observability.setRuntimeStorageStatus({
      runtime: 'netlify_functions',
      storageMode: 'netlify_blobs',
      blobsReady: false,
      signingSecretSource: signingStatus.source,
      lastHydratedAt: new Date().toISOString(),
    });
  }

  return response;
}

/**
 * Netlify Functions v2 handler factory (Web standard Request -> Response).
 */
export function createNetlifyV2ApiHandler(
  options: CreateNetlifyHandlerOptions = {}
): (request: Request, context?: Context) => Promise<Response> {
  const serverlessApp = resolveServerlessAdapter();

  return async (request: Request, context?: Context): Promise<Response> => {
    const correlationId = createCorrelationId('nf');
    try {
      const normalizedEvent = await webRequestToLambdaEvent(request);
      const lambdaContext = createMinimalLambdaContext(context);
      const response = await executeApiWithBlobs(
        serverlessApp,
        normalizedEvent,
        lambdaContext,
        options
      );
      return lambdaResponseToWebResponse(response);
    } catch (error: unknown) {
      console.error(
        `[NetlifyApiHandler] Unhandled v2 invocation error (${correlationId}):`,
        error instanceof Error ? error.message : String(error)
      );
      return new Response(
        JSON.stringify({
          ok: false,
          code: 'SERVERLESS_INVOCATION_ERROR',
          error: 'The Blocato API encountered an unexpected server error. Please retry shortly.',
          correlationId,
        }),
        {
          status: 500,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Correlation-Id': correlationId,
            'X-Blocato-Api-Version': observability.getApiVersion(),
            'X-Blocato-Build-Id': observability.getBuildId(),
          },
        }
      );
    }
  };
}

/**
 * Lambda-event compatibility handler factory (used by automated integration tests).
 */
export function createNetlifyApiHandler(options: CreateNetlifyHandlerOptions = {}): Handler {
  const serverlessApp = resolveServerlessAdapter();

  return async (event: HandlerEvent, context: HandlerContext): Promise<HandlerResponse> => {
    const correlationId = createCorrelationId('nf');
    try {
      try {
        connectLambda(event as unknown as Parameters<typeof connectLambda>[0]);
      } catch {
        // Safe no-op in non-Lambda test invocations
      }

      const normalizedEvent: HandlerEvent = {
        ...event,
        path: normalizeNetlifyApiPath(event.path),
      };

      return await executeApiWithBlobs(serverlessApp, normalizedEvent, context, options);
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

// Netlify Functions v2 native default export + declarative `/api/*` routing
export default createNetlifyV2ApiHandler();

export const config: Config = {
  path: ['/api', '/api/*'],
};
