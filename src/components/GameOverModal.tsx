/**
 * Blocato Arcade - Expanded Game Over & Results Modal (v1.4)
 * Covers FE-002 (Gold Coin Wallet & Reward), FE-003 (Game-Over Navigation),
 * FE-008 (Expanded Results Summary), and Section 16 (One-Revive-Per-Session Ranked Continue).
 */

import React, { useState, useEffect } from 'react';
import confetti from 'canvas-confetti';
import { GameMode, GameStats, UserProfile } from '../types/tetris';
import type { Badge } from '../types/challenge';
import { getSavedPlayerName, setSavedPlayerName, checkIsHighScore } from '../utils/leaderboard';
import { GAME_MODE_RULES, COIN_ECONOMY_CONFIG } from '../config/gameplayConfig';
import { RELEASE_FEATURES } from '../config/releaseFeatures';
import type {
  ClientCelebrationBroadcast,
  ClientCoinRewardResponse,
  ClientMilestoneStatus,
  ClientRewardSettlementSummary,
} from '../services/cloudService';
import type { AchievementProgressView } from '../server/progressionStore';
import type { ProgressionTab } from './ProgressionHubModal';
import { CelebrationBanner } from './CelebrationBanner';
import {
  Trophy,
  RotateCcw,
  Award,
  Check,
  Palette,
  Share2,
  Lock,
  Home,
  Coins,
  HeartPulse,
  Sparkles,
  AlertCircle,
  Loader2,
  RefreshCw,
  MessageSquare,
} from 'lucide-react';
import { ThemeConfig } from '../utils/themes';
import { PixelAvatar } from './PixelAvatar';

