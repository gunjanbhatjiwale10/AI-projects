/**
 * Blocato® Arcade — Clean, Above-the-Fold High-Contrast Home Screen
 *
 * Fits Title, Play Now CTA, all 4 Game Modes (2x2 on phones, 4-across on desktop),
 * and Quick Links comfortably in one viewport without scrolling, with >= 44px touch
 * targets and verified contrast across all 8 visual themes + High-Contrast mode.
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
import { RELEASE_FEATURES } from '../config/releaseFeatures';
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
  authEnabled?: boolean;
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
  authEnabled = RELEASE_FEATURES.externalLoginEnabled,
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
  const isGuestLimitReached =
    authEnabled &&
    RELEASE_FEATURES.enforceGuestGameLimit &&
    !currentUser &&
    guestGamesPlayed >= 2;

  const modes: {
    id: GameMode;
    accentText: string;
    hoverBorder: string;
  }[] = [
    { id: 'marathon', accentText: 'text-cyan-300', hoverBorder: 'hover:border-cyan-400' },
    { id: 'sprint', accentText: 'text-amber-300', hoverBorder: 'hover:border-amber-400' },
    { id: 'ultra', accentText: 'text-pink-300', hoverBorder: 'hover:border-pink-400' },
    { id: 'zen', accentText: 'text-emerald-300', hoverBorder: 'hover:border-emerald-400' },
  ];

  const totalRewardsReady =
    claimableProgressionCount +
    (liveOpsSummary?.canSpinLuckyDraw ? 1 : 0) +
    (liveOpsSummary?.claimableStreakCount ?? 0) +
    (liveOpsSummary?.claimableTrailCount ?? 0) +
    (liveOpsSummary?.claimableEventsCount ?? 0) +
    (liveOpsSummary?.claimableTournamentCount ?? 0);

  const quickLinkBase = `min-h-[44px] px-3 sm:px-3.5 py-2 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
    isGameboy
      ? 'bg-[#9ba87b] border-2 border-[#1e2816] text-[#1e2816] hover:bg-[#7f8c60]'
      : 'bg-slate-900 hover:bg-slate-800 border-slate-600 text-slate-100'
  }`;

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="relative z-10 w-full max-w-4xl mx-auto px-3 sm:px-4 py-3 sm:py-6 flex-1 flex flex-col justify-center gap-4 sm:gap-6 animate-fade-in"
    >
      {/* Competitive Admin Celebration Push Banner (only when an active unseen push exists) */}
      {activeCelebration && onDismissCelebration && (
        <CelebrationBanner
          celebration={activeCelebration}
          soundEnabled={soundEnabled}
          onPlayMode={(mode) => onPlayMode(mode)}
          onDismiss={onDismissCelebration}
        />
      )}

      {/* Clean Focused Hero (compact vertical rhythm so all controls fit above the fold) */}
      <section className="text-center flex flex-col items-center gap-2.5 sm:gap-3.5">
        <h1
          className={`text-3xl sm:text-5xl font-extrabold font-arcade tracking-wider flex items-center justify-center ${
            isGameboy ? 'text-[#1e2816]' : 'text-white'
          }`}
        >
          BLOCATO
          <span
            className={`text-lg sm:text-2xl ml-1 font-sans ${
              isGameboy ? 'text-[#1e2816]' : 'text-amber-300'
            }`}
          >
            ®
          </span>
        </h1>

        {/* Single-Line Player Context */}
        <div
          className={`text-xs sm:text-sm font-mono flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 ${
            isGameboy ? 'text-[#1e2816] font-semibold' : 'text-slate-200'
          }`}
        >
          {currentUser ? (
            <>
              <span className="font-bold">
                {currentUser.displayName || userProfile.name}
              </span>
              {walletBalance !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`inline-flex items-center gap-1 font-bold tabular-nums ${
                      isGameboy ? 'text-[#1e2816]' : 'text-amber-300'
                    }`}
                  >
                    <Coins className="w-3.5 h-3.5" aria-hidden="true" />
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
              className={`min-h-[44px] px-2 underline underline-offset-4 cursor-pointer font-semibold ${
                isGameboy ? 'text-[#1e2816]' : 'text-rose-300 hover:text-rose-200'
              }`}
            >
              2/2 guest games played · Sign in to keep playing
            </button>
          ) : !authEnabled ? (
            <>
              <span className="font-bold">{userProfile.name}</span>
              <span aria-hidden="true">·</span>
              <span>Free to Play</span>
              {topScore > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">Best {topScore.toLocaleString()}</span>
                </>
              )}
            </>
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

        {/* Dominant Primary CTA */}
        <div className="pt-1">
          {isGuestLimitReached ? (
            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenAuth?.();
              }}
              className={`min-h-[50px] py-3 px-8 rounded-2xl font-arcade text-xs sm:text-sm font-bold inline-flex items-center gap-2.5 transition-transform active:scale-95 cursor-pointer border-2 ${
                isGameboy
                  ? 'bg-[#1e2816] text-[#e4edd0] border-[#1e2816]'
                  : 'bg-amber-400 hover:bg-amber-300 text-slate-950 border-amber-200 shadow-lg shadow-amber-500/20'
              }`}
            >
              <Lock className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
              <span>SIGN IN TO PLAY</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                soundEngine.playLevelUp();
                onPlayMode('marathon');
              }}
              className={`min-h-[50px] py-3 px-9 rounded-2xl font-arcade text-xs sm:text-sm font-bold inline-flex items-center gap-2.5 transition-transform active:scale-95 cursor-pointer border-2 ${
                isGameboy
                  ? 'bg-[#1e2816] text-[#e4edd0] hover:bg-[#2b3820] border-[#1e2816]'
                  : 'bg-cyan-400 hover:bg-cyan-300 text-slate-950 border-cyan-200 shadow-lg shadow-cyan-500/25'
              }`}
            >
              <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-current" aria-hidden="true" />
              <span>PLAY NOW</span>
            </button>
          )}
        </div>
      </section>

      {/* 4 Compact High-Contrast Game Mode Cards (2x2 on phones -> 4-across on desktop) */}
      <section aria-label="Game modes" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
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
              className={`min-h-[108px] sm:min-h-[132px] p-3 sm:p-4 rounded-2xl border text-left transition-colors flex flex-col justify-between gap-2 group cursor-pointer ${
                isGameboy
                  ? 'bg-[#9ba87b] border-2 border-[#1e2816] hover:bg-[#7f8c60] text-[#1e2816]'
                  : `bg-slate-900/95 border-slate-600/80 ${m.hoverBorder} hover:bg-slate-800/95`
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-1 mb-0.5">
                  <span
                    className={`text-[10px] sm:text-[11px] font-mono font-bold uppercase tracking-wider ${
                      isGameboy ? 'text-[#1e2816]' : m.accentText
                    }`}
                  >
                    {rule.shortTag}
                  </span>
                  <span
                    className={`text-[10px] font-mono font-semibold ${
                      isGameboy ? 'text-[#1e2816]' : 'text-slate-300'
                    }`}
                  >
                    {rule.rankedEligible ? 'Ranked' : 'Practice'}
                  </span>
                </div>
                <h2
                  className={`text-sm sm:text-base font-bold leading-snug ${
                    isGameboy ? 'text-[#1e2816]' : 'text-white'
                  }`}
                >
                  {rule.label}
                </h2>
                <p
                  className={`text-[11px] sm:text-xs mt-0.5 leading-snug line-clamp-2 ${
                    isGameboy ? 'text-[#1e2816]' : 'text-slate-300'
                  }`}
                >
                  {rule.objective}
                </p>
              </div>

              <div
                className={`pt-2 border-t flex items-center justify-between text-[11px] sm:text-xs font-bold ${
                  isGameboy
                    ? 'border-[#1e2816]/40 text-[#1e2816]'
                    : 'border-slate-700 text-slate-100 group-hover:text-cyan-300'
                }`}
              >
                <span>Play</span>
                <ArrowRight
                  className="w-3.5 h-3.5 sm:w-4 sm:h-4 transition-transform group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
              </div>
            </button>
          );
        })}
      </section>

      {/* High-Contrast Quick Links Strip (44px+ hitboxes, visible without scrolling) */}
      <nav aria-label="Quick links" className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => {
            soundEngine.playButtonClick();
            onOpenLeaderboard();
          }}
          className={quickLinkBase}
        >
          <Trophy
            className={`w-4 h-4 ${isGameboy ? 'text-[#1e2816]' : 'text-amber-300'}`}
            aria-hidden="true"
          />
          <span>Leaderboard</span>
        </button>

        {onOpenProgression && (
          <button
            id="home-rewards-trigger"
            type="button"
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenProgression('lucky_draw');
            }}
            className={
              !isGameboy && totalRewardsReady > 0
                ? 'min-h-[44px] px-3 sm:px-3.5 py-2 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/70 text-amber-200'
                : quickLinkBase
            }
          >
            <Gift
              className={`w-4 h-4 ${isGameboy ? 'text-[#1e2816]' : 'text-amber-300'}`}
              aria-hidden="true"
            />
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
          className={quickLinkBase}
        >
          <Calendar
            className={`w-4 h-4 ${isGameboy ? 'text-[#1e2816]' : 'text-cyan-300'}`}
            aria-hidden="true"
          />
          <span>{dailyChallenge.completed ? 'Daily Goal Done' : 'Daily Challenge'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            soundEngine.playButtonClick();
            onOpenProfile();
          }}
          className={quickLinkBase}
        >
          <User className="w-4 h-4" aria-hidden="true" />
          <span>Profile</span>
        </button>

        <button
          type="button"
          onClick={() => {
            soundEngine.playButtonClick();
            onOpenHowToPlay();
          }}
          className={quickLinkBase}
        >
          <HelpCircle className="w-4 h-4" aria-hidden="true" />
          <span>How to Play</span>
        </button>

        {onOpenFeedback && (
          <button
            type="button"
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenFeedback();
            }}
            className={quickLinkBase}
          >
            <MessageSquare
              className={`w-4 h-4 ${isGameboy ? 'text-[#1e2816]' : 'text-cyan-300'}`}
              aria-hidden="true"
            />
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
            className={quickLinkBase}
          >
            <FileText className="w-4 h-4" aria-hidden="true" />
            <span>Terms</span>
          </button>
        )}
      </nav>
    </main>
  );
};
