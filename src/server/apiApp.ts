/**
 * Blocato® Arcade — Serverless-Safe Express API Core
 *
 * Contains all /api/* routes, middleware, and error handlers with zero Vite or
 * import.meta.url dependencies so it bundles cleanly for both Netlify Functions
 * (CommonJS/ESM) and the standalone Express server (`server.ts`).
 */

import express from 'express';
import {
  AuthRequest,
  BoundedTtlCache,
  auditSecurityEvent,
  createRateLimiter,
  evaluateVerifiedAccountEligibility,
  isAdminOperatorUser,
  requireAdminOperator,
  requireAuth,
  requireVerifiedAccount,
} from './security.ts';
import {
  ClearEvent,
  PiecePlacement,
  sessionManager,
} from './antiCheat.ts';
import { cricketFeedService } from './cricketService.ts';
import { coinWalletStore } from './coinWalletStore.ts';
import { rewardSettlementService } from './rewardSettlementStore.ts';
import { StoreCorruptionError } from './durableStorageConfig.ts';
import { verifyAndCreditMilestoneReward } from './milestoneRewardService.ts';
import { progressionStore } from './progressionStore.ts';
import { liveOpsStore } from './liveOpsStore.ts';
import { officialLeaderboardStore } from './officialLeaderboardStore.ts';
import {
  FileBackedOfflineEntitlementStore,
  createSignedOfflineBootstrap,
  verifySignedLuckyDrawEntitlement,
  type SignedLuckyDrawEntitlement,
} from './offlineSignedConfig.ts';
import { verifyFirebaseIdToken } from '../lib/firebase-admin.ts';
import {
  ALLOWED_TELEMETRY_EVENTS,
  observability,
  type AllowedTelemetryEvent,
} from './observability.ts';
import { buildGhostCheckpointsFromRun, type LeaderboardCycle } from '../utils/leaderboardCycles.ts';
import { COIN_ECONOMY_CONFIG } from '../config/gameplayConfig.ts';
import {
  createCorrelationId,
  redactSubmissionPayload,
  validateScoreSubmissionRequest,
} from '../contracts/scoreSubmissionContract.ts';
import type { SlowMotionEvent } from '../utils/gameplayEnhancements.ts';
import type { GameMode } from '../types/tetris.ts';
import {
  FileBackedCelebrationsStore,
  FileBackedFeedbackStore,
  buildAdminGlobalOverview,
  type CelebrationStyle,
  type FeedbackCategory,
  type FeedbackStatus,
} from './adminCommunityStore.ts';
import {
  MAX_FREE_GUEST_GAMES,
  buildGuestQuotaSnapshot,
  hasTrustedGuestQuotaMutationOrigin,
  readGuestQuotaFromRequest,
  setSignedGuestQuotaCookie,
} from './guestQuota.ts';

const offlineEntitlementStore = new FileBackedOfflineEntitlementStore();
const celebrationsStore = new FileBackedCelebrationsStore();
const feedbackStore = new FileBackedFeedbackStore();

process.env.DISABLE_HMR = 'true';

const app = express();

// Trust reverse-proxy hop count for accurate req.ip rate limiting (SEC-007)
const trustProxyHops = parseInt(process.env.TRUST_PROXY || '1', 10);
app.set('trust proxy', Number.isFinite(trustProxyHops) && trustProxyHops >= 0 ? trustProxyHops : 1);

// Hardened JSON body limit (accommodates seeded board-replay placement transcripts cleanly)
app.use(express.json({ limit: '512kb' }));

// Normalize direct Netlify Functions invocation paths (`/.netlify/functions/api/*` -> `/api/*`)
app.use((req, _res, next) => {
  if (req.url === '/.netlify/functions/api' || req.url === '/.netlify/functions/api/') {
    req.url = '/api';
  } else if (req.url.startsWith('/.netlify/functions/api/')) {
    req.url = `/api/${req.url.slice('/.netlify/functions/api/'.length)}`;
  }
  next();
});

// CORS allowlist for native Capacitor Android/iOS containers and configured web origins
const DEFAULT_MOBILE_ORIGINS = new Set([
  'capacitor://localhost',
  'ionic://localhost',
  'https://localhost',
  'http://localhost',
  'http://localhost:3000',
  'http://localhost:5173',
]);
const EXTRA_CORS_ORIGINS = new Set(
  (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
);
app.use('/api', (req, res, next) => {
  const startedAtMs = Date.now();
  observability.recordApiRequest();

  // v2.6 OPS-001 / DEV-082 / DEV-093: Propagate correlation ID + non-secret API version/build headers
  const rawCorrelationHeader = req.headers['x-correlation-id'];
  const correlationId =
    typeof rawCorrelationHeader === 'string' && /^[a-zA-Z0-9_\-]{4,64}$/.test(rawCorrelationHeader.trim())
      ? rawCorrelationHeader.trim()
      : createCorrelationId('api');
  const rawClientBuild = req.headers['x-blocato-client-build'];
  const clientBuildId =
    typeof rawClientBuild === 'string' && rawClientBuild.trim().length <= 64
      ? rawClientBuild.trim()
      : undefined;

  res.locals.correlationId = correlationId;
  res.locals.clientBuildId = clientBuildId;
  res.setHeader('X-Correlation-Id', correlationId);
  res.setHeader('X-Blocato-Api-Version', observability.getApiVersion());
  res.setHeader('X-Blocato-Build-Id', observability.getBuildId());

  const origin = req.headers.origin;
  if (origin && (DEFAULT_MOBILE_ORIGINS.has(origin) || EXTRA_CORS_ORIGINS.has(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Requested-With, X-Correlation-Id, X-Blocato-Client-Build, X-Blocato-Client-Api-Version'
    );
    res.setHeader(
      'Access-Control-Expose-Headers',
      'X-Correlation-Id, X-Blocato-Api-Version, X-Blocato-Build-Id'
    );
  }

  res.on('finish', () => {
    observability.recordStructuredRequestLog({
      correlationId,
      route: req.originalUrl || req.path,
      method: req.method,
      status: res.statusCode,
      validationCode: typeof res.locals.validationCode === 'string' ? res.locals.validationCode : undefined,
      clientBuildId,
      durationMs: Date.now() - startedAtMs,
    });
  });

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  return next();
});

// Lazy-load GoogleGenAI clients only when GEMINI_API_KEY is configured and an AI route is invoked
let cachedAiClient: { models: { generateContent: (args: Record<string, unknown>) => Promise<any> } } | null = null;
let cachedTtsAiClient: { models: { generateContent: (args: Record<string, unknown>) => Promise<any> } } | null = null;

async function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY || '';
  if (!apiKey) return null;
  if (cachedAiClient) return cachedAiClient;
  const { GoogleGenAI } = await import('@google/genai');
  cachedAiClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  }) as unknown as {
    models: { generateContent: (args: Record<string, unknown>) => Promise<any> };
  };
  return cachedAiClient;
}

// speechMetadata and speechConfig require v1beta (@google/genai >= 3.0.0 defaults to v1)
async function getTtsAiClient() {
  const apiKey = process.env.GEMINI_API_KEY || '';
  if (!apiKey) return null;
  if (cachedTtsAiClient) return cachedTtsAiClient;
  const { GoogleGenAI } = await import('@google/genai');
  cachedTtsAiClient = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  }) as unknown as {
    models: { generateContent: (args: Record<string, unknown>) => Promise<any> };
  };
  return cachedTtsAiClient;
}

const VALID_MODES = new Set<GameMode>(['marathon', 'sprint', 'ultra', 'zen']);
const ALLOWED_MOODS = new Set([
  'neon_arcade',
  'retro_8bit',
  'cyberpunk',
  'zen_ambient',
  'hyper_sprint',
  'classic_chiptune',
]);

// Voice phrases mapping for retro arcade announcements
const VOICE_SCRIPTS: Record<string, { text: string; voice: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr'; style: string }> = {
  ready_go: {
    text: 'Ready! Go! Welcome to Blocato!',
    voice: 'Fenrir',
    style: 'Energetic retro video game arcade tournament announcer shouting excitedly',
  },
  tetris: {
    text: 'BLOCATO! Quad line clear!',
    voice: 'Zephyr',
    style: 'Hyped arcade fighting game announcer shouting triumphantly',
  },
  back_to_back: {
    text: 'Back to Back! Unstoppable!',
    voice: 'Fenrir',
    style: 'Loud excited arcade announcer',
  },
  tspin: {
    text: 'T-Spin! Brilliant move!',
    voice: 'Puck',
    style: 'Futuristic energetic arcade voice',
  },
  level_up: {
    text: 'Level Up! Speed increasing!',
    voice: 'Zephyr',
    style: 'Fast-paced video game announcer',
  },
  game_over: {
    text: 'Game Over! Insert coin to continue!',
    voice: 'Charon',
    style: 'Classic 90s arcade cabinet deep dramatic voice',
  },
  new_record: {
    text: 'NEW HIGH SCORE! Hall of Fame unlocked!',
    voice: 'Zephyr',
    style: 'Celebrating victory announcer with extreme excitement',
  },
  combo: {
    text: 'Combo Multiplier!',
    voice: 'Puck',
    style: 'Punchy snappy video game callout',
  },
};

// Bounded LRU + TTL cache for generated voice clips (US-005: max 40 clips, 30 min TTL)
const voiceCache = new BoundedTtlCache<string>(40, 30 * 60 * 1000);

// Rate Limiters (US-004, US-005)
const aiRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  label: 'ai_endpoints',
});

const sessionStartLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  label: 'sessions_start',
});

const sessionVerifyLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  label: 'sessions_verify',
});

const cricketFeedLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  label: 'cricket_feed',
});

const walletLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  label: 'wallet_endpoints',
});

const feedbackLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  label: 'feedback_submit',
});

const sessionReviveLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  label: 'sessions_revive',
});

const telemetryLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  label: 'telemetry_events',
});

// Helper to expose StoreCorruptionError observably without silently resetting player state (FIX-006 / AT-LO-004)
function handleStoreError(
  res: express.Response,
  error: unknown,
  code: string,
  fallbackMessage: string
) {
  if (error instanceof StoreCorruptionError) {
    observability.recordStoreCorruption(error.storeName);
    auditSecurityEvent('durable_store_corruption_detected', {
      store: error.storeName,
      code,
    });
    return res.status(503).json({
      ok: false,
      code: 'STORE_CORRUPTED',
      store: error.storeName,
      error: 'Persisted service data requires recovery. Your progress was not reset; please try again shortly.',
    });
  }
  observability.record('api_error', { code });
  console.error(`Error in ${code}:`, error);
  return res.status(500).json({ ok: false, error: fallbackMessage });
}

