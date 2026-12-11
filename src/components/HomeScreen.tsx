/**
 * Blocato® Arcade — Clean Player Home Screen
 *
 * Ultra-focused arcade entry screen: optional competitive celebration banner,
 * bold title + quiet player status, single primary Play button, 4 compact
 * game mode cards, and one clean quick-links strip. Zero sync/ops clutter.
 */

import React from 'react';
import { GameMode, UserProfile } from '../types/tetris';
import { DailyChallenge } from '../types/challenge';
import { soundEngine } from '../utils/soundEngine';
import {
  Play,
  Trophy,
  Calendar,
  ArrowRight,
  Lock,
  Coins,
  Gift,
  User,
  HelpCircle,
  MessageSquare,
  FileText,
} from 'lucide-react';
import { ThemeConfig } from '../utils/themes';
import { AuthUser } from '../types/auth';
import type { ClientCelebrationBroadcast, ClientMilestoneStatus } from '../services/cloudService';
import type { CricketFeaturedResponse, CricketMatch } from '../types/cricket';
import { GAME_MODE_RULES } from '../config/gameplayConfig';
import type { ProgressionTab } from './ProgressionHubModal';
import { CelebrationBanner } from './CelebrationBanner';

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
  onOpenFeedback?: () => void;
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
  activeCelebration?: ClientCelebrationBroadcast | null;
  onDismissCelebration?: (id: string) => void;
  soundEnabled?: boolean;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onPlayMode,
  onOpenDailyChallenge,
  onOpenLeaderboard,
  onOpenProfile,
  onOpenHowToPlay,
  onOpenTerms,
  onOpenAuth,
  onOpenFeedback,
  currentUser,
  guestGamesPlayed = 0,
  userProfile,
  dailyChallenge,
  themeConfig,
  topScore,
  walletBalance = null,
  onOpenProgression,
  claimableProgressionCount = 0,
  liveOpsSummary = null,
  activeCelebration = null,
  onDismissCelebration,
  soundEnabled = true,
}) => {
  const isGameboy = themeConfig.id === 'gameboy';
  const isGuestLimitReached = !currentUser && guestGamesPlayed >= 2;

  const modes: {
    id: GameMode;
    accentText: string;
    hoverBorder: string;
  }[] = [
    { id: 'marathon', accentText: 'text-cyan-400', hoverBorder: 'hover:border-cyan-500/60' },
    { id: 'sprint', accentText: 'text-amber-400', hoverBorder: 'hover:border-amber-500/60' },
    { id: 'ultra', accentText: 'text-pink-400', hoverBorder: 'hover:border-pink-500/60' },
    { id: 'zen', accentText: 'text-emerald-400', hoverBorder: 'hover:border-emerald-500/60' },
  ];

  const totalRewardsReady =
    claimableProgressionCount +
    (liveOpsSummary?.canSpinLuckyDraw ? 1 : 0) +
    (liveOpsSummary?.claimableStreakCount ?? 0) +
    (liveOpsSummary?.claimableTrailCount ?? 0) +
    (liveOpsSummary?.claimableEventsCount ?? 0) +
    (liveOpsSummary?.claimableTournamentCount ?? 0);

  return (
    <main className="w-full max-w-4xl mx-auto px-4 py-8 sm:py-12 flex flex-col gap-8 animate-fade-in">
      {/* Competitive Admin Celebration Push Banner (only rendered when an active unseen push exists) */}
      {activeCelebration && onDismissCelebration && (
        <CelebrationBanner
          celebration={activeCelebration}
          soundEnabled={soundEnabled}
          onPlayMode={(mode) => onPlayMode(mode)}
          onDismiss={onDismissCelebration}
        />
      )}

      {/* Clean Focused Hero */}
      <section className="text-center flex flex-col items-center gap-4 pt-2 sm:pt-4">
        <h1
          className={`text-4xl sm:text-6xl font-extrabold font-arcade tracking-wider flex items-center justify-center ${
            isGameboy ? 'text-[#1e2816]' : 'text-slate-100'
          }`}
        >
          BLOCATO
          <span className="text-amber-400 text-xl sm:text-3xl ml-1 font-sans">®</span>
        </h1>

        {/* Quiet Single-Line Player Context (No cluttered pills or telemetry) */}
        <div
          className={`text-xs sm:text-sm font-mono flex flex-wrap items-center justify-center gap-x-3 gap-y-1 ${
            isGameboy ? 'text-[#2b3820]' : 'text-slate-400'
          }`}
        >
          {currentUser ? (
            <>
              <span className={isGameboy ? 'font-bold text-[#1e2816]' : 'text-slate-200 font-semibold'}>
                {currentUser.displayName || userProfile.name}
              </span>
              {walletBalance !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-amber-400 font-semibold tabular-nums">
                    <Coins className="w-3.5 h-3.5" />
                    {walletBalance.toLocaleString()} Gold Coins
                  </span>
                </>
              )}
              {topScore > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">Best {topScore.toLocaleString()}</span>
                </>
              )}
            </>
          ) : isGuestLimitReached ? (
            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenAuth?.();
              }}
              className="text-rose-300 hover:text-rose-200 underline underline-offset-4 cursor-pointer"
            >
              2/2 guest games played · Sign in to keep playing
            </button>
          ) : (
            <>
              <span>Guest Pass: {2 - guestGamesPlayed} of 2 free games left</span>
              {topScore > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">Best {topScore.toLocaleString()}</span>
                </>
              )}
            </>
          )}
        </div>

        {/* Single Dominant Primary CTA */}
        <div className="pt-2">
          {isGuestLimitReached ? (
            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenAuth?.();
              }}
              className="py-3.5 px-9 rounded-2xl font-arcade text-sm sm:text-base font-bold inline-flex items-center gap-3 bg-amber-400 hover:bg-amber-300 text-slate-950 transition-transform active:scale-95 cursor-pointer"
            >
              <Lock className="w-5 h-5" />
              <span>SIGN IN TO PLAY</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                soundEngine.playLevelUp();
                onPlayMode('marathon');
              }}
              className={`py-3.5 px-10 rounded-2xl font-arcade text-sm sm:text-base font-bold inline-flex items-center gap-3 transition-transform active:scale-95 cursor-pointer ${
                isGameboy
                  ? 'bg-[#2b3820] text-[#9ba87b] hover:bg-[#1e2816]'
                  : 'bg-cyan-400 hover:bg-cyan-300 text-slate-950 shadow-lg shadow-cyan-500/20'
              }`}
            >
              <Play className="w-5 h-5 fill-current" />
              <span>PLAY NOW</span>
            </button>
          )}
        </div>
      </section>

      {/* 4 Compact Game Mode Cards */}
      <section aria-label="Game modes" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {modes.map((m) => {
          const rule = GAME_MODE_RULES[m.id];
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                soundEngine.playLevelUp();
                onPlayMode(m.id);
              }}
              className={`p-4 rounded-2xl border text-left transition-colors flex flex-col justify-between gap-3 group cursor-pointer ${
                isGameboy
                  ? 'bg-[#8b956d] border-2 border-[#2b3820] hover:bg-[#7b855d] text-[#1e2816]'
                  : `bg-slate-900/80 border-slate-800 ${m.hoverBorder} hover:bg-slate-900`
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className={`text-[11px] font-mono font-bold uppercase tracking-wider ${isGameboy ? 'text-[#2b3820]' : m.accentText}`}>
                    {rule.shortTag}
                  </span>
                  <span className={`text-[11px] font-mono ${isGameboy ? 'text-[#2b3820]' : 'text-slate-500'}`}>
                    {rule.rankedEligible ? 'Ranked' : 'Practice'}
                  </span>
                </div>
                <h2 className={`text-base font-bold ${isGameboy ? 'text-[#1e2816]' : 'text-slate-100 group-hover:text-white'}`}>
                  {rule.label}
                </h2>
                <p className={`text-xs mt-1 leading-relaxed ${isGameboy ? 'text-[#2b3820]' : 'text-slate-400'}`}>
                  {rule.objective}
                </p>
              </div>

              <div className={`pt-2.5 border-t flex items-center justify-between text-xs font-semibold ${
                isGameboy ? 'border-[#2b3820]/30 text-[#1e2816]' : 'border-slate-800/80 text-slate-300 group-hover:text-cyan-300'
              }`}>
                <span>Play {rule.label}</span>
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </div>
            </button>
          );
        })}
      </section>

      {/* Single Clean Quick Links Strip */}
      <nav
        aria-label="Quick links"
        className="flex flex-wrap items-center justify-center gap-2 pt-1"
      >
        <button
          type="button"
          onClick={() => {
            soundEngine.playButtonClick();
            onOpenLeaderboard();
          }}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
            isGameboy
              ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816] hover:bg-[#7b855d]'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200'
          }`}
        >
          <Trophy className="w-3.5 h-3.5 text-amber-400" />
          <span>Leaderboard</span>
        </button>

        {onOpenProgression && (
          <button
            type="button"
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenProgression('lucky_draw');
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
              isGameboy
                ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816] hover:bg-[#7b855d]'
                : totalRewardsReady > 0
                ? 'bg-slate-900 hover:bg-slate-800 border-amber-500/40 text-amber-200'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200'
            }`}
          >
            <Gift className="w-3.5 h-3.5 text-amber-400" />
            <span>
              Rewards Hub{totalRewardsReady > 0 ? ` (${totalRewardsReady})` : ''}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            soundEngine.playButtonClick();
            onOpenDailyChallenge();
          }}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
            isGameboy
              ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816] hover:bg-[#7b855d]'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200'
          }`}
        >
          <Calendar className="w-3.5 h-3.5 text-cyan-400" />
          <span>{dailyChallenge.completed ? 'Daily Goal Done' : 'Daily Challenge'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            soundEngine.playButtonClick();
            onOpenProfile();
          }}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
            isGameboy
              ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816] hover:bg-[#7b855d]'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200'
          }`}
        >
          <User className="w-3.5 h-3.5 text-slate-400" />
          <span>Profile</span>
        </button>

        <button
          type="button"
          onClick={() => {
            soundEngine.playButtonClick();
            onOpenHowToPlay();
          }}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
            isGameboy
              ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816] hover:bg-[#7b855d]'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200'
          }`}
        >
          <HelpCircle className="w-3.5 h-3.5 text-slate-400" />
          <span>How to Play</span>
        </button>

        {onOpenFeedback && (
          <button
            type="button"
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenFeedback();
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
              isGameboy
                ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816] hover:bg-[#7b855d]'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 text-cyan-400" />
            <span>Feedback</span>
          </button>
        )}

        {onOpenTerms && (
          <button
            type="button"
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenTerms();
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
              isGameboy
                ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816] hover:bg-[#7b855d]'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Terms</span>
          </button>
        )}
      </nav>
    </main>
  );
};
