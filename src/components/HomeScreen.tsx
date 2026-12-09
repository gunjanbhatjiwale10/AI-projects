/**
 * Blocato® Arcade - Home Screen & Intro Portal
 * High-energy retro arcade intro page featuring game modes, today's daily challenge,
 * Hall of Fame preview, and one-click play.
 */

import React, { useState } from 'react';
import { GameMode, UserProfile } from '../types/tetris';
import { DailyChallenge } from '../types/challenge';
import { PixelAvatar } from './PixelAvatar';
import { soundEngine } from '../utils/soundEngine';
import {
  Play,
  Calendar,
  Trophy,
  Award,
  Sparkles,
  Zap,
  Clock,
  Compass,
  ArrowRight,
  Flame,
  ShieldCheck,
  Smartphone,
  Lock,
  FileText,
  CheckCircle2,
  Coins,
  ChevronDown,
  ChevronUp,
  Target,
  BarChart3,
  Palette,
  Dices,
  Gift,
  Layers,
} from 'lucide-react';
import { ThemeConfig } from '../utils/themes';
import { AuthUser } from '../types/auth';
import type { CricketFeaturedResponse, CricketMatch } from '../types/cricket';
import type { ClientMilestoneStatus } from '../services/cloudService';
import { CricketTicker } from './CricketTicker';
import { SyncStatusBar } from './SyncStatusBar';
import { GAME_MODE_RULES, COIN_ECONOMY_CONFIG } from '../config/gameplayConfig';
import type { ProgressionTab } from './ProgressionHubModal';

export interface HomeLiveOpsSummary {
  canSpinLuckyDraw: boolean;
  streakDay: number;
  qualifiedToday: boolean;
  claimableStreakCount: number;
  claimableTrailCount: number;
  claimableEventsCount: number;
  claimableTournamentCount: number;
  playerLevel?: number;
  playerTitle?: string;
}