// Structured health & deployment-parity version endpoints (TR-013, FIX-004, v2.6 DEV-093 / AT-API-003)
app.get('/api/health', (_req, res) => {
  res.json(observability.getHealthSnapshot());
});

app.get('/api/version', (_req, res) => {
  res.json(observability.getVersionInfo());
});

// ============================================================================
// Competitive Session & Anti-Cheat API Routes (Sprint 4: US-013, US-014)
// ============================================================================
app.post('/api/sessions/start', requireAuth, sessionStartLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const mode = req.body?.mode as GameMode;
    if (!VALID_MODES.has(mode)) {
      return res.status(400).json({ error: 'Invalid game mode requested.' });
    }

    const session = sessionManager.startSession(uid, mode);
    auditSecurityEvent('session_started', {
      uid,
      mode,
      sessionId: session.sessionId,
    });

    return res.status(201).json({
      sessionId: session.sessionId,
      nonce: session.nonce,
      seed: session.seed,
      mode: session.mode,
      rulesetVersion: session.rulesetVersion,
      scoringConfigVersion: session.scoringConfigVersion,
      boostConfigVersion: session.boostConfigVersion,
      rescueBrickConfigVersion: session.rescueBrickConfigVersion,
      startedAtMs: session.startedAtMs,
      expiresAtMs: session.expiresAtMs,
    });
  } catch (error) {
    console.error('Error starting session:', error);
    return res.status(500).json({ error: 'Unable to start game session.' });
  }
});

app.post('/api/sessions/verify', requireAuth, sessionVerifyLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({
        ok: false,
        accepted: false,
        code: 'AUTH_REQUIRED',
        error: 'Authentication required.',
        correlationId: res.locals.correlationId,
      });
    }

    const correlationId = String(res.locals.correlationId || '');
    const serverBuildId = observability.getBuildId();
    const serverApiVersion = observability.getApiVersion();

    // v2.6 WS-08 (DEV-077..DEV-080): Canonical request contract validation with field/constraint diagnostics
    const validation = validateScoreSubmissionRequest(req.body);
    if (!validation.valid || !validation.normalized) {
      const primaryIssue = validation.issues[0];
      res.locals.validationCode = primaryIssue?.code || 'SCHEMA_VALIDATION_FAILED';
      observability.recordScoreSubmissionOutcome({
        accepted: false,
        mode: typeof req.body?.mode === 'string' ? req.body.mode : undefined,
        validationIssues: validation.issues,
      });
      auditSecurityEvent('score_submission_schema_rejected', {
        uid,
        correlationId,
        field: primaryIssue?.field,
        code: primaryIssue?.code,
        redactedPayloadSummary: JSON.stringify(redactSubmissionPayload(req.body)).slice(0, 400),
      });
      return res.status(400).json({
        ok: false,
        accepted: false,
        durableAccepted: false,
        code: primaryIssue?.code || 'SCHEMA_VALIDATION_FAILED',
        field: primaryIssue?.field || 'body',
        constraint: primaryIssue?.constraint || 'canonical score submission schema',
        error: primaryIssue?.message || 'Score submission failed schema validation.',
        issues: validation.issues,
        correlationId,
        serverBuildId,
        serverApiVersion,
      });
    }

    const normalized = validation.normalized;
    const mode = normalized.mode;
    const idempotencyKey = normalized.idempotencyKey;
    const events: ClearEvent[] = normalized.events;
    const placements: PiecePlacement[] | undefined = normalized.placements;
    const slowMotionEvents: SlowMotionEvent[] | undefined = normalized.slowMotionEvents;

    const result = sessionManager.verifySubmission({
      userId: uid,
      sessionId: normalized.sessionId,
      nonce: normalized.nonce,
      idempotencyKey,
      mode,
      claimedScore: normalized.claimedScore,
      claimedLines: normalized.claimedLines,
      claimedLevel: normalized.claimedLevel,
      elapsedMs: normalized.elapsedMs,
      piecesDropped: normalized.piecesDropped,
      events,
      placements,
      slowMotionEvents,
      boostEvents: normalized.boostEvents,
      rescueBrickEvents: normalized.rescueBrickEvents,
      claimedConsecutiveBonus: normalized.claimedConsecutiveBonus,
      claimedMaxQuadStreak: normalized.claimedMaxQuadStreak,
      claimedMaxTripleStreak: normalized.claimedMaxTripleStreak,
      claimedRevived: Boolean(normalized.claimedRevived),
      isVictory: Boolean(normalized.isVictory),
      offlineFallback: Boolean(normalized.offlineFallback),
    });

    const hasReplayMismatchReason = result.reasonCodes.some(
      (code) =>
        code.includes('MISMATCH') ||
        code.includes('FORGED_') ||
        code.includes('RESCUE_BRICK_') ||
        code.includes('BOOST_')
    );

    if (!result.accepted) {
      res.locals.validationCode = result.reasonCodes[0] || 'REPLAY_REJECTED';
      observability.record('replay_rejected', { mode, code: result.reasonCodes[0] });
      if (hasReplayMismatchReason) {
        observability.record('replay_mismatch', { mode, code: result.reasonCodes[0] });
      }
      observability.recordScoreSubmissionOutcome({
        accepted: false,
        mode,
        reasonCode: result.reasonCodes[0] || 'REPLAY_REJECTED',
      });
      auditSecurityEvent('score_submission_rejected', {
        uid,
        mode,
        correlationId,
        reason: result.reasonCodes.join(','),
      });
      return res.status(422).json({
        ...result,
        ok: false,
        durableAccepted: false,
        correlationId,
        serverBuildId,
        serverApiVersion,
      });
    }

    if (result.validationStatus === 'flagged') {
      res.locals.validationCode = result.reasonCodes[0] || 'FLAGGED_SUBMISSION';
      observability.record('replay_rejected', { mode, code: result.reasonCodes[0] || 'flagged' });
      if (hasReplayMismatchReason) {
        observability.record('replay_mismatch', { mode, code: result.reasonCodes[0] || 'flagged' });
      }
      observability.recordScoreSubmissionOutcome({
        accepted: false,
        mode,
        reasonCode: result.reasonCodes[0] || 'flagged',
      });
      auditSecurityEvent('score_submission_flagged', {
        uid,
        mode,
        correlationId,
        score: result.verifiedScore,
        replayVerified: Boolean(result.replayVerified),
        reason: result.reasonCodes.join(','),
      });
      return res.json({
        ...result,
        ok: true,
        durableAccepted: true,
        scoreReference: result.sessionId,
        correlationId,
        serverBuildId,
        serverApiVersion,
      });
    }

    observability.record('replay_verified', { mode });
    if ((result.consecutiveBonusTotal ?? 0) > 0) {
      observability.record('consecutive_streak_bonus', { mode });
    }
    observability.recordScoreSubmissionOutcome({ accepted: true, mode });

    // Record server-authoritative progression, achievements, daily missions & PB ghost (FE-009, FE-010, FE-012, FE-014, TR-003)
    if (mode !== 'zen') {
      const ghostCandidate =
        Array.isArray(placements) && placements.length > 0
          ? {
              mode,
              sessionId: result.sessionId,
              verified: true,
              finalScore: result.verifiedScore,
              finalLines: result.lines,
              finalElapsedMs: result.elapsedMs,
              recordedAtMs: Date.now(),
              checkpoints: buildGhostCheckpointsFromRun({
                placements,
                finalScore: result.verifiedScore,
                finalLines: result.lines,
                finalElapsedMs: result.elapsedMs,
              }),
            }
          : null;

      const progOutcome = progressionStore.recordVerifiedRun({
        userId: uid,
        sessionId: result.sessionId,
        mode,
        verifiedScore: result.verifiedScore,
        verifiedLines: result.lines,
        elapsedMs: result.elapsedMs,
        quads: result.quads ?? 0,
        tSpins: result.tSpins ?? 0,
        maxCombo: result.maxCombo ?? 0,
        revived: Boolean(result.revived),
        isSprint40Complete: mode === 'sprint' && result.lines >= 40,
        isUltra2MComplete: mode === 'ultra' && result.elapsedMs >= 118000,
        ghostCandidate,
      });

      if (progOutcome.updatedPersonalBestGhost) {
        observability.record('pb_ghost_updated', { mode });
      }

      // v2.1 Live-Ops: advance 6-Day Verified Play Streak, Weekly Tournament & Seasonal Events
      const verifiedDisplayName =
        (typeof req.body?.playerName === 'string' && req.body.playerName.trim().slice(0, 30)) ||
        req.user?.email?.split('@')[0] ||
        'Arcade Player';
      const verifiedAvatar =
        typeof req.body?.avatar === 'string' && req.body.avatar.trim()
          ? req.body.avatar.trim().slice(0, 2500)
          : 'preset:ninja';
      const verifiedDate =
        typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date)
          ? req.body.date
          : new Date().toISOString().slice(0, 10);

      // DEV-011 / BR-002 / COMP-006: Persist verified official score with v2.7 ruleset version stamps
      if (result.validationStatus === 'verified') {
        officialLeaderboardStore.recordVerifiedScore({
          sessionId: result.sessionId,
          userId: uid,
          playerName: verifiedDisplayName,
          avatar: verifiedAvatar,
          mode,
          verifiedScore: result.verifiedScore,
          lines: result.lines,
          level: result.level,
          elapsedMs: result.elapsedMs,
          verificationSignature: result.verificationSignature,
          rulesetVersion: result.rulesetVersion,
          scoringConfigVersion: result.scoringConfigVersion,
          boostConfigVersion: result.boostConfigVersion,
          rescueBrickConfigVersion: result.rescueBrickConfigVersion,
          consecutiveBonusTotal: result.consecutiveBonusTotal,
          date: verifiedDate,
          revived: Boolean(result.revived),
          reviveCount: result.reviveCount ?? 0,
          reviveTransactionId: result.reviveTransactionId,
        });
      }

      const liveOpsSnapshot = liveOpsStore.recordQualifyingVerifiedRun({
        userId: uid,
        playerName: verifiedDisplayName,
        sessionId: result.sessionId,
        mode,
        verifiedScore: result.verifiedScore,
        verifiedLines: result.lines,
        elapsedMs: result.elapsedMs,
        isSprint40Complete: mode === 'sprint' && result.lines >= 40,
        revived: Boolean(result.revived),
      });

      // v2.5 FIX-001 / FIX-007: Settle gameplay retention + milestone rewards from verified score flow
      const accountEligibility = evaluateVerifiedAccountEligibility(req.user);
      const rewardSettlement = accountEligibility.eligible
        ? rewardSettlementService.createAndSettleFromVerifiedSession({
            userId: uid,
            sessionId: result.sessionId,
            idempotencyKey,
            mode,
            verifiedScore: result.verifiedScore,
            verifiedLines: result.lines,
            piecesProcessed: result.piecesProcessed ?? 0,
            elapsedMs: result.elapsedMs,
            wallClockMs: result.wallClockMs ?? result.elapsedMs,
            terminalStateVerified: Boolean(result.terminalStateVerified),
            terminalReason: result.terminalReason ?? 'none',
            isSprint40Complete: mode === 'sprint' && result.lines >= 40,
            isUltra2MComplete: result.terminalReason === 'ultra_timeout',
          })
        : {
            intentId: '',
            sessionId: result.sessionId,
            idempotencyKey,
            policyVersion: COIN_ECONOMY_CONFIG.configVersion,
            approvalStatus: COIN_ECONOMY_CONFIG.approvalStatus,
            status: 'rejected' as const,
            creditedCoins: 0,
            retentionCoins: 0,
            milestoneCoins: 0,
            awardedMilestones: [],
            transactionIds: [],
            authoritativeBalance: null,
            reasonCodes: [accountEligibility.reason || 'ACCOUNT_EMAIL_UNVERIFIED'],
            retryCount: 0,
            createdAtMs: Date.now(),
            settledAtMs: Date.now(),
            duplicate: false,
          };

      return res.json({
        ...result,
        ok: true,
        durableAccepted: true,
        scoreReference: result.sessionId,
        correlationId,
        serverBuildId,
        serverApiVersion,
        newlyUnlockedAchievements: progOutcome.newlyUnlockedAchievements,
        updatedPersonalBestGhost: progOutcome.updatedPersonalBestGhost,
        playerLevel: liveOpsSnapshot.playerLevel,
        rewardSettlement,
      });
    }

    // Zen mode explicit non-eligible settlement summary (AT-RWD-020 / AT-UI-003)
    return res.json({
      ...result,
      ok: true,
      durableAccepted: true,
      scoreReference: result.sessionId,
      correlationId,
      serverBuildId,
      serverApiVersion,
      rewardSettlement: {
        intentId: '',
        sessionId: result.sessionId,
        idempotencyKey,
        policyVersion: COIN_ECONOMY_CONFIG.configVersion,
        approvalStatus: COIN_ECONOMY_CONFIG.approvalStatus,
        status: 'no_reward_eligible' as const,
        creditedCoins: 0,
        retentionCoins: 0,
        milestoneCoins: 0,
        awardedMilestones: [],
        transactionIds: [],
        authoritativeBalance: null,
        reasonCodes: ['ZEN_NOT_COIN_ELIGIBLE'],
        retryCount: 0,
        createdAtMs: Date.now(),
        settledAtMs: Date.now(),
        duplicate: false,
      },
    });
  } catch (error) {
    return handleStoreError(res, error, 'sessions_verify', 'Unable to verify score submission.');
  }
});

