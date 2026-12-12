import React, { useMemo, useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Award,
  BarChart3,
  CalendarClock,
  Check,
  Coins,
  Compass,
  Dices,
  Flame,
  Gift,
  Home,
  Layers,
  Lock,
  Palette,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import type { ScoreEntry, ThemeId } from '../types/tetris';
import type {
  CosmeticLoadout,
  ProgressionSnapshot,
} from '../server/progressionStore';
import {
  ACHIEVEMENT_CATALOGUE,
  COSMETIC_SHOP_CATALOGUE,
  DAILY_MISSIONS_TIMEZONE,
  getRotatingDailyMissions,
  type CosmeticCategory,
} from '../config/engagementConfig';
import {
  claimAchievement,
  claimDailyMission,
  claimSeasonalEventRewardApi,
  claimStreakDayApi,
  claimTournamentRewardApi,
  claimTreasureTrailStepApi,
  equipCosmeticItem,
  purchaseCosmeticItem,
  spinDailyLuckyDrawApi,
  type ClientLiveOpsSnapshot,
  type LiveOpsLoadState,
} from '../services/cloudService';
import { computeLocalModeStats } from '../utils/localProgression';
import { RELEASE_FEATURES } from '../config/releaseFeatures';
import {
  CollectionAlbumPanel,
  DailyLuckyDrawPanel,
  SeasonalEventsPanel,
  SixDayStreakPanel,
  TreasureTrailPanel,
  WeeklyTournamentsPanel,
} from './LiveOpsPanels';
function formatDuration(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m`;
  }
  const tenths = Math.floor((safeMs % 1000) / 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export type ProgressionTab =
  | 'lucky_draw'
  | 'streak'
  | 'missions'
  | 'trail'
  | 'tournaments'
  | 'events'
  | 'achievements'
  | 'stats'
  | 'album'
  | 'shop';

interface ProgressionHubModalProps {
  isOpen: boolean;
  initialTab?: ProgressionTab;
  onClose: () => void;
  isAuthenticated: boolean;
  authEnabled?: boolean;
  onOpenAuth: () => void;
  coinBalance: number;
  walletStale?: boolean;
  pendingSettlementCount?: number;
  liveOpsError?: string | null;
  liveOpsState?: LiveOpsLoadState;
  progression: ProgressionSnapshot | null;
  liveOps?: ClientLiveOpsSnapshot | null;
  localScores: ScoreEntry[];
  onProgressionUpdated: (snapshot: ProgressionSnapshot, newBalance?: number) => void;
  onLiveOpsUpdated?: (snapshot: ClientLiveOpsSnapshot, newBalance?: number) => void;
  onThemeEquipped?: (themeId: ThemeId) => void;
  onRefreshProgression?: () => Promise<void>;
  onReconcileSettlements?: () => Promise<void>;
}

function formatPlayDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function createIdempotencyKey(prefix: string, id: string): string {
  return `${prefix}_${id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

const CATEGORY_LABELS: Record<string, string> = {
  mode: 'Mode',
  lines: 'Lines',
  score: 'Score',
  skill: 'Skill',
};

const SHOP_CATEGORY_LABELS: Record<CosmeticCategory, string> = {
  theme: 'Theme',
  block_skin: 'Block Skin',
  board_effect: 'Board Effect',
};

export const ProgressionHubModal: React.FC<ProgressionHubModalProps> = ({
  isOpen,
  initialTab = 'lucky_draw',
  onClose,
  isAuthenticated,
  authEnabled = RELEASE_FEATURES.externalLoginEnabled,
  onOpenAuth,
  coinBalance,
  walletStale = false,
  pendingSettlementCount = 0,
  liveOpsError = null,
  liveOpsState,
  progression,
  liveOps = null,
  localScores,
  onProgressionUpdated,
  onLiveOpsUpdated,
  onThemeEquipped,
  onRefreshProgression,
  onReconcileSettlements,
}) => {
  const [activeTab, setActiveTab] = useState<ProgressionTab>(initialTab);
  const [shopFilter, setShopFilter] = useState<'all' | CosmeticCategory>('all');
  const [statsScope, setStatsScope] = useState<'verified' | 'local'>(
    isAuthenticated ? 'verified' : 'local'
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const backButtonRef = useRef<HTMLButtonElement | null>(null);

  // Sync tab when page opens with a specific requested tab, and focus Back to Home bar
  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setFeedback(null);
      if (!isAuthenticated) {
        setStatsScope('local');
      }
      window.scrollTo?.({ top: 0, behavior: 'auto' });
      window.requestAnimationFrame(() => {
        backButtonRef.current?.focus();
      });
    }
  }, [isOpen, initialTab, isAuthenticated]);

  // Escape key returns immediately to Home Screen
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const localStats = useMemo(() => computeLocalModeStats(localScores), [localScores]);

  const todayUtcKey = useMemo(() => {
    if (progression?.utcDateKey) return progression.utcDateKey;
    return new Date().toISOString().slice(0, 10);
  }, [progression?.utcDateKey]);

  const guestMissions = useMemo(() => getRotatingDailyMissions(todayUtcKey), [todayUtcKey]);

  const tabActionCounts = useMemo(() => {
    const achievements = progression
      ? progression.achievements.filter((a) => a.unlocked && !a.claimed).length
      : 0;
    const missions = progression
      ? progression.dailyMissions.filter((m) => m.completed && !m.claimed).length
      : 0;
    const luckyDraw = isAuthenticated && liveOps?.luckyDraw.canSpinToday ? 1 : 0;
    const streak = liveOps
      ? liveOps.streak.days.filter((d) => d.unlocked && !d.claimed).length
      : 0;
    const trail = liveOps
      ? liveOps.treasureTrail.nodes.filter((n) => n.claimable).length
      : 0;
    const events = liveOps
      ? liveOps.seasonalEvents.filter((e) => e.completed && !e.claimed && e.status === 'active').length
      : 0;
    const tournaments = liveOps
      ? liveOps.tournaments.filter((t) => t.canClaimReward).length
      : 0;
    return {
      achievements,
      missions,
      luckyDraw,
      streak,
      trail,
      events,
      tournaments,
      total: achievements + missions + luckyDraw + streak + trail + events + tournaments,
    };
  }, [isAuthenticated, progression, liveOps]);

  const unclaimedCount = tabActionCounts.total;

  if (!isOpen) return null;

  const handleRefresh = async () => {
    if (!onRefreshProgression || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefreshProgression();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleClaimAchievement = async (achievementId: string) => {
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    setBusyId(achievementId);
    setFeedback(null);
    try {
      const res = await claimAchievement(
        achievementId,
        createIdempotencyKey('ach', achievementId)
      );
      if (res.ok && res.snapshot) {
        onProgressionUpdated(res.snapshot, res.balance);
        setFeedback({
          kind: 'success',
          text: `Claimed +${res.creditedCoins ?? 0} Gold Coins and +${res.creditedXp ?? 0} XP.`,
        });
      } else {
        setFeedback({
          kind: 'error',
          text: res.error || 'Could not claim this achievement yet.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleClaimMission = async (missionId: string) => {
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    setBusyId(missionId);
    setFeedback(null);
    try {
      const res = await claimDailyMission(
        missionId,
        createIdempotencyKey('dm', missionId)
      );
      if (res.ok && res.snapshot) {
        onProgressionUpdated(res.snapshot, res.balance);
        setFeedback({
          kind: 'success',
          text: `Mission complete: +${res.creditedCoins ?? 0} Gold Coins and +${res.creditedXp ?? 0} XP.`,
        });
      } else {
        setFeedback({
          kind: 'error',
          text: res.error || 'Complete the daily objective in verified ranked play first.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handlePurchaseCosmetic = async (itemId: string) => {
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    setBusyId(itemId);
    setFeedback(null);
    try {
      const res = await purchaseCosmeticItem(
        itemId,
        createIdempotencyKey('shop', itemId)
      );
      if (res.ok && res.snapshot) {
        onProgressionUpdated(res.snapshot, res.balance);
        setFeedback({
          kind: 'success',
          text: 'Cosmetic unlocked and added to your account inventory.',
        });
      } else {
        setFeedback({
          kind: 'error',
          text: res.error || 'Unable to unlock cosmetic item.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleEquipCosmetic = async (
    category: CosmeticCategory,
    applyKey: string | null
  ) => {
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    const actionKey = `equip_${category}_${applyKey ?? 'default'}`;
    setBusyId(actionKey);
    setFeedback(null);
    try {
      const res = await equipCosmeticItem(category, applyKey);
      if (res.ok && res.snapshot) {
        onProgressionUpdated(res.snapshot);
        if (category === 'theme' && applyKey && onThemeEquipped) {
          onThemeEquipped(applyKey as ThemeId);
        }
        setFeedback({
          kind: 'success',
          text: applyKey ? 'Cosmetic equipped.' : 'Restored standard appearance.',
        });
      } else {
        setFeedback({
          kind: 'error',
          text: res.error || 'Unable to update cosmetic loadout.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  // --- v2.1 Live-Ops Action Handlers (FE-020, FE-021, FE-023, FE-024, FE-027) ---

  const handleSpinLuckyDraw = async (_skipAnimation: boolean) => {
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    setBusyId('lucky_draw');
    setFeedback(null);
    try {
      const res = await spinDailyLuckyDrawApi(createIdempotencyKey('ld', 'daily'));
      if (res.ok && res.snapshot) {
        onLiveOpsUpdated?.(res.snapshot, res.balance);
        setFeedback({
          kind: 'success',
          text: res.draw
            ? `Lucky Draw: ${res.draw.label} (+${res.draw.coins} Gold Coins credited).`
            : 'Daily Lucky Draw credited.',
        });
      } else {
        setFeedback({
          kind: 'error',
          text: res.error || res.reason || 'Unable to spin Daily Lucky Draw right now.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleClaimStreakDay = async (day: number) => {
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    const key = `streak_${day}`;
    setBusyId(key);
    setFeedback(null);
    try {
      const res = await claimStreakDayApi(day, createIdempotencyKey('stk', String(day)));
      if (res.ok && res.snapshot) {
        onLiveOpsUpdated?.(res.snapshot, res.balance);
        setFeedback({
          kind: 'success',
          text: res.cycleRolledOver
            ? `Day 6 Streak completed! +${res.creditedCoins ?? 0} Gold Coins & +${res.creditedXp ?? 0} XP. New 6-day cycle ready!`
            : `Day ${day} Streak claimed: +${res.creditedCoins ?? 0} Gold Coins & +${res.creditedXp ?? 0} XP.`,
        });
      } else {
        setFeedback({
          kind: 'error',
          text: res.error || res.reason || 'Complete a verified ranked game first to qualify today.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleClaimTrailStep = async (stepId: string) => {
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    const key = `trail_${stepId}`;
    setBusyId(key);
    setFeedback(null);
    try {
      const res = await claimTreasureTrailStepApi(stepId, createIdempotencyKey('tr', stepId));
      if (res.ok && res.snapshot) {
        onLiveOpsUpdated?.(res.snapshot, res.balance);
        if (res.grantedCosmeticId && onRefreshProgression) {
          void onRefreshProgression();
        }
        const parts: string[] = [];
        if ((res.creditedCoins ?? 0) > 0) parts.push(`+${res.creditedCoins} Coins`);
        if ((res.creditedXp ?? 0) > 0) parts.push(`+${res.creditedXp} XP`);
        if (res.grantedCosmeticId) parts.push('Cosmetic unlocked');
        if (res.grantedBadgeId) parts.push('Trail Master badge unlocked');
        setFeedback({
          kind: 'success',
          text: `Treasure Trail step claimed: ${parts.join(' · ') || 'Reward granted'}.`,
        });
      } else {
        setFeedback({
          kind: 'error',
          text: res.error || res.reason || 'Complete the milestone threshold and claim prior steps first.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleClaimTournament = async (tournamentId: string) => {
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    const key = `tourn_${tournamentId}`;
    setBusyId(key);
    setFeedback(null);
    try {
      const res = await claimTournamentRewardApi(
        tournamentId,
        createIdempotencyKey('trn', tournamentId)
      );
      if (res.ok && res.snapshot) {
        onLiveOpsUpdated?.(res.snapshot, res.balance);
        setFeedback({
          kind: 'success',
          text: `Tournament Rank #${res.rank ?? '?'} payout claimed: +${res.creditedCoins ?? 0} Gold Coins & +${res.creditedXp ?? 0} XP.`,
        });
      } else {
        setFeedback({
          kind: 'error',
          text: res.error || res.reason || 'Tournament reward is not available to claim yet.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleClaimEvent = async (eventId: string) => {
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    const key = `evt_${eventId}`;
    setBusyId(key);
    setFeedback(null);
    try {
      const res = await claimSeasonalEventRewardApi(
        eventId,
        createIdempotencyKey('evt', eventId)
      );
      if (res.ok && res.snapshot) {
        onLiveOpsUpdated?.(res.snapshot, res.balance);
        setFeedback({
          kind: 'success',
          text: `Event reward claimed: +${res.creditedCoins ?? 0} Gold Coins & +${res.creditedXp ?? 0} XP.`,
        });
      } else {
        setFeedback({
          kind: 'error',
          text: res.error || res.reason || 'Complete the event goal in an eligible verified mode first.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const shopItems = (progression?.cosmeticShop ?? COSMETIC_SHOP_CATALOGUE.map((item) => ({
    ...item,
    owned: false,
    equipped: false,
  }))).filter((item) => shopFilter === 'all' || item.category === shopFilter);

  const equippedLoadout: CosmeticLoadout = progression?.equippedCosmetics ?? {
    theme: null,
    blockSkin: 'standard',
    boardEffect: 'none',
  };

  const tabItems = [
    { id: 'lucky_draw', label: 'Daily Draw', icon: Dices, count: tabActionCounts.luckyDraw },
    { id: 'streak', label: '6-Day Streak', icon: Flame, count: tabActionCounts.streak },
    { id: 'missions', label: 'Missions', icon: Target, count: tabActionCounts.missions },
    { id: 'trail', label: 'Treasure Trail', icon: Compass, count: tabActionCounts.trail },
    { id: 'tournaments', label: 'Tournaments', icon: Trophy, count: tabActionCounts.tournaments },
    { id: 'events', label: 'Events', icon: Gift, count: tabActionCounts.events },
    { id: 'achievements', label: 'Achievements', icon: Award, count: tabActionCounts.achievements },
    { id: 'stats', label: 'Stats', icon: BarChart3, count: 0 },
    { id: 'album', label: 'Album', icon: Layers, count: 0 },
    { id: 'shop', label: 'Shop', icon: Palette, count: 0 },
  ] as const;

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = tabItems[(idx + 1) % tabItems.length];
      setActiveTab(next.id);
      setFeedback(null);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = tabItems[(idx - 1 + tabItems.length) % tabItems.length];
      setActiveTab(prev.id);
      setFeedback(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 w-full h-[100dvh] bg-slate-950 text-slate-100 flex flex-col overflow-hidden animate-fade-in"
      role="region"
      aria-label="Rewards Hub Full Screen Page"
    >
      {/* Sticky Safe-Area Top Navigation Bar with Unmistakable Back to Home */}
      <header className="w-full shrink-0 sticky top-0 z-30 border-b border-slate-700/80 bg-slate-950/95 backdrop-blur-md safe-pt safe-px">
        <div className="max-w-5xl mx-auto px-3 sm:px-5 py-2.5 sm:py-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            {/* Prominent Back to Home Button (Always Visible, >= 44px Touch Target) */}
            <button
              ref={backButtonRef}
              type="button"
              onClick={onClose}
              aria-label="Back to Home Screen"
              className="min-h-[44px] px-3 sm:px-4 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 border border-cyan-200 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 sm:gap-2 shrink-0 transition-colors cursor-pointer shadow-sm"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <Home className="w-4 h-4 shrink-0 hidden xs:inline-block" aria-hidden="true" />
              <span>Back to Home</span>
            </button>

            <h1 className="hidden md:flex font-arcade text-sm lg:text-base text-white tracking-wide items-center gap-2 min-w-0">
              <Award className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              <span className="truncate">REWARDS HUB</span>
            </h1>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div
                className={`flex items-center gap-1.5 px-2.5 min-h-[44px] rounded-xl border text-xs font-mono font-bold tabular-nums ${
                  walletStale
                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                    : 'bg-amber-500/15 border-amber-400/50 text-amber-300'
                }`}
                title={
                  walletStale
                    ? 'Showing last confirmed Gold Coin balance (wallet refresh failed/offline)'
                    : 'Server-authoritative Gold Coin wallet balance'
                }
              >
                <Coins className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
                <span>{isAuthenticated ? coinBalance.toLocaleString() : '—'}</span>
                {isAuthenticated && walletStale && (
                  <span className="text-[9px] uppercase tracking-wider text-amber-200">STALE</span>
                )}
              </div>

              {isAuthenticated && onRefreshProgression && (
                <button
                  type="button"
                  onClick={handleRefresh}
                  disabled={isRefreshing}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 transition-colors cursor-pointer"
                  aria-label="Refresh rewards hub"
                  title="Refresh rewards"
                >
                  <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-300 leading-relaxed tabular-nums">
              <span className="md:hidden font-arcade text-[11px] text-white mr-2">REWARDS HUB ·</span>
              {isAuthenticated
                ? liveOps?.playerLevel
                  ? `Lv.${liveOps.playerLevel.level} ${liveOps.playerLevel.title} · ${liveOps.playerLevel.totalXp.toLocaleString()} XP · ${unclaimedCount} actionable`
                  : `Server-validated · ${(progression?.totalXp ?? 0).toLocaleString()} XP · ${unclaimedCount} actionable`
                : authEnabled
                ? 'Guest preview · Sign in to spin Daily Draw, track 6-Day Streak & earn verified rewards'
                : 'Free-to-Play · View local stats & preview upcoming cloud rewards'}
            </p>
            <span className="hidden sm:inline text-[11px] font-mono text-slate-400">
              Press Esc to return Home
            </span>
          </div>
        </div>

        {/* Accessible Keyboard-Navigable Section Tabs */}
        <div className="relative bg-slate-900/90 border-t border-slate-800">
          <div
            role="tablist"
            aria-label="Rewards and progression sections"
            className="max-w-5xl mx-auto flex items-center gap-1.5 px-3 sm:px-5 py-2 pr-10 overflow-x-auto"
          >
            {tabItems.map(({ id, label, icon: Icon, count }, idx) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  onClick={() => {
                    setActiveTab(id);
                    setFeedback(null);
                  }}
                  className={`shrink-0 min-h-[44px] flex items-center justify-center gap-1.5 px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/70'
                      : 'text-slate-200 hover:text-white bg-slate-950/60 hover:bg-slate-800 border border-slate-700/80'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">{label}</span>
                  {count > 0 && (
                    <span className="text-[10px] font-mono font-bold text-amber-300 tabular-nums">
                      ({count})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-9 bg-gradient-to-l from-slate-900 via-slate-900/75 to-transparent"
          />
        </div>
      </header>

      {/* Full-Screen Scrollable Content Container */}
      <div className="flex-1 overflow-y-auto safe-pb safe-px">
        <div className="max-w-5xl mx-auto w-full flex flex-col">

        {/* Recoverable Live Ops API / Corruption Error Banner (FIX-006 / AT-LO-003 / AT-LO-004) */}
        {isAuthenticated && liveOpsError && (
          <div
            role="alert"
            className="px-3.5 sm:px-4 py-2.5 text-xs font-medium flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 border-b bg-rose-950/60 border-rose-500/40 text-rose-100"
          >
            <span className="leading-relaxed">{liveOpsError}</span>
            {onRefreshProgression && (
              <button
                type="button"
                disabled={isRefreshing}
                onClick={() => void handleRefresh()}
                className="min-h-[40px] sm:min-h-[32px] px-3.5 rounded-lg bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/40 text-rose-100 text-xs font-bold shrink-0 cursor-pointer disabled:opacity-60"
              >
                {isRefreshing ? 'Retrying...' : 'Retry'}
              </button>
            )}
          </div>
        )}

        {/* Visible Pending Reward Settlement Recovery Banner (FIX-005 / AT-UI-001) */}
        {isAuthenticated && pendingSettlementCount > 0 && onReconcileSettlements && (
          <div
            role="status"
            className="px-4 py-2 text-xs font-mono flex items-center justify-between gap-3 border-b bg-amber-950/50 border-amber-500/35 text-amber-200"
          >
            <span>
              {pendingSettlementCount} pending verified reward settlement
              {pendingSettlementCount === 1 ? '' : 's'} awaiting wallet confirmation.
            </span>
            <button
              type="button"
              disabled={isRefreshing}
              onClick={async () => {
                setIsRefreshing(true);
                try {
                  await onReconcileSettlements();
                } finally {
                  setIsRefreshing(false);
                }
              }}
              className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-100 text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-60"
            >
              Reconcile Now
            </button>
          </div>
        )}

        {/* Status Feedback Strip */}
        {feedback && (
          <div
            role="status"
            aria-live="polite"
            className={`px-4 py-2 text-xs font-medium flex items-center justify-between border-b ${
              feedback.kind === 'success'
                ? 'bg-emerald-950/50 border-emerald-500/30 text-emerald-200'
                : 'bg-rose-950/50 border-rose-500/30 text-rose-200'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 ml-3"
              aria-label="Dismiss message"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Guest Account Prompt */}
        {!isAuthenticated && activeTab !== 'stats' && (
          authEnabled ? (
            <div className="px-4 py-2.5 bg-slate-800/70 border-b border-slate-700/80 flex items-center justify-between gap-3">
              <p className="text-xs text-slate-300">
                Sign in with a verified account to earn Gold Coins, track server-validated achievements, and unlock cosmetics.
              </p>
              <button
                type="button"
                onClick={onOpenAuth}
                className="shrink-0 px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition-colors"
              >
                Sign In
              </button>
            </div>
          ) : (
            <div className="px-4 py-2.5 bg-slate-800/70 border-b border-slate-700/80 flex items-center justify-between gap-3">
              <p className="text-xs text-slate-300">
                Cloud Accounts, Gold Coins &amp; Online Rewards are coming in an upcoming update — enjoy unlimited free play across all 4 modes!
              </p>
            </div>
          )
        )}

        {/* Tab Panel Content — generous bottom clearance for iOS home indicator / host overlays */}
        <div role="tabpanel" className="p-3.5 sm:p-5 pb-20 sm:pb-8 space-y-3">
          {/* ======================== v2.1 LIVE-OPS PANELS (FE-020..FE-027) ======================== */}
          {activeTab === 'lucky_draw' && (
            <DailyLuckyDrawPanel
              isAuthenticated={isAuthenticated}
              authEnabled={authEnabled}
              onOpenAuth={onOpenAuth}
              liveOps={liveOps}
              liveOpsState={liveOpsState}
              liveOpsError={liveOpsError}
              onRetry={onRefreshProgression ? () => void handleRefresh() : undefined}
              busyKey={busyId}
              onSpin={handleSpinLuckyDraw}
            />
          )}

          {activeTab === 'streak' && (
            <SixDayStreakPanel
              isAuthenticated={isAuthenticated}
              authEnabled={authEnabled}
              onOpenAuth={onOpenAuth}
              liveOps={liveOps}
              busyKey={busyId}
              onClaimDay={handleClaimStreakDay}
            />
          )}

          {activeTab === 'trail' && (
            <TreasureTrailPanel
              isAuthenticated={isAuthenticated}
              authEnabled={authEnabled}
              onOpenAuth={onOpenAuth}
              liveOps={liveOps}
              busyKey={busyId}
              onClaimStep={handleClaimTrailStep}
            />
          )}

          {activeTab === 'tournaments' && (
            <WeeklyTournamentsPanel
              isAuthenticated={isAuthenticated}
              authEnabled={authEnabled}
              onOpenAuth={onOpenAuth}
              liveOps={liveOps}
              busyKey={busyId}
              onClaimTournament={handleClaimTournament}
            />
          )}

          {activeTab === 'events' && (
            <SeasonalEventsPanel
              isAuthenticated={isAuthenticated}
              authEnabled={authEnabled}
              onOpenAuth={onOpenAuth}
              liveOps={liveOps}
              busyKey={busyId}
              onClaimEvent={handleClaimEvent}
            />
          )}

          {activeTab === 'album' && (
            <CollectionAlbumPanel
              liveOps={liveOps}
              ownedCosmetics={progression?.ownedCosmetics ?? []}
              onGoToShop={() => setActiveTab('shop')}
            />
          )}

          {/* ======================== TAB 1: ACHIEVEMENTS (FE-009) ======================== */}
          {activeTab === 'achievements' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  Verified milestones · Mode, Lines, Score &amp; Skill
                </span>
                <span className="font-mono tabular-nums text-slate-300">
                  {progression
                    ? `${progression.achievements.filter((a) => a.unlocked).length} / ${progression.achievements.length} unlocked`
                    : `0 / ${ACHIEVEMENT_CATALOGUE.length} unlocked`}
                </span>
              </div>

              {(progression?.achievements ??
                ACHIEVEMENT_CATALOGUE.map((a) => ({
                  id: a.id,
                  name: a.name,
                  description: a.description,
                  category: a.category,
                  target: a.target,
                  currentValue: 0,
                  comparison: a.comparison,
                  rewardCoins: a.rewardCoins,
                  rewardXp: a.rewardXp,
                  unlocked: false,
                  unlockedAtMs: null,
                  claimed: false,
                  claimedAtMs: null,
                }))).map((ach) => {
                const pct =
                  ach.comparison === 'lte'
                    ? ach.unlocked
                      ? 100
                      : 0
                    : Math.min(100, Math.round((ach.currentValue / Math.max(1, ach.target)) * 100));
                const progressText =
                  ach.comparison === 'lte'
                    ? ach.currentValue > 0
                      ? `Best ${formatDuration(ach.currentValue)} · Target ≤ ${formatDuration(ach.target)}`
                      : `Target ≤ ${formatDuration(ach.target)}`
                    : `${Math.min(ach.currentValue, ach.target).toLocaleString()} / ${ach.target.toLocaleString()}`;

                return (
                  <div
                    key={ach.id}
                    className={`p-3.5 rounded-xl border transition-colors ${
                      ach.unlocked && !ach.claimed
                        ? 'bg-amber-950/20 border-amber-500/40'
                        : ach.claimed
                        ? 'bg-slate-950/60 border-emerald-500/25'
                        : 'bg-slate-950/40 border-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-bold text-white text-sm">{ach.name}</span>
                          <span className="text-slate-500">·</span>
                          <span className="text-slate-400">{CATEGORY_LABELS[ach.category]}</span>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">{ach.description}</p>

                        <div className="mt-2.5 flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full transition-all ${
                                ach.unlocked ? 'bg-emerald-400' : 'bg-cyan-500'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono text-slate-300 tabular-nums shrink-0">
                            {progressText}
                          </span>
                        </div>
                      </div>

                      <div className="shrink-0 flex flex-col items-end gap-1.5">
                        <div className="text-[11px] font-mono text-amber-300 tabular-nums">
                          +{ach.rewardCoins} Coins · +{ach.rewardXp} XP
                        </div>

                        {ach.claimed ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                            <Check className="w-3.5 h-3.5" />
                            Claimed
                          </span>
                        ) : ach.unlocked ? (
                          <button
                            type="button"
                            disabled={busyId === ach.id}
                            onClick={() => handleClaimAchievement(ach.id)}
                            className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold transition-colors disabled:opacity-50"
                          >
                            {busyId === ach.id ? 'Claiming...' : `Claim +${ach.rewardCoins}`}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                            <Lock className="w-3 h-3" />
                            In progress
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ======================== TAB 2: DAILY MISSIONS (FE-010) ======================== */}
          {activeTab === 'missions' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 pb-1 border-b border-slate-800/80">
                <span className="inline-flex items-center gap-1.5 text-slate-300 font-medium">
                  <CalendarClock className="w-3.5 h-3.5 text-cyan-400" />
                  Daily Cycle: {todayUtcKey} ({DAILY_MISSIONS_TIMEZONE})
                </span>
                <span className="font-mono text-slate-400">
                  Resets 00:00 UTC · Server-validated
                </span>
              </div>

              {(progression?.dailyMissions ??
                guestMissions.map((m) => ({
                  id: m.id,
                  title: m.title,
                  description: m.description,
                  target: m.target,
                  currentValue: 0,
                  rewardCoins: m.rewardCoins,
                  rewardXp: m.rewardXp,
                  completed: false,
                  claimed: false,
                  claimedAtMs: null,
                  utcDateKey: todayUtcKey,
                  resetLabel: 'Resets 00:00 UTC',
                }))).map((mission) => {
                const pct = Math.min(
                  100,
                  Math.round((mission.currentValue / Math.max(1, mission.target)) * 100)
                );

                return (
                  <div
                    key={mission.id}
                    className={`p-4 rounded-xl border ${
                      mission.completed && !mission.claimed
                        ? 'bg-cyan-950/25 border-cyan-400/50'
                        : mission.claimed
                        ? 'bg-slate-950/60 border-emerald-500/25'
                        : 'bg-slate-950/40 border-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <h3 className="text-sm font-bold text-white">{mission.title}</h3>
                        <p className="text-xs text-slate-400 mt-0.5">{mission.description}</p>
                        <div className="mt-2.5 flex items-center gap-2">
                          <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full transition-all ${
                                mission.completed ? 'bg-emerald-400' : 'bg-cyan-400'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-xs font-mono text-slate-200 tabular-nums shrink-0">
                            {Math.min(mission.currentValue, mission.target).toLocaleString()} /{' '}
                            {mission.target.toLocaleString()}
                          </span>
                        </div>
                      </div>

                      <div className="shrink-0 flex flex-col items-end gap-1.5">
                        <span className="text-[11px] font-mono text-amber-300 tabular-nums">
                          +{mission.rewardCoins} Coins · +{mission.rewardXp} XP
                        </span>
                        {mission.claimed ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                            <Check className="w-3.5 h-3.5" />
                            Claimed
                          </span>
                        ) : mission.completed ? (
                          <button
                            type="button"
                            disabled={busyId === mission.id}
                            onClick={() => handleClaimMission(mission.id)}
                            className="px-3 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold transition-colors disabled:opacity-50"
                          >
                            {busyId === mission.id ? 'Claiming...' : `Claim +${mission.rewardCoins}`}
                          </button>
                        ) : (
                          <span className="text-xs text-slate-500">Active today</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              <p className="text-[11px] text-slate-500 pt-1">
                Daily mission progress is counted strictly from completed, server-verified ranked runs in UTC to prevent duplicate claims and timezone exploits.
              </p>
            </div>
          )}

          {/* ======================== TAB 3: PERSONAL STATISTICS (FE-012) ======================== */}
          {activeTab === 'stats' && (
            <div className="space-y-4">
              {/* Explicit Scope Switcher: Verified Account vs Local/Guest */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <div className="inline-flex rounded-lg bg-slate-950 p-1 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setStatsScope('verified')}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                      statsScope === 'verified'
                        ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Verified Account
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatsScope('local')}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                      statsScope === 'local'
                        ? 'bg-slate-800 text-white border border-slate-600'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Local / Guest Device
                  </button>
                </div>

                <span className="text-[11px] text-slate-400">
                  {statsScope === 'verified'
                    ? 'Server-authoritative verified runs only'
                    : 'Unverified device history (not globally ranked)'}
                </span>
              </div>

              {statsScope === 'verified' ? (
                !isAuthenticated || !progression ? (
                  <div className="p-6 rounded-xl bg-slate-950/60 border border-slate-800 text-center space-y-2.5">
                    <ShieldCheck className="w-7 h-7 text-slate-500 mx-auto" />
                    <p className="text-sm font-semibold text-white">
                      {authEnabled
                        ? 'Sign in to view Verified Account Statistics'
                        : 'Cloud Account Statistics Coming Soon'}
                    </p>
                    <p className="text-xs text-slate-400 max-w-sm mx-auto">
                      {authEnabled
                        ? "Verified statistics are computed exclusively from server-replayed Marathon, Sprint 40L, and Ultra 2M runs. Switch to Local / Guest Device to view this browser's runs."
                        : "Cloud accounts and verified server statistics will launch in an upcoming update. Switch to Local / Guest Device to inspect all your saved runs on this device."}
                    </p>
                    {authEnabled && (
                      <button
                        type="button"
                        onClick={onOpenAuth}
                        className="mt-1 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold"
                      >
                        Sign In
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                        <div className="text-[11px] text-slate-400">Verified Games</div>
                        <div className="text-lg font-mono font-bold text-white tabular-nums mt-0.5">
                          {progression.totalVerifiedGames.toLocaleString()}
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                        <div className="text-[11px] text-slate-400">Verified Lines</div>
                        <div className="text-lg font-mono font-bold text-cyan-300 tabular-nums mt-0.5">
                          {progression.totalVerifiedLines.toLocaleString()}
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                        <div className="text-[11px] text-slate-400">Progression XP</div>
                        <div className="text-lg font-mono font-bold text-amber-300 tabular-nums mt-0.5">
                          {progression.totalXp.toLocaleString()}
                        </div>
                      </div>
                    </div>

                    {(['marathon', 'sprint', 'ultra'] as const).map((mode) => {
                      const s = progression.statsByMode[mode];
                      const title =
                        mode === 'marathon'
                          ? 'Marathon'
                          : mode === 'sprint'
                          ? 'Sprint 40L'
                          : 'Ultra 2M';
                      return (
                        <div
                          key={mode}
                          className="p-3.5 rounded-xl bg-slate-950/50 border border-slate-800 space-y-2.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-bold text-white">{title}</span>
                            <span className="text-xs font-mono text-slate-400 tabular-nums">
                              {s.gamesPlayed} games · {formatPlayDuration(s.totalDurationMs)}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                            <div>
                              <div className="text-slate-500">Best Score</div>
                              <div className="font-mono font-bold text-white tabular-nums">
                                {s.bestScore.toLocaleString()}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500">Avg / Median</div>
                              <div className="font-mono text-slate-200 tabular-nums">
                                {s.averageScore.toLocaleString()} / {s.medianScore.toLocaleString()}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500">
                                {mode === 'sprint' ? 'Best 40L Time' : 'Total Lines'}
                              </div>
                              <div className="font-mono text-cyan-300 tabular-nums">
                                {mode === 'sprint'
                                  ? s.bestSprintMs !== null
                                    ? formatDuration(s.bestSprintMs)
                                    : '—'
                                  : s.totalLines.toLocaleString()}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500">Quads · T-Spins · Max</div>
                              <div className="font-mono text-slate-200 tabular-nums">
                                {s.quads} · {s.tSpins} · x{s.maxCombo}
                              </div>
                            </div>
                          </div>
                          {s.revivedRuns > 0 && (
                            <div className="text-[11px] text-amber-300/90 font-mono">
                              Revived runs included: {s.revivedRuns}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                      <div className="text-[11px] text-slate-400">Local Device Games</div>
                      <div className="text-lg font-mono font-bold text-white tabular-nums mt-0.5">
                        {localStats.totalLocalGames.toLocaleString()}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                      <div className="text-[11px] text-slate-400">Local Device Lines</div>
                      <div className="text-lg font-mono font-bold text-cyan-300 tabular-nums mt-0.5">
                        {localStats.totalLocalLines.toLocaleString()}
                      </div>
                    </div>
                  </div>

                  {(['marathon', 'sprint', 'ultra', 'zen'] as const).map((mode) => {
                    const s = localStats.byMode[mode];
                    const title =
                      mode === 'marathon'
                        ? 'Marathon'
                        : mode === 'sprint'
                        ? 'Sprint 40L'
                        : mode === 'ultra'
                        ? 'Ultra 2M'
                        : 'Zen (Practice)';
                    return (
                      <div
                        key={mode}
                        className="p-3.5 rounded-xl bg-slate-950/50 border border-slate-800 space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-white">{title}</span>
                          <span className="text-xs font-mono text-slate-400 tabular-nums">
                            {s.gamesPlayed} local runs · {formatPlayDuration(s.totalDurationMs)}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div>
                            <div className="text-slate-500">Best Score</div>
                            <div className="font-mono font-bold text-white tabular-nums">
                              {s.bestScore.toLocaleString()}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500">Avg / Median</div>
                            <div className="font-mono text-slate-200 tabular-nums">
                              {s.averageScore.toLocaleString()} / {s.medianScore.toLocaleString()}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500">
                              {mode === 'sprint' ? 'Best 40L Time' : 'Lines'}
                            </div>
                            <div className="font-mono text-cyan-300 tabular-nums">
                              {mode === 'sprint'
                                ? s.bestSprintMs !== null
                                  ? formatDuration(s.bestSprintMs)
                                  : '—'
                                : s.totalLines.toLocaleString()}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500">Revived</div>
                            <div className="font-mono text-slate-300 tabular-nums">
                              {s.revivedRuns}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ======================== TAB 4: COSMETIC SHOP (FE-013) ======================== */}
          {activeTab === 'shop' && (
            <div className="space-y-3.5">
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-slate-300">
                  <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    Cosmetic-only · Earned Gold Coins only · Zero gameplay advantage
                  </span>
                </div>
                {isAuthenticated && (
                  <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
                    <span>Skin: {equippedLoadout.blockSkin}</span>
                    <span>·</span>
                    <span>FX: {equippedLoadout.boardEffect}</span>
                  </div>
                )}
              </div>

              {/* Category Filter */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'theme', label: 'Themes' },
                      { id: 'block_skin', label: 'Block Skins' },
                      { id: 'board_effect', label: 'Board Effects' },
                    ] as const
                  ).map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setShopFilter(id)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                        shopFilter === id
                          ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                          : 'bg-slate-950/60 text-slate-400 hover:text-white border border-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {isAuthenticated &&
                  (equippedLoadout.blockSkin !== 'standard' ||
                    equippedLoadout.boardEffect !== 'none') && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (equippedLoadout.blockSkin !== 'standard') {
                          await handleEquipCosmetic('block_skin', null);
                        }
                        if (equippedLoadout.boardEffect !== 'none') {
                          await handleEquipCosmetic('board_effect', null);
                        }
                      }}
                      className="text-xs text-slate-400 hover:text-white underline"
                    >
                      Reset Skin &amp; FX
                    </button>
                  )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {shopItems.map((item) => {
                  const canAfford = isAuthenticated && coinBalance >= item.priceCoins;
                  const equipBusyKey = `equip_${item.category}_${item.applyKey}`;
                  const unequipBusyKey = `equip_${item.category}_default`;

                  return (
                    <div
                      key={item.id}
                      className={`p-3.5 rounded-xl border flex flex-col justify-between gap-3 ${
                        item.equipped
                          ? 'bg-cyan-950/20 border-cyan-400/50'
                          : item.owned
                          ? 'bg-slate-950/60 border-emerald-500/30'
                          : 'bg-slate-950/40 border-slate-800'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-mono text-slate-400">
                            {SHOP_CATEGORY_LABELS[item.category]}
                          </span>
                          {/* Swatch preview */}
                          <div className="flex items-center gap-1" aria-hidden="true">
                            {item.previewSwatches.map((hex, i) => (
                              <span
                                key={`${item.id}_sw_${i}`}
                                className="w-3.5 h-3.5 rounded-xs border border-white/20"
                                style={{ backgroundColor: hex }}
                              />
                            ))}
                          </div>
                        </div>

                        <h3 className="text-sm font-bold text-white mt-1.5">{item.name}</h3>
                        <p className="text-xs text-slate-400 mt-1">{item.description}</p>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                        <span className="text-xs font-mono font-bold text-amber-300 tabular-nums inline-flex items-center gap-1">
                          <Coins className="w-3.5 h-3.5 text-amber-400" />
                          {item.owned ? 'Owned' : `${item.priceCoins} Coins`}
                        </span>

                        {item.owned ? (
                          item.equipped ? (
                            <button
                              type="button"
                              disabled={busyId === unequipBusyKey}
                              onClick={() =>
                                handleEquipCosmetic(
                                  item.category,
                                  item.category === 'theme' ? null : null
                                )
                              }
                              className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Equipped
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyId === equipBusyKey}
                              onClick={() => handleEquipCosmetic(item.category, item.applyKey)}
                              className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition-colors disabled:opacity-50"
                            >
                              {busyId === equipBusyKey ? 'Applying...' : 'Equip'}
                            </button>
                          )
                        ) : (
                          <button
                            type="button"
                            disabled={!canAfford || busyId === item.id}
                            onClick={() => handlePurchaseCosmetic(item.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                              canAfford
                                ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                                : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                            }`}
                          >
                            {busyId === item.id
                              ? 'Unlocking...'
                              : !isAuthenticated
                              ? authEnabled
                                ? 'Sign in'
                                : 'Coming Soon'
                              : canAfford
                              ? `Unlock · ${item.priceCoins}`
                              : `Need ${item.priceCoins}`}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );
};
