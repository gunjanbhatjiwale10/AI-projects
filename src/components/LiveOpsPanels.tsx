/**
 * Blocato® Arcade - v2.1 Daily Engagement & Live-Ops Panels
 * (FE-020 Lucky Draw Circle, FE-021 6-Day Play Streak, FE-023 Treasure Trail,
 *  FE-024 Weekly Tournaments, FE-026 Block Collection Album, FE-027 Weekend/Seasonal Events)
 */

import React, { useMemo, useState } from 'react';
import {
  Award,
  CalendarClock,
  Check,
  Coins,
  Compass,
  Crown,
  Dices,
  Flame,
  Gift,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  Trophy,
} from 'lucide-react';
import type { LiveOpsSnapshot } from '../server/liveOpsStore';
import type { LiveOpsLoadState } from '../services/cloudService';
import { getClientEnvironment } from '../utils/runtime';
import {
  COSMETIC_COLLECTION_SETS,
  COSMETIC_UNLOCK_SOURCES,
  DAILY_LUCKY_DRAW_CONFIG,
  LIVE_OPS_TIMEZONE,
  SIX_DAY_STREAK_CONFIG,
  TREASURE_TRAIL_CONFIG,
  WEEKLY_TOURNAMENT_CONFIG,
  getSeasonalEventsForTimestamp,
  type TournamentMode,
} from '../config/liveOpsConfig';
import { COSMETIC_SHOP_CATALOGUE } from '../config/engagementConfig';
import { RELEASE_FEATURES } from '../config/releaseFeatures';

function formatIstResetTime(resetAtMs: number): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: LIVE_OPS_TIMEZONE,
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(resetAtMs)) + ' IST';
  } catch {
    return '00:00 IST';
  }
}

function formatSprintMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const mins = Math.floor(safe / 60000);
  const secs = Math.floor((safe % 60000) / 1000);
  const tenths = Math.floor((safe % 1000) / 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

// ============================================================================
// FE-020: Daily Lucky Draw Circle Panel (v2.6 DEV-095, DEV-096, DEV-097, UI-003)
// ============================================================================

interface LuckyDrawPanelProps {
  isAuthenticated: boolean;
  authEnabled?: boolean;
  onOpenAuth: () => void;
  liveOps: LiveOpsSnapshot | null;
  liveOpsState?: LiveOpsLoadState;
  liveOpsError?: string | null;
  onRetry?: () => void;
  isProductionEnv?: boolean;
  busyKey: string | null;
  onSpin: (skipAnimation: boolean) => Promise<void>;
}

export const DailyLuckyDrawPanel: React.FC<LuckyDrawPanelProps> = ({
  isAuthenticated,
  authEnabled = RELEASE_FEATURES.externalLoginEnabled,
  onOpenAuth,
  liveOps,
  liveOpsState,
  liveOpsError,
  onRetry,
  isProductionEnv,
  busyKey,
  onSpin,
}) => {
  const [skipAnimation, setSkipAnimation] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [wheelAngle, setWheelAngle] = useState(0);

  const effectiveIsProduction =
    typeof isProductionEnv === 'boolean' ? isProductionEnv : getClientEnvironment() === 'production';

  // Derive authoritative UI state (AT-API-005 / DEV-095)
  const resolvedState: LiveOpsLoadState = (() => {
    if (!isAuthenticated) return 'unauthenticated';
    if (liveOpsState) return liveOpsState;
    if (liveOpsError) return 'server_error';
    if (!liveOps) return 'loading';
    if (liveOps.dailyRewardsStatus === 'configuration_disabled' || !liveOps.productionGate?.enabled) {
      return 'configuration_disabled';
    }
    if (liveOps.dailyRewardsStatus === 'not_yet_eligible') return 'not_yet_eligible';
    if (liveOps.dailyRewardsStatus === 'already_claimed' || liveOps.luckyDraw.todayDraw) {
      return 'already_claimed';
    }
    return 'loaded';
  })();

  const isApprovedProduction =
    liveOps?.luckyDraw.approvalStatus === 'approved_production' &&
    Boolean(liveOps.productionGate?.enabled);
  const isNonProdDemo =
    !effectiveIsProduction &&
    Boolean(liveOps?.luckyDraw.isDemoMode) &&
    Boolean(liveOps?.productionGate?.enabled);

  // DEV-096 / DEV-097 / AT-RWD-001 / AT-RWD-002:
  // Never fall back to client-side illustrative bands when server data is missing or gate is disabled.
  const bands =
    liveOps && (isApprovedProduction || isNonProdDemo)
      ? liveOps.luckyDraw.bands
      : [];

  const todayDraw = liveOps?.luckyDraw.todayDraw || null;
  const isDrawOperational =
    Boolean(liveOps) &&
    (resolvedState === 'loaded' || resolvedState === 'already_claimed') &&
    (isApprovedProduction || isNonProdDemo) &&
    bands.length > 0;

  const canSpin = Boolean(
    isAuthenticated &&
      isDrawOperational &&
      liveOps?.luckyDraw.canSpinToday &&
      !todayDraw &&
      !spinning
  );
  const history = liveOps?.luckyDraw.history || [];

  const handleSpinClick = async () => {
    if (!canSpin) return;
    if (skipAnimation) {
      await onSpin(true);
      return;
    }
    setSpinning(true);
    setWheelAngle((prev) => prev + 720 + Math.floor(Math.random() * 360));
    try {
      await Promise.all([
        onSpin(false),
        new Promise((resolve) => setTimeout(resolve, 650)),
      ]);
    } finally {
      setSpinning(false);
    }
  };

  const wheelGradient = useMemo(() => {
    if (bands.length === 0) {
      return 'conic-gradient(#1e293b 0% 100%)';
    }
    let cursor = 0;
    const stops = bands.map((b) => {
      const start = cursor;
      const end = cursor + b.probabilityPct;
      cursor = end;
      return `${b.color} ${start}% ${end}%`;
    });
    return `conic-gradient(${stops.join(', ')})`;
  }, [bands]);

  // UI-003 / DEV-095 / AT-API-005 / AT-RWD-001:
  // Do NOT render an active/functional spin wheel or illustrative odds when unavailable,
  // unauthenticated, loading, offline, version-mismatched, errored, or configuration-disabled.
  if (!isDrawOperational) {
    const stateCard = (() => {
      switch (resolvedState) {
        case 'unauthenticated':
          return authEnabled
            ? {
                badge: 'AUTHENTICATION REQUIRED',
                tone: 'border-amber-500/35 bg-amber-500/10 text-amber-100',
                title: 'Sign In Required for Daily Rewards',
                body: 'Only signed-in, verified accounts can load Daily Rewards or earn Gold Coins. Guest players can play all four game modes free without a coin wallet.',
                showSignIn: true,
                showRetry: false,
              }
            : {
                badge: 'UPCOMING UPDATE',
                tone: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-100',
                title: 'Cloud Daily Rewards Coming Soon',
                body: 'External accounts and Daily Rewards will launch in an upcoming update. Enjoy unlimited free play across Marathon, Sprint 40L, Ultra 2M, and Zen right now!',
                showSignIn: false,
                showRetry: false,
              };
        case 'loading':
          return {
            badge: 'LOADING',
            tone: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-100',
            title: 'Loading Daily Rewards from Server',
            body: 'Checking server-authoritative eligibility, daily reset boundary, and active reward configuration…',
            showSignIn: false,
            showRetry: false,
          };
        case 'not_yet_eligible':
          return {
            badge: 'NOT YET ELIGIBLE',
            tone: 'border-amber-500/35 bg-amber-500/10 text-amber-100',
            title: 'Account Verification Required',
            body:
              liveOpsError ||
              'Verify your account email address to unlock server-authoritative Daily Rewards and Gold Coin wallet access.',
            showSignIn: false,
            showRetry: true,
          };
        case 'configuration_disabled':
          return {
            badge: 'CONFIGURATION DISABLED',
            tone: 'border-slate-600 bg-slate-900/90 text-slate-200',
            title: 'Daily Draw Disabled Pending Approved Production Configuration',
            body:
              liveOps?.luckyDraw.disabledReason ||
              liveOps?.productionGate?.reason ||
              'Daily Draw coin issuance is safely disabled until an approved, versioned production reward configuration is active. Core gameplay and score synchronisation continue normally.',
            showSignIn: false,
            showRetry: true,
          };
        case 'offline':
          return {
            badge: 'OFFLINE',
            tone: 'border-amber-500/35 bg-amber-950/40 text-amber-100',
            title: 'Daily Rewards Unavailable Offline',
            body:
              liveOpsError ||
              'Connect to the internet and reach the Blocato API to load Daily Rewards. Core offline gameplay remains fully available.',
            showSignIn: false,
            showRetry: true,
          };
        case 'version_mismatch':
          return {
            badge: 'VERSION MISMATCH',
            tone: 'border-orange-500/40 bg-orange-950/40 text-orange-100',
            title: 'App and Server Version Mismatch',
            body:
              liveOpsError ||
              'Your app build does not match the deployed Daily Rewards API version. Reload the app to update before retrying.',
            showSignIn: false,
            showRetry: true,
          };
        case 'not_found':
        case 'server_error':
        default:
          return {
            badge: resolvedState === 'not_found' ? 'ROUTE UNAVAILABLE (404)' : 'SERVER ERROR',
            tone: 'border-rose-500/40 bg-rose-950/45 text-rose-100',
            title: 'Daily Rewards Temporarily Unavailable',
            body:
              liveOpsError ||
              'The Daily Rewards service could not be reached right now. Spin controls remain disabled until authoritative server state loads.',
            showSignIn: false,
            showRetry: true,
          };
      }
    })();

    return (
      <div className="space-y-4" data-daily-rewards-state={resolvedState}>
        <div className={`p-5 rounded-2xl border ${stateCard.tone} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0" />
              <span>{stateCard.title}</span>
            </h3>
            <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded border border-current/30 bg-slate-950/40">
              {stateCard.badge}
            </span>
          </div>

          <p className="text-xs leading-relaxed opacity-90">{stateCard.body}</p>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {stateCard.showSignIn && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="min-h-[44px] px-4 rounded-xl text-xs font-mono font-bold bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
              >
                Sign In
              </button>
            )}
            {stateCard.showRetry && onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[44px] px-4 rounded-xl text-xs font-mono font-bold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 cursor-pointer"
              >
                Retry Daily Rewards
              </button>
            )}
            <span className="text-[11px] font-mono opacity-75 leading-relaxed">
              Spin control disabled until authoritative server data and approved configuration are active.
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-daily-rewards-state={resolvedState}>
      {/* DEV-097: Isolated non-production demo banner ONLY outside production */}
      {isNonProdDemo && (
        <div
          role="note"
          className="p-3 rounded-xl border border-amber-400/50 bg-amber-950/60 text-amber-100 text-xs"
        >
          <strong>NON-PRODUCTION DEMO MODE:</strong> Illustrative reward odds are active only in this
          isolated non-production environment. No real production coin credit is issued.
        </div>
      )}

      <div className="p-4 sm:p-5 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-col md:flex-row items-center gap-5 sm:gap-6">
        {/* Visual Lucky Draw Wheel */}
        <div className="flex flex-col items-center shrink-0">
          <div className="relative w-44 h-44 flex items-center justify-center">
            {/* Pointer */}
            <div
              className="absolute -top-2.5 left-1/2 -translate-x-1/2 z-20 w-0 h-0 border-l-[8px] border-r-[8px] border-t-[14px] border-l-transparent border-r-transparent border-t-amber-400 drop-shadow"
              aria-hidden="true"
            />
            <div
              className="w-40 h-40 rounded-full border-4 border-slate-700 shadow-2xl relative flex items-center justify-center"
              style={{
                background: wheelGradient,
                transform: `rotate(${wheelAngle}deg)`,
                transition: skipAnimation ? 'none' : 'transform 650ms cubic-bezier(0.2, 0.8, 0.2, 1)',
              }}
            >
              <div className="w-16 h-16 rounded-full bg-slate-950 border-2 border-slate-700 flex flex-col items-center justify-center text-center shadow-inner">
                <Dices className="w-4 h-4 text-amber-400 mb-0.5" />
                <span className="text-[9px] font-mono font-bold text-slate-200 uppercase">
                  1x FREE
                </span>
              </div>
            </div>
          </div>

          <label className="mt-3 min-h-[36px] inline-flex items-center gap-2 text-xs font-mono text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={skipAnimation}
              onChange={(e) => setSkipAnimation(e.target.checked)}
              className="w-4 h-4 rounded border-slate-700 bg-slate-900 accent-cyan-500"
            />
            <span>Instant / Reduced Motion</span>
          </label>
        </div>

        {/* Status & Controls */}
        <div className="flex-1 w-full space-y-3.5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Daily Lucky Draw Circle</span>
              </h3>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {liveOps?.luckyDraw.version || DAILY_LUCKY_DRAW_CONFIG.version} · {LIVE_OPS_TIMEZONE}
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              1 free server-rolled spin per registered account per IST calendar day. No paid spins or cash conversion.
            </p>
          </div>

          {todayDraw ? (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-emerald-300 flex items-center gap-1.5 tabular-nums">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>Today&apos;s Draw Claimed: +{todayDraw.coins} Gold Coins ({todayDraw.label})</span>
                </p>
                <p className="text-[11px] font-mono text-slate-400 mt-0.5 tabular-nums">
                  Next free spin resets {formatIstResetTime(liveOps?.luckyDraw.nextResetAtMs || Date.now())} · Tx {todayDraw.transactionId.slice(0, 12)}
                </p>
              </div>
              <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-300">
                ALREADY CLAIMED
              </span>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <button
                type="button"
                disabled={!canSpin || busyKey === 'lucky_draw'}
                onClick={handleSpinClick}
                className="w-full sm:w-auto min-h-[48px] px-5 py-2.5 rounded-xl font-arcade text-xs font-bold bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 hover:from-amber-300 hover:to-orange-400 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20"
              >
                <Dices className="w-4 h-4 shrink-0" />
                <span>{spinning || busyKey === 'lucky_draw' ? 'ROLLING ON SERVER...' : 'SPIN FREE DAILY DRAW'}</span>
              </button>
              <span className="text-[11px] font-mono text-slate-400 text-center sm:text-left tabular-nums">
                Resets {formatIstResetTime(liveOps?.luckyDraw.nextResetAtMs || Date.now())}
              </span>
            </div>
          )}

          {/* Odds Table: Strictly labeled by approval status — never illustrative in production (DEV-097) */}
          <div className="pt-1">
            <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-2">
              {isApprovedProduction
                ? 'Published Server Odds (100% Total · Approved Configuration)'
                : 'Non-Production Demo Odds (Illustrative Only · Not Production)'}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {bands.map((b) => (
                <div
                  key={b.id}
                  className="px-2.5 py-2 rounded-lg bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2 text-xs font-mono tabular-nums"
                >
                  <span className="flex items-center gap-1.5 text-slate-200 min-w-0 truncate">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: b.color }} />
                    <span className="truncate">{b.label}</span>
                  </span>
                  <span className="text-slate-300 font-bold shrink-0">{b.probabilityPct}%</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Draw History */}
      {history.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-slate-900/50 border border-slate-800">
          <h4 className="text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-2">
            Recent Server Draw History ({history.length})
          </h4>
          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            {history.map((h) => (
              <div
                key={h.drawId}
                className="flex items-center justify-between text-xs font-mono px-2.5 py-1.5 rounded-lg bg-slate-950/60 border border-slate-800/70"
              >
                <span className="text-slate-300">{h.istDateKey} (IST)</span>
                <span className="text-amber-300 font-bold">+{h.coins} Coins ({h.probabilityPct}%)</span>
                <span className="text-[10px] text-slate-500">{h.transactionId.slice(0, 12)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// FE-021: Six-Day Daily Sign-In & Play Streak Panel
// ============================================================================

interface SixDayStreakPanelProps {
  isAuthenticated: boolean;
  authEnabled?: boolean;
  onOpenAuth: () => void;
  liveOps: LiveOpsSnapshot | null;
  busyKey: string | null;
  onClaimDay: (day: number) => Promise<void>;
}

export const SixDayStreakPanel: React.FC<SixDayStreakPanelProps> = ({
  isAuthenticated,
  authEnabled = RELEASE_FEATURES.externalLoginEnabled,
  onOpenAuth,
  liveOps,
  busyKey,
  onClaimDay,
}) => {
  const days = liveOps?.streak.days || SIX_DAY_STREAK_CONFIG.days.map((d) => ({
    ...d,
    unlocked: false,
    claimed: false,
    claimedAtMs: null,
  }));

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
            <Flame className="w-4 h-4 text-orange-400" />
            6-Day Verified Play Streak {liveOps ? `· Cycle #${liveOps.streak.cycleNumber}` : ''}
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Complete at least 1 backend-verified ranked run per IST day to advance. Login alone does not qualify; missed days reset (grace day disabled).
          </p>
        </div>
        <div className="text-right">
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border ${
              liveOps?.streak.qualifiedToday
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-slate-800 text-slate-300 border-slate-700'
            }`}
          >
            {liveOps?.streak.qualifiedToday ? 'TODAY QUALIFIED' : 'PLAY 1 RANKED GAME TODAY'}
          </span>
          <p className="text-[10px] font-mono text-slate-500 mt-1">
            Resets {formatIstResetTime(liveOps?.streak.nextResetAtMs || Date.now())}
          </p>
        </div>
      </div>

      {!isAuthenticated && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3">
          <p className="text-xs text-amber-200">
            {authEnabled
              ? 'Streaks are account-level and require signed-in verified sessions. Guest streaks are not persisted.'
              : '6-Day Cloud Play Streaks will unlock with player accounts in an upcoming update.'}
          </p>
          {authEnabled && (
            <button
              onClick={onOpenAuth}
              className="px-3 py-1.5 rounded-lg text-xs font-mono font-bold bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer shrink-0"
            >
              Sign In
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {days.map((d) => {
          const canClaim = Boolean(isAuthenticated && d.unlocked && !d.claimed);
          return (
            <div
              key={d.day}
              className={`p-3.5 rounded-2xl border flex flex-col justify-between gap-2.5 ${
                d.claimed
                  ? 'bg-emerald-950/20 border-emerald-500/40'
                  : canClaim
                  ? 'bg-amber-950/25 border-amber-500/50 shadow-lg shadow-amber-500/10'
                  : 'bg-slate-900/60 border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono font-bold text-slate-200 uppercase">
                  {d.label}
                </span>
                {d.isCycleBonus && (
                  <Crown className="w-4 h-4 text-amber-400" />
                )}
              </div>

              <div className="flex items-center gap-2 text-sm font-mono font-bold">
                <span className="text-amber-300 flex items-center gap-1">
                  <Coins className="w-3.5 h-3.5 text-amber-400" />+{d.coins}
                </span>
                <span className="text-cyan-300 text-xs">+{d.xp} XP</span>
              </div>

              {d.claimed ? (
                <div className="w-full py-1.5 rounded-lg text-[11px] font-mono font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center gap-1">
                  <Check className="w-3.5 h-3.5" /> Claimed
                </div>
              ) : canClaim ? (
                <button
                  disabled={busyKey === `streak_${d.day}`}
                  onClick={() => onClaimDay(d.day)}
                  className="w-full py-1.5 rounded-lg text-[11px] font-mono font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 cursor-pointer disabled:opacity-50"
                >
                  {busyKey === `streak_${d.day}` ? 'Claiming...' : 'Claim Reward'}
                </button>
              ) : (
                <div className="w-full py-1.5 rounded-lg text-[11px] font-mono text-slate-500 bg-slate-950/60 border border-slate-800 flex items-center justify-center gap-1">
                  <Lock className="w-3 h-3" /> Locked
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ============================================================================
// FE-023: Treasure Trail Linear Milestone Path Panel
// ============================================================================

interface TreasureTrailPanelProps {
  isAuthenticated: boolean;
  authEnabled?: boolean;
  onOpenAuth: () => void;
  liveOps: LiveOpsSnapshot | null;
  busyKey: string | null;
  onClaimStep: (stepId: string) => Promise<void>;
}

export const TreasureTrailPanel: React.FC<TreasureTrailPanelProps> = ({
  isAuthenticated,
  authEnabled = RELEASE_FEATURES.externalLoginEnabled,
  onOpenAuth,
  liveOps,
  busyKey,
  onClaimStep,
}) => {
  const nodes =
    liveOps?.treasureTrail.nodes ||
    TREASURE_TRAIL_CONFIG.nodes.map((n) => ({
      ...n,
      currentValue: 0,
      unlocked: false,
      claimable: false,
      claimed: false,
      claimedAtMs: null,
    }));

  const completed = liveOps?.treasureTrail.completedSteps || 0;

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
            <Compass className="w-4 h-4 text-cyan-400" />
            Treasure Trail · Linear Milestone Path ({completed}/{nodes.length})
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            {authEnabled
              ? 'Cumulative verified play unlocks sequential account milestones. One-time rewards only — no paid skips or repeatable coin loops.'
              : 'Preview upcoming Treasure Trail milestones — account tracking launches in an upcoming update.'}
          </p>
        </div>
        {!isAuthenticated && authEnabled && (
          <button
            onClick={onOpenAuth}
            className="px-3 py-1.5 rounded-lg text-xs font-mono font-bold bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
          >
            Sign In to Track
          </button>
        )}
      </div>

      <div className="space-y-2.5">
        {nodes.map((node) => {
          const pct = Math.min(100, Math.round((node.currentValue / Math.max(1, node.target)) * 100));
          return (
            <div
              key={node.id}
              className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                node.claimed
                  ? 'bg-emerald-950/20 border-emerald-500/35'
                  : node.claimable
                  ? 'bg-cyan-950/25 border-cyan-500/50 shadow-md shadow-cyan-500/10'
                  : 'bg-slate-900/60 border-slate-800'
              }`}
            >
              <div className="flex items-start gap-3 flex-1 min-w-0">
                <div
                  className={`w-8 h-8 rounded-xl shrink-0 flex items-center justify-center font-mono text-xs font-bold border ${
                    node.claimed
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : node.claimable
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50'
                      : 'bg-slate-950 text-slate-400 border-slate-800'
                  }`}
                >
                  {node.claimed ? <Check className="w-4 h-4" /> : `#${node.step}`}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-bold text-slate-100">{node.title}</h4>
                    {node.rewardCosmeticId && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/40">
                        + COSMETIC
                      </span>
                    )}
                    {node.rewardBadgeLabel && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                        + BADGE: {node.rewardBadgeLabel}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">{node.description}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${node.unlocked ? 'bg-emerald-400' : 'bg-cyan-500'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {node.currentValue.toLocaleString()} / {node.target.toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 text-xs font-mono font-bold">
                  <span className="text-amber-300">+{node.rewardCoins} Coins</span>
                  <span className="text-cyan-300">+{node.rewardXp} XP</span>
                </div>
                {node.claimed ? (
                  <span className="text-[11px] font-mono text-emerald-300 font-bold">Claimed</span>
                ) : node.claimable ? (
                  <button
                    disabled={busyKey === `trail_${node.id}`}
                    onClick={() => onClaimStep(node.id)}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-mono font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 cursor-pointer disabled:opacity-50"
                  >
                    {busyKey === `trail_${node.id}` ? 'Claiming...' : 'Claim Step'}
                  </button>
                ) : (
                  <span className="text-[10px] font-mono text-slate-500">
                    {node.unlocked ? 'Claim prior step first' : 'In Progress'}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ============================================================================
// FE-024: Weekly Asynchronous Tournaments Panel
// ============================================================================

interface WeeklyTournamentsPanelProps {
  isAuthenticated: boolean;
  authEnabled?: boolean;
  onOpenAuth: () => void;
  liveOps: LiveOpsSnapshot | null;
  busyKey: string | null;
  onClaimTournament: (tournamentId: string) => Promise<void>;
}

export const WeeklyTournamentsPanel: React.FC<WeeklyTournamentsPanelProps> = ({
  isAuthenticated,
  authEnabled = RELEASE_FEATURES.externalLoginEnabled,
  onOpenAuth,
  liveOps,
  busyKey,
  onClaimTournament,
}) => {
  const [selectedMode, setSelectedMode] = useState<TournamentMode>('marathon');
  const tournaments = liveOps?.tournaments || [];
  const activeBoard = tournaments.find((t) => t.mode === selectedMode && t.publicationState !== 'finalized') ||
    tournaments.find((t) => t.mode === selectedMode) ||
    null;

  const finalizedClaimables = tournaments.filter((t) => t.canClaimReward);

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400" />
            Weekly Asynchronous Tournaments ({LIVE_OPS_TIMEZONE})
          </h3>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
            {activeBoard?.label || 'Mon 00:00 – Sun 23:59 IST'} · Zen Excluded
          </span>
        </div>
        <p className="text-xs text-slate-400">
          Best server-verified run per account counts automatically. {WEEKLY_TOURNAMENT_CONFIG.revivedDisclosureText}
        </p>

        {/* Mode Tabs */}
        <div className="flex gap-1.5 pt-1">
          {(['marathon', 'sprint', 'ultra'] as TournamentMode[]).map((m) => (
            <button
              key={m}
              onClick={() => setSelectedMode(m)}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold uppercase cursor-pointer transition-colors ${
                selectedMode === m
                  ? 'bg-cyan-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {m === 'sprint' ? 'Sprint 40L' : m === 'ultra' ? 'Ultra 2M' : 'Marathon'}
            </button>
          ))}
        </div>
      </div>

      {/* Claimable finalized tournament payouts */}
      {finalizedClaimables.length > 0 && (
        <div className="space-y-2">
          {finalizedClaimables.map((t) => (
            <div
              key={t.tournamentId}
              className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-between gap-3"
            >
              <div>
                <p className="text-xs font-bold text-amber-200">
                  Finalized Payout Ready: {t.mode.toUpperCase()} ({t.weekId}) — Rank #{t.playerEntry?.rank}
                </p>
                <p className="text-[11px] font-mono text-amber-300">
                  +{t.playerEntry?.rewardCoins} Gold Coins · +{t.playerEntry?.rewardXp} XP
                </p>
              </div>
              <button
                disabled={busyKey === `tourn_${t.tournamentId}`}
                onClick={() => onClaimTournament(t.tournamentId)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-mono font-bold bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer shrink-0"
              >
                {busyKey === `tourn_${t.tournamentId}` ? 'Claiming...' : 'Claim Payout'}
              </button>
            </div>
          ))}
        </div>
      )}

      {!isAuthenticated ? (
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 text-center space-y-2">
          <p className="text-xs text-slate-300">
            {authEnabled
              ? 'Sign in and complete verified ranked runs to enter Weekly Tournaments.'
              : 'Weekly Online Tournaments will launch alongside player accounts in an upcoming update.'}
          </p>
          {authEnabled && (
            <button
              onClick={onOpenAuth}
              className="px-4 py-1.5 rounded-lg text-xs font-mono font-bold bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer"
            >
              Sign In
            </button>
          )}
        </div>
      ) : (
        <div className="p-4 rounded-2xl bg-slate-900/50 border border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
            <span>Tie-Break: {WEEKLY_TOURNAMENT_CONFIG.tieBreakRules[selectedMode]}</span>
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 uppercase">
              {activeBoard?.publicationState || 'active'}
            </span>
          </div>

          {/* Reward Tiers Preview */}
          <div className="flex flex-wrap gap-1.5">
            {WEEKLY_TOURNAMENT_CONFIG.rewardTiers.map((tier) => (
              <span
                key={tier.label}
                className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300"
              >
                {tier.label}: <strong className="text-amber-300">+{tier.coins}c</strong>
              </span>
            ))}
          </div>

          {activeBoard && activeBoard.topEntries.length > 0 ? (
            <div className="space-y-1.5">
              {activeBoard.topEntries.map((entry) => (
                <div
                  key={`${entry.userId}_${entry.sessionId}`}
                  className="px-3 py-2 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between text-xs font-mono"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 text-center font-bold text-amber-300">#{entry.rank}</span>
                    <span className="text-slate-100 font-bold truncate">{entry.playerName}</span>
                    {entry.revived && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        · Revived
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-cyan-300 font-bold">
                      {selectedMode === 'sprint'
                        ? formatSprintMs(entry.elapsedMs)
                        : `${entry.score.toLocaleString()} pts`}
                    </span>
                    <span className="text-slate-400">{entry.lines}L</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-6 text-center text-xs font-mono text-slate-400">
              No verified {selectedMode.toUpperCase()} tournament entries yet this IST week. Finish a verified ranked run to claim #1!
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// FE-027: Weekend / Seasonal Events Panel
// ============================================================================

interface SeasonalEventsPanelProps {
  isAuthenticated: boolean;
  authEnabled?: boolean;
  onOpenAuth: () => void;
  liveOps: LiveOpsSnapshot | null;
  busyKey: string | null;
  onClaimEvent: (eventId: string) => Promise<void>;
}

export const SeasonalEventsPanel: React.FC<SeasonalEventsPanelProps> = ({
  isAuthenticated,
  authEnabled = RELEASE_FEATURES.externalLoginEnabled,
  onOpenAuth,
  liveOps,
  busyKey,
  onClaimEvent,
}) => {
  const events =
    liveOps?.seasonalEvents ||
    getSeasonalEventsForTimestamp(Date.now()).map((e) => ({
      ...e,
      currentValue: 0,
      completed: false,
      claimed: false,
      claimedAtMs: null,
    }));

  return (
    <div className="space-y-3">
      <div className="p-3.5 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-fuchsia-400" />
            Weekend &amp; Seasonal Events (Free Individual Challenges)
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            {authEnabled
              ? 'Server-scheduled IST event windows using verified sessions only. Zero paid entry or cash prizes.'
              : 'Preview seasonal event challenges — online event claiming will arrive in an upcoming update.'}
          </p>
        </div>
        {!isAuthenticated && authEnabled && (
          <button
            onClick={onOpenAuth}
            className="px-3 py-1.5 rounded-lg text-xs font-mono font-bold bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
          >
            Sign In
          </button>
        )}
      </div>

      {events.map((evt) => {
        const pct = Math.min(100, Math.round((evt.currentValue / Math.max(1, evt.target)) * 100));
        const canClaim = Boolean(isAuthenticated && evt.status === 'active' && evt.completed && !evt.claimed);
        return (
          <div
            key={evt.id}
            className={`p-4 rounded-2xl border space-y-2.5 ${
              evt.claimed
                ? 'bg-emerald-950/20 border-emerald-500/35'
                : canClaim
                ? 'bg-fuchsia-950/25 border-fuchsia-500/50'
                : 'bg-slate-900/60 border-slate-800'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-bold text-slate-100">{evt.title}</h4>
                  <span
                    className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${
                      evt.status === 'active'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                        : evt.status === 'scheduled'
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {evt.status}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">{evt.description}</p>
                <p className="text-[10px] font-mono text-slate-500 mt-1">
                  Window: {formatIstResetTime(evt.startAtMs)} → {formatIstResetTime(evt.endAtMs)} · Modes:{' '}
                  {evt.eligibleModes.map((m) => m.toUpperCase()).join(', ')}
                </p>
              </div>
              <div className="text-right font-mono text-xs font-bold shrink-0">
                <span className="text-amber-300 block">+{evt.rewardCoins} Coins</span>
                <span className="text-cyan-300 text-[11px]">+{evt.rewardXp} XP</span>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${evt.completed ? 'bg-emerald-400' : 'bg-fuchsia-500'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="text-[11px] font-mono text-slate-300 shrink-0">
                {evt.currentValue.toLocaleString()} / {evt.target.toLocaleString()}
              </span>
              {evt.claimed ? (
                <span className="text-[11px] font-mono font-bold text-emerald-300">Claimed</span>
              ) : canClaim ? (
                <button
                  disabled={busyKey === `evt_${evt.id}`}
                  onClick={() => onClaimEvent(evt.id)}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-mono font-bold bg-fuchsia-500 hover:bg-fuchsia-400 text-slate-950 cursor-pointer"
                >
                  {busyKey === `evt_${evt.id}` ? 'Claiming...' : 'Claim'}
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
};

// ============================================================================
// FE-026: Block Collection Album & Cosmetic Sets Panel
// ============================================================================

interface CollectionAlbumPanelProps {
  liveOps: LiveOpsSnapshot | null;
  ownedCosmetics: string[];
  onGoToShop: () => void;
}

export const CollectionAlbumPanel: React.FC<CollectionAlbumPanelProps> = ({
  liveOps,
  ownedCosmetics,
  onGoToShop,
}) => {
  const ownedSet = new Set(ownedCosmetics);
  const sets =
    liveOps?.collectionAlbum.sets ||
    COSMETIC_COLLECTION_SETS.map((s) => {
      const items = s.itemIds
        .map((id) => COSMETIC_SHOP_CATALOGUE.find((c) => c.id === id))
        .filter((x): x is (typeof COSMETIC_SHOP_CATALOGUE)[number] => Boolean(x))
        .map((c) => ({
          id: c.id,
          name: c.name,
          description: c.description,
          category: c.category,
          applyKey: c.applyKey,
          previewSwatches: c.previewSwatches,
          owned: ownedSet.has(c.id),
          equipped: false,
          unlockSource: COSMETIC_UNLOCK_SOURCES[c.id] || 'Earned-Coin Shop',
          gameplayAdvantage: false as const,
        }));
      const ownedCount = items.filter((i) => i.owned).length;
      return {
        id: s.id,
        name: s.name,
        description: s.description,
        ownedCount,
        totalCount: items.length,
        completed: ownedCount === items.length && items.length > 0,
        completionBadgeId: s.completionBadgeId,
        completionBadgeName: s.completionBadgeName,
        rewardCoins: 0 as const,
        items,
      };
    });

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
            <Layers className="w-4 h-4 text-cyan-400" />
            Block Collection Album ({ownedCosmetics.length}/{COSMETIC_SHOP_CATALOGUE.length} Collected)
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Every cosmetic is strictly non-performance-affecting. Completing a set awards a non-competitive showcase badge (0 coin loop).
          </p>
        </div>
        <button
          onClick={onGoToShop}
          className="px-3 py-1.5 rounded-lg text-xs font-mono font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/25 cursor-pointer flex items-center gap-1.5"
        >
          <Gift className="w-3.5 h-3.5" />
          Open Cosmetic Shop
        </button>
      </div>

      <div className="space-y-3">
        {sets.map((set) => (
          <div
            key={set.id}
            className={`p-4 rounded-2xl border space-y-3 ${
              set.completed
                ? 'bg-emerald-950/20 border-emerald-500/40'
                : 'bg-slate-900/60 border-slate-800'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <span>{set.name}</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                    {set.ownedCount}/{set.totalCount}
                  </span>
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">{set.description}</p>
              </div>
              <span
                className={`text-[11px] font-mono px-2.5 py-1 rounded-lg border flex items-center gap-1.5 ${
                  set.completed
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-bold'
                    : 'bg-slate-950 text-slate-400 border-slate-800'
                }`}
              >
                <Award className="w-3.5 h-3.5" />
                {set.completed ? `Unlocked: ${set.completionBadgeName}` : `Set Badge: ${set.completionBadgeName}`}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {set.items.map((item) => (
                <div
                  key={item.id}
                  className={`p-3 rounded-xl border flex flex-col gap-1.5 ${
                    item.owned
                      ? 'bg-slate-950/80 border-cyan-500/35'
                      : 'bg-slate-950/40 border-slate-800/80 opacity-80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      {item.previewSwatches.map((hex, i) => (
                        <span
                          key={i}
                          className="w-3.5 h-3.5 rounded-sm border border-white/15"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                    <span
                      className={`text-[10px] font-mono font-bold ${
                        item.owned ? 'text-emerald-300' : 'text-slate-500'
                      }`}
                    >
                      {item.owned ? 'OWNED' : 'LOCKED'}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-100">{item.name}</p>
                  <p className="text-[10px] font-mono text-slate-400">
                    Source: {item.unlockSource}
                  </p>
                  <p className="text-[9px] font-mono text-emerald-400/80 flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3" /> Cosmetic Only
                  </p>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