// v2.6 WS-09 (DEV-087 / AT-SYNC-007 / AT-SYNC-008): Server-side score reconciliation check
// Compares client queue items against durable server score/session records BEFORE closing any review item.
app.post('/api/sessions/reconcile-check', requireAuth, sessionVerifyLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const rawItems = Array.isArray(req.body?.items) ? req.body.items.slice(0, 50) : [];
    const verifiedScores = officialLeaderboardStore.getUserVerifiedScores(uid);
    const verifiedBySession = new Map(verifiedScores.map((s) => [s.sessionId, s]));

    const results = rawItems.map((entry: unknown) => {
      const rec = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      const idempotencyKey =
        typeof rec.idempotencyKey === 'string' ? rec.idempotencyKey.trim().slice(0, 128) : '';
      const sessionId =
        typeof rec.sessionId === 'string' ? rec.sessionId.trim().slice(0, 128) : undefined;

      const bySession = sessionId ? verifiedBySession.get(sessionId) : undefined;
      if (bySession) {
        return {
          idempotencyKey,
          sessionId: bySession.sessionId,
          serverStatus: 'accepted_by_server' as const,
          verifiedScore: bySession.verifiedScore,
          mode: bySession.mode,
          scoreReference: bySession.sessionId,
        };
      }

      const cachedByIdem = idempotencyKey
        ? sessionManager.lookupVerifiedByIdempotencyKey(uid, idempotencyKey)
        : undefined;
      if (cachedByIdem && cachedByIdem.accepted) {
        return {
          idempotencyKey,
          sessionId: cachedByIdem.sessionId,
          serverStatus: 'accepted_by_server' as const,
          verifiedScore: cachedByIdem.verifiedScore,
          mode: null,
          scoreReference: cachedByIdem.sessionId,
        };
      }

      return {
        idempotencyKey,
        sessionId: sessionId || null,
        serverStatus: 'not_found_on_server' as const,
      };
    });

    observability.record('queue_reconciliation_run');
    return res.json({
      ok: true,
      correlationId: res.locals.correlationId,
      serverBuildId: observability.getBuildId(),
      serverApiVersion: observability.getApiVersion(),
      results,
    });
  } catch (error) {
    return handleStoreError(res, error, 'sessions_reconcile_check', 'Unable to check server score records.');
  }
});

// ============================================================================
// Gold Coin Wallet, Durable Reward Settlement Outbox & One-Revive-Per-Session API
// (v1.6 FE-015..FE-019 + v2.5 PO-009..PO-012, FIX-001..FIX-007, Section 41)
// ============================================================================
app.get('/api/wallet', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const snapshot = coinWalletStore.getWallet(uid);
    const pendingSettlements = rewardSettlementService
      .listUserSettlements(uid)
      .filter((s) => s.status === 'pending');
    return res.json({
      ...snapshot,
      pendingSettlementCount: pendingSettlements.length,
    });
  } catch (error) {
    return handleStoreError(res, error, 'wallet_get', 'Unable to load coin wallet.');
  }
});

app.get('/api/wallet/settlements', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const settlements = rewardSettlementService.listUserSettlements(uid);
    const pendingCount = settlements.filter((s) => s.status === 'pending').length;
    return res.json({
      ok: true,
      pendingCount,
      settlements: settlements.slice(0, 50),
    });
  } catch (error) {
    return handleStoreError(res, error, 'wallet_settlements_list', 'Unable to load reward settlements.');
  }
});

app.post('/api/wallet/settlements/reconcile', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : undefined;
    const idempotencyKey =
      typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : undefined;

    if (sessionId && (!/^[a-zA-Z0-9_\-]+$/.test(sessionId) || sessionId.length > 128)) {
      return res.status(400).json({ ok: false, error: 'Invalid sessionId.' });
    }
    if (idempotencyKey && (!/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey) || idempotencyKey.length > 128)) {
      return res.status(400).json({ ok: false, error: 'Invalid idempotencyKey.' });
    }

    if (sessionId || idempotencyKey) {
      const reconciled = rewardSettlementService.reconcileForUser({
        userId: uid,
        sessionId,
        idempotencyKey,
      });
      if (!reconciled) {
        return res.status(404).json({
          ok: false,
          reason: 'SETTLEMENT_NOT_FOUND',
          error: 'No verified settlement intent exists yet for this session.',
        });
      }
      const wallet = coinWalletStore.getWallet(uid);
      return res.json({
        ok: true,
        settlement: reconciled,
        wallet,
      });
    }

    const reconciledList = rewardSettlementService.processPendingForUser(uid);
    const wallet = coinWalletStore.getWallet(uid);
    const remainingPending = rewardSettlementService
      .listUserSettlements(uid)
      .filter((s) => s.status === 'pending').length;

    return res.json({
      ok: true,
      reconciledCount: reconciledList.length,
      remainingPendingCount: remainingPending,
      settlements: reconciledList,
      wallet,
    });
  } catch (error) {
    return handleStoreError(res, error, 'wallet_settlements_reconcile', 'Unable to reconcile pending rewards.');
  }
});

// Section 41: Privileged admin manual adjustment — always appends an audited compensating ledger entry
app.post(
  '/api/wallet/manual-adjustment',
  requireAuth,
  requireAdminOperator,
  walletLimiter,
  (req: AuthRequest, res) => {
    try {
      const operatorId = req.user?.uid;
      if (!operatorId) {
        return res.status(401).json({ ok: false, error: 'Authentication required.' });
      }
      const targetUserId = typeof req.body?.targetUserId === 'string' ? req.body.targetUserId.trim() : '';
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      const idempotencyKey =
        typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
      const amount = typeof req.body?.amount === 'number' ? Math.trunc(req.body.amount) : 0;

      if (!targetUserId || targetUserId.length > 128) {
        return res.status(400).json({ ok: false, error: 'Valid targetUserId is required.' });
      }
      if (!reason || reason.length < 4 || reason.length > 160) {
        return res.status(400).json({ ok: false, error: 'Audit reason (4–160 chars) is required.' });
      }
      if (!idempotencyKey || !/^[a-zA-Z0-9_\-]{4,128}$/.test(idempotencyKey)) {
        return res.status(400).json({ ok: false, error: 'Valid idempotencyKey is required.' });
      }
      if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 10000) {
        return res.status(400).json({ ok: false, error: 'Adjustment amount must be non-zero within bounds.' });
      }

      const outcome = coinWalletStore.recordManualAdjustmentAtomically({
        userId: targetUserId,
        operatorId,
        reason,
        amount,
        idempotencyKey,
      });

      if (!outcome.ok) {
        return res.status(409).json(outcome);
      }

      auditSecurityEvent('wallet_manual_adjustment_committed', {
        operatorId,
        targetUserId,
        amount,
        transactionId: outcome.transaction?.transactionId,
        duplicate: outcome.duplicate,
      });

      return res.json(outcome);
    } catch (error) {
      return handleStoreError(res, error, 'wallet_manual_adjustment', 'Unable to record manual adjustment.');
    }
  }
);