interface HomeScreenProps {
  onPlayMode: (mode: GameMode) => void;
  onOpenDailyChallenge: () => void;
  onOpenLeaderboard: () => void;
  onOpenProfile: () => void;
  onOpenHowToPlay: () => void;
  onOpenTerms?: () => void;
  onOpenAuth?: () => void;
  currentUser?: AuthUser | null;
  guestGamesPlayed?: number;
  userProfile: UserProfile;
  dailyChallenge: DailyChallenge;
  themeConfig: ThemeConfig;
  topScore: number;
  walletBalance?: number | null;
  walletMilestones?: ClientMilestoneStatus[];
  cricketFeed?: CricketFeaturedResponse | null;
  onSelectCricketMatch?: (match: CricketMatch) => void;
  onOpenProgression?: (tab?: ProgressionTab) => void;
  claimableProgressionCount?: number;
  liveOpsSummary?: HomeLiveOpsSummary | null;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onPlayMode,
  onOpenDailyChallenge,
  onOpenLeaderboard,
  onOpenProfile,
  onOpenHowToPlay,
  onOpenTerms,
  onOpenAuth,
  currentUser,
  guestGamesPlayed = 0,
  userProfile,
  dailyChallenge,
  themeConfig,
  topScore,
  walletBalance = null,
  walletMilestones = [],
  cricketFeed,
  onSelectCricketMatch,
  onOpenProgression,
  claimableProgressionCount = 0,
  liveOpsSummary = null,
}) => {
  const [showMilestones, setShowMilestones] = useState(false);
  const isGameboy = themeConfig.id === 'gameboy';
  const isGuestLimitReached = !currentUser && guestGamesPlayed >= 2;

  const displayedMilestones: ClientMilestoneStatus[] =
    walletMilestones.length > 0
      ? walletMilestones
      : COIN_ECONOMY_CONFIG.milestones.map((m) => ({
          id: m.id,
          name: m.name,
          description: m.description,
          coins: m.coins,
          rewardClass: m.rewardClass,
          frequency: m.frequency,
          eligibleModes: m.eligibleModes,
          maxClaimsPerPeriod: m.maxClaimsPerPeriod,
          resetTimezone: m.resetTimezone,
          status: 'available',
          claimsInCurrentPeriod: 0,
          nextEligibilityLabel:
            m.rewardClass === 'one_time_account'
              ? 'Available once per account'
              : m.frequency === 'once_per_day'
              ? `Repeatable daily (${m.maxClaimsPerPeriod}/day · resets 00:00 ${m.resetTimezone})`
              : 'Repeatable once per eligible session',
        }));

  const modes: {
    id: GameMode;
    accent: string;
  }[] = [
    { id: 'marathon', accent: '#38bdf8' },
    { id: 'sprint', accent: '#f59e0b' },
    { id: 'ultra', accent: '#ec4899' },
    { id: 'zen', accent: '#10b981' },
  ];

  const progressPercent = Math.min(
    100,
    Math.round((dailyChallenge.currentValue / dailyChallenge.targetValue) * 100)
  );

  return (
    <div className="w-full max-w-5xl mx-auto px-4 py-4 sm:py-6 flex flex-col gap-6 animate-fade-in">
      {/* v2.4 FE-031 / FE-036: Unobtrusive 6-State Offline Sync & Auto-Sync Control Bar */}
      <SyncStatusBar isSignedIn={Boolean(currentUser)} />

      {/* 1. Hero Arcade Marquee Banner */}
      <div
        className={`p-6 sm:p-8 rounded-3xl border text-center relative overflow-hidden shadow-2xl flex flex-col items-center justify-center ${
          isGameboy
            ? 'bg-[#8b956d] border-4 border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900/90 border-slate-800 text-slate-100'
        }`}
      >
        {/* Decorative Grid Lines */}
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.15),transparent_70%)] pointer-events-none" />

        {/* Brand Tag */}
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-mono font-bold tracking-wider uppercase mb-3 bg-cyan-500/10 text-cyan-400 border border-cyan-500/30">
          <Sparkles className="w-3.5 h-3.5" />
          <span>AUTHENTIC GUIDELINE ARCADE PUZZLE</span>
        </div>

        {/* Big Arcade Title */}
        <h1 className="text-3xl sm:text-5xl md:text-6xl font-extrabold font-arcade tracking-wider mb-2 flex items-center justify-center">
          BLOCATO<span className="text-amber-400 text-xl sm:text-3xl ml-1 font-sans">®</span>
          <span className="text-xs sm:text-sm font-mono uppercase tracking-widest text-cyan-400 ml-2 self-start py-1 px-2 rounded bg-cyan-500/20 border border-cyan-500/40">
            ARCADE
          </span>
        </h1>

        <p className="max-w-xl text-xs sm:text-sm text-slate-300 font-sans leading-relaxed mb-4">
          High-performance guideline puzzle engine with Super Rotation System (SRS), dual procedural audio, line wipe multipliers (1x, 2x, 3x, 4x), 24-hour daily challenges, and social tournaments.
        </p>

        {/* Account, Wallet & Guest Pass Status */}
        <div className="mb-5 flex flex-col items-center gap-1.5">
          {currentUser ? (
            <div className="inline-flex flex-wrap items-center justify-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{currentUser.displayName} ({currentUser.provider.toUpperCase()})</span>
              </span>
              {walletBalance !== null && (
                <span className="inline-flex items-center gap-1 text-amber-300 border-l border-emerald-500/30 pl-2">
                  <Coins className="w-3.5 h-3.5 text-amber-400" />
                  <span>{walletBalance.toLocaleString()} Gold Coins</span>
                </span>
              )}
            </div>
          ) : isGuestLimitReached ? (
            <button
              onClick={() => {
                soundEngine.playButtonClick();
                if (onOpenAuth) onOpenAuth();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30 transition-all cursor-pointer shadow-lg shadow-rose-500/10"
            >
              <Lock className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
              <span>2/2 Guest Games Completed · Registration Mandatory to Play</span>
            </button>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-mono font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                <span>🎟️ Free Guest Pass: {2 - guestGamesPlayed}/2 Games Left</span>
              </span>
              <span className="text-[11px] font-mono text-slate-400">
                {COIN_ECONOMY_CONFIG.guestPolicy.disclosureText}
              </span>
            </>
          )}
        </div>

        {/* Big Retro Coin-Op Start Button */}
        {isGuestLimitReached ? (
          <button
            onClick={() => {
              soundEngine.playButtonClick();
              if (onOpenAuth) onOpenAuth();
            }}
            className="py-3.5 px-8 sm:px-10 rounded-2xl font-arcade text-sm sm:text-base font-bold flex items-center gap-3 transition-all duration-200 transform hover:scale-105 active:scale-95 shadow-xl bg-gradient-to-r from-amber-500 to-rose-600 hover:from-amber-400 hover:to-rose-500 text-slate-950 shadow-rose-500/30 ring-2 ring-rose-400/50 cursor-pointer"
          >
            <Lock className="w-5 h-5 fill-current" />
            <span>SIGN IN / SIGN UP MANDATORY TO PLAY</span>
          </button>
        ) : (
          <button
            onClick={() => {
              soundEngine.playLevelUp();
              onPlayMode('marathon');
            }}
            className={`py-3.5 px-8 sm:px-10 rounded-2xl font-arcade text-sm sm:text-base font-bold flex items-center gap-3 transition-all duration-200 transform hover:scale-105 active:scale-95 shadow-xl ${
              isGameboy
                ? 'bg-[#2b3820] text-[#9ba87b] hover:bg-[#1e2816]'
                : 'bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 shadow-cyan-500/30 ring-2 ring-cyan-400/50'
            }`}
          >
            <Play className="w-5 h-5 fill-current" />
            <span>PLAY MARATHON · FREE TO PLAY</span>
          </button>
        )}

        <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mt-2.5 animate-pulse">
          {isGuestLimitReached ? 'SIGN IN REQUIRED TO ACCESS ARCADES' : 'PRESS SPACEBAR OR CLICK TO START'}
        </span>
      </div>

      {/* 2. Highlights Row: Daily Challenge & Player Profile */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* 24-Hour Daily Challenge Spotlight */}
        <div
          onClick={() => {
            soundEngine.playButtonClick();
            onOpenDailyChallenge();
          }}
          className={`p-4 sm:p-5 rounded-2xl border cursor-pointer transition-all hover:scale-[1.01] flex flex-col justify-between ${
            dailyChallenge.completed
              ? 'bg-emerald-950/20 border-emerald-500/40 hover:border-emerald-500/60 shadow-lg shadow-emerald-500/10'
              : 'bg-slate-900/80 border-amber-500/30 hover:border-amber-500/60 shadow-lg shadow-amber-500/10'
          }`}
        >
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-mono font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                <Calendar className="w-4 h-4" />
                TODAY'S 24H CHALLENGE
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                {dailyChallenge.completed ? 'COMPLETED' : 'IN PROGRESS'}
              </span>
            </div>

            <h3 className="text-sm sm:text-base font-bold text-slate-100">
              {dailyChallenge.title}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 line-clamp-2">
              {dailyChallenge.description}
            </p>

            {/* Progress Bar */}
            <div className="mt-3 space-y-1">
              <div className="flex justify-between text-[11px] font-mono text-slate-300">
                <span>Progress:</span>
                <span className="font-bold">
                  {dailyChallenge.currentValue} / {dailyChallenge.targetValue} ({progressPercent}%)
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    dailyChallenge.completed
                      ? 'bg-emerald-400'
                      : 'bg-gradient-to-r from-amber-400 to-orange-400'
                  }`}
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-lg">{dailyChallenge.badgeReward.icon}</span>
              <span className="text-xs font-bold text-slate-200">
                Reward: {dailyChallenge.badgeReward.name} Badge
              </span>
            </div>
            <span className="text-xs text-cyan-400 font-semibold flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
              View Goal →
            </span>
          </div>
        </div>

        {/* Player Profile & Trophy Status */}
        <div
          onClick={() => {
            soundEngine.playButtonClick();
            onOpenProfile();
          }}
          className={`p-4 sm:p-5 rounded-2xl border cursor-pointer transition-all hover:scale-[1.01] flex flex-col justify-between ${
            isGameboy
              ? 'bg-[#8b956d] border-2 border-[#2b3820]'
              : 'bg-slate-900/80 border-slate-800 hover:border-cyan-500/50 shadow-lg'
          }`}
        >
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-mono font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
                <Award className="w-4 h-4" />
                PLAYER PROFILE & TROPHIES
              </span>
              <span className="text-[10px] font-mono text-slate-400">
                TOP: {topScore.toLocaleString()} PTS
              </span>
            </div>

            <div className="flex items-center gap-3.5 mt-2">
              <PixelAvatar avatar={userProfile.avatar} size="lg" glow />
              <div>
                <h3 className="text-base font-bold text-slate-100 flex items-center gap-1.5">
                  <span>{userProfile.name}</span>
                </h3>
                <span className="text-xs text-cyan-400 font-mono font-medium block">
                  {userProfile.title || 'Arcade Veteran'}
                </span>
                <span className="text-[11px] text-slate-400 mt-0.5 block font-mono">
                  {userProfile.countryName || 'India'} · Badges: {userProfile.badges?.length || 0} · XP: {userProfile.xp || 0}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between">
            <span className="text-xs text-slate-400">
              Customize avatar, country &amp; unlocked badges
            </span>
            <span className="text-xs text-cyan-400 font-semibold flex items-center gap-1">
              Edit Profile →
            </span>
          </div>
        </div>
      </div>

      {/* 2a. Free-to-Play Gold Coin Milestones Summary (v1.6 Section 5 & FE-015..FE-019) */}
      <div
        className={`rounded-2xl border px-4 py-3 ${
          isGameboy
            ? 'bg-[#8b956d] border-2 border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900/75 border-slate-800/90 text-slate-100'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            soundEngine.playButtonClick();
            setShowMilestones((prev) => !prev);
          }}
          className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
          aria-expanded={showMilestones}
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="text-xs font-mono font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
              <Coins className="w-4 h-4" />
              <span>Gold Coin Milestones</span>
            </span>
            <span className="text-[11px] font-mono text-slate-400">
              Free-to-play · Earned via verified gameplay only · 1 Revive = {COIN_ECONOMY_CONFIG.reviveCostCoins} Coins
            </span>
          </div>
          <span className="text-xs font-mono text-cyan-400 flex items-center gap-1 shrink-0">
            <span>{showMilestones ? 'Hide' : `${displayedMilestones.length} Milestones`}</span>
            {showMilestones ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </button>

        {showMilestones && (
          <div className="mt-3 pt-3 border-t border-slate-800/80 space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {displayedMilestones.map((ms) => (
                <div
                  key={ms.id}
                  className="p-2.5 rounded-xl bg-slate-950/65 border border-slate-800/80 flex flex-col justify-between gap-1"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-slate-100">{ms.name}</div>
                      <div className="text-[11px] text-slate-400 leading-snug">{ms.description}</div>
                    </div>
                    <span className="text-xs font-mono font-bold text-amber-300 shrink-0 tabular-nums">
                      +{ms.coins} Coins
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 pt-1 border-t border-slate-800/60 flex flex-wrap items-center justify-between gap-1">
                    <span>
                      {ms.rewardClass === 'one_time_account' ? 'One-time account' : 'Repeatable'}
                      {' · '}
                      {ms.eligibleModes.map((m) => GAME_MODE_RULES[m].label).join(', ')}
                    </span>
                    <span
                      className={
                        ms.status === 'claimed_once'
                          ? 'text-emerald-400'
                          : ms.status === 'period_cap_reached'
                          ? 'text-amber-300'
                          : 'text-cyan-300'
                      }
                    >
                      {ms.nextEligibilityLabel}
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[10px] font-mono text-slate-500">
              All four modes are free to play with zero coin purchases, subscriptions, or pay-to-win perks.
              {COIN_ECONOMY_CONFIG.approvalStatus === 'illustrative_unapproved'
                ? ' Displayed coin amounts reflect the illustrative v1.6 balancing table pending final product sign-off.'
                : ''}
            </p>
          </div>
        )}
      </div>

      {/* 2b. Live Cricket Ticker (Home Screen Only, Directly Above Game Mode Selection — Hidden When Inactive) */}
      {cricketFeed && onSelectCricketMatch && (
        <CricketTicker
          feed={cricketFeed}
          onSelectMatch={onSelectCricketMatch}
          themeConfig={themeConfig}
        />
      )}

      {/* 3. Game Mode Cards Grid */}
      <div>
        <div className="flex items-center justify-between mb-3 px-1">
          <h2 className="text-sm font-bold font-mono uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <Compass className="w-4 h-4 text-cyan-400" />
            SELECT ARCADE GAME MODE
          </h2>
          <span className="text-[11px] text-slate-400">
            SRS Guideline Standard
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {modes.map((m) => {
            const rule = GAME_MODE_RULES[m.id];
            return (
              <div
                key={m.id}
                onClick={() => {
                  soundEngine.playLevelUp();
                  onPlayMode(m.id);
                }}
                className={`p-4 rounded-2xl border cursor-pointer transition-all hover:scale-[1.02] flex flex-col justify-between group ${
                  isGameboy
                    ? 'bg-[#8b956d] border-2 border-[#2b3820] hover:bg-[#7b855d]'
                    : 'bg-slate-900/70 border-slate-800/90 hover:border-cyan-500/60 hover:bg-slate-800/80 shadow-md'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span
                      className="text-[10px] font-mono font-bold uppercase tracking-wider"
                      style={{ color: m.accent }}
                    >
                      {rule.shortTag}
                    </span>
                    <span
                      className={`text-[10px] font-mono font-semibold ${
                        rule.rankedEligible ? 'text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {rule.rankedEligible ? 'Ranked' : 'Unranked'}
                    </span>
                  </div>

                  <h3 className="text-base font-bold text-slate-100 group-hover:text-cyan-300 transition-colors">
                    {rule.label}
                  </h3>
                  <span className="text-[11px] font-mono text-cyan-300/90 block mb-2">
                    Metric: {rule.primaryMetricLabel}
                  </span>

                  <p className="text-xs text-slate-300 leading-relaxed mb-2">
                    {rule.objective}
                  </p>

                  <div className="space-y-1 text-[11px] text-slate-400 border-t border-slate-800/70 pt-2">
                    <p className="leading-snug">
                      <span className="text-slate-300 font-semibold">Ends:</span> {rule.endCondition}
                    </p>
                    <p className="leading-snug">
                      <span className="text-slate-300 font-semibold">Pace:</span> {rule.difficultyRule}
                    </p>
                    <p className="font-mono text-[10px] text-slate-400 pt-0.5">
                      {rule.slowMotionEligible
                        ? `Slow-Mo Milestones · 1 Revive (${COIN_ECONOMY_CONFIG.reviveCostCoins} Coins)`
                        : 'Practice Only · No Ranked Coins/Revive'}
                    </p>
                  </div>
                </div>

                <div className="mt-3 pt-2 border-t border-slate-800/60 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-200 group-hover:text-cyan-400 flex items-center gap-1">
                    Play {rule.label}
                  </span>
                  <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-cyan-400 group-hover:translate-x-1 transition-all" />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3b. Compact Daily Engagement & Live-Ops Strip (v2.1 Section 17: sparing actionable badges, non-intrusive) */}
      {onOpenProgression && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              Daily Rewards &amp; Live-Ops Hub (IST)
            </span>
            {liveOpsSummary?.playerLevel ? (
              <span className="text-[11px] font-mono text-cyan-300">
                Lv.{liveOpsSummary.playerLevel} · {liveOpsSummary.playerTitle}
              </span>
            ) : null}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(
              [
                {
                  tab: 'lucky_draw' as const,
                  title: 'Daily Lucky Draw',
                  subtitle: liveOpsSummary?.canSpinLuckyDraw
                    ? 'Free Spin Ready'
                    : currentUser
                    ? 'Claimed today (IST)'
                    : '1 Free Spin / Day',
                  actionable: Boolean(liveOpsSummary?.canSpinLuckyDraw),
                  icon: Dices,
                  accent: 'text-amber-400',
                },
                {
                  tab: 'streak' as const,
                  title: '6-Day Streak',
                  subtitle:
                    (liveOpsSummary?.claimableStreakCount ?? 0) > 0
                      ? `Day ${liveOpsSummary?.streakDay ?? 1}/6 · Claim Ready`
                      : liveOpsSummary
                      ? `Day ${liveOpsSummary.streakDay}/6 · ${
                          liveOpsSummary.qualifiedToday ? 'Qualified' : 'Play 1 Ranked'
                        }`
                      : 'Sign-in + Verified Play',
                  actionable: (liveOpsSummary?.claimableStreakCount ?? 0) > 0,
                  icon: Flame,
                  accent: 'text-orange-400',
                },
                {
                  tab: 'trail' as const,
                  title: 'Treasure Trail',
                  subtitle:
                    (liveOpsSummary?.claimableTrailCount ?? 0) > 0
                      ? `${liveOpsSummary?.claimableTrailCount} step ready`
                      : '8-Step Milestone Path',
                  actionable: (liveOpsSummary?.claimableTrailCount ?? 0) > 0,
                  icon: Compass,
                  accent: 'text-cyan-400',
                },
                {
                  tab: 'tournaments' as const,
                  title: 'Weekly Boards',
                  subtitle:
                    (liveOpsSummary?.claimableTournamentCount ?? 0) > 0
                      ? 'Payout Ready'
                      : 'Marathon · Sprint · Ultra',
                  actionable: (liveOpsSummary?.claimableTournamentCount ?? 0) > 0,
                  icon: Trophy,
                  accent: 'text-emerald-400',
                },
                {
                  tab: 'missions' as const,
                  title: 'Daily Missions',
                  subtitle:
                    claimableProgressionCount > 0
                      ? `${claimableProgressionCount} reward${claimableProgressionCount > 1 ? 's' : ''} ready`
                      : 'Rotating verified goals',
                  actionable: claimableProgressionCount > 0,
                  icon: Target,
                  accent: 'text-sky-400',
                },
                {
                  tab: 'events' as const,
                  title: 'Live Events',
                  subtitle:
                    (liveOpsSummary?.claimableEventsCount ?? 0) > 0
                      ? `${liveOpsSummary?.claimableEventsCount} reward ready`
                      : 'Weekend & Seasonal',
                  actionable: (liveOpsSummary?.claimableEventsCount ?? 0) > 0,
                  icon: Gift,
                  accent: 'text-pink-400',
                },
                {
                  tab: 'album' as const,
                  title: 'Block Album',
                  subtitle: 'Cosmetic sets & badges',
                  actionable: false,
                  icon: Layers,
                  accent: 'text-indigo-400',
                },
                {
                  tab: 'shop' as const,
                  title: 'Shop & Stats',
                  subtitle: 'Earned coins only',
                  actionable: false,
                  icon: Palette,
                  accent: 'text-purple-400',
                },
              ] as const
            ).map(({ tab, title, subtitle, actionable, icon: Icon, accent }) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  soundEngine.playButtonClick();
                  onOpenProgression(tab);
                }}
                className={`p-2.5 rounded-xl border text-left transition-colors flex items-center gap-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  actionable
                    ? 'bg-amber-950/20 hover:bg-amber-950/35 border-amber-500/45'
                    : 'bg-slate-900/80 hover:bg-slate-800/90 border-slate-800 hover:border-cyan-500/40'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${accent}`} />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-100 truncate flex items-center gap-1.5">
                    <span className="truncate">{title}</span>
                    {actionable && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                        aria-label="Action available"
                      />
                    )}
                  </div>
                  <div
                    className={`text-[10px] font-mono truncate ${
                      actionable ? 'text-amber-300' : 'text-slate-400'
                    }`}
                  >
                    {subtitle}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 4. Bottom Quick Nav Bar */}
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <button
          onClick={() => {
            soundEngine.playButtonClick();
            onOpenLeaderboard();
          }}
          className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 flex items-center gap-1.5 transition-colors"
        >
          <Trophy className="w-4 h-4 text-amber-400" />
          <span>Hall of Fame Leaderboard</span>
        </button>

        <button
          onClick={() => {
            soundEngine.playButtonClick();
            onOpenHowToPlay();
          }}
          className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 flex items-center gap-1.5 transition-colors"
        >
          <span>Game Rules & Guideline Controls</span>
        </button>

        {onOpenTerms && (
          <button
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenTerms();
            }}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 flex items-center gap-1.5 transition-colors"
          >
            <FileText className="w-4 h-4 text-cyan-400" />
            <span>Terms & Conditions</span>
          </button>
        )}
      </div>
    </div>
  );
};
