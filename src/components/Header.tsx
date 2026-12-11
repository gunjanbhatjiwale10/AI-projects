/**
 * Tetris Arcade - Header Navigation Component
 */

import React from 'react';
import { GameMode, GameStatus, ThemeId, UserProfile } from '../types/tetris';
import { AuthUser } from '../types/auth';
import { Volume2, VolumeX, Music, Trophy, Settings, HelpCircle, Pause, Play, RotateCcw, Smartphone, Share2, LogIn, LogOut, Calendar, MessageSquare, ShieldCheck } from 'lucide-react';
import { soundEngine } from '../utils/soundEngine';
import { getProviderDisplayLabel } from '../utils/auth';
import { PixelAvatar } from './PixelAvatar';

interface HeaderProps {
  currentMode: GameMode;
  onSelectMode: (mode: GameMode) => void;
  gameStatus: GameStatus;
  onTogglePause: () => void;
  onRestart: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  musicEnabled: boolean;
  onToggleMusic: () => void;
  onOpenLeaderboard: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  onOpenInstall: () => void;
  userProfile: UserProfile;
  onOpenProfile: () => void;
  currentUser: AuthUser | null;
  onOpenAuth: () => void;
  onSignOut: () => void;
  onOpenShare: () => void;
  onGoHome?: () => void;
  onOpenDailyChallenge?: () => void;
  isDailyChallengeCompleted?: boolean;
  onOpenFeedback?: () => void;
  isAdmin?: boolean;
  onOpenAdmin?: () => void;
  theme: ThemeId;
}