app.post('/api/wallet/reward', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const body = req.body || {};
    const mode = body.mode as GameMode;
    if (!VALID_MODES.has(mode)) {
      return res.status(400).json({ ok: false, error: 'Invalid game mode.' });
    }

    const placements: PiecePlacement[] | undefined = Array.isArray(body.placements)
      ? body.placements
      : undefined;

    const result = verifyAndCreditMilestoneReward({
      userId: uid,
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
      nonce: typeof body.nonce === 'string' ? body.nonce : '',
      idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : '',
      mode,
      elapsedMs: typeof body.elapsedMs === 'number' ? body.elapsedMs : 0,
      placements,
    });

    if (!result.ok) {
      auditSecurityEvent('coin_milestone_claim_rejected', {
        uid,
        mode,
        reason: result.reason,
      });
      return res.status(result.statusCode).json(result);
    }

    if (!result.duplicate && result.creditedCoins > 0) {
      observability.record('milestone_credited', { mode });
      auditSecurityEvent('coin_milestone_reward_credited', {
        uid,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
        mode,
        creditedCoins: result.creditedCoins,
        milestones: result.awardedMilestones.map((m) => m.milestoneId).join(','),
        balance: result.balance,
      });
    }

    return res.json(result);
  } catch (error) {
    return handleStoreError(res, error, 'wallet_reward', 'Unable to verify milestone coin reward.');
  }
});

app.post('/api/sessions/revive', requireAuth, requireVerifiedAccount, sessionReviveLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const body = req.body || {};
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const nonce = typeof body.nonce === 'string' ? body.nonce.trim() : '';
    const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
    const placementSeq = typeof body.placementSeq === 'number' ? Math.floor(body.placementSeq) : -1;

    if (!sessionId || sessionId.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(sessionId)) {
      return res.status(400).json({ ok: false, error: 'Valid sessionId is required.' });
    }
    if (!nonce || nonce.length > 128) {
      return res.status(400).json({ ok: false, error: 'Valid session nonce is required.' });
    }
    if (!idempotencyKey || idempotencyKey.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey)) {
      return res.status(400).json({ ok: false, error: 'Valid idempotencyKey is required.' });
    }
    if (!Number.isInteger(placementSeq) || placementSeq < 0 || placementSeq > 6000) {
      return res.status(400).json({ ok: false, error: 'Valid placementSeq is required.' });
    }

    // 1. Pre-check session existence, ownership, eligibility, and non-consumed state
    const existingSession = sessionManager.getSession(sessionId);
    if (!existingSession) {
      return res.status(404).json({ ok: false, reason: 'SESSION_NOT_FOUND', error: 'Active session not found.' });
    }
    if (existingSession.userId !== uid) {
      return res.status(403).json({ ok: false, reason: 'SESSION_OWNER_MISMATCH', error: 'Session ownership mismatch.' });
    }
    if (existingSession.nonce !== nonce) {
      return res.status(403).json({ ok: false, reason: 'INVALID_SESSION_NONCE', error: 'Invalid session nonce.' });
    }
    if (existingSession.consumed) {
      return res.status(409).json({ ok: false, reason: 'SESSION_ALREADY_CONSUMED', error: 'Session is already finalized.' });
    }
    if (Date.now() > existingSession.expiresAtMs) {
      return res.status(409).json({ ok: false, reason: 'SESSION_EXPIRED', error: 'Session has expired.' });
    }
    if (existingSession.mode === 'zen') {
      return res.status(400).json({ ok: false, reason: 'REVIVE_NOT_ELIGIBLE_MODE', error: 'Revive is not available in Zen mode.' });
    }

    // 2. Atomically spend the fixed configured revive coin price (idempotent per idempotencyKey & 1 per session)
    const spend = coinWalletStore.spendReviveAtomically({
      userId: uid,
      sessionId,
      idempotencyKey,
      mode: existingSession.mode,
      costCoins: COIN_ECONOMY_CONFIG.reviveCostCoins,
    });

    if (!spend.ok) {
      const status = spend.reason === 'INSUFFICIENT_COINS' ? 402 : 409;
      return res.status(status).json({
        ok: false,
        reason: spend.reason,
        balance: spend.balance,
        costCoins: spend.costCoins,
        error:
          spend.reason === 'INSUFFICIENT_COINS'
            ? `Need ${spend.costCoins} Gold Coins to continue (current balance: ${spend.balance}).`
            : 'This session has already used its single allowed revive.',
      });
    }

    // 3. Atomically record revive on the durable competitive session
    const sessionOutcome = sessionManager.recordSessionRevive({
      sessionId,
      userId: uid,
      nonce,
      transactionId: spend.transaction.transactionId,
      placementSeq,
    });

    if (!sessionOutcome.ok) {
      // Compensating refund if session changed concurrently (never leave coins deducted on failed revive!)
      if (!spend.duplicate) {
        const refund = coinWalletStore.refundReviveAtomically({
          userId: uid,
          sessionId,
          originalTransactionId: spend.transaction.transactionId,
          costCoins: spend.costCoins,
        });
        return res.status(409).json({
          ok: false,
          reason: sessionOutcome.reason,
          balance: refund.balance,
          costCoins: spend.costCoins,
          error: 'Session could not be revived; coins were not deducted.',
        });
      }
      return res.status(409).json({
        ok: false,
        reason: sessionOutcome.reason,
        balance: spend.balance,
        costCoins: spend.costCoins,
        error: 'Session could not be revived.',
      });
    }

    observability.record('revive_completed', { mode: existingSession.mode });
    auditSecurityEvent('session_revived', {
      uid,
      sessionId,
      mode: existingSession.mode,
      transactionId: spend.transaction.transactionId,
      costCoins: spend.costCoins,
      placementSeq,
      duplicate: spend.duplicate,
    });

    return res.json({
      ok: true,
      sessionId,
      revived: true,
      reviveCount: sessionOutcome.session.reviveCount ?? 1,
      reviveTransactionId: spend.transaction.transactionId,
      revivePlacementSeq: sessionOutcome.session.revivePlacementSeq ?? placementSeq,
      clearTopOccupiedRows: COIN_ECONOMY_CONFIG.reviveClearTopOccupiedRows,
      costCoins: spend.costCoins,
      balance: spend.balance,
      duplicate: spend.duplicate || sessionOutcome.duplicate,
    });
  } catch (error) {
    observability.record('revive_failed', { code: 'exception' });
    console.error('Error processing session revive:', error);
    return res.status(500).json({ ok: false, error: 'Unable to process revive request.' });
  }
});

// ============================================================================
// Progression, Achievements, Daily Missions, Personal Stats & Cosmetic Shop API
// (v2.0 Phases 4–6: FE-009, FE-010, FE-012, FE-013, FE-014, TR-003, TR-013)
// ============================================================================
app.get('/api/progression', requireAuth, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const snapshot = progressionStore.getProgression(uid);
    return res.json(snapshot);
  } catch (error) {
    observability.record('api_error', { code: 'progression_get' });
    console.error('Error loading progression:', error);
    return res.status(500).json({ error: 'Unable to load player progression.' });
  }
});

app.post('/api/progression/achievements/claim', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const achievementId =
      typeof req.body?.achievementId === 'string' ? req.body.achievementId.trim() : '';
    const idempotencyKey =
      typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';

    if (!achievementId || !/^[a-z0-9_\-]{3,64}$/.test(achievementId)) {
      return res.status(400).json({ ok: false, error: 'Valid achievementId is required.' });
    }
    if (!idempotencyKey || idempotencyKey.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey)) {
      return res.status(400).json({ ok: false, error: 'Valid idempotencyKey is required.' });
    }

    const result = progressionStore.claimAchievementReward({
      userId: uid,
      achievementId,
      idempotencyKey,
    });

    if (!result.ok) {
      const status = result.reason === 'ACHIEVEMENT_NOT_FOUND' ? 404 : 409;
      return res.status(status).json(result);
    }

    if (!result.duplicate) {
      observability.record('achievement_claimed', { code: achievementId });
      auditSecurityEvent('achievement_reward_claimed', {
        uid,
        achievementId,
        coins: result.creditedCoins,
        xp: result.creditedXp,
      });
    }

    return res.json(result);
  } catch (error) {
    return handleStoreError(res, error, 'achievement_claim', 'Unable to claim achievement reward.');
  }
});

app.post('/api/progression/missions/claim', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const missionId =
      typeof req.body?.missionId === 'string' ? req.body.missionId.trim() : '';
    const idempotencyKey =
      typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';

    if (!missionId || !/^[a-z0-9_\-]{3,64}$/.test(missionId)) {
      return res.status(400).json({ ok: false, error: 'Valid missionId is required.' });
    }
    if (!idempotencyKey || idempotencyKey.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey)) {
      return res.status(400).json({ ok: false, error: 'Valid idempotencyKey is required.' });
    }

    const result = progressionStore.claimDailyMissionReward({
      userId: uid,
      missionId,
      idempotencyKey,
    });

    if (!result.ok) {
      const status = result.reason === 'MISSION_NOT_ACTIVE_TODAY' ? 404 : 409;
      return res.status(status).json(result);
    }

    if (!result.duplicate) {
      observability.record('mission_claimed', { code: missionId });
      auditSecurityEvent('daily_mission_reward_claimed', {
        uid,
        missionId,
        coins: result.creditedCoins,
        xp: result.creditedXp,
      });
    }

    return res.json(result);
  } catch (error) {
    return handleStoreError(res, error, 'mission_claim', 'Unable to claim daily mission reward.');
  }
});

app.post('/api/shop/purchase', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const itemId = typeof req.body?.itemId === 'string' ? req.body.itemId.trim() : '';
    const idempotencyKey =
      typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';

    if (!itemId || !/^[a-z0-9_\-]{3,64}$/.test(itemId)) {
      return res.status(400).json({ ok: false, error: 'Valid cosmetic itemId is required.' });
    }
    if (!idempotencyKey || idempotencyKey.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey)) {
      return res.status(400).json({ ok: false, error: 'Valid idempotencyKey is required.' });
    }

    const result = progressionStore.purchaseCosmetic({
      userId: uid,
      itemId,
      idempotencyKey,
    });

    if (!result.ok) {
      const status =
        result.reason === 'ITEM_NOT_FOUND'
          ? 404
          : result.reason === 'INSUFFICIENT_COINS'
          ? 402
          : 409;
      return res.status(status).json(result);
    }

    if (!result.duplicate) {
      observability.record('cosmetic_purchased', { code: itemId });
      auditSecurityEvent('cosmetic_item_purchased', {
        uid,
        itemId,
        balance: result.balance,
      });
    }

    return res.json(result);
  } catch (error) {
    observability.record('api_error', { code: 'shop_purchase' });
    console.error('Error purchasing cosmetic:', error);
    return res.status(500).json({ ok: false, error: 'Unable to complete cosmetic purchase.' });
  }
});

