/**
 * Netlify Functions API, Durable Blobs Bridge, PO-Approved Production Rewards,
 * and One-Tap Batch Score Queue Recovery Verification Suite
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { HandlerContext, HandlerEvent } from '@netlify/functions';
import {
  config as netlifyV2Config,
  createNetlifyApiHandler,
  createNetlifyV2ApiHandler,
  normalizeNetlifyApiPath,
} from '../netlify/functions/api.ts';
import { verifyFirebaseIdTokenWithCerts } from '../src/lib/firebase-admin.ts';
import {
  NETLIFY_SITE_SIGNING_SECRET_BLOB_KEY,
  ensureNetlifySigningSecret,
  flushChangedStoresToBlobs,
  hasStrongConsistencyBlobsContext,
  hydrateStoresFromBlobs,
  resolveStoreFilesForApiPath,
  type BlobStoreAdapter,
} from '../src/server/netlifyBlobBridge.ts';
import {
  clearRuntimeBootstrappedSigningSecret,
  resolveSessionSigningSecret,
} from '../src/server/security.ts';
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
  it('configures Netlify Functions v2 ESM routing (/api and /api/*) with SPA fallback and no-store cache', () => {
    const netlifyToml = fs.readFileSync(path.join(process.cwd(), 'netlify.toml'), 'utf8');
    expect(netlifyToml).toContain('functions = "netlify/functions"');
    expect(netlifyToml).toContain('node_bundler = "esbuild"');
    expect(netlifyToml).toContain('external_node_modules = ["express", "serverless-http", "@google/genai"]');
    expect(netlifyToml).toContain('included_files = ["firebase-applet-config.json"]');
    expect(netlifyToml).toContain('from = "/*"');
    expect(netlifyToml).toContain('to = "/index.html"');
    expect(netlifyToml).toContain('Cache-Control = "no-store"');

    // Functions v2 requires ESM (root package.json "type": "module"); no CJS override file
    expect(fs.existsSync(path.join(process.cwd(), 'netlify/functions/package.json'))).toBe(false);
    expect(netlifyV2Config.path).toEqual(['/api', '/api/*']);
  });

  it('detects strong-consistency Blobs context safely and scopes store hydration per API route', () => {
    const withUncached = Buffer.from(
      JSON.stringify({
        siteID: 'site-1',
        token: 'tok-1',
        edgeURL: 'https://edge.netlify.test',
        uncachedEdgeURL: 'https://uncached.netlify.test',
      }),
      'utf8'
    ).toString('base64');
    const v1WithoutUncached = Buffer.from(
      JSON.stringify({
        siteID: 'site-1',
        token: 'tok-1',
        edgeURL: 'https://edge.netlify.test',
      }),
      'utf8'
    ).toString('base64');

    expect(hasStrongConsistencyBlobsContext({ NETLIFY_BLOBS_CONTEXT: withUncached }, undefined)).toBe(true);
    expect(hasStrongConsistencyBlobsContext({ NETLIFY_BLOBS_CONTEXT: v1WithoutUncached }, undefined)).toBe(false);
    expect(hasStrongConsistencyBlobsContext({}, undefined)).toBe(false);

    // Per-route scoping avoids hydrating unrelated stores
    expect(resolveStoreFilesForApiPath('/api/health')).toEqual([]);
    expect(resolveStoreFilesForApiPath('/api/version')).toEqual([]);
    expect(resolveStoreFilesForApiPath('/api/sessions/start')).toEqual([
      'blocato-arcade-session-store.json',
    ]);
    expect(resolveStoreFilesForApiPath('/api/leaderboards/official')).toEqual([
      'blocato-arcade-official-leaderboard.json',
    ]);
    expect(resolveStoreFilesForApiPath('/api/sessions/verify')).toContain(
      'blocato-arcade-coin-wallet-store.json'
    );
    expect(resolveStoreFilesForApiPath('/api/sessions/verify')).toContain(
      'blocato-arcade-official-leaderboard.json'
    );
  });

  it('serves Netlify Functions v2 Web Request/Response and preserves Official Global Leaderboard & wallet across cold starts', async () => {
    const { FileBackedOfficialLeaderboardStore } = await import(
      '../src/server/officialLeaderboardStore.ts'
    );
    const { FileBackedCoinWalletStore } = await import('../src/server/coinWalletStore.ts');

    const memStore = createMemoryBlobStore();
    const coldDir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'blocato-nf2-cold1-'));
    const coldDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'blocato-nf2-cold2-'));

    try {
      // Container 1: record verified score + credit wallet, then flush to Netlify Blobs
      const snap1 = await hydrateStoresFromBlobs(memStore, coldDir1, [
        'blocato-arcade-official-leaderboard.json',
        'blocato-arcade-coin-wallet-store.json',
      ]);
      const lbStore1 = new FileBackedOfficialLeaderboardStore({
        filePath: path.join(coldDir1, 'blocato-arcade-official-leaderboard.json'),
      });
      const lbSave = lbStore1.recordVerifiedScore({
        sessionId: 'sess_nf2_1',
        userId: 'uid_nf2_player',
        playerName: 'GunjanPro',
        avatar: 'preset:ninja',
        mode: 'marathon',
        verifiedScore: 12450,
        lines: 42,
        level: 5,
        elapsedMs: 185000,
        verificationSignature: 'a'.repeat(64),
        rulesetVersion: 'v2.6',
        date: '2026-12-10',
        createdAtMs: Date.now() - 5000,
        revived: false,
        reviveCount: 0,
      });
      expect(lbSave.saved).toBe(true);

      const walletStore1 = new FileBackedCoinWalletStore({
        filePath: path.join(coldDir1, 'blocato-arcade-coin-wallet-store.json'),
      });
      const creditOutcome = walletStore1.creditProgramRewardAtomically({
        userId: 'uid_nf2_player',
        sessionId: 'sess_nf2_1',
        idempotencyKey: 'nf2_cold_test_credit_1',
        type: 'lucky_draw_reward',
        amount: 85,
        referenceId: 'draw_nf2_1',
        label: 'Cold-start persistence verification',
      });
      expect(creditOutcome.ok).toBe(true);
      expect(creditOutcome.balance).toBe(85);

      const flush1 = await flushChangedStoresToBlobs(memStore, snap1);
      expect(flush1.failedFiles).toEqual([]);
      expect(flush1.flushedFiles).toContain('blocato-arcade-official-leaderboard.json');
      expect(flush1.flushedFiles).toContain('blocato-arcade-coin-wallet-store.json');

      // Container 2 (brand-new cold start): hydrate from Netlify Blobs and verify ZERO data loss
      const snap2 = await hydrateStoresFromBlobs(memStore, coldDir2, [
        'blocato-arcade-official-leaderboard.json',
        'blocato-arcade-coin-wallet-store.json',
      ]);
      expect(snap2.blobsAvailable).toBe(true);

      const lbStore2 = new FileBackedOfficialLeaderboardStore({
        filePath: path.join(coldDir2, 'blocato-arcade-official-leaderboard.json'),
      });
      const lbPage = lbStore2.queryLeaderboard({
        mode: 'marathon',
        page: 1,
        pageSize: 15,
        cycle: 'all_time',
      });
      expect(lbPage.totalCount).toBe(1);
      expect(lbPage.entries[0]?.playerName).toBe('GunjanPro');
      expect(lbPage.entries[0]?.verifiedScore).toBe(12450);
      expect(lbPage.entries[0]?.validationStatus).toBe('verified');

      const walletStore2 = new FileBackedCoinWalletStore({
        filePath: path.join(coldDir2, 'blocato-arcade-coin-wallet-store.json'),
      });
      const walletSnap = walletStore2.getWallet('uid_nf2_player');
      expect(walletSnap.balance).toBe(85);

      // Verify Netlify Functions v2 Web Request -> Response pipeline live
      const v2Handler = createNetlifyV2ApiHandler({
        blobAdapterFactory: () => memStore,
        stateDir: coldDir2,
      });

      const healthRes = await v2Handler(
        new Request('https://blocato-arcade.netlify.app/api/health', { method: 'GET' })
      );
      expect(healthRes.status).toBe(200);
      const healthBody = (await healthRes.json()) as {
        status: string;
        runtime?: { blobsReady?: boolean; storageMode?: string };
      };
      expect(healthBody.status).toBe('healthy');
      expect(healthBody.runtime?.blobsReady).toBe(true);
      expect(healthBody.runtime?.storageMode).toBe('netlify_blobs');

      const versionRes = await v2Handler(
        new Request('https://blocato-arcade.netlify.app/api/version', { method: 'GET' })
      );
      expect(versionRes.status).toBe(200);
      const versionBody = (await versionRes.json()) as { ok: boolean; apiVersion: string };
      expect(versionBody.ok).toBe(true);
      expect(versionBody.apiVersion).toBeTruthy();

      const unknownRes = await v2Handler(
        new Request('https://blocato-arcade.netlify.app/api/nonexistent-v2-check', { method: 'GET' })
      );
      expect(unknownRes.status).toBe(404);
    } finally {
      fs.rmSync(coldDir1, { recursive: true, force: true });
      fs.rmSync(coldDir2, { recursive: true, force: true });
    }
  });

  it('bundles netlify/functions/api.ts in both ESM and CJS with zero dynamic __require calls and no firebase-admin runtime', async () => {
    for (const format of ['esm', 'cjs'] as const) {
      const result = await esbuild.build({
        entryPoints: ['netlify/functions/api.ts'],
        bundle: true,
        write: false,
        platform: 'node',
        target: 'node22',
        format,
        external: ['express', 'serverless-http', '@google/genai'],
      });
      const output = result.outputFiles[0]?.text || '';
      expect(output.length).toBeGreaterThan(1000);
      expect(output).not.toContain('__require(');
      expect(output).not.toContain('firebase-admin/app');
      expect(output).not.toContain('firebase-admin/auth');
    }
  });

  it('cryptographically verifies RS256 Firebase ID tokens and rejects tampered, expired, or wrong-audience tokens', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const toB64Url = (input: string | Buffer) =>
      Buffer.from(input)
        .toString('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');

    const signJwt = (header: Record<string, unknown>, payload: Record<string, unknown>) => {
      const h = toB64Url(JSON.stringify(header));
      const p = toB64Url(JSON.stringify(payload));
      const sig = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`, 'utf8'), privateKey);
      return `${h}.${p}.${toB64Url(sig)}`;
    };

    const nowSec = 1_800_000_000;
    const projectId = 'steam-tine-083d0';
    const certs = { kid_test_1: publicKey };

    const validToken = signJwt(
      { alg: 'RS256', typ: 'JWT', kid: 'kid_test_1' },
      {
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        sub: 'uid_verified_123',
        email: 'player@example.com',
        email_verified: true,
        iat: nowSec - 10,
        auth_time: nowSec - 10,
        exp: nowSec + 3600,
      }
    );

    const decoded = verifyFirebaseIdTokenWithCerts(validToken, certs, projectId, nowSec);
    expect(decoded.uid).toBe('uid_verified_123');
    expect(decoded.email_verified).toBe(true);

    // Tampered payload rejected
    const [h, , s] = validToken.split('.');
    const forgedPayload = toB64Url(
      JSON.stringify({
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        sub: 'uid_attacker',
        iat: nowSec - 10,
        exp: nowSec + 3600,
      })
    );
    expect(() =>
      verifyFirebaseIdTokenWithCerts(`${h}.${forgedPayload}.${s}`, certs, projectId, nowSec)
    ).toThrow(/signature/i);

    // Expired token rejected
    const expiredToken = signJwt(
      { alg: 'RS256', typ: 'JWT', kid: 'kid_test_1' },
      {
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        sub: 'uid_verified_123',
        iat: nowSec - 7200,
        exp: nowSec - 1,
      }
    );
    expect(() =>
      verifyFirebaseIdTokenWithCerts(expiredToken, certs, projectId, nowSec)
    ).toThrow(/expired/i);

    // Wrong audience rejected
    const wrongAudToken = signJwt(
      { alg: 'RS256', typ: 'JWT', kid: 'kid_test_1' },
      {
        aud: 'wrong-project',
        iss: `https://securetoken.google.com/${projectId}`,
        sub: 'uid_verified_123',
        iat: nowSec - 10,
        exp: nowSec + 3600,
      }
    );
    expect(() =>
      verifyFirebaseIdTokenWithCerts(wrongAudToken, certs, projectId, nowSec)
    ).toThrow(/audience/i);

    // Unsupported algorithm rejected
    const noneAlgToken = `${toB64Url(JSON.stringify({ alg: 'none', kid: 'kid_test_1' }))}.${toB64Url(
      JSON.stringify({
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        sub: 'uid_verified_123',
        iat: nowSec - 10,
        exp: nowSec + 3600,
      })
    )}.${toB64Url('forged')}`;
    expect(() =>
      verifyFirebaseIdTokenWithCerts(noneAlgToken, certs, projectId, nowSec)
    ).toThrow(/RS256/i);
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
      // Read-only GET must perform zero game-state store blob writes (at most one-time signing secret bootstrap)
      const stateWritesAfterFirst = memStore.setCalls.filter(
        (key) => key !== NETLIFY_SITE_SIGNING_SECRET_BLOB_KEY
      );
      expect(stateWritesAfterFirst).toHaveLength(0);
      const writesBeforeSecondGet = memStore.setCalls.length;

      const liveOpsUnauth = await apiHandler(
        makeLambdaEvent({ path: '/.netlify/functions/api/liveops' }),
        dummyContext
      );
      expect(liveOpsUnauth?.statusCode).toBe(401);
      expect(memStore.setCalls.length).toBe(writesBeforeSecondGet); // Subsequent read-only requests do zero writes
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

  it('auto-bootstraps durable signing secret in Netlify Blobs, honors env override, and serves healthy /api/health without leaking secrets', async () => {
    clearRuntimeBootstrappedSigningSecret();
    const blobStore = createMemoryBlobStore();
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blocato-nf-health-'));

    try {
      // 1. First bootstrap creates and persists 256-bit secret in Netlify Blobs
      const first = await ensureNetlifySigningSecret(blobStore, {
        NODE_ENV: 'production',
        NETLIFY: 'true',
      });
      expect(first.configured).toBe(true);
      expect(first.source).toBe('netlify_blobs');
      expect(first.createdNew).toBe(true);
      expect(blobStore.data.has(NETLIFY_SITE_SIGNING_SECRET_BLOB_KEY)).toBe(true);
      const storedObj = JSON.parse(blobStore.data.get(NETLIFY_SITE_SIGNING_SECRET_BLOB_KEY)!);
      expect(typeof storedObj.secret).toBe('string');
      expect(storedObj.secret.length).toBe(64);

      // 2. Second cold-start reuses the persisted secret without rotating it
      clearRuntimeBootstrappedSigningSecret();
      const second = await ensureNetlifySigningSecret(blobStore, {
        NODE_ENV: 'production',
        NETLIFY: 'true',
      });
      expect(second.configured).toBe(true);
      expect(second.source).toBe('netlify_blobs');
      expect(second.createdNew).toBe(false);
      expect(resolveSessionSigningSecret()).toBe(storedObj.secret);

      // 3. Explicit SESSION_SIGNING_SECRET env var always takes precedence
      const envOverride = await ensureNetlifySigningSecret(blobStore, {
        NODE_ENV: 'production',
        NETLIFY: 'true',
        SESSION_SIGNING_SECRET: 'EnvOverride_9876543210_ABCDEF_zyxwvut',
      });
      expect(envOverride.source).toBe('env');
      expect(envOverride.createdNew).toBe(false);

      // 4. Standalone non-Netlify production still fails closed when secret is missing
      expect(() => resolveSessionSigningSecret({ NODE_ENV: 'production' })).toThrow(
        /FATAL SECURITY CONFIG/
      );

      // 5. /api/health through Netlify handler reports healthy + blobsReady without leaking any secret
      const handler = createNetlifyApiHandler({
        blobAdapterFactory: () => blobStore,
        stateDir,
      });
      const res = await handler(
        {
          httpMethod: 'GET',
          path: '/.netlify/functions/api/health',
          headers: {},
          multiValueHeaders: {},
          queryStringParameters: null,
          multiValueQueryStringParameters: null,
          body: null,
          isBase64Encoded: false,
          rawUrl: 'https://blocato.netlify.app/api/health',
          rawQuery: '',
        } as HandlerEvent,
        {} as HandlerContext
      );
      expect(res?.statusCode).toBe(200);
      const rawBody = res?.body || '';
      expect(rawBody).not.toContain(storedObj.secret);
      const parsed = JSON.parse(rawBody);
      expect(parsed.status).toBe('healthy');
      expect(parsed.runtime?.runtime).toBe('netlify_functions');
      expect(parsed.runtime?.storageMode).toBe('netlify_blobs');
      expect(parsed.runtime?.blobsReady).toBe(true);
      expect(parsed.liveOpsGate?.enabled).toBe(true);
    } finally {
      clearRuntimeBootstrappedSigningSecret();
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('auto-reconciles and retries valid queued scores once on healthy API reconnect without looping', async () => {
    const manager = new SyncQueueManager();
    const acceptedKey = 'score_autorec_acc_001';
    const retryKey = 'score_autorec_ret_002';
    const invalidKey = 'score_autorec_inv_003';

    const makeReview = (id: string, payload: Record<string, unknown>): PermanentSyncFailure => ({
      id,
      idempotencyKey: id,
      type: 'submit_score',
      payload,
      reason: 'Previous HTTP 502 while API was unavailable',
      attempts: 1,
      createdAt: Date.now() - 30_000,
      failedAt: Date.now() - 10_000,
      state: 'needs_review',
      errorCategory: 'server_error',
      errorCode: 'HTTP_502',
      httpStatus: 502,
      endpointPath: '/api/sessions/verify',
      nextAction: 'Retry once API is reachable.',
    });

    (
      manager as unknown as {
        updateStatus: (partial: Record<string, unknown>) => void;
      }
    ).updateStatus({
      online: true,
      apiReachable: true,
      apiVersionMismatch: null,
      permanentFailures: [
        makeReview(acceptedKey, {
          idempotencyKey: acceptedKey,
          localScoreId: 'loc_ar_1',
          mode: 'marathon',
          claimedScore: 1800,
          claimedLines: 10,
          claimedLevel: 1,
          elapsedMs: 45_000,
          piecesDropped: 20,
          playerName: 'BlocatoPlayer',
          avatar: 'preset:ninja',
          date: '2026-12-09',
          events: [],
          isVictory: false,
        }),
        makeReview(retryKey, {
          idempotencyKey: retryKey,
          localScoreId: 'loc_ar_2',
          mode: 'ultra',
          claimedScore: 2600,
          claimedLines: 12,
          claimedLevel: 2,
          elapsedMs: 120_000,
          piecesDropped: 30,
          playerName: 'BlocatoPlayer',
          avatar: 'preset:ninja',
          date: '2026-12-09T11:30:00.000Z',
          events: [],
          isVictory: true,
        }),
        makeReview(invalidKey, {
          idempotencyKey: invalidKey,
          localScoreId: 'loc_ar_3',
          mode: 'broken_mode',
          claimedScore: 500,
          claimedLines: 1,
          claimedLevel: 1,
          elapsedMs: 5_000,
          piecesDropped: 3,
          playerName: 'BlocatoPlayer',
          avatar: 'preset:ninja',
          date: '2026-12-09',
          events: [],
          isVictory: false,
        }),
      ],
    });

    const flushSpy = vi.spyOn(manager, 'flush').mockResolvedValue(null);
    const serverChecker = vi.fn(async () => ({
      ok: true,
      results: [
        {
          idempotencyKey: acceptedKey,
          sessionId: null,
          serverStatus: 'accepted_by_server' as const,
          scoreReference: 'srv_score_101',
        },
      ],
    }));

    try {
      const firstRun = await manager.maybeAutoRecoverPermanentFailures({
        userIdOverride: 'u_autorec_1',
        serverChecker,
      });
      expect(firstRun.attempted).toBe(true);
      expect(firstRun.reconciledAccepted).toBe(1);
      expect(firstRun.retriedValid).toBe(1);
      expect(firstRun.remainingReview).toBe(1);
      expect(firstRun.summary).toContain('Auto-recovered 2 queued items');
      expect(flushSpy).toHaveBeenCalledTimes(1);
      expect(manager.getStatus().permanentFailures).toHaveLength(1);
      expect(manager.getStatus().permanentFailures[0].idempotencyKey).toBe(invalidKey);

      // Re-running with the same remaining invalid list must NOT loop endlessly
      const secondRun = await manager.maybeAutoRecoverPermanentFailures({
        userIdOverride: 'u_autorec_1',
        serverChecker,
      });
      // Since permanentFailures changed from 3 to 1 (invalid only), a second check runs at most once
      // and a third check with the same signature is skipped
      const thirdRun = await manager.maybeAutoRecoverPermanentFailures({
        userIdOverride: 'u_autorec_1',
        serverChecker,
      });
      expect(secondRun.remainingReview).toBe(1);
      expect(thirdRun.attempted).toBe(false);
    } finally {
      flushSpy.mockRestore();
      await idbRemoveSyncItem(retryKey);
    }
  });
});
