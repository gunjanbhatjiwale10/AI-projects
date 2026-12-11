/**
 * Automated verification for:
 * 1. Server-side Admin RBAC (verified operator email + custom claims)
 * 2. Durable Celebration Push & Player Feedback stores + Global Overview aggregation
 * 3. Express API auth enforcement and public celebration/feedback endpoints
 * 4. Ultra-clean player HomeScreen (zero sync status bar/clutter, 4 modes, optional Celebration Banner)
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { isAdminOperatorUser } from '../src/server/security.ts';
import {
  FileBackedCelebrationsStore,
  FileBackedFeedbackStore,
  buildAdminGlobalOverview,
} from '../src/server/adminCommunityStore.ts';
import { app } from '../src/server/apiApp.ts';
import { HomeScreen } from '../src/components/HomeScreen.tsx';
import { THEMES } from '../src/utils/themes.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function callExpress(
  method: string,
  urlPath: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('Failed to bind test server'));
        return;
      }
      const payload = body !== undefined ? JSON.stringify(body) : undefined;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: addr.port,
          path: urlPath,
          method,
          headers: {
            Accept: 'application/json',
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
            ...headers,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            let parsed: any = null;
            try {
              parsed = raw ? JSON.parse(raw) : null;
            } catch {
              parsed = raw;
            }
            server.close(() => resolve({ status: res.statusCode || 0, json: parsed }));
          });
        }
      );
      req.on('error', (err) => {
        server.close(() => reject(err));
      });
      if (payload) req.write(payload);
      req.end();
    });
  });
}

describe('Admin RBAC, Celebrations, Feedback & Clean Player Home', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTempDir('blocato-admin-community-');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('grants admin access strictly to verified owner email or verified admin custom claims', () => {
    expect(
      isAdminOperatorUser({
        uid: 'u1',
        email: 'gunjan.bhatjiwale@gmail.com',
        email_verified: true,
      } as any)
    ).toBe(true);

    // Unverified email must be rejected even if email string matches
    expect(
      isAdminOperatorUser({
        uid: 'u1',
        email: 'gunjan.bhatjiwale@gmail.com',
        email_verified: false,
      } as any)
    ).toBe(false);

    // Non-admin verified player must be rejected
    expect(
      isAdminOperatorUser({
        uid: 'u2',
        email: 'player@example.com',
        email_verified: true,
      } as any)
    ).toBe(false);

    // Firebase custom claim admin must be allowed when verified
    expect(
      isAdminOperatorUser({
        uid: 'u3',
        email: 'ops@example.com',
        email_verified: true,
        admin: true,
      } as any)
    ).toBe(true);

    // Custom ADMIN_EMAILS env allowlist override works cleanly
    expect(
      isAdminOperatorUser(
        {
          uid: 'u4',
          email: 'lead@arcade.dev',
          email_verified: true,
        } as any,
        { ADMIN_EMAILS: 'lead@arcade.dev' }
      )
    ).toBe(true);

    expect(isAdminOperatorUser(undefined)).toBe(false);
  });

  it('persists, lists, expires, and deletes Celebration Push broadcasts safely', () => {
    const filePath = path.join(tmpDir, 'celebrations.json');
    const store = new FileBackedCelebrationsStore({ filePath });

    const created = store.createBroadcast({
      title: 'New Marathon Record <script>alert(1)</script>',
      message: 'Beat 42,000 points before Sunday night!',
      highlightPlayerName: 'AceStacker',
      highlightScore: 42000,
      mode: 'marathon',
      style: 'gold',
      durationHours: 24,
      createdBy: 'gunjan.bhatjiwale@gmail.com',
      nowMs: 1_700_000_000_000,
    });

    expect(created.title).not.toContain('<script>');
    expect(created.highlightPlayerName).toBe('AceStacker');
    expect(created.highlightScore).toBe(42000);

    // Reload from disk to verify durability
    const reloaded = new FileBackedCelebrationsStore({ filePath });
    expect(reloaded.listActive(1_700_000_005_000)).toHaveLength(1);
    expect(reloaded.listActive(1_700_000_000_000 + 25 * 3600 * 1000)).toHaveLength(0);

    expect(reloaded.deactivateOrDeleteBroadcast(created.id, false)).toBe(true);
    expect(reloaded.listActive(1_700_000_005_000)).toHaveLength(0);
    expect(reloaded.listAll()).toHaveLength(1);

    expect(reloaded.deactivateOrDeleteBroadcast(created.id, true)).toBe(true);
    expect(reloaded.listAll()).toHaveLength(0);
  });

  it('persists, validates, and updates Player Feedback entries for the Admin inbox', () => {
    const filePath = path.join(tmpDir, 'feedback.json');
    const store = new FileBackedFeedbackStore({ filePath });

    expect(() =>
      store.submitFeedback({
        userId: null,
        rating: 6,
        category: 'gameplay',
        message: 'Invalid star rating',
      })
    ).toThrow(/Rating/);

    expect(() =>
      store.submitFeedback({
        userId: null,
        rating: 5,
        category: 'gameplay',
        message: 'hi',
      })
    ).toThrow(/3 characters/);

    const saved = store.submitFeedback({
      userId: 'uid_player_99',
      playerName: 'Nova',
      rating: 5,
      category: 'gameplay',
      message: 'Super smooth controls and crisp marathon pacing!',
      mode: 'marathon',
      lastScore: 18400,
    });

    expect(saved.status).toBe('new');
    const listing = store.listFeedback();
    expect(listing.counts).toEqual({ total: 1, new: 1, reviewed: 0, resolved: 0 });

    const updated = store.updateFeedbackStatus(saved.id, {
      status: 'resolved',
      adminNote: 'Thanked player in weekend push',
    });
    expect(updated?.status).toBe('resolved');
    expect(updated?.adminNote).toBe('Thanked player in weekend push');
    expect(store.listFeedback().counts.resolved).toBe(1);
  });

  it('aggregates privacy-safe global player overview without exposing emails or full tokens', () => {
    const now = 1_750_000_000_000;
    fs.writeFileSync(
      path.join(tmpDir, 'blocato-arcade-session-store.json'),
      JSON.stringify({
        sessions: {
          s1: { userId: 'uid_alpha_1234567890', issuedAtMs: now - 3600_000 },
          s2: { userId: 'uid_beta_9876543210', issuedAtMs: now - 3 * 86400_000 },
        },
      })
    );
    fs.writeFileSync(
      path.join(tmpDir, 'blocato-arcade-coin-wallet-store.json'),
      JSON.stringify({
        users: {
          uid_alpha_1234567890: { balance: 120, updatedAtMs: now - 1000 },
          uid_beta_9876543210: { balance: 85, updatedAtMs: now - 3 * 86400_000 },
        },
      })
    );
    fs.writeFileSync(
      path.join(tmpDir, 'blocato-arcade-official-leaderboard.json'),
      JSON.stringify({
        scoresBySessionId: {
          s1: {
            userId: 'uid_alpha_1234567890',
            playerName: 'AlphaAce',
            mode: 'marathon',
            verifiedScore: 31500,
            createdAtMs: now - 1000,
          },
          s2: {
            userId: 'uid_beta_9876543210',
            playerName: 'BetaBolt',
            mode: 'sprint',
            verifiedScore: 9800,
            createdAtMs: now - 3 * 86400_000,
          },
        },
      })
    );

    const celebrationsStore = new FileBackedCelebrationsStore({
      filePath: path.join(tmpDir, 'celebrations.json'),
    });
    const feedbackStore = new FileBackedFeedbackStore({
      filePath: path.join(tmpDir, 'feedback.json'),
    });
    celebrationsStore.createBroadcast({
      title: 'Live Push',
      message: 'Beat AlphaAce!',
      createdBy: 'admin',
      nowMs: now - 1000,
    });
    feedbackStore.submitFeedback({
      userId: 'uid_alpha_1234567890',
      playerName: 'AlphaAce',
      rating: 5,
      category: 'idea',
      message: 'Add weekend tournaments!',
      nowMs: now - 500,
    });

    const prevSessionEnv = process.env.SESSION_STORE_PATH;
    const prevWalletEnv = process.env.COIN_WALLET_STORE_PATH;
    const prevLbEnv = process.env.LEADERBOARD_STORE_PATH;
    const prevLoEnv = process.env.LIVEOPS_STORE_PATH;
    delete process.env.SESSION_STORE_PATH;
    delete process.env.COIN_WALLET_STORE_PATH;
    delete process.env.LEADERBOARD_STORE_PATH;
    delete process.env.LIVEOPS_STORE_PATH;

    try {
      const overview = buildAdminGlobalOverview({
        stateDir: tmpDir,
        celebrationsStore,
        feedbackStore,
        nowMs: now,
      });

      expect(overview.totalUniqueUsers).toBe(2);
      expect(overview.activeUsers24h).toBe(1);
      expect(overview.activeUsers7d).toBe(2);
      expect(overview.totalSessionsStarted).toBe(2);
      expect(overview.totalVerifiedScores).toBe(2);
      expect(overview.totalGoldCoinsInCirculation).toBe(205);
      expect(overview.activeCelebrationsCount).toBe(1);
      expect(overview.unreadFeedbackCount).toBe(1);
      expect(overview.modeBreakdown).toEqual({ marathon: 1, sprint: 1, ultra: 0 });
      expect(overview.recentPlayers[0].displayName).toBe('AlphaAce');
      expect(overview.recentPlayers[0].userKey).toContain('…');
      expect(JSON.stringify(overview)).not.toContain('uid_alpha_1234567890');
    } finally {
      if (prevSessionEnv !== undefined) process.env.SESSION_STORE_PATH = prevSessionEnv;
      if (prevWalletEnv !== undefined) process.env.COIN_WALLET_STORE_PATH = prevWalletEnv;
      if (prevLbEnv !== undefined) process.env.LEADERBOARD_STORE_PATH = prevLbEnv;
      if (prevLoEnv !== undefined) process.env.LIVEOPS_STORE_PATH = prevLoEnv;
    }
  });

  it('enforces auth on /api/admin/* while serving /api/celebrations/active and validating /api/feedback', async () => {
    const activeRes = await callExpress('GET', '/api/celebrations/active');
    expect(activeRes.status).toBe(200);
    expect(activeRes.json.ok).toBe(true);
    expect(Array.isArray(activeRes.json.celebrations)).toBe(true);

    const badFeedback = await callExpress('POST', '/api/feedback', {
      rating: 0,
      category: 'bug',
      message: 'x',
    });
    expect(badFeedback.status).toBe(400);
    expect(badFeedback.json.ok).toBe(false);

    const adminMeUnauth = await callExpress('GET', '/api/admin/me');
    expect(adminMeUnauth.status).toBe(401);

    const adminOverviewUnauth = await callExpress('GET', '/api/admin/overview');
    expect(adminOverviewUnauth.status).toBe(401);

    const adminPushUnauth = await callExpress('POST', '/api/admin/celebrations', {
      title: 'Unauthorized push',
      message: 'Should be blocked',
    });
    expect(adminPushUnauth.status).toBe(401);
  });

  it('renders an ultra-clean player HomeScreen with zero sync clutter and supports CelebrationBanner', () => {
    const html = renderToStaticMarkup(
      React.createElement(HomeScreen, {
        onPlayMode: () => {},
        onOpenDailyChallenge: () => {},
        onOpenLeaderboard: () => {},
        onOpenProfile: () => {},
        onOpenHowToPlay: () => {},
        onOpenFeedback: () => {},
        onOpenProgression: () => {},
        userProfile: {
          name: 'Gunjan',
          avatar: 'preset:ninja',
          title: 'Arcade Veteran',
          badges: [],
          xp: 120,
          countryCode: 'IN',
          countryName: 'India',
        },
        dailyChallenge: {
          id: 'daily_1',
          date: '2026-12-10',
          title: 'Clear 20 Lines',
          description: 'Clear 20 lines in Marathon',
          goalType: 'clear_lines',
          targetValue: 20,
          currentValue: 5,
          completed: false,
          xpReward: 100,
          badgeReward: {
            id: 'b1',
            name: 'Line Sweeper',
            icon: '⚡',
            description: 'Cleared lines',
            rarity: 'common',
            color: '#38bdf8',
          },
        },
        themeConfig: THEMES.neon,
        topScore: 14500,
        walletBalance: 160,
        activeCelebration: {
          id: 'cel_demo_1',
          title: 'Weekend Champion Push',
          message: 'Beat 25,000 pts in Marathon!',
          highlightPlayerName: 'AceStacker',
          highlightScore: 25000,
          mode: 'marathon',
          style: 'gold',
          active: true,
          createdAtMs: Date.now() - 1000,
          expiresAtMs: Date.now() + 3600_000,
          createdBy: 'Admin',
        },
        onDismissCelebration: () => {},
      })
    );

    expect(html).toContain('BLOCATO');
    expect(html).toContain('PLAY NOW');
    expect(html).toContain('Marathon');
    expect(html).toContain('Sprint 40L');
    expect(html).toContain('Ultra 2M');
    expect(html).toContain('Zen');
    expect(html).toContain('Leaderboard');
    expect(html).toContain('Feedback');
    expect(html).toContain('Weekend Champion Push');
    expect(html).toContain('AceStacker');

    // Confirm zero player-facing sync/ops clutter on HomeScreen
    expect(html).not.toContain('Sync Panel');
    expect(html).not.toContain('Auto-Sync');
    expect(html).not.toContain('Needs Review');
    expect(html).not.toContain('Offline queue');
    expect(html).not.toContain('Daily Rewards &amp; Live-Ops Hub');
  });
});