app.post('/api/shop/equip', requireAuth, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const category = req.body?.category;
    const applyKey = req.body?.applyKey === null ? null : typeof req.body?.applyKey === 'string' ? req.body.applyKey.trim() : undefined;

    if (category !== 'theme' && category !== 'block_skin' && category !== 'board_effect') {
      return res.status(400).json({ ok: false, error: 'Invalid cosmetic category.' });
    }
    if (applyKey === undefined || (applyKey !== null && !/^[a-z0-9_\-]{2,32}$/.test(applyKey))) {
      return res.status(400).json({ ok: false, error: 'Invalid cosmetic applyKey.' });
    }

    const result = progressionStore.equipCosmetic({
      userId: uid,
      category,
      applyKey,
    });

    if (!result.ok) {
      return res.status(403).json(result);
    }

    return res.json(result);
  } catch (error) {
    observability.record('api_error', { code: 'shop_equip' });
    console.error('Error equipping cosmetic:', error);
    return res.status(500).json({ ok: false, error: 'Unable to equip cosmetic item.' });
  }
});

app.post('/api/telemetry/event', telemetryLimiter, (req, res) => {
  const rawEvent = typeof req.body?.event === 'string' ? req.body.event.trim() : '';
  if (!ALLOWED_TELEMETRY_EVENTS.has(rawEvent as AllowedTelemetryEvent)) {
    return res.status(400).json({ ok: false, error: 'Unsupported telemetry event.' });
  }
  const mode = typeof req.body?.mode === 'string' && VALID_MODES.has(req.body.mode as GameMode)
    ? req.body.mode
    : undefined;
  const code = typeof req.body?.code === 'string' && /^[a-zA-Z0-9_\-]{1,48}$/.test(req.body.code)
    ? req.body.code
    : undefined;

  observability.record(rawEvent as AllowedTelemetryEvent, { mode, code });
  return res.status(202).json({ ok: true });
});

app.get('/api/analytics/summary', requireAuth, walletLimiter, (_req: AuthRequest, res) => {
  return res.json(observability.getAnalyticsSummary());
});

// ============================================================================
// v2.1 Daily Engagement & Live-Ops API Routes
// (FE-020 Lucky Draw, FE-021 6-Day Streak, FE-023 Treasure Trail,
//  FE-024 Weekly Tournaments, FE-026 Collection Album, FE-027 Events, FE-028 Level/Privacy)
// ============================================================================
app.get('/api/liveops', requireAuth, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({
        ok: false,
        status: 'unauthenticated',
        error: 'Authentication required.',
        correlationId: res.locals.correlationId,
      });
    }

    const accountEligibility = evaluateVerifiedAccountEligibility(req.user);
    if (!accountEligibility.eligible) {
      // v2.6 DEV-094 / AT-API-002: Known route with an ineligible account returns a documented
      // application state (HTTP 200), NEVER a 404.
      return res.status(200).json({
        ok: true,
        status: 'not_yet_eligible',
        dailyRewardsStatus: 'not_yet_eligible',
        reasonCode: accountEligibility.reason || 'ACCOUNT_EMAIL_UNVERIFIED',
        dailyRewardsReasonCode: accountEligibility.reason || 'ACCOUNT_EMAIL_UNVERIFIED',
        dailyDrawEnabled: false,
        apiVersion: observability.getApiVersion(),
        buildId: observability.getBuildId(),
        correlationId: res.locals.correlationId,
        snapshot: null,
      });
    }

    const snapshot = liveOpsStore.getSnapshot(uid);
    return res.json({
      ...snapshot,
      ok: true,
      status: snapshot.dailyRewardsStatus,
      reasonCode: snapshot.dailyRewardsReasonCode,
      dailyDrawEnabled: snapshot.productionGate.enabled,
      apiVersion: observability.getApiVersion(),
      buildId: observability.getBuildId(),
      correlationId: res.locals.correlationId,
    });
  } catch (error) {
    observability.recordDailyRewardsIncident('unavailable', 'LIVEOPS_GET_ERROR');
    return handleStoreError(res, error, 'liveops_get', 'Unable to load daily engagement status.');
  }
});

function isConfigDisabledReason(reason?: string): boolean {
  return Boolean(reason && reason.includes('PRODUCTION_REWARD_CONFIG'));
}

app.post('/api/liveops/lucky-draw/spin', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const idempotencyKey =
      typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
    if (!idempotencyKey || idempotencyKey.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey)) {
      return res.status(400).json({ ok: false, error: 'Valid idempotencyKey is required.' });
    }

    // Security (FE-020 / DEV-098): Any client-supplied reward/band field is completely ignored.
    const result = liveOpsStore.spinDailyLuckyDraw({
      userId: uid,
      idempotencyKey,
    });

    if (!result.ok) {
      if (isConfigDisabledReason(result.reason)) {
        return res.status(503).json({
          ...result,
          status: 'configuration_disabled',
          error: 'Daily Lucky Draw is disabled pending approved production configuration.',
          correlationId: res.locals.correlationId,
        });
      }
      const status = result.reason === 'DAILY_ENGAGEMENT_COIN_CAP_REACHED' ? 429 : 409;
      return res.status(status).json({ ...result, correlationId: res.locals.correlationId });
    }

    if (!result.duplicate && result.draw) {
      auditSecurityEvent('lucky_draw_committed', {
        uid,
        drawId: result.draw.drawId,
        bandId: result.draw.bandId,
        coins: result.draw.coins,
        balance: result.balance,
      });
    }

    return res.json({ ...result, correlationId: res.locals.correlationId });
  } catch (error) {
    return handleStoreError(res, error, 'lucky_draw_spin', 'Unable to execute daily lucky draw.');
  }
});

app.post('/api/liveops/streak/claim', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const day = Number(req.body?.day);
    const idempotencyKey =
      typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
    if (!Number.isInteger(day) || day < 1 || day > 6) {
      return res.status(400).json({ ok: false, error: 'Valid streak day (1-6) is required.' });
    }
    if (!idempotencyKey || idempotencyKey.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey)) {
      return res.status(400).json({ ok: false, error: 'Valid idempotencyKey is required.' });
    }

    const result = liveOpsStore.claimStreakDay({
      userId: uid,
      day,
      idempotencyKey,
    });

    if (!result.ok) {
      if (isConfigDisabledReason(result.reason)) {
        return res.status(503).json({
          ...result,
          status: 'configuration_disabled',
          error: 'Streak rewards are disabled pending approved production configuration.',
          correlationId: res.locals.correlationId,
        });
      }
      return res.status(409).json(result);
    }

    if (!result.duplicate) {
      auditSecurityEvent('streak_day_claimed', {
        uid,
        day,
        coins: result.creditedCoins,
        xp: result.creditedXp,
      });
    }

    return res.json(result);
  } catch (error) {
    return handleStoreError(res, error, 'streak_claim', 'Unable to claim streak reward.');
  }
});

app.post('/api/liveops/trail/claim', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const stepId = typeof req.body?.stepId === 'string' ? req.body.stepId.trim() : '';
    const idempotencyKey =
      typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
    if (!stepId || !/^[a-z0-9_\-]{3,64}$/.test(stepId)) {
      return res.status(400).json({ ok: false, error: 'Valid stepId is required.' });
    }
    if (!idempotencyKey || idempotencyKey.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey)) {
      return res.status(400).json({ ok: false, error: 'Valid idempotencyKey is required.' });
    }

    const result = liveOpsStore.claimTreasureTrailStep({
      userId: uid,
      stepId,
      idempotencyKey,
    });

    if (!result.ok) {
      if (isConfigDisabledReason(result.reason)) {
        return res.status(503).json({
          ...result,
          status: 'configuration_disabled',
          error: 'Treasure Trail rewards are disabled pending approved production configuration.',
          correlationId: res.locals.correlationId,
        });
      }
      const status = result.reason === 'TRAIL_STEP_NOT_FOUND' ? 404 : 409;
      return res.status(status).json(result);
    }

    if (!result.duplicate) {
      auditSecurityEvent('treasure_trail_claimed', {
        uid,
        stepId,
        coins: result.creditedCoins,
        cosmetic: result.grantedCosmeticId,
      });
    }

    return res.json(result);
  } catch (error) {
    return handleStoreError(res, error, 'trail_claim', 'Unable to claim treasure trail step.');
  }
});

app.post('/api/liveops/tournaments/claim', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const tournamentId =
      typeof req.body?.tournamentId === 'string' ? req.body.tournamentId.trim() : '';
    const idempotencyKey =
      typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
    if (!tournamentId || !/^[a-zA-Z0-9_\-]{3,80}$/.test(tournamentId)) {
      return res.status(400).json({ ok: false, error: 'Valid tournamentId is required.' });
    }
    if (!idempotencyKey || idempotencyKey.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey)) {
      return res.status(400).json({ ok: false, error: 'Valid idempotencyKey is required.' });
    }

    const result = liveOpsStore.claimTournamentReward({
      userId: uid,
      tournamentId,
      idempotencyKey,
    });

    if (!result.ok) {
      if (isConfigDisabledReason(result.reason)) {
        return res.status(503).json({
          ...result,
          status: 'configuration_disabled',
          error: 'Tournament rewards are disabled pending approved production configuration.',
          correlationId: res.locals.correlationId,
        });
      }
      const status = result.reason === 'TOURNAMENT_NOT_FOUND' ? 404 : 409;
      return res.status(status).json(result);
    }

    return res.json(result);
  } catch (error) {
    return handleStoreError(res, error, 'tournament_claim', 'Unable to claim tournament reward.');
  }
});