export const Header: React.FC<HeaderProps> = ({
  currentMode,
  onSelectMode,
  gameStatus,
  onTogglePause,
  onRestart,
  soundEnabled,
  onToggleSound,
  musicEnabled,
  onToggleMusic,
  onOpenLeaderboard,
  onOpenSettings,
  onOpenHelp,
  onOpenInstall,
  userProfile,
  onOpenProfile,
  currentUser,
  onOpenAuth,
  onSignOut,
  onOpenShare,
  onGoHome,
  onOpenDailyChallenge,
  isDailyChallengeCompleted,
  onOpenFeedback,
  isAdmin = false,
  onOpenAdmin,
  theme,
}) => {
  const isPlaying = gameStatus === 'playing';
  const isPaused = gameStatus === 'paused';

  const modes: { id: GameMode; label: string }[] = [
    { id: 'marathon', label: 'Marathon' },
    { id: 'sprint', label: 'Sprint 40L' },
    { id: 'ultra', label: 'Ultra 2M' },
    { id: 'zen', label: 'Zen' },
  ];

  const isGameboy = theme === 'gameboy';

  return (
    <header className={`w-full border-b transition-colors ${
      isGameboy 
        ? 'bg-[#9ba87b] border-[#2b3820]/30 text-[#1e2816]' 
        : 'bg-slate-900/90 border-slate-800 text-slate-100 backdrop-blur-md'
    }`}>
      <div className="max-w-7xl mx-auto px-4 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-3">
        {/* Brand Zone / Home Trigger */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              soundEngine.playButtonClick();
              onGoHome?.();
            }}
            title="Go to Home Screen & Mode Select"
            className="flex items-center gap-2 hover:opacity-85 transition-opacity text-left focus:outline-none"
          >
            <span className={`text-base sm:text-lg font-extrabold tracking-wider font-arcade flex items-center ${
              isGameboy ? 'text-[#1e2816]' : 'text-cyan-400'
            }`}>
              BLOCATO<span className="text-[11px] font-sans font-bold text-amber-400 ml-0.5">®</span>
            </span>
            <span className={`text-xs px-1.5 py-0.5 rounded font-mono font-bold tracking-tight uppercase ${
              isGameboy 
                ? 'bg-[#2b3820] text-[#9ba87b]' 
                : 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
            }`}>
              ARCADE
            </span>
          </button>

          {/* Quick In-Game Controls (Pause & Restart) */}
          {(isPlaying || isPaused) && (
            <div className="flex items-center gap-1.5 ml-2">
              <button
                onClick={() => {
                  soundEngine.playButtonClick();
                  onTogglePause();
                }}
                title={isPaused ? 'Resume Game (P)' : 'Pause Game (P)'}
                className={`p-1.5 rounded text-xs font-medium flex items-center gap-1 transition-all ${
                  isGameboy
                    ? 'bg-[#8b956d] hover:bg-[#7b855d] text-[#1e2816]'
                    : isPaused
                    ? 'bg-amber-500 text-slate-950 font-semibold animate-pulse'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                }`}
              >
                {isPaused ? <Play className="w-3.5 h-3.5 fill-current" /> : <Pause className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{isPaused ? 'Resume' : 'Pause'}</span>
              </button>

              <button
                onClick={() => {
                  soundEngine.playButtonClick();
                  onRestart();
                }}
                title="Restart Game (R)"
                className={`p-1.5 rounded text-xs font-medium flex items-center gap-1 transition-all ${
                  isGameboy
                    ? 'bg-[#8b956d] hover:bg-[#7b855d] text-[#1e2816]'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Restart</span>
              </button>
            </div>
          )}
        </div>

        {/* Game Mode Segmented Selector */}
        <div className={`flex items-center p-1 rounded-lg text-xs font-medium ${
          isGameboy ? 'bg-[#8b956d]' : 'bg-slate-950/70 border border-slate-800'
        }`}>
          {modes.map((mode) => {
            const active = currentMode === mode.id;
            return (
              <button
                key={mode.id}
                onClick={() => {
                  soundEngine.playButtonClick();
                  onSelectMode(mode.id);
                }}
                className={`px-2.5 py-1 sm:px-3 sm:py-1.5 rounded transition-all whitespace-nowrap ${
                  active
                    ? isGameboy
                      ? 'bg-[#2b3820] text-[#9ba87b] font-bold shadow-sm'
                      : 'bg-cyan-500 text-slate-950 font-bold shadow-sm shadow-cyan-500/30'
                    : isGameboy
                    ? 'text-[#2b3820] hover:text-[#1e2816]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {mode.label}
              </button>
            );
          })}
        </div>

        {/* Functional Utilities: Audio, High Scores, Settings, Help */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Sound FX Toggle */}
          <button
            onClick={() => {
              soundEngine.playButtonClick();
              onToggleSound();
            }}
            title={soundEnabled ? 'Mute Sound FX' : 'Enable Sound FX'}
            aria-label={soundEnabled ? 'Mute Sound FX' : 'Enable Sound FX'}
            className={`p-2 rounded-lg transition-colors ${
              isGameboy
                ? 'hover:bg-[#8b956d] text-[#1e2816]'
                : soundEnabled
                ? 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                : 'bg-slate-800/40 text-slate-500 hover:bg-slate-800'
            }`}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          {/* Music Toggle */}
          <button
            onClick={() => {
              soundEngine.playButtonClick();
              onToggleMusic();
            }}
            title={musicEnabled ? 'Stop Music' : 'Play Music'}
            aria-label={musicEnabled ? 'Stop Music' : 'Play Music'}
            className={`p-2 rounded-lg transition-colors ${
              isGameboy
                ? 'hover:bg-[#8b956d] text-[#1e2816]'
                : musicEnabled
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/30'
                : 'bg-slate-800/40 text-slate-500 hover:bg-slate-800'
            }`}
          >
            <Music className="w-4 h-4" />
          </button>

          {/* Interactive Share Score Button (Accessible on Every View) */}
          <button
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenShare();
            }}
            title="Share Score & Brag Card to Social Media"
            className={`px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
              isGameboy
                ? 'bg-[#8b956d] hover:bg-[#7b855d] text-[#1e2816] border border-[#2b3820]'
                : 'bg-gradient-to-r from-pink-500/20 to-purple-500/20 text-pink-300 border border-pink-500/40 hover:from-pink-500/30 hover:to-purple-500/30 hover:text-white shadow-sm shadow-pink-500/10'
            }`}
          >
            <Share2 className="w-3.5 h-3.5 text-pink-400" />
            <span className="hidden sm:inline">Share</span>
          </button>

          {/* User Profile & Auth Trigger */}
          {currentUser ? (
            <div className="flex items-center gap-1">
              <button
                onClick={() => {
                  soundEngine.playButtonClick();
                  onOpenProfile();
                }}
                title={`${currentUser.displayName} (${currentUser.provider.toUpperCase()}) - Edit Profile`}
                className={`px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  isGameboy
                    ? 'bg-[#8b956d] hover:bg-[#7b855d] text-[#1e2816] border border-[#2b3820]/40'
                    : 'bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-cyan-500/40'
                }`}
              >
                <PixelAvatar avatar={currentUser.avatar || userProfile.avatar} size="xs" bordered={false} />
                <span className="hidden sm:inline font-mono truncate max-w-[70px] md:max-w-[90px]">
                  {currentUser.displayName}
                </span>
                <span className="text-[9px] px-1 py-0.2 rounded bg-cyan-500/20 text-cyan-300 font-mono font-bold uppercase">
                  {getProviderDisplayLabel(currentUser.provider).toUpperCase()}
                </span>
              </button>

              <button
                onClick={() => {
                  soundEngine.playButtonClick();
                  onSignOut();
                }}
                title="Sign Out"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <button
                onClick={() => {
                  soundEngine.playButtonClick();
                  onOpenAuth();
                }}
                title="Sign In or Create Account with Google or Email"
                className={`px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm ${
                  isGameboy
                    ? 'bg-[#2b3820] text-[#9ba87b]'
                    : 'bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40'
                }`}
              >
                <LogIn className="w-3.5 h-3.5 text-cyan-400" />
                <span>Sign In</span>
              </button>

              <button
                onClick={() => {
                  soundEngine.playButtonClick();
                  onOpenProfile();
                }}
                title="Player Profile & Avatar"
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 transition-colors"
              >
                <PixelAvatar avatar={userProfile.avatar} size="xs" bordered={false} />
              </button>
            </div>
          )}

          {/* Daily Challenge Trigger */}
          {onOpenDailyChallenge && (
            <button
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenDailyChallenge();
              }}
              title="Today's 24-Hour Daily Challenge & Badges"
              className={`px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                isDailyChallengeCompleted
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25'
              }`}
            >
              <Calendar className="w-4 h-4 text-amber-400" />
              <span className="hidden sm:inline">Daily Goal</span>
            </button>
          )}

          {/* Quick Feedback Trigger */}
          {onOpenFeedback && (
            <button
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenFeedback();
              }}
              title="Send Feedback"
              aria-label="Send Feedback"
              className={`px-2 py-1.5 sm:px-2.5 sm:py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                isGameboy
                  ? 'hover:bg-[#8b956d] text-[#1e2816]'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <MessageSquare className="w-4 h-4 text-cyan-400" />
              <span className="hidden md:inline">Feedback</span>
            </button>
          )}

          {/* Admin Operations Trigger (Strictly visible only to server-verified admin operators) */}
          {isAdmin && onOpenAdmin && (
            <button
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenAdmin();
              }}
              title="Open Admin Operations Console"
              aria-label="Open Admin Operations Console"
              className="px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/40 transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-cyan-400" />
              <span>Admin</span>
            </button>
          )}

          {/* Leaderboard Trigger */}
          <button
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenLeaderboard();
            }}
            title="High Score Leaderboard"
            className={`px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              isGameboy
                ? 'bg-[#2b3820] text-[#9ba87b] hover:bg-[#1e2816]'
                : 'bg-amber-500/10 text-amber-400 border border-amber-500/30 hover:bg-amber-500/20'
            }`}
          >
            <Trophy className="w-4 h-4 text-amber-400" />
            <span className="hidden sm:inline">Leaderboard</span>
          </button>

          {/* Install / Mobile App Trigger */}
          <button
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenInstall();
            }}
            title="Install as Android / iOS App"
            aria-label="Install as Android / iOS App"
            className={`px-2 py-1.5 sm:px-2.5 sm:py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
              isGameboy
                ? 'hover:bg-[#8b956d] text-[#1e2816]'
                : 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 hover:bg-cyan-500/20'
            }`}
          >
            <Smartphone className="w-4 h-4 text-cyan-400" />
            <span className="hidden md:inline">Install App</span>
          </button>

          {/* Settings Trigger */}
          <button
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenSettings();
            }}
            title="Game Settings"
            aria-label="Game Settings"
            className={`p-2 rounded-lg transition-colors ${
              isGameboy ? 'hover:bg-[#8b956d] text-[#1e2816]' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Settings className="w-4 h-4" />
          </button>

          {/* Help / Guide Trigger */}
          <button
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenHelp();
            }}
            title="How to Play & Controls"
            aria-label="How to Play & Controls"
            className={`p-2 rounded-lg transition-colors ${
              isGameboy ? 'hover:bg-[#8b956d] text-[#1e2816]' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