interface GameOverModalProps {
  isOpen: boolean;
  isVictory: boolean;
  gameOverReason?: 'top_out' | 'sprint_complete' | 'ultra_timeout' | null;
  stats: GameStats;
  mode: GameMode;
  previousBestScore?: number;
  unlockedBadges?: Badge[];
  newlyUnlockedAchievements?: AchievementProgressView[];
  onOpenProgression?: (tab?: ProgressionTab) => void;
  themeConfig: ThemeConfig;
  onPlayAgain: () => void;
  onMainMenu?: () => void;
  onSaveScoreAndOpenLeaderboard: (playerName: string) => void;
  isAuthenticated?: boolean;
  walletBalance?: number | null;
  walletStale?: boolean;
  walletMilestones?: ClientMilestoneStatus[];
  reviveCostCoins?: number;
  coinReward?: ClientCoinRewardResponse | null;
  rewardSettlement?: ClientRewardSettlementSummary | null;
  pendingSettlementCount?: number;
  reconcilingReward?: boolean;
  onReconcileReward?: () => void;
  canRevive?: boolean;
  reviveUsed?: boolean;
  reviveTransactionId?: string | null;
  reviveLoading?: boolean;
  reviveError?: string | null;
  onContinueRevive?: () => void;
  userProfile?: UserProfile;
  onOpenProfile?: () => void;
  onOpenShare?: () => void;
  isGuestLimitReached?: boolean;
  onOpenAuth?: () => void;
  onOpenFeedback?: () => void;
  activeCelebration?: ClientCelebrationBroadcast | null;
  onDismissCelebration?: (id: string) => void;
  onPlayCelebrationMode?: (mode: GameMode) => void;
  soundEnabled?: boolean;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({
  isOpen,
  isVictory,
  gameOverReason = null,
  stats,
  mode,
  previousBestScore = 0,
  unlockedBadges = [],
  newlyUnlockedAchievements = [],
  onOpenProgression,
  themeConfig,
  onPlayAgain,
  onMainMenu,
  onSaveScoreAndOpenLeaderboard,
  isAuthenticated = false,
  walletBalance = null,
  walletStale = false,
  walletMilestones = [],
  reviveCostCoins = COIN_ECONOMY_CONFIG.reviveCostCoins,
  coinReward = null,
  rewardSettlement = null,
  pendingSettlementCount = 0,
  reconcilingReward = false,
  onReconcileReward,
  canRevive = false,
  reviveUsed = false,
  reviveTransactionId = null,
  reviveLoading = false,
  reviveError = null,
  onContinueRevive,
  userProfile,
  onOpenProfile,
  onOpenShare,
  isGuestLimitReached = false,
  onOpenAuth,
  onOpenFeedback,
  activeCelebration = null,
  onDismissCelebration,
  onPlayCelebrationMode,
  soundEnabled = true,
}) => {
  const [playerName, setPlayerName] = useState(() => userProfile?.name || getSavedPlayerName());
  const [isNewHigh, setIsNewHigh] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setPlayerName(userProfile?.name || getSavedPlayerName());
      setHasSaved(false);
      const isHigh =
        stats.score > 0 && (stats.score > previousBestScore || checkIsHighScore(stats.score, mode));
      setIsNewHigh(isHigh);

      if (isVictory || isHigh) {
        try {
          confetti({
            particleCount: 90,
            spread: 70,
            origin: { y: 0.6 },
          });
        } catch {
          // ignore if canvas not supported
        }
      }
    }
  }, [isOpen, isVictory, stats.score, mode, previousBestScore, userProfile?.name]);

  if (!isOpen) return null;

  const modeRule = GAME_MODE_RULES[mode];
  const isGameboy = themeConfig.id === 'gameboy';
  const isSprintVictory = mode === 'sprint' && isVictory;

  const formatDuration = (ms: number) => {
    const totalSecs = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    const hundredths = Math.floor((Math.max(0, ms) % 1000) / 10);
    return `${mins}m ${secs.toString().padStart(2, '0')}.${hundredths.toString().padStart(2, '0')}s`;
  };

  const outcomeLabel =
    gameOverReason === 'sprint_complete'
      ? '40-Line Objective Cleared!'
      : gameOverReason === 'ultra_timeout'
      ? '2:00 Real-Time Round Complete'
      : mode === 'zen'
      ? 'Zen Practice Complete'
      : 'Board Topped Out';

  const handleSaveAndLeaderboard = () => {
    const finalName = playerName.trim() || 'Player 1';
    setSavedPlayerName(finalName);
    setHasSaved(true);
    onSaveScoreAndOpenLeaderboard(finalName);
  };

  const scoreDelta = previousBestScore > 0 ? stats.score - previousBestScore : 0;
  const rewardedCoins = coinReward?.ok ? coinReward.creditedCoins : 0;
  const awardedMilestones = coinReward?.ok ? coinReward.awardedMilestones : [];
  const settlementMilestoneIds = new Set(
    (rewardSettlement?.awardedMilestones ?? []).map((ms) => ms.transactionId)
  );
  const preReviveUniqueMilestones = awardedMilestones.filter(
    (ms) => !settlementMilestoneIds.has(ms.transactionId)
  );
  const preReviveUniqueCoins = preReviveUniqueMilestones.reduce((sum, ms) => sum + ms.coins, 0);
  const combinedSettledCoins =
    (rewardSettlement?.status === 'credited' ? rewardSettlement.creditedCoins : 0) +
    preReviveUniqueCoins;
  const combinedSettledMilestones = [
    ...(rewardSettlement?.awardedMilestones ?? []),
    ...preReviveUniqueMilestones,
  ];
  const activeMilestones =
    coinReward?.ok && coinReward.milestones.length > 0 ? coinReward.milestones : walletMilestones;
  const nextAvailableModeMilestones = activeMilestones
    .filter((m) => m.eligibleModes.includes(mode) && m.status === 'available')
    .slice(0, 2);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Blocato Arcade — Game Results Summary"
    >
      <div
        className={`w-full max-w-md max-h-[92vh] overflow-y-auto rounded-2xl p-5 sm:p-6 shadow-2xl flex flex-col items-center text-center border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Competitive Admin Celebration Push Banner (compact) */}
        {activeCelebration && onDismissCelebration && (
          <div className="w-full mb-3">
            <CelebrationBanner
              celebration={activeCelebration}
              compact={true}
              soundEnabled={soundEnabled}
              onPlayMode={onPlayCelebrationMode}
              onDismiss={onDismissCelebration}
            />
          </div>
        )}

        {/* Banner & Mode Outcome */}
        <div className="mb-1.5">
          <div
            className={`text-[10px] font-mono uppercase tracking-[0.2em] font-bold mb-1 ${
              isGameboy ? 'text-[#2b3820]' : 'text-cyan-400'
            }`}
          >
            Blocato Arcade
          </div>
          {isVictory ? (
            <div className="flex items-center justify-center gap-2 text-emerald-400 font-arcade text-lg">
              <Award className="w-6 h-6" />
              <span>VICTORY!</span>
            </div>
          ) : (
            <div className="font-arcade text-lg sm:text-xl text-rose-500 tracking-wider">
              GAME OVER
            </div>
          )}
          <div className="text-xs font-mono text-slate-300 mt-1">
            <strong className="text-slate-100">{modeRule.label}</strong>
            <span className="text-slate-500"> · </span>
            <span>{outcomeLabel}</span>
            <span className="text-slate-500"> · </span>
            <span className={modeRule.rankedEligible ? 'text-emerald-400' : 'text-slate-400'}>
              {modeRule.rankedEligible ? 'Ranked' : 'Unranked Practice'}
            </span>
          </div>
          {reviveUsed && (
            <div className="mt-1 text-[11px] font-mono font-semibold text-amber-400">
              Revived Run · 1/1 Revive Used · Ranked Eligible
              {reviveTransactionId ? ` · Ref ${reviveTransactionId.slice(-6)}` : ''}
            </div>
          )}
        </div>

        {/* Personal Best Comparison */}
        {isNewHigh && stats.score > 0 ? (
          <div className="my-1.5 text-xs font-mono font-bold text-amber-400 flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5" />
            <span>
              NEW PERSONAL BEST
              {previousBestScore > 0 && scoreDelta > 0
                ? ` (+${scoreDelta.toLocaleString()} vs ${previousBestScore.toLocaleString()})`
                : '!'}
            </span>
          </div>
        ) : previousBestScore > 0 ? (
          <div className="my-1 text-[11px] font-mono text-slate-400">
            Personal Best ({modeRule.label}): {previousBestScore.toLocaleString()} pts
          </div>
        ) : null}

        {/* Primary Metric Hero */}
        <div className="my-2">
          <span className="text-[11px] uppercase font-mono tracking-wider text-slate-400 block">
            {isSprintVictory ? '40-Line Completion Time' : 'Final Score'}
          </span>
          {isSprintVictory ? (
            <>
              <div className="text-3xl sm:text-4xl font-extrabold font-mono tabular-nums text-cyan-400">
                {formatDuration(stats.timeElapsed)}
              </div>
              <div className="text-xs font-mono text-amber-400 font-bold mt-0.5">
                {stats.score.toLocaleString()} pts
              </div>
            </>
          ) : (
            <div className="text-3xl sm:text-4xl font-extrabold font-mono tabular-nums text-amber-400">
              {stats.score.toLocaleString()}
            </div>
          )}
        </div>

        {/* Detailed Stats Grid */}
        <div className="w-full grid grid-cols-3 gap-2 p-3 bg-slate-950/60 rounded-xl my-2 text-xs border border-slate-800/80">
          <div>
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Lines</span>
            <span className="font-bold font-mono text-sm text-cyan-400">
              {mode === 'sprint' ? `${stats.lines}/40` : stats.lines}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Level</span>
            <span className="font-bold font-mono text-sm">{stats.level}</span>
          </div>
          <div>
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Duration</span>
            <span className="font-bold font-mono text-sm">{formatDuration(stats.timeElapsed)}</span>
          </div>
          <div className="pt-2 border-t border-slate-800">
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Blocatos</span>
            <span className="font-bold font-mono text-amber-400">{stats.tetrises}</span>
          </div>
          <div className="pt-2 border-t border-slate-800">
            <span className="text-[10px] text-slate-400 uppercase font-mono block">T-Spins</span>
            <span className="font-bold font-mono text-purple-400">{stats.tSpins}</span>
          </div>
          <div className="pt-2 border-t border-slate-800">
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Max Combo</span>
            <span className="font-bold font-mono text-emerald-400">{stats.maxCombo}</span>
          </div>
        </div>

        {/* v2.7 Additive Consecutive-Clear Bonus & Tactical Breakdown (FE-042.11) */}
        {((stats.consecutiveBonusTotal ?? 0) > 0 ||
          (stats.maxQuadStreak ?? 0) >= 2 ||
          (stats.maxTripleStreak ?? 0) >= 2 ||
          (stats.rescueBricksUsed ?? 0) > 0 ||
          (stats.boostsUsed ?? 0) > 0) && (
          <div className="w-full p-2.5 rounded-xl bg-slate-950/70 border border-cyan-500/25 my-1 text-left font-mono text-[11px] space-y-1.5">
            <div className="flex items-center justify-between text-cyan-300 font-bold uppercase text-[10px] tracking-wider">
              <span>Score Breakdown (v2.7)</span>
              <span>Additive Layer</span>
            </div>
            <div className="flex items-center justify-between text-slate-300">
              <span>Base Gameplay Score</span>
              <span className="font-bold tabular-nums text-slate-100">
                {Math.max(0, stats.score - (stats.consecutiveBonusTotal ?? 0)).toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between text-amber-300">
              <span>Consecutive Streak Bonus</span>
              <span className="font-bold tabular-nums">
                +{(stats.consecutiveBonusTotal ?? 0).toLocaleString()}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1 border-t border-slate-800/80 text-[10px] text-slate-300">
              <div className="flex items-center justify-between bg-slate-900/70 px-2 py-1 rounded">
                <span>Quad Max</span>
                <strong className="text-amber-300">x{stats.maxQuadStreak ?? 0}</strong>
              </div>
              <div className="flex items-center justify-between bg-slate-900/70 px-2 py-1 rounded">
                <span>Triple Max</span>
                <strong className="text-purple-300">x{stats.maxTripleStreak ?? 0}</strong>
              </div>
              <div className="flex items-center justify-between bg-slate-900/70 px-2 py-1 rounded">
                <span>Rescue</span>
                <strong className="text-emerald-300">{stats.rescueBricksUsed ?? 0}</strong>
              </div>
              <div className="flex items-center justify-between bg-slate-900/70 px-2 py-1 rounded">
                <span>Boosts</span>
                <strong className="text-cyan-300">{stats.boostsUsed ?? 0}</strong>
              </div>
            </div>
          </div>
        )}

        {/* Free-to-Play Milestone & Gameplay Retention Gold Coin Wallet (v1.6 + v2.5 FIX-005 / AT-UI-001..004) */}
        <div className="w-full p-3 rounded-xl bg-slate-950/70 border border-amber-500/25 my-2 text-left">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
              <Coins className="w-3.5 h-3.5" />
              <span>Gold Coin Wallet · Free-to-Play</span>
            </span>
            {isAuthenticated && walletBalance !== null ? (
              <span className="text-xs font-mono font-bold text-amber-300 tabular-nums flex items-center gap-1.5">
                <span>Balance: {walletBalance.toLocaleString()} Coins</span>
                {walletStale && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200">
                    Stale / Offline
                  </span>
                )}
              </span>
            ) : isAuthenticated ? (
              <span className="text-[10px] font-mono text-amber-200/80">
                {walletStale ? 'Wallet Offline (Retry)' : 'Syncing Balance...'}
              </span>
            ) : (
              <span className="text-[10px] font-mono text-slate-400">Signed-In Only</span>
            )}
          </div>

          {isAuthenticated ? (
            mode === 'zen' && !COIN_ECONOMY_CONFIG.zenCoinEligible ? (
              <p className="text-[11px] text-slate-400 mt-1.5 font-mono">
                Zen practice sessions are unranked and do not award Gold Coins.
              </p>
            ) : rewardSettlement?.status === 'pending' ? (
              /* AT-UI-001: Pending state never claims coins are credited yet */
              <div className="mt-2 p-2 rounded-lg bg-amber-500/10 border border-amber-400/30 space-y-1.5 text-[11px] font-mono">
                <div className="flex items-center justify-between gap-2 text-amber-300 font-bold">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Reward Settlement Pending</span>
                  </span>
                  {onReconcileReward && (
                    <button
                      type="button"
                      disabled={reconcilingReward}
                      onClick={onReconcileReward}
                      className="px-2 py-0.5 rounded bg-amber-400/20 hover:bg-amber-400/30 text-amber-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3 h-3 ${reconcilingReward ? 'animate-spin' : ''}`} />
                      <span>Retry / Reconcile</span>
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-amber-100/85">
                  Your verified run is saved safely. Coins will appear here once the server wallet confirms the transaction.
                </p>
              </div>
            ) : rewardSettlement?.status === 'credited' ||
              (rewardSettlement?.status === 'no_reward_eligible' && preReviveUniqueCoins > 0) ? (
              /* AT-UI-002: Confirmed credit with retention + milestone breakdown and authoritative balance */
              <div className="mt-2 space-y-1.5 text-[11px] font-mono">
                <div className="flex items-center justify-between text-emerald-400 font-bold">
                  <span>
                    Verified Rewards {rewardSettlement.duplicate ? '(Already Credited)' : 'Credited'}
                  </span>
                  <span>+{combinedSettledCoins} Coins</span>
                </div>
                <div className="divide-y divide-slate-800/80 border-t border-slate-800/80 pt-1">
                  {rewardSettlement.retentionCoins > 0 && (
                    <div className="py-1 flex items-center justify-between gap-2 text-slate-100">
                      <span className="font-semibold">Verified Gameplay Retention Reward</span>
                      <span className="text-amber-300 font-bold shrink-0">
                        +{rewardSettlement.retentionCoins} Coins
                      </span>
                    </div>
                  )}
                  {combinedSettledMilestones.map((ms) => (
                    <div key={ms.transactionId} className="py-1 flex flex-col gap-0.5">
                      <div className="flex items-center justify-between gap-2 text-slate-100">
                        <span className="font-semibold">{ms.name}</span>
                        <span className="text-amber-300 font-bold shrink-0">+{ms.coins} Coins</span>
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {ms.rewardClass === 'one_time_account' ? 'One-time account' : 'Repeatable'}
                        {' · '}
                        {ms.nextEligibilityLabel}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : rewardSettlement &&
              (rewardSettlement.status === 'no_reward_eligible' ||
                rewardSettlement.status === 'rejected') ? (
              /* AT-UI-003: Ineligible/rejected state shows explicit actionable reason without false success */
              <div className="mt-2 space-y-1 text-[11px] font-mono">
                <div className="flex items-center justify-between text-slate-300 font-semibold">
                  <span>
                    {rewardSettlement.status === 'rejected'
                      ? 'Reward Verification Rejected'
                      : 'No Coin Reward Earned This Run'}
                  </span>
                  <span className="text-slate-400">+0 Coins</span>
                </div>
                <p className="text-[10px] text-amber-200/90">
                  {rewardSettlement.reasonCodes.includes('ACCOUNT_EMAIL_UNVERIFIED')
                    ? 'Verify your account email before earning Gold Coins.'
                    : rewardSettlement.reasonCodes.includes('UNAPPROVED_PRODUCTION_ECONOMY_CONFIG')
                    ? 'Coin issuance is currently disabled pending approved production economy settings.'
                    : rewardSettlement.reasonCodes.includes('DAILY_RETENTION_COUNT_CAP_REACHED') ||
                      rewardSettlement.reasonCodes.includes('DAILY_RETENTION_COIN_CAP_REACHED') ||
                      rewardSettlement.reasonCodes.includes('COMBINED_DAILY_CAP_REACHED')
                    ? 'Daily coin earning cap reached for today (resets at 00:00 IST).'
                    : rewardSettlement.reasonCodes.includes('BELOW_MIN_VERIFIED_PLACEMENTS') ||
                      rewardSettlement.reasonCodes.includes('BELOW_MIN_VERIFIED_DURATION') ||
                      rewardSettlement.reasonCodes.includes('TERMINAL_STATE_NOT_VERIFIED')
                    ? 'Complete a qualifying ranked session meeting minimum verified moves and active play time to earn retention coins.'
                    : rewardSettlement.reasonCodes.includes('ZEN_NOT_COIN_ELIGIBLE')
                    ? 'Zen mode is unranked and does not award Gold Coins.'
                    : 'No retention or new milestone reward qualified for this session.'}
                </p>
              </div>
            ) : coinReward?.ok ? (
              <div className="mt-2 space-y-1.5 text-[11px] font-mono">
                {awardedMilestones.length > 0 ? (
                  <>
                    <div className="flex items-center justify-between text-emerald-400 font-bold">
                      <span>
                        Verified Milestones {coinReward.duplicate ? '(Already Credited)' : 'Credited'}
                      </span>
                      <span>+{rewardedCoins} Coins</span>
                    </div>
                    <div className="divide-y divide-slate-800/80 border-t border-slate-800/80 pt-1">
                      {awardedMilestones.map((ms) => (
                        <div key={ms.transactionId} className="py-1 flex flex-col gap-0.5">
                          <div className="flex items-center justify-between gap-2 text-slate-100">
                            <span className="font-semibold">{ms.name}</span>
                            <span className="text-amber-300 font-bold shrink-0">+{ms.coins} Coins</span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {ms.rewardClass === 'one_time_account' ? 'One-time account' : 'Repeatable'}
                            {' · '}
                            {ms.nextEligibilityLabel}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="space-y-1">
                    <p className="text-slate-300">
                      No new milestones unlocked on this verified run (+0 Coins).
                    </p>
                    {nextAvailableModeMilestones.length > 0 && (
                      <div className="pt-1 border-t border-slate-800/80 space-y-1">
                        {nextAvailableModeMilestones.map((m) => (
                          <div key={m.id} className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                            <span>
                              Next: <strong className="text-slate-200">{m.name}</strong> ({m.rewardClass === 'one_time_account' ? 'One-time' : 'Repeatable'})
                            </span>
                            <span className="text-amber-300/90 font-semibold shrink-0">+{m.coins}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : coinReward && !coinReward.ok ? (
              <p className="text-[11px] text-amber-300/90 mt-1.5 font-mono">
                {coinReward.error || 'Verified seeded replay is required to earn Gold Coins.'}
              </p>
            ) : (
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-300">
                <span>
                  {pendingSettlementCount > 0
                    ? `${pendingSettlementCount} pending reward settlement(s) queued for verification.`
                    : 'Submitting verified run for retention & milestone reward settlement...'}
                </span>
                {pendingSettlementCount > 0 && onReconcileReward && (
                  <button
                    type="button"
                    disabled={reconcilingReward}
                    onClick={onReconcileReward}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 text-[10px] font-bold shrink-0 cursor-pointer"
                  >
                    Reconcile
                  </button>
                )}
              </div>
            )
          ) : (
            <p className="text-[11px] text-slate-400 mt-1.5 leading-snug">
              {COIN_ECONOMY_CONFIG.guestPolicy.disclosureText}
            </p>
          )}
          <p className="text-[10px] font-mono text-slate-500 mt-1.5 pt-1 border-t border-slate-800/70">
            Free-to-play policy: Gold Coins are earned strictly from verified gameplay &amp; milestones for signed-in accounts — never purchased.
          </p>
        </div>

        {/* Unlocked Achievements / Badges (FE-008 & FE-009) */}
        {(unlockedBadges.length > 0 || newlyUnlockedAchievements.length > 0) && (
          <div className="w-full p-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30 my-1.5 text-left space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Unlocked This Run</span>
              </div>
              {newlyUnlockedAchievements.length > 0 && onOpenProgression && (
                <button
                  type="button"
                  onClick={() => onOpenProgression('achievements')}
                  className="text-[10px] font-mono font-bold text-amber-300 hover:text-amber-200 underline"
                >
                  Claim Rewards →
                </button>
              )}
            </div>
            {unlockedBadges.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {unlockedBadges.map((b) => (
                  <span key={b.id} className="text-xs font-semibold text-slate-100 flex items-center gap-1">
                    <span>{b.icon}</span>
                    <span>{b.name}</span>
                  </span>
                ))}
              </div>
            )}
            {newlyUnlockedAchievements.length > 0 && (
              <div className="space-y-1 pt-1 border-t border-emerald-500/20">
                {newlyUnlockedAchievements.map((ach) => (
                  <div
                    key={ach.id}
                    className="flex items-center justify-between gap-2 text-xs text-slate-100"
                  >
                    <span className="font-semibold">{ach.name}</span>
                    <span className="text-[10px] font-mono text-amber-300 tabular-nums shrink-0">
                      +{ach.rewardCoins} Coins · +{ach.rewardXp} XP
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Revive Error Notice */}
        {reviveError && (
          <div className="w-full p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-200 text-xs flex items-center gap-2 my-1.5 text-left">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{reviveError}</span>
          </div>
        )}

        {/* One-Revive-Per-Session Ranked Continue (Section 16 & FE-003) — Shown ONLY when available & affordable */}
        {canRevive && onContinueRevive && (
          <div className="w-full my-2 p-3 rounded-xl bg-amber-500/10 border border-amber-400/40 text-left">
            <button
              type="button"
              disabled={reviveLoading}
              onClick={onContinueRevive}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl font-bold flex items-center justify-center gap-2 text-sm bg-gradient-to-r from-amber-400 to-orange-500 hover:from-amber-300 hover:to-orange-400 disabled:opacity-60 text-slate-950 shadow-lg shadow-amber-500/25 transition-all active:scale-95 cursor-pointer"
            >
              {reviveLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verifying Coin Revive...</span>
                </>
              ) : (
                <>
                  <HeartPulse className="w-4 h-4" />
                  <span>Continue (Revive · {reviveCostCoins} Gold Coins)</span>
                </>
              )}
            </button>
            <p className="text-[10px] font-mono text-amber-200/85 mt-1.5 text-center">
              Clears top {COIN_ECONOMY_CONFIG.reviveClearTopOccupiedRows} occupied rows · 0 bonus points · Preserves score, session &amp; ranked status (1/1 max)
            </p>
          </div>
        )}

        {/* Player Name & Avatar Input */}
        <div className="w-full my-2 text-left">
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-medium text-slate-300">
              Player Name (for Leaderboard):
            </label>
            {onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                className="text-[11px] text-cyan-400 hover:underline flex items-center gap-1"
              >
                <Palette className="w-3 h-3" />
                <span>Change Avatar</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <PixelAvatar avatar={userProfile?.avatar} size="md" glow />
            <input
              type="text"
              maxLength={15}
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="Your Name"
              className="flex-1 px-3 py-2 text-sm font-semibold rounded-lg bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>

        {/* Guest limit reached notice */}
        {RELEASE_FEATURES.enforceGuestGameLimit && isGuestLimitReached && (
          <div className="w-full p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2 my-1.5 text-left">
            <Lock className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <strong>Guest Limit Reached (2/2):</strong> Sign in or sign up is mandatory to play again.
            </span>
          </div>
        )}

        {/* Navigation Actions (FE-003: Play Again, View Results, Main Menu, Share) */}
        <div className="w-full flex flex-col gap-2 mt-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                if (RELEASE_FEATURES.enforceGuestGameLimit && isGuestLimitReached && onOpenAuth) {
                  onOpenAuth();
                } else {
                  onPlayAgain();
                }
              }}
              className={`min-h-[44px] py-2.5 px-4 rounded-xl font-bold flex items-center justify-center gap-2 text-sm shadow-md transition-all active:scale-95 ${
                RELEASE_FEATURES.enforceGuestGameLimit && isGuestLimitReached
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/25'
                  : isGameboy
                  ? 'bg-[#2b3820] text-[#9ba87b]'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700'
              }`}
            >
              {RELEASE_FEATURES.enforceGuestGameLimit && isGuestLimitReached ? (
                <>
                  <Lock className="w-4 h-4" />
                  <span>Sign In to Play</span>
                </>
              ) : (
                <>
                  <RotateCcw className="w-4 h-4" />
                  <span>Play Again</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleSaveAndLeaderboard}
              className={`min-h-[44px] py-2.5 px-4 rounded-xl font-bold flex items-center justify-center gap-2 text-sm shadow-md transition-all active:scale-95 ${
                isGameboy
                  ? 'bg-[#1e2816] text-[#9ba87b]'
                  : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-cyan-500/25'
              }`}
            >
              {hasSaved ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>View Results</span>
                </>
              ) : (
                <>
                  <Trophy className="w-4 h-4" />
                  <span>View Results</span>
                </>
              )}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {onMainMenu && (
              <button
                type="button"
                onClick={onMainMenu}
                className="min-h-[44px] py-2.5 px-4 rounded-xl font-bold flex items-center justify-center gap-2 text-sm bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-800 transition-all active:scale-95"
              >
                <Home className="w-4 h-4" />
                <span>Main Menu</span>
              </button>
            )}

            {onOpenShare && (
              <button
                type="button"
                onClick={onOpenShare}
                className={`min-h-[44px] py-2.5 px-4 rounded-xl font-bold flex items-center justify-center gap-2 text-sm transition-all shadow-md active:scale-95 bg-gradient-to-r from-pink-500 to-purple-600 hover:from-pink-400 hover:to-purple-500 text-white shadow-pink-500/20 ${
                  !onMainMenu ? 'sm:col-span-2' : ''
                }`}
              >
                <Share2 className="w-4 h-4" />
                <span>Share Result</span>
              </button>
            )}
          </div>

          {onOpenFeedback && (
            <button
              type="button"
              onClick={onOpenFeedback}
              className="w-full py-2 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 bg-slate-950/70 hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5 text-cyan-400" />
              <span>Send Feedback</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