app.post('/api/liveops/events/claim', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const eventId = typeof req.body?.eventId === 'string' ? req.body.eventId.trim() : '';
    const idempotencyKey =
      typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
    if (!eventId || !/^[a-zA-Z0-9_\-]{3,80}$/.test(eventId)) {
      return res.status(400).json({ ok: false, error: 'Valid eventId is required.' });
    }
    if (!idempotencyKey || idempotencyKey.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey)) {
      return res.status(400).json({ ok: false, error: 'Valid idempotencyKey is required.' });
    }

    const result = liveOpsStore.claimSeasonalEventReward({
      userId: uid,
      eventId,
      idempotencyKey,
    });

    if (!result.ok) {
      if (isConfigDisabledReason(result.reason)) {
        return res.status(503).json({
          ...result,
          status: 'configuration_disabled',
          error: 'Event rewards are disabled pending approved production configuration.',
          correlationId: res.locals.correlationId,
        });
      }
      const status = result.reason === 'EVENT_NOT_FOUND_OR_EXPIRED' ? 404 : 409;
      return res.status(status).json(result);
    }

    return res.json(result);
  } catch (error) {
    return handleStoreError(res, error, 'event_claim', 'Unable to claim event reward.');
  }
});

app.post('/api/liveops/profile-privacy', requireAuth, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const body = req.body || {};
    const snapshot = liveOpsStore.updateProfilePrivacy({
      userId: uid,
      privacy: {
        showVerifiedStatsPublic:
          typeof body.showVerifiedStatsPublic === 'boolean' ? body.showVerifiedStatsPublic : undefined,
        showCollectionPublic:
          typeof body.showCollectionPublic === 'boolean' ? body.showCollectionPublic : undefined,
        showPersonalBestsPublic:
          typeof body.showPersonalBestsPublic === 'boolean' ? body.showPersonalBestsPublic : undefined,
      },
    });
    return res.json({ ok: true, snapshot });
  } catch (error) {
    return handleStoreError(res, error, 'profile_privacy', 'Unable to update profile privacy settings.');
  }
});

// ============================================================================
// Cricket Live-Score Foundation API Routes (PRS v1.2: FR-050 – FR-059)
// ============================================================================
app.get('/api/cricket/featured', cricketFeedLimiter, async (req, res) => {
  try {
    const rawCountry = typeof req.query.country === 'string' ? req.query.country.trim().toUpperCase() : 'IN';
    const countryCode = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : 'IN';

    const rawCompetitions =
      typeof req.query.competitions === 'string'
        ? req.query.competitions
            .split(',')
            .map((v) => v.trim().toLowerCase())
            .filter((v) => v === 'ipl' || v === 'icc_events')
        : undefined;

    const rawTeams =
      typeof req.query.teams === 'string'
        ? req.query.teams
            .split(',')
            .map((v) => v.trim().toLowerCase())
            .filter((v) => /^[a-z0-9_]{2,32}$/.test(v))
            .slice(0, 12)
        : undefined;

    const rawLimit = typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : 5;
    const maxMatches = Number.isFinite(rawLimit) ? Math.max(1, Math.min(5, rawLimit)) : 5;

    const response = await cricketFeedService.getFeaturedMatches({
      countryCode,
      followedCompetitions: rawCompetitions,
      followedTeams: rawTeams,
      maxMatches,
    });
    return res.json(response);
  } catch (error) {
    console.error('Error fetching featured cricket matches:', error);
    return res.status(500).json({
      success: false,
      displayTicker: false,
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      matches: [],
      providerConfigured: cricketFeedService.isConfigured(),
    });
  }
});

app.get('/api/cricket/matches/:matchId', cricketFeedLimiter, async (req, res) => {
  try {
    const matchId = typeof req.params.matchId === 'string' ? req.params.matchId : '';
    const response = await cricketFeedService.getMatchSummary(matchId);
    if (!response.success) {
      return res.status(400).json(response);
    }
    return res.json(response);
  } catch (error) {
    console.error('Error fetching cricket match summary:', error);
    return res.status(500).json({
      success: false,
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      match: null,
      providerConfigured: cricketFeedService.isConfigured(),
    });
  }
});

app.get('/api/cricket/teams', cricketFeedLimiter, (_req, res) => {
  res.json({
    success: true,
    teams: cricketFeedService.getSupportedTeams(),
  });
});

app.get('/api/cricket/competitions', cricketFeedLimiter, (_req, res) => {
  res.json({
    success: true,
    competitions: cricketFeedService.getSupportedCompetitions(),
  });
});

// ============================================================================
// v2.4 FE-038 (Decision B): Independent Selectable Live Cricket Score Ticker APIs
// ============================================================================
app.get('/api/cricket/status', cricketFeedLimiter, (_req, res) => {
  res.json(cricketFeedService.getTickerStatus());
});

app.get('/api/cricket/series', cricketFeedLimiter, async (req, res) => {
  try {
    const rawCountry = typeof req.query.country === 'string' ? req.query.country.trim().toUpperCase() : '';
    const countryCode = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : undefined;
    const response = await cricketFeedService.getSeriesList(countryCode);
    return res.json(response);
  } catch (error) {
    observability.record('api_error', { code: 'cricket_series' });
    console.error('Error fetching cricket series:', error);
    return res.status(500).json({
      success: false,
      featureEnabled: cricketFeedService.isFeatureEnabled(),
      providerConfigured: cricketFeedService.isConfigured(),
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      series: [],
    });
  }
});

app.get('/api/cricket/series/:seriesId/matches', cricketFeedLimiter, async (req, res) => {
  try {
    const seriesId = typeof req.params.seriesId === 'string' ? req.params.seriesId : '';
    const rawCountry = typeof req.query.country === 'string' ? req.query.country.trim().toUpperCase() : '';
    const countryCode = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : undefined;
    const response = await cricketFeedService.getSeriesMatches(seriesId, countryCode);
    if (!response.success) {
      return res.status(400).json(response);
    }
    return res.json(response);
  } catch (error) {
    observability.record('api_error', { code: 'cricket_series_matches' });
    console.error('Error fetching cricket series matches:', error);
    return res.status(500).json({
      success: false,
      featureEnabled: cricketFeedService.isFeatureEnabled(),
      providerConfigured: cricketFeedService.isConfigured(),
      seriesId: '',
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      matches: [],
    });
  }
});

let activeCricketSseClients = 0;
const MAX_CRICKET_SSE_CLIENTS = 100;

app.get('/api/cricket/stream', cricketFeedLimiter, async (req, res) => {
  const matchId = typeof req.query.matchId === 'string' ? req.query.matchId.trim() : '';
  if (!matchId || matchId.length > 80 || !/^[a-zA-Z0-9_\-]+$/.test(matchId)) {
    return res.status(400).json({ error: 'Valid matchId query parameter is required.' });
  }
  if (activeCricketSseClients >= MAX_CRICKET_SSE_CLIENTS) {
    return res.status(503).json({ error: 'Cricket live stream capacity reached; retry with polling.' });
  }

  activeCricketSseClients += 1;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendUpdate = async () => {
    try {
      const summary = await cricketFeedService.getMatchSummary(matchId);
      res.write(`event: score_update\ndata: ${JSON.stringify(summary)}\n\n`);
    } catch {
      res.write(`event: heartbeat\ndata: ${JSON.stringify({ ok: true, at: Date.now() })}\n\n`);
    }
  };

  void sendUpdate();
  const interval = setInterval(() => {
    void sendUpdate();
  }, 20000);

  req.on('close', () => {
    clearInterval(interval);
    activeCricketSseClients = Math.max(0, activeCricketSseClients - 1);
    res.end();
  });
});

// ============================================================================
// v2.4 Backend-Authoritative Official Leaderboard, Signed Offline Bootstrap,
// Offline Lucky Draw Redemption, Governance Usage & Portable Data Export
// ============================================================================
app.get('/api/leaderboards/official', walletLimiter, (req, res) => {
  try {
    const rawMode = typeof req.query.mode === 'string' ? req.query.mode.trim().toLowerCase() : 'marathon';
    if (rawMode !== 'marathon' && rawMode !== 'sprint' && rawMode !== 'ultra') {
      return res.status(400).json({ error: 'Mode must be marathon, sprint, or ultra (Zen is unranked).' });
    }
    const rawCycle = typeof req.query.cycle === 'string' ? req.query.cycle.trim().toLowerCase() : 'all_time';
    const cycle: LeaderboardCycle =
      rawCycle === 'weekly' || rawCycle === 'monthly' ? rawCycle : 'all_time';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.max(1, Math.min(50, parseInt(String(req.query.pageSize || '20'), 10) || 20));

    const result = officialLeaderboardStore.queryLeaderboard({
      mode: rawMode,
      cycle,
      page,
      pageSize,
    });
    return res.json(result);
  } catch (error) {
    observability.record('api_error', { code: 'official_leaderboard' });
    console.error('Error serving official leaderboard:', error);
    return res.status(500).json({ error: 'Unable to load official leaderboard.' });
  }
});

app.get('/api/offline/bootstrap', walletLimiter, async (req, res) => {
  try {
    let uid: string | null = null;
    let luckyDrawAlreadyClaimedToday = false;

    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        try {
          const decoded = await verifyFirebaseIdToken(token);
          if (decoded?.uid) {
            uid = decoded.uid;
            const liveOps = liveOpsStore.getSnapshot(uid);
            luckyDrawAlreadyClaimedToday = !liveOps.luckyDraw.canSpinToday;
          }
        } catch {
          // Invalid optional token — serve anonymous signed config without entitlement
        }
      }
    }

    const pkg = createSignedOfflineBootstrap({
      userId: uid,
      luckyDrawAlreadyClaimedToday,
    });
    observability.record('offline_config_fetched');
    return res.json(pkg);
  } catch (error) {
    observability.record('api_error', { code: 'offline_bootstrap' });
    console.error('Error creating signed offline bootstrap:', error);
    return res.status(500).json({ error: 'Unable to generate signed offline configuration.' });
  }
});

