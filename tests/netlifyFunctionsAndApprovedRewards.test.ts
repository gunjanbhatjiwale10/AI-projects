/**
 * Netlify Functions API, Durable Blobs Bridge, PO-Approved Production Rewards,
 * and One-Tap Batch Score Queue Recovery Verification Suite
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { HandlerContext, HandlerEvent } from '@netlify/functions';
import { createNetlifyApiHandler, normalizeNetlifyApiPath } from '../netlify/functions/api.ts';
import {
  flushChangedStoresToBlobs,
  hydrateStoresFromBlobs,
  type BlobStoreAdapter,
} from '../src/server/netlifyBlobBridge.ts';
import {
  NETLIFY_PERSISTED_STORE_FILES,
  isNetlifyServerlessRuntime,
  resolveDurableStorePath,
} from '../src/server/durableStorageConfig.ts';
import {
  ACTIVE_COIN_ECONOMY_CONFIG,
  APPROVED_PRODUCTION_COIN_ECONOMY,
  ILLUSTRATIVE_COIN_ECONOMY_BUNDLE,
  evaluateProductionCoinIssuanceGate,
} from '../src/config/coinEconomyConfig.ts';
import {
  APPROVED_PRODUCTION_LIVE_OPS_CONFIG,
  evaluateLiveOpsProductionGate,
} from '../src/config/liveOpsConfig.ts';
import { MemoryCoinWalletStore } from '../src/server/coinWalletStore.ts';
import { MemoryProgressionStore } from '../src/server/progressionStore.ts';
import { MemoryLiveOpsStore } from '../src/server/liveOpsStore.ts';
import { DailyLuckyDrawPanel } from '../src/components/LiveOpsPanels.tsx';
import { SyncQueueManager, type PermanentSyncFailure } from '../src/sync/syncQueue.ts';
import { idbGetAllSyncItems, idbRemoveSyncItem } from '../src/storage/indexedDb.ts';

function createMemoryBlobStore(): BlobStoreAdapter & {
  data: Map<string, string>;
  setCalls: string[];
} {
  const data = new Map<string, string>();
  const setCalls: string[] = [];
  return {
    data,
    setCalls,
    async get(key: string) {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    async set(key: string, value: string) {
      setCalls.push(key);
      data.set(key, value);
    },
  };
}

function makeLambdaEvent(overrides: Partial<HandlerEvent> = {}): HandlerEvent {
  return {
    rawUrl: 'https://blocato-arcade.netlify.app/api/version',
    rawQuery: '',
    path: '/api/version',
    httpMethod: 'GET',
    headers: { host: 'blocato-arcade.netlify.app' },
    multiValueHeaders: {},
    queryStringParameters: {},
    multiValueQueryStringParameters: {},
    body: null,
    isBase64Encoded: false,
    ...overrides,
  };
}

const dummyContext = {
  callbackWaitsForEmptyEventLoop: false,
  functionName: 'api',
  functionVersion: '1',
  invokedFunctionArn: 'arn:aws:lambda:us-east-1:0:function:api',
  memoryLimitInMB: '1024',
  awsRequestId: 'req-test-1',
  logGroupName: '/aws/lambda/api',
  logStreamName: 'stream-1',
  getRemainingTimeInMillis: () => 10000,
  done: () => {},
  fail: () => {},
  succeed: () => {},
} as unknown as HandlerContext;

describe('Netlify Functions Deployment Routing & Durable Blobs Bridge', () => {
  it('configures netlify.toml with built-in Functions routing /api/* before SPA fallback and no-store cache', () => {
    const netlifyToml = fs.readFileSync(path.join(process.cwd(), 'netlify.toml'), 'utf8');
    expect(netlifyToml).toContain('functions = "netlify/functions"');
    expect(netlifyToml).toContain('node_bundler = "esbuild"');
    expect(netlifyToml).toContain('included_files = ["firebase-applet-config.json"]');
    expect(netlifyToml).toContain('from = "/api/*"');
    expect(netlifyToml).toContain('to = "/.netlify/functions/api/:splat"');
    expect(netlifyToml).toContain('force = true');
    expect(netlifyToml).toContain('Cache-Control = "no-store"');

    const apiIndex = netlifyToml.indexOf('from = "/api/*"');
    const spaIndex = netlifyToml.indexOf('from = "/*"');
    expect(apiIndex).toBeGreaterThan(-1);
    expect(spaIndex).toBeGreaterThan(apiIndex);
  });

  it('normalizes Netlify Function paths and serves /api/version, /api/liveops (401 JSON), and unknown routes (404 JSON)', async () => {
    expect(normalizeNetlifyApiPath('/.netlify/functions/api/liveops')).toBe('/api/liveops');
    expect(normalizeNetlifyApiPath('/.netlify/functions/api/sessions/verify')).toBe(
      '/api/sessions/verify'
    );
    expect(normalizeNetlifyApiPath('/.netlify/functions/api')).toBe('/api');
    expect(normalizeNetlifyApiPath('/api/version')).toBe('/api/version');

    const memStore = createMemoryBlobStore();
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blocato-nf-handler-'));
    try {
      const apiHandler = createNetlifyApiHandler({
        blobAdapterFactory: () => memStore,
        stateDir,
      });

      const versionRes = await apiHandler(
        makeLambdaEvent({ path: '/.netlify/functions/api/version' }),
        dummyContext
      );
      expect(versionRes?.statusCode).toBe(200);
      const versionBody = JSON.parse(versionRes?.body || '{}');
      expect(versionBody.ok).toBe(true);
      expect(versionBody.apiVersion).toBeTruthy();
      expect(memStore.setCalls).toHaveLength(0); // Read-only GET must perform zero blob writes

      const liveOpsUnauth = await apiHandler(
        makeLambdaEvent({ path: '/.netlify/functions/api/liveops' }),
        dummyContext
      );
      expect(liveOpsUnauth?.statusCode).toBe(401);
      const liveOpsBody = JSON.parse(liveOpsUnauth?.body || '{}');
      expect(liveOpsBody.error).toBeTruthy();

      const unknownRes = await apiHandler(
        makeLambdaEvent({ path: '/.netlify/functions/api/unknown-route-check' }),
        dummyContext
      );
      expect(unknownRes?.statusCode).toBe(404);
      const unknownBody = JSON.parse(unknownRes?.body || '{}');
      expect(unknownBody.code).toBe('API_ROUTE_NOT_FOUND');
    } finally {
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('hydrates stores from Netlify Blobs and flushes ONLY mutated store files across cold starts', async () => {
    const memStore = createMemoryBlobStore();
    const walletFile = NETLIFY_PERSISTED_STORE_FILES[1];
    expect(walletFile).toBe('blocato-arcade-coin-wallet-store.json');

    const coldDir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'blocato-blob-cold1-'));
    const coldDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'blocato-blob-cold2-'));

    try {
      // Request 1: cold start with empty blobs, mutate wallet store file, flush
      const baseline1 = await hydrateStoresFromBlobs(memStore, coldDir1);
      fs.writeFileSync(
        path.join(coldDir1, walletFile),
        JSON.stringify({ version: 1, users: { u_netlify: { balance: 120 } } }),
        'utf8'
      );
      const flushed1 = await flushChangedStoresToBlobs(memStore, baseline1);
      expect(flushed1.failedFiles).toEqual([]);
      expect(flushed1.flushedFiles).toEqual([walletFile]);
      expect(memStore.setCalls).toEqual([walletFile]);

      // Request 2: fresh cold-start directory hydrates mutated wallet state; read-only request flushes 0 blobs
      const baseline2 = await hydrateStoresFromBlobs(memStore, coldDir2);
      const hydrated = JSON.parse(fs.readFileSync(path.join(coldDir2, walletFile), 'utf8'));
      expect(hydrated.users.u_netlify.balance).toBe(120);

      const flushed2 = await flushChangedStoresToBlobs(memStore, baseline2);
      expect(flushed2.failedFiles).toEqual([]);
      expect(flushed2.flushedFiles).toEqual([]);
      expect(memStore.setCalls).toHaveLength(1);
    } finally {
      fs.rmSync(coldDir1, { recursive: true, force: true });
      fs.rmSync(coldDir2, { recursive: true, force: true });
    }
  });

  it('allows Netlify serverless storage resolution while keeping standalone production fail-closed', () => {
    expect(isNetlifyServerlessRuntime({ NETLIFY: 'true' })).toBe(true);
    expect(isNetlifyServerlessRuntime({ AWS_LAMBDA_FUNCTION_NAME: 'api' })).toBe(true);
    expect(isNetlifyServerlessRuntime({ NODE_ENV: 'production' })).toBe(false);

    const netlifyResolved = resolveDurableStorePath({
      envVar: 'BLOCATO_WALLET_STORE_PATH',
      defaultFileName: 'blocato-arcade-coin-wallet-store.json',
      env: { NODE_ENV: 'production', NETLIFY: 'true' },
    });
    expect(netlifyResolved).toContain('blocato-netlify-state');

    expect(() =>
      resolveDurableStorePath({
        envVar: 'BLOCATO_WALLET_STORE_PATH',
        defaultFileName: 'blocato-arcade-coin-wallet-store.json',
        env: { NODE_ENV: 'production' },
      })
    ).toThrow(/FATAL STORAGE CONFIG/);
  });
});

describe('PO-Approved Production Economy & Daily Draw Activation (Fail-Closed Preserved)', () => {
  it('activates PO-approved coin economy and Daily Draw in production while failing closed on null/illustrative/expired configs', () => {
    expect(APPROVED_PRODUCTION_COIN_ECONOMY?.approvalStatus).toBe('approved_production');
    expect(APPROVED_PRODUCTION_LIVE_OPS_CONFIG?.metadata.approvalStatus).toBe('approved_production');
    expect(APPROVED_PRODUCTION_LIVE_OPS_CONFIG?.metadata.approverId).toBe('gunjan.bhatjiwale@gmail.com');

    const activeEconomyGate = evaluateProductionCoinIssuanceGate(ACTIVE_COIN_ECONOMY_CONFIG, {
      NODE_ENV: 'production',
    });
    expect(activeEconomyGate.issuanceAllowed).toBe(true);

    const illustrativeEconomyGate = evaluateProductionCoinIssuanceGate(
      ILLUSTRATIVE_COIN_ECONOMY_BUNDLE,
      { NODE_ENV: 'production' }
    );
    expect(illustrativeEconomyGate.issuanceAllowed).toBe(false);

    const nowMs = Date.UTC(2026, 11, 10, 12, 0, 0);
    const activeLiveOpsGate = evaluateLiveOpsProductionGate(
      APPROVED_PRODUCTION_LIVE_OPS_CONFIG,
      { NODE_ENV: 'production' },
      nowMs
    );
    expect(activeLiveOpsGate.enabled).toBe(true);
    expect(activeLiveOpsGate.isDemoMode).toBe(false);
    expect(activeLiveOpsGate.approvalStatus).toBe('approved_production');

    // Fail-closed checks remain enforced
    expect(
      evaluateLiveOpsProductionGate(null, { NODE_ENV: 'production' }, nowMs).enabled
    ).toBe(false);
    expect(
      evaluateLiveOpsProductionGate(
        APPROVED_PRODUCTION_LIVE_OPS_CONFIG,
        { NODE_ENV: 'production' },
        Date.UTC(2028, 1, 1, 0, 0, 0)
      ).reason
    ).toBe('EXPIRED_PRODUCTION_REWARD_CONFIG');

    // SSR DailyLuckyDrawPanel renders published approved odds without ILLUSTRATIVE label
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore();
    const liveOpsStore = new MemoryLiveOpsStore(wallet, progression, {
      env: { NODE_ENV: 'production' },
    });
    const snapshot = liveOpsStore.getSnapshot('u_prod_draw', nowMs);
    expect(snapshot.dailyRewardsStatus).toBe('available');
    expect(snapshot.luckyDraw.canSpinToday).toBe(true);
    expect(snapshot.luckyDraw.isDemoMode).toBe(false);

    const html = renderToStaticMarkup(
      React.createElement(DailyLuckyDrawPanel, {
        isAuthenticated: true,
        onOpenAuth: () => {},
        liveOps: snapshot,
        liveOpsState: 'loaded',
        liveOpsError: null,
        busyKey: null,
        onSpin: async () => {},
      })
    );
    expect(html).toContain('Published Server Odds (100% Total · Approved Configuration)');
    expect(html).toContain('SPIN FREE DAILY DRAW');
    expect(html).not.toContain('ILLUSTRATIVE CONFIG');
    expect(html).not.toContain('NON-PRODUCTION DEMO MODE');
  });
});

describe('One-Tap Batch Score Queue Recovery (retryAllValidPermanentFailures)', () => {
  it('re-enqueues valid legacy items preserving exact idempotencyKeys and leaves permanently invalid items visible', async () => {
    const manager = new SyncQueueManager();
    const validKey1 = 'score_batch_valid_001';
    const validKey2 = 'score_batch_valid_002';
    const invalidKey = 'score_batch_invalid_003';

    const makeItem = (
      id: string,
      payload: Record<string, unknown>
    ): PermanentSyncFailure => ({
      id,
      idempotencyKey: id,
      type: 'submit_score',
      state: 'needs_review',
      payload,
      createdAt: Date.now() - 60_000,
      reason: 'The string did not match the expected pattern.',
      failedAt: Date.now() - 10_000,
      attempts: 3,
      errorCategory: 'malformed_response',
      errorCode: 'NON_JSON_RESPONSE',
      nextAction: 'Tap Retry once API is reachable.',
    });

    manager.seedReviewItemsForRecovery([
      makeItem(validKey1, {
        idempotencyKey: validKey1,
        localScoreId: 'loc_1',
        mode: 'marathon',
        claimedScore: 4200,
        claimedLines: 18,
        claimedLevel: 2,
        elapsedMs: 95_000,
        piecesDropped: 42,
        playerName: 'BlocatoPlayer',
        avatar: 'preset:ninja',
        date: '2026-12-09T12:00:00.000Z', // legacy ISO timestamp safely adapted to YYYY-MM-DD
        events: [],
        isVictory: false,
      }),
      makeItem(validKey2, {
        idempotencyKey: validKey2,
        localScoreId: 'loc_2',
        mode: 'ultra',
        claimedScore: 3100,
        claimedLines: 14,
        claimedLevel: 2,
        elapsedMs: 120_000,
        piecesDropped: 35,
        playerName: 'BlocatoPlayer',
        avatar: 'preset:ninja',
        date: '2026-12-09',
        events: [],
        isVictory: true,
      }),
      makeItem(invalidKey, {
        idempotencyKey: invalidKey,
        localScoreId: 'loc_3',
        mode: 'invalid_mode_xyz', // permanently invalid
        claimedScore: 999,
        claimedLines: 2,
        claimedLevel: 1,
        elapsedMs: 5_000,
        piecesDropped: 4,
        playerName: 'BlocatoPlayer',
        avatar: 'preset:ninja',
        date: '2026-12-09',
        events: [],
        isVictory: false,
      }),
    ]);

    const syncSpy = vi.spyOn(manager, 'syncNow').mockResolvedValue(null);
    try {
      const result = await manager.retryAllValidPermanentFailures({ autoFlush: true });
      expect(result.retriedCount).toBe(2);
      expect(result.skippedInvalidCount).toBe(1);
      expect(syncSpy).toHaveBeenCalledTimes(1);

      // Permanently invalid item stays visible in Needs Review — never silently dropped
      const status = manager.getStatus();
      expect(status.permanentFailures).toHaveLength(1);
      expect(status.permanentFailures[0].idempotencyKey).toBe(invalidKey);
      expect(status.permanentFailures[0].reconciliationDisposition).toBe('permanently_invalid');

      // Valid items are queued in outbox with EXACT original idempotencyKeys and unaltered scores
      const queued = await idbGetAllSyncItems();
      const q1 = queued.find((i) => i.id === validKey1);
      const q2 = queued.find((i) => i.id === validKey2);
      expect(q1).toBeDefined();
      expect(q2).toBeDefined();
      expect(q1?.payload.claimedScore).toBe(4200);
      expect(q1?.payload.date).toBe('2026-12-09');
      expect(q2?.payload.claimedScore).toBe(3100);
    } finally {
      syncSpy.mockRestore();
      await idbRemoveSyncItem(validKey1);
      await idbRemoveSyncItem(validKey2);
    }
  });
});
