import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  AuthRequest,
  BoundedTtlCache,
  auditSecurityEvent,
  createRateLimiter,
  requireAuth,
} from './src/server/security.ts';
import {
  ClearEvent,
  PiecePlacement,
  sessionManager,
} from './src/server/antiCheat.ts';
import { cricketFeedService } from './src/server/cricketService.ts';
import { coinWalletStore } from './src/server/coinWalletStore.ts';
import { COIN_ECONOMY_CONFIG } from './src/config/gameplayConfig.ts';
import type { SlowMotionEvent } from './src/utils/gameplayEnhancements.ts';
import type { GameMode } from './src/types/tetris.ts';

dotenv.config();
process.env.DISABLE_HMR = 'true';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = parseInt(process.env.PORT || '3000', 10);

// Trust reverse-proxy hop count for accurate req.ip rate limiting (SEC-007)
const trustProxyHops = parseInt(process.env.TRUST_PROXY || '1', 10);
app.set('trust proxy', Number.isFinite(trustProxyHops) && trustProxyHops >= 0 ? trustProxyHops : 1);

// Hardened JSON body limit (accommodates seeded board-replay placement transcripts cleanly)
app.use(express.json({ limit: '512kb' }));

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
  const origin = req.headers.origin;
  if (origin && (DEFAULT_MOBILE_ORIGINS.has(origin) || EXTRA_CORS_ORIGINS.has(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  return next();
});

// Initialize GoogleGenAI client (GEMINI_API_KEY from environment)
const apiKey = process.env.GEMINI_API_KEY || '';
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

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

const sessionReviveLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  label: 'sessions_revive',
});

// Minimal health endpoint
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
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
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const body = req.body || {};
    const mode = body.mode as GameMode;
    const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';

    if (!VALID_MODES.has(mode)) {
      return res.status(400).json({ error: 'Invalid game mode.' });
    }
    if (!idempotencyKey || idempotencyKey.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey)) {
      return res.status(400).json({ error: 'Valid idempotencyKey is required.' });
    }
    if (typeof body.claimedScore !== 'number' || typeof body.claimedLines !== 'number' || typeof body.elapsedMs !== 'number') {
      return res.status(400).json({ error: 'Numeric score, lines, and elapsedMs are required.' });
    }

    const events: ClearEvent[] = Array.isArray(body.events) ? body.events : [];
    const placements: PiecePlacement[] | undefined = Array.isArray(body.placements)
      ? body.placements
      : undefined;
    const slowMotionEvents: SlowMotionEvent[] | undefined = Array.isArray(body.slowMotionEvents)
      ? body.slowMotionEvents
      : undefined;
    const result = sessionManager.verifySubmission({
      userId: uid,
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      nonce: typeof body.nonce === 'string' ? body.nonce : undefined,
      idempotencyKey,
      mode,
      claimedScore: Math.round(body.claimedScore),
      claimedLines: Math.round(body.claimedLines),
      claimedLevel: typeof body.claimedLevel === 'number' ? Math.round(body.claimedLevel) : 1,
      elapsedMs: Math.round(body.elapsedMs),
      piecesDropped: typeof body.piecesDropped === 'number' ? Math.round(body.piecesDropped) : 0,
      events,
      placements,
      slowMotionEvents,
      claimedRevived: Boolean(body.claimedRevived),
      isVictory: Boolean(body.isVictory),
      offlineFallback: Boolean(body.offlineFallback),
    });

    if (!result.accepted) {
      auditSecurityEvent('score_submission_rejected', {
        uid,
        mode,
        reason: result.reasonCodes.join(','),
      });
      return res.status(422).json(result);
    }

    if (result.validationStatus === 'flagged') {
      auditSecurityEvent('score_submission_flagged', {
        uid,
        mode,
        score: result.verifiedScore,
        replayVerified: Boolean(result.replayVerified),
        reason: result.reasonCodes.join(','),
      });
    }

    return res.json(result);
  } catch (error) {
    console.error('Error verifying session submission:', error);
    return res.status(500).json({ error: 'Unable to verify score submission.' });
  }
});

// ============================================================================
// Gold Coin Wallet & One-Revive-Per-Session Ranked Continue API (v1.4: FE-002, Section 16)
// ============================================================================
app.get('/api/wallet', requireAuth, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const snapshot = coinWalletStore.getWallet(uid);
    return res.json(snapshot);
  } catch (error) {
    console.error('Error reading coin wallet:', error);
    return res.status(500).json({ error: 'Unable to load coin wallet.' });
  }
});

app.post('/api/wallet/reward', requireAuth, walletLimiter, (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const body = req.body || {};
    const mode = body.mode as GameMode;
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';

    if (!VALID_MODES.has(mode)) {
      return res.status(400).json({ error: 'Invalid game mode.' });
    }
    if (!sessionId || sessionId.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(sessionId)) {
      return res.status(400).json({ error: 'Valid sessionId is required.' });
    }
    if (!idempotencyKey || idempotencyKey.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(idempotencyKey)) {
      return res.status(400).json({ error: 'Valid idempotencyKey is required.' });
    }
    if (typeof body.score !== 'number' || typeof body.lines !== 'number') {
      return res.status(400).json({ error: 'Numeric score and lines are required.' });
    }

    // Verify ownership if sessionId references a server-issued session
    const session = sessionManager.getSession(sessionId);
    if (session && session.userId !== uid) {
      return res.status(403).json({ error: 'Session does not belong to authenticated user.' });
    }

    const outcome = coinWalletStore.creditGameRewardAtomically({
      userId: uid,
      sessionId,
      idempotencyKey,
      mode,
      score: Math.max(0, Math.min(50_000_000, Math.round(body.score))),
      lines: Math.max(0, Math.min(100_000, Math.round(body.lines))),
      isVictory: Boolean(body.isVictory),
    });

    if (!outcome.duplicate && outcome.creditedCoins > 0) {
      auditSecurityEvent('coin_reward_credited', {
        uid,
        sessionId,
        mode,
        creditedCoins: outcome.creditedCoins,
        balance: outcome.balance,
      });
    }

    return res.json(outcome);
  } catch (error) {
    console.error('Error crediting coin reward:', error);
    return res.status(500).json({ error: 'Unable to credit game coin reward.' });
  }
});

app.post('/api/sessions/revive', requireAuth, sessionReviveLimiter, (req: AuthRequest, res) => {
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
    console.error('Error processing session revive:', error);
    return res.status(500).json({ ok: false, error: 'Unable to process revive request.' });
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

    if (!ai) {
      return res.status(503).json({ error: 'Voice service is currently unavailable.' });
    }

    const script = VOICE_SCRIPTS[cue] || {
      text: sanitizedCustom || 'Great job!',
      voice: 'Zephyr' as const,
      style: 'Energetic video game announcer',
    };

    const textToSay = sanitizedCustom || script.text;

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Say with ${script.style}: "${textToSay}"`,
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
      model: 'gemini-3.8-flash',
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
      model: 'gemini-3.8-flash',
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

// Setup Vite middleware in dev or static files in production
async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist/index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Blocato® Arcade server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch(console.error);