app.post('/api/liveops/lucky-draw/redeem-offline', requireAuth, requireVerifiedAccount, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const entitlement = req.body?.entitlement as SignedLuckyDrawEntitlement | undefined;
    const idempotencyKey =
      typeof req.body?.idempotencyKey === 'string' && /^[a-zA-Z0-9_\-]{4,128}$/.test(req.body.idempotencyKey)
        ? req.body.idempotencyKey
        : entitlement?.entitlementId
        ? `offline_${entitlement.entitlementId}`
        : '';

    const verification = verifySignedLuckyDrawEntitlement(entitlement, { expectedUserId: uid });
    if (!verification.valid || !entitlement) {
      return res.status(409).json({
        ok: false,
        reason: verification.reason || 'INVALID_ENTITLEMENT',
        error: 'Offline Lucky Draw entitlement could not be verified.',
      });
    }

    const alreadyConsumed = offlineEntitlementStore.getConsumed(entitlement.entitlementId);
    if (alreadyConsumed) {
      return res.json({
        ok: true,
        duplicate: true,
        entitlementId: entitlement.entitlementId,
        rewardSummary: alreadyConsumed.rewardSummary,
      });
    }

    // Authoritative server-side spin resolution (client never selects outcome)
    const spinResult = liveOpsStore.spinDailyLuckyDraw({
      userId: uid,
      idempotencyKey,
    });

    if (!spinResult.ok || !spinResult.draw) {
      if (isConfigDisabledReason(spinResult.reason)) {
        return res.status(503).json({
          ok: false,
          status: 'configuration_disabled',
          reason: spinResult.reason,
          error: 'Daily Lucky Draw is disabled pending approved production configuration.',
          correlationId: res.locals.correlationId,
        });
      }
      return res.status(409).json({
        ok: false,
        reason: spinResult.reason || 'ENTITLEMENT_ALREADY_CONSUMED',
        error: 'Daily Lucky Draw was already claimed for this IST day.',
      });
    }

    const rewardSummary: Record<string, unknown> = {
      drawId: spinResult.draw.drawId,
      bandId: spinResult.draw.bandId,
      label: spinResult.draw.label,
      coinsAwarded: spinResult.draw.coins,
      balance: spinResult.balance,
      transactionId: spinResult.draw.transactionId,
      istDateKey: entitlement.istDateKey,
    };

    offlineEntitlementStore.markConsumed({
      entitlementId: entitlement.entitlementId,
      userId: uid,
      istDateKey: entitlement.istDateKey,
      consumedAtMs: Date.now(),
      rewardSummary,
    });

    observability.record('lucky_draw_offline_redeemed', { code: spinResult.draw.bandId });
    return res.json({
      ok: true,
      duplicate: Boolean(spinResult.duplicate),
      entitlementId: entitlement.entitlementId,
      rewardSummary,
      draw: spinResult.draw,
      balance: spinResult.balance,
      snapshot: spinResult.snapshot,
    });
  } catch (error) {
    return handleStoreError(res, error, 'lucky_draw_offline_redeem', 'Unable to redeem offline Lucky Draw entitlement.');
  }
});

// GOV-003 / DEV-076: Operational Usage, Economy Gate & 1x/5x/10x Cost/Issuance Scenario Report
app.get('/api/ops/usage', walletLimiter, (_req, res) => {
  res.json(observability.getUsageAndCostReport());
});

// Section 41: Privileged Reconciliation Report (missing settlements, pending ledger txs, ledger invariants)
app.get('/api/ops/reconciliation', requireAuth, requireAdminOperator, walletLimiter, (_req: AuthRequest, res) => {
  try {
    return res.json({
      ok: true,
      report: rewardSettlementService.getReconciliationReport(),
      health: observability.getHealthSnapshot(),
    });
  } catch (error) {
    return handleStoreError(res, error, 'ops_reconciliation', 'Unable to build reconciliation report.');
  }
});

// GOV-008: Authenticated Portable User Data Export (JSON)
app.get('/api/account/export', requireAuth, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const exportBundle = {
      schemaVersion: 'blocato-account-export-v2.4',
      exportedAt: new Date().toISOString(),
      account: {
        uid,
        email: req.user?.email || null,
        emailVerified: Boolean(req.user?.emailVerified),
      },
      wallet: coinWalletStore.getWallet(uid),
      progression: progressionStore.getProgression(uid),
      liveOps: liveOpsStore.getSnapshot(uid),
      verifiedOfficialScores: officialLeaderboardStore.getUserVerifiedScores(uid),
    };
    observability.record('account_data_exported');
    auditSecurityEvent('account_data_exported', { uid });
    return res.json(exportBundle);
  } catch (error) {
    observability.record('api_error', { code: 'account_export' });
    console.error('Error exporting user account data:', error);
    return res.status(500).json({ error: 'Unable to export account data.' });
  }
});

// ============================================================================
// Hardened AI Routes (US-005: Validation, Length Caps, Rate Limits, LRU Cache)
// ============================================================================

// API Route: AI Voice Announcement Generation
app.post('/api/ai-voice', aiRateLimiter, async (req, res) => {
  try {
    const cue = typeof req.body?.cue === 'string' ? req.body.cue.trim() : '';
    const rawCustomText = typeof req.body?.customText === 'string' ? req.body.customText.trim() : '';

    if (!cue && !rawCustomText) {
      return res.status(400).json({ error: 'A valid cue or customText is required.' });
    }
    if (cue && !VOICE_SCRIPTS[cue] && !rawCustomText) {
      return res.status(400).json({ error: 'Unsupported voice cue.' });
    }
    if (rawCustomText.length > 120) {
      return res.status(400).json({ error: 'Voice text must be 120 characters or fewer.' });
    }

    const sanitizedCustom = rawCustomText.replace(/[\r\n"<>]/g, ' ').trim();
    const cacheKey = sanitizedCustom ? `custom_${sanitizedCustom.toLowerCase()}` : `cue_${cue}`;

    const cached = voiceCache.get(cacheKey);
    if (cached) {
      return res.json({ audio: cached, fromCache: true });
    }

    const ttsAi = await getTtsAiClient();
    if (!ttsAi) {
      return res.status(503).json({ error: 'Voice service is currently unavailable.' });
    }

    const script = VOICE_SCRIPTS[cue] || {
      text: sanitizedCustom || 'Great job!',
      voice: 'Zephyr' as const,
      style: 'Energetic video game announcer',
    };

    const textToSay = sanitizedCustom || script.text;

    const response = await ttsAi.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: textToSay,
              speechMetadata: {
                style: script.style,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: script.voice },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

    if (!base64Audio) {
      return res.status(502).json({ error: 'Voice generation returned empty audio.' });
    }

    voiceCache.set(cacheKey, base64Audio);
    return res.json({ audio: base64Audio, fromCache: false });
  } catch (error: unknown) {
    console.error('Error generating AI voice:', error);
    return res.status(500).json({ error: 'Voice generation failed. Please try again.' });
  }
});

// API Route: Generate AI 8-bit Melody / Chiptune themes
app.post('/api/ai-melody', aiRateLimiter, async (req, res) => {
  try {
    const rawMood = typeof req.body?.mood === 'string' ? req.body.mood.trim() : 'neon_arcade';
    if (rawMood.length > 40 || !/^[a-zA-Z0-9_\- ]+$/.test(rawMood)) {
      return res.status(400).json({ error: 'Invalid melody mood.' });
    }
    const mood = ALLOWED_MOODS.has(rawMood) ? rawMood : 'neon_arcade';

    const ai = await getAiClient();
    if (!ai) {
      return res.status(503).json({ error: 'Melody service is currently unavailable.' });
    }

    const prompt = `You are an 8-bit chiptune sound designer. Generate a sequence of 16 musical notes for a ${mood} arcade puzzle theme.
Return JSON with format:
{
  "name": "string",
  "bpm": 130,
  "notes": [
    {"note": "E5", "freq": 659.25, "duration": 4}
  ]
}
Include frequencies in Hz. Duration in 16th notes (2 = eighth, 4 = quarter). Keep it catchy, energetic, and loopable.`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
      },
    });

    const text = response.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      return res.status(502).json({ error: 'Melody generation returned empty output.' });
    }

    const data = JSON.parse(text);
    return res.json(data);
  } catch (error: unknown) {
    console.error('Error generating AI melody:', error);
    return res.status(500).json({ error: 'Melody generation failed. Please try again.' });
  }
});

// API Route: Generate AI 10x10 Pixel-Art Avatar
app.post('/api/ai-avatar', aiRateLimiter, async (req, res) => {
  try {
    const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!rawPrompt || rawPrompt.length < 2 || rawPrompt.length > 160) {
      return res.status(400).json({ error: 'Avatar prompt must be between 2 and 160 characters.' });
    }
    const safePrompt = rawPrompt.replace(/[\r\n"<>]/g, ' ').trim();

    const ai = await getAiClient();
    if (!ai) {
      return res.status(503).json({ error: 'Avatar generator is currently unavailable.' });
    }

    const aiPrompt = `You are an expert 8-bit retro arcade pixel artist.
Create a 10x10 pixel art avatar character based on the prompt: "${safePrompt}".
Requirements:
1. Return a JSON object with:
{
  "name": "Short character title",
  "grid": [
    // exactly 10 arrays, each containing 10 hex color strings (e.g. "#38bdf8", "#0f172a", "#f43f5e", or "" for transparent)
  ]
}
2. The grid MUST have dimensions 10 rows by 10 columns.
3. Use vibrant, high-contrast arcade colors. Use "" (empty string) for transparent outer background. Ensure character features (eyes, face/mask, silhouette) are recognizable in pixel art.`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: aiPrompt,
      config: {
        responseMimeType: 'application/json',
      },
    });

    const text = response.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      return res.status(502).json({ error: 'Avatar generation returned empty output.' });
    }

    const data = JSON.parse(text);
    if (
      !data ||
      !Array.isArray(data.grid) ||
      data.grid.length !== 10 ||
      !data.grid.every((row: unknown) => Array.isArray(row) && row.length === 10)
    ) {
      return res.status(502).json({ error: 'Avatar generator returned an invalid pixel grid.' });
    }

    return res.json({
      name: typeof data.name === 'string' ? data.name.slice(0, 40) : 'Custom AI Avatar',
      grid: data.grid,
    });
  } catch (error: unknown) {
    console.error('Error generating AI avatar:', error);
    return res.status(500).json({ error: 'Avatar generation failed. Please try again.' });
  }
});

// ============================================================================
// Competitive Celebration Pushes, Player Feedback & Admin Operations API
// ============================================================================

app.get('/api/celebrations/active', walletLimiter, (_req, res) => {
  try {
    const celebrations = celebrationsStore.listActive();
    return res.json({
      ok: true,
      celebrations,
      serverTimeMs: Date.now(),
    });
  } catch (error) {
    observability.record('api_error', { code: 'celebrations_active' });
    console.error('Error loading active celebrations:', error);
    return res.status(500).json({ ok: false, error: 'Unable to load active celebrations.' });
  }
});

app.post('/api/feedback', feedbackLimiter, async (req, res) => {
  try {
    let uid: string | null = null;
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token.length > 10) {
        try {
          const decoded = await verifyFirebaseIdToken(token);
          if (decoded?.uid) {
            uid = decoded.uid;
          }
        } catch {
          // Optional auth — fall back to guest submission rather than blocking feedback
        }
      }
    }

    const body = req.body || {};
    const rating = Number(body.rating);
    const category = (typeof body.category === 'string' ? body.category.trim() : 'other') as FeedbackCategory;
    const message = typeof body.message === 'string' ? body.message : '';
    const playerName = typeof body.playerName === 'string' ? body.playerName : undefined;
    const mode = typeof body.mode === 'string' && VALID_MODES.has(body.mode as GameMode)
      ? (body.mode as GameMode)
      : undefined;
    const lastScore = typeof body.lastScore === 'number' && Number.isFinite(body.lastScore)
      ? body.lastScore
      : undefined;

    const entry = feedbackStore.submitFeedback({
      userId: uid,
      playerName,
      rating,
      category,
      message,
      mode,
      lastScore,
    });

    auditSecurityEvent('player_feedback_submitted', {
      feedbackId: entry.id,
      uid: uid || 'guest',
      category: entry.category,
      rating: entry.rating,
    });

    return res.status(201).json({ ok: true, entry });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to submit feedback.';
    if (message.includes('Rating') || message.includes('characters')) {
      return res.status(400).json({ ok: false, error: message });
    }
    observability.record('api_error', { code: 'feedback_submit' });
    console.error('Error submitting player feedback:', error);
    return res.status(500).json({ ok: false, error: 'Unable to submit feedback.' });
  }
});

app.get('/api/admin/me', requireAuth, walletLimiter, (req: AuthRequest, res) => {
  const isAdmin = isAdminOperatorUser(req.user);
  return res.json({
    ok: true,
    isAdmin,
    email: isAdmin ? req.user?.email ?? null : null,
  });
});

app.get(
  '/api/admin/overview',
  requireAuth,
  requireAdminOperator,
  walletLimiter,
  (_req: AuthRequest, res) => {
    try {
      const overview = buildAdminGlobalOverview({
        celebrationsStore,
        feedbackStore,
      });
      return res.json({
        ok: true,
        overview,
        health: observability.getHealthSnapshot(),
        usage: observability.getUsageAndCostReport(),
        reconciliation: rewardSettlementService.getReconciliationReport(),
      });
    } catch (error) {
      return handleStoreError(res, error, 'admin_overview', 'Unable to build admin overview.');
    }
  }
);

app.get(
  '/api/admin/celebrations',
  requireAuth,
  requireAdminOperator,
  walletLimiter,
  (_req: AuthRequest, res) => {
    try {
      return res.json({
        ok: true,
        broadcasts: celebrationsStore.listAll(),
      });
    } catch (error) {
      return handleStoreError(res, error, 'admin_celebrations_list', 'Unable to load celebration broadcasts.');
    }
  }
);

app.post(
  '/api/admin/celebrations',
  requireAuth,
  requireAdminOperator,
  walletLimiter,
  (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      const broadcast = celebrationsStore.createBroadcast({
        title: typeof body.title === 'string' ? body.title : '',
        message: typeof body.message === 'string' ? body.message : '',
        highlightPlayerName:
          typeof body.highlightPlayerName === 'string' ? body.highlightPlayerName : undefined,
        highlightScore:
          typeof body.highlightScore === 'number' && Number.isFinite(body.highlightScore)
            ? body.highlightScore
            : undefined,
        mode:
          typeof body.mode === 'string' && VALID_MODES.has(body.mode as GameMode)
            ? (body.mode as GameMode)
            : undefined,
        style:
          typeof body.style === 'string' ? (body.style as CelebrationStyle) : 'gold',
        durationHours:
          typeof body.durationHours === 'number' && Number.isFinite(body.durationHours)
            ? body.durationHours
            : 24,
        createdBy: req.user?.email || req.user?.uid || 'Admin',
      });

      auditSecurityEvent('admin_celebration_published', {
        operatorId: req.user?.uid || 'unknown',
        broadcastId: broadcast.id,
        style: broadcast.style,
        mode: broadcast.mode || 'all',
      });

      return res.status(201).json({ ok: true, broadcast });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to publish celebration.';
      if (msg.includes('characters')) {
        return res.status(400).json({ ok: false, error: msg });
      }
      return handleStoreError(res, error, 'admin_celebration_create', 'Unable to publish celebration.');
    }
  }
);

app.delete(
  '/api/admin/celebrations/:id',
  requireAuth,
  requireAdminOperator,
  walletLimiter,
  (req: AuthRequest, res) => {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      const removeCompletely = req.query.hard === 'true';
      const updated = celebrationsStore.deactivateOrDeleteBroadcast(id, removeCompletely);
      if (!updated) {
        return res.status(404).json({ ok: false, error: 'Celebration broadcast not found.' });
      }
      auditSecurityEvent('admin_celebration_removed', {
        operatorId: req.user?.uid || 'unknown',
        broadcastId: id,
        hardDelete: removeCompletely,
      });
      return res.json({ ok: true, id, removed: removeCompletely });
    } catch (error) {
      return handleStoreError(res, error, 'admin_celebration_delete', 'Unable to update celebration.');
    }
  }
);

app.get(
  '/api/admin/feedback',
  requireAuth,
  requireAdminOperator,
  walletLimiter,
  (_req: AuthRequest, res) => {
    try {
      const listing = feedbackStore.listFeedback();
      return res.json({
        ok: true,
        ...listing,
      });
    } catch (error) {
      return handleStoreError(res, error, 'admin_feedback_list', 'Unable to load feedback inbox.');
    }
  }
);

app.patch(
  '/api/admin/feedback/:id',
  requireAuth,
  requireAdminOperator,
  walletLimiter,
  (req: AuthRequest, res) => {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      const status =
        typeof req.body?.status === 'string' ? (req.body.status as FeedbackStatus) : undefined;
      const adminNote =
        typeof req.body?.adminNote === 'string' ? req.body.adminNote : undefined;

      const updated = feedbackStore.updateFeedbackStatus(id, { status, adminNote });
      if (!updated) {
        return res.status(404).json({ ok: false, error: 'Feedback entry not found.' });
      }
      auditSecurityEvent('admin_feedback_updated', {
        operatorId: req.user?.uid || 'unknown',
        feedbackId: id,
        status: updated.status,
      });
      return res.json({ ok: true, entry: updated });
    } catch (error) {
      return handleStoreError(res, error, 'admin_feedback_update', 'Unable to update feedback entry.');
    }
  }
);

// Mandatory 2-Free-Guest-Game Quota Endpoints (HMAC-signed HttpOnly cookie persistence)
const guestQuotaLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
  label: 'guest_quota',
});
const ALL_ALLOWED_GUEST_ORIGINS = new Set<string>([
  ...DEFAULT_MOBILE_ORIGINS,
  ...EXTRA_CORS_ORIGINS,
]);

app.get('/api/guest-quota', guestQuotaLimiter, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const parsed = readGuestQuotaFromRequest(req);
  if (parsed.tampered) {
    auditSecurityEvent('guest_quota_cookie_tampered', {
      ip: req.ip || 'unknown',
      path: req.path,
    });
  }
  const snapshot = buildGuestQuotaSnapshot(parsed.count);
  return res.json({
    ok: true,
    ...snapshot,
  });
});

app.post('/api/guest-quota/consume', guestQuotaLimiter, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!hasTrustedGuestQuotaMutationOrigin(req, ALL_ALLOWED_GUEST_ORIGINS)) {
    auditSecurityEvent('guest_quota_untrusted_origin', {
      ip: req.ip || 'unknown',
      origin: String(req.headers.origin || ''),
    });
    return res.status(403).json({
      ok: false,
      code: 'FORBIDDEN_ORIGIN',
      error: 'Untrusted origin for guest quota update.',
    });
  }

  const parsed = readGuestQuotaFromRequest(req);
  if (parsed.tampered) {
    auditSecurityEvent('guest_quota_cookie_tampered', {
      ip: req.ip || 'unknown',
      path: req.path,
    });
  }

  const rawClientCount = req.body?.clientCount;
  const safeClientCount =
    typeof rawClientCount === 'number' && Number.isFinite(rawClientCount)
      ? Math.max(0, Math.min(MAX_FREE_GUEST_GAMES, Math.floor(rawClientCount)))
      : 0;
  const syncOnly = req.body?.syncOnly === true;

  const currentHighest = Math.max(parsed.count, safeClientCount);

  if (syncOnly) {
    if (currentHighest > 0) {
      setSignedGuestQuotaCookie(req, res, currentHighest);
    }
    const snapshot = buildGuestQuotaSnapshot(currentHighest);
    return res.json({
      ok: true,
      allowed: !snapshot.blocked,
      ...snapshot,
    });
  }

  if (currentHighest >= MAX_FREE_GUEST_GAMES) {
    setSignedGuestQuotaCookie(req, res, MAX_FREE_GUEST_GAMES);
    const snapshot = buildGuestQuotaSnapshot(MAX_FREE_GUEST_GAMES);
    return res.json({
      ok: true,
      allowed: false,
      ...snapshot,
    });
  }

  const nextCount = Math.min(MAX_FREE_GUEST_GAMES, currentHighest + 1);
  setSignedGuestQuotaCookie(req, res, nextCount);
  const snapshot = buildGuestQuotaSnapshot(nextCount);
  return res.json({
    ok: true,
    allowed: true,
    ...snapshot,
  });
});

// v2.6 WS-10 (DEV-090 / DEV-094 / AT-API-002): Explicit structured JSON 404 for unknown /api/* routes
// MUST stay registered BEFORE Vite middleware or static SPA catch-all so unknown API routes NEVER return HTML.
app.all('/api/*', (req, res) => {
  observability.recordUnknownApiRoute404(req.path);
  return res.status(404).json({
    ok: false,
    code: 'API_ROUTE_NOT_FOUND',
    error: `API route not found: ${req.method} ${req.path}`,
    path: req.path,
    correlationId: res.locals.correlationId,
    apiVersion: observability.getApiVersion(),
    buildId: observability.getBuildId(),
  });
});

export { app };
