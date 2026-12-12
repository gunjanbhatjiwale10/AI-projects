/**
 * Blocato® Arcade - Clean Single-Row Header & Accessible Slide-Over Menu Drawer
 *
 * Keeps mobile and desktop navigation uncluttered on one safe-area-padded row
 * (<= 15% viewport height) with >= 44px touch targets, high contrast across all
 * 8 themes (including Game Boy LCD & High-Contrast mode), and keyboard focus trapping.
 */

import React, { useState } from 'react';
import { GameMode, GameStatus, ThemeId, UserProfile } from '../types/tetris';
import { AuthUser } from '../types/auth';
import {
  Volume2,
  VolumeX,
  Music,
  Trophy,
  Settings,
  HelpCircle,
  Pause,
  Play,
  RotateCcw,
  Smartphone,
  Share2,
  LogIn,
  LogOut,
  Calendar,
  MessageSquare,
  ShieldCheck,
  Menu,
  X,
  Gift,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { soundEngine } from '../utils/soundEngine';
import { getProviderDisplayLabel } from '../utils/auth';
import { PixelAvatar } from './PixelAvatar';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { RELEASE_FEATURES } from '../config/releaseFeatures';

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
  authEnabled?: boolean;
  onOpenAuth: () => void;
  onSignOut: () => void;
  onOpenShare: () => void;
  onGoHome?: () => void;
  onOpenDailyChallenge?: () => void;
  isDailyChallengeCompleted?: boolean;
  onOpenFeedback?: () => void;
  onOpenRewards?: () => void;
  isAdmin?: boolean;
  onOpenAdmin?: () => void;
  isFullscreen?: boolean;
  canToggleFullscreen?: boolean;
  onToggleFullscreen?: () => void;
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
  authEnabled = RELEASE_FEATURES.externalLoginEnabled,
  onOpenAuth,
  onSignOut,
  onOpenShare,
  onGoHome,
  onOpenDailyChallenge,
  isDailyChallengeCompleted,
  onOpenFeedback,
  onOpenRewards,
  isAdmin = false,
  onOpenAdmin,
  isFullscreen = false,
  canToggleFullscreen = false,
  onToggleFullscreen,
  theme,
}) => {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const drawerRef = useAccessibleDialog(isDrawerOpen, () => setIsDrawerOpen(false));

  const isPlaying = gameStatus === 'playing';
  const isPaused = gameStatus === 'paused';
  const isGameboy = theme === 'gameboy';

  const modes: { id: GameMode; label: string }[] = [
    { id: 'marathon', label: 'Marathon' },
    { id: 'sprint', label: 'Sprint 40L' },
    { id: 'ultra', label: 'Ultra 2M' },
    { id: 'zen', label: 'Zen' },
  ];

  const iconBtnClass = isGameboy
    ? 'bg-[#9ba87b] hover:bg-[#7f8c60] text-[#1e2816] border-2 border-[#1e2816]'
    : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600';

  const activeIconBtnClass = isGameboy
    ? 'bg-[#1e2816] hover:bg-[#2b3820] text-[#e4edd0] border-2 border-[#1e2816]'
    : 'bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-400/60';

  const drawerItemClass = isGameboy
    ? 'w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border-2 border-[#1e2816] bg-[#9ba87b] hover:bg-[#7f8c60] text-[#1e2816] text-sm font-semibold flex items-center justify-between gap-3 transition-colors text-left cursor-pointer'
    : 'w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-100 text-sm font-semibold flex items-center justify-between gap-3 transition-colors text-left cursor-pointer';

  const closeAndRun = (fn?: () => void) => {
    soundEngine.playButtonClick();
    setIsDrawerOpen(false);
    fn?.();
  };

  return (
    <>
      <header
        className={`w-full sticky top-0 z-30 border-b safe-pt safe-px transition-colors ${
          isGameboy
            ? 'bg-[#9ba87b] border-[#1e2816] text-[#1e2816]'
            : 'bg-slate-950/95 border-slate-700/80 text-slate-100 backdrop-blur-md'
        }`}
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-4 h-14 flex items-center justify-between gap-2">
          {/* Left: Brand Home Trigger */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onGoHome?.();
              }}
              aria-label="Blocato Arcade Home"
              className="min-h-[44px] flex items-center gap-1.5 sm:gap-2 hover:opacity-90 transition-opacity text-left cursor-pointer shrink-0"
            >
              <span
                className={`text-sm sm:text-base font-extrabold tracking-wider font-arcade flex items-center ${
                  isGameboy ? 'text-[#1e2816]' : 'text-cyan-300'
                }`}
              >
                BLOCATO
                <span
                  className={`text-[10px] font-sans font-bold ml-0.5 ${
                    isGameboy ? 'text-[#1e2816]' : 'text-amber-300'
                  }`}
                >
                  ®
                </span>
              </span>
              <span
                className={`hidden xs:inline-block text-[10px] px-1.5 py-0.5 rounded font-mono font-bold tracking-tight uppercase ${
                  isGameboy
                    ? 'bg-[#1e2816] text-[#e4edd0]'
                    : 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/50'
                }`}
              >
                ARCADE
              </span>
            </button>

            {(isPlaying || isPaused) && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playButtonClick();
                    onTogglePause();
                  }}
                  aria-label={isPaused ? 'Resume Game' : 'Pause Game'}
                  className={`min-h-[44px] min-w-[44px] px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                    isPaused ? activeIconBtnClass : iconBtnClass
                  }`}
                >
                  {isPaused ? (
                    <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                  ) : (
                    <Pause className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span className="hidden md:inline">{isPaused ? 'Resume' : 'Pause'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playButtonClick();
                    onRestart();
                  }}
                  aria-label="Restart Game"
                  className={`min-h-[44px] min-w-[44px] px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer ${iconBtnClass}`}
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden md:inline">Restart</span>
                </button>
              </div>
            )}
          </div>

          {/* Right: Clean Primary Controls + Menu Drawer Trigger */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Sound Toggle (always visible, high-contrast 44x44px) */}
            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onToggleSound();
              }}
              aria-label={soundEnabled ? 'Mute Sound Effects' : 'Enable Sound Effects'}
              aria-pressed={soundEnabled}
              title={soundEnabled ? 'Mute Sound FX' : 'Enable Sound FX'}
              className={`min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                soundEnabled ? iconBtnClass : iconBtnClass
              }`}
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4" aria-hidden="true" />
              ) : (
                <VolumeX className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            {/* Desktop-only Quick Links (kept single-row, never wrapping) */}
            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onToggleMusic();
              }}
              aria-label={musicEnabled ? 'Stop Music' : 'Play Music'}
              aria-pressed={musicEnabled}
              title={musicEnabled ? 'Stop Music' : 'Play Music'}
              className={`hidden md:flex min-w-[44px] min-h-[44px] rounded-xl items-center justify-center transition-colors cursor-pointer ${
                musicEnabled ? activeIconBtnClass : iconBtnClass
              }`}
            >
              <Music className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenLeaderboard();
              }}
              aria-label="Leaderboard"
              className={`hidden lg:flex min-h-[44px] px-3 rounded-xl text-xs font-semibold items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                isGameboy
                  ? 'bg-[#1e2816] text-[#e4edd0] hover:bg-[#2b3820] border-2 border-[#1e2816]'
                  : 'bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-400/50'
              }`}
            >
              <Trophy className="w-4 h-4" aria-hidden="true" />
              <span>Leaderboard</span>
            </button>

            {onOpenFeedback && (
              <button
                type="button"
                onClick={() => {
                  soundEngine.playButtonClick();
                  onOpenFeedback();
                }}
                aria-label="Send Feedback"
                className={`hidden xl:flex min-h-[44px] px-3 rounded-xl text-xs font-semibold items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${iconBtnClass}`}
              >
                <MessageSquare className="w-4 h-4" aria-hidden="true" />
                <span>Feedback</span>
              </button>
            )}

            {isAdmin && onOpenAdmin && (
              <button
                type="button"
                onClick={() => {
                  soundEngine.playButtonClick();
                  onOpenAdmin();
                }}
                aria-label="Open Admin Operations Console"
                className={`hidden sm:flex min-h-[44px] px-3 rounded-xl text-xs font-bold items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                  isGameboy
                    ? 'bg-[#1e2816] text-[#e4edd0] border-2 border-[#1e2816]'
                    : 'bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-400/60'
                }`}
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>Admin</span>
              </button>
            )}

            {canToggleFullscreen && onToggleFullscreen && (
              <button
                type="button"
                onClick={() => {
                  soundEngine.playButtonClick();
                  onToggleFullscreen();
                }}
                aria-label={isFullscreen ? 'Exit Full Screen' : 'Enter Full Screen'}
                aria-pressed={isFullscreen}
                title={isFullscreen ? 'Exit Full Screen' : 'Enter Full Screen'}
                className={`hidden sm:flex min-w-[44px] min-h-[44px] rounded-xl items-center justify-center transition-colors cursor-pointer ${iconBtnClass}`}
              >
                {isFullscreen ? (
                  <Minimize2 className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenSettings();
              }}
              aria-label="Game Settings and Accessibility"
              title="Settings & Accessibility"
              className={`hidden sm:flex min-w-[44px] min-h-[44px] rounded-xl items-center justify-center transition-colors cursor-pointer ${iconBtnClass}`}
            >
              <Settings className="w-4 h-4" aria-hidden="true" />
            </button>

            {/* Profile or Sign In */}
            {currentUser ? (
              <button
                type="button"
                onClick={() => {
                  soundEngine.playButtonClick();
                  onOpenProfile();
                }}
                aria-label={`Open profile for ${currentUser.displayName}`}
                className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${iconBtnClass}`}
              >
                <PixelAvatar
                  avatar={currentUser.avatar || userProfile.avatar}
                  size="xs"
                  bordered={false}
                />
                <span className="hidden sm:inline font-mono truncate max-w-[90px]">
                  {currentUser.displayName}
                </span>
              </button>
            ) : !authEnabled ? (
              <button
                type="button"
                onClick={() => {
                  soundEngine.playButtonClick();
                  onOpenProfile();
                }}
                aria-label={`Open player profile for ${userProfile.name}`}
                className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${iconBtnClass}`}
              >
                <PixelAvatar
                  avatar={userProfile.avatar}
                  size="xs"
                  bordered={false}
                />
                <span className="hidden sm:inline font-mono truncate max-w-[90px]">
                  {userProfile.name}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  soundEngine.playButtonClick();
                  onOpenAuth();
                }}
                aria-label="Sign In or Create Account"
                className={`min-h-[44px] px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isGameboy
                    ? 'bg-[#1e2816] text-[#e4edd0] hover:bg-[#2b3820] border-2 border-[#1e2816]'
                    : 'bg-cyan-400 hover:bg-cyan-300 text-slate-950 border border-cyan-300'
                }`}
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                <span>Sign In</span>
              </button>
            )}

            {/* Menu Drawer Trigger (Clean access to all secondary actions on every device) */}
            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                setIsDrawerOpen(true);
              }}
              aria-label="Open Navigation Menu"
              aria-expanded={isDrawerOpen}
              aria-controls="blocato-nav-drawer"
              className={`min-h-[44px] min-w-[44px] px-2.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${iconBtnClass}`}
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
              <span className="hidden sm:inline">Menu</span>
            </button>
          </div>
        </div>
      </header>

      {/* Accessible Slide-Over Navigation Drawer */}
      {isDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs animate-fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsDrawerOpen(false);
          }}
        >
          <nav
            id="blocato-nav-drawer"
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Mobile menu"
            tabIndex={-1}
            className={`w-full max-w-xs h-[100dvh] flex flex-col border-l shadow-2xl safe-pt safe-pb safe-pr ${
              isGameboy
                ? 'bg-[#8b956d] border-[#1e2816] text-[#1e2816]'
                : 'bg-slate-950 border-slate-700 text-slate-100'
            }`}
          >
            {/* Drawer Header */}
            <div
              className={`flex items-center justify-between px-4 py-3 border-b ${
                isGameboy ? 'border-[#1e2816]' : 'border-slate-800'
              }`}
            >
              <div>
                <h2 className="text-sm font-arcade font-bold tracking-wide">MENU</h2>
                {authEnabled && currentUser ? (
                  <p
                    className={`text-[11px] font-mono mt-0.5 ${
                      isGameboy ? 'text-[#2b3820]' : 'text-slate-300'
                    }`}
                  >
                    {currentUser.displayName} · {getProviderDisplayLabel(currentUser.provider)}
                  </p>
                ) : !authEnabled ? (
                  <p
                    className={`text-[11px] font-mono mt-0.5 ${
                      isGameboy ? 'text-[#2b3820]' : 'text-slate-300'
                    }`}
                  >
                    {userProfile.name} · Free to Play
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setIsDrawerOpen(false)}
                aria-label="Close Menu"
                className={`min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center cursor-pointer ${iconBtnClass}`}
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Quick Mode Switcher */}
              <div>
                <p
                  className={`text-[11px] font-mono uppercase tracking-wider font-bold mb-2 ${
                    isGameboy ? 'text-[#1e2816]' : 'text-slate-300'
                  }`}
                >
                  Game Modes
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {modes.map((m) => {
                    const active = currentMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => closeAndRun(() => onSelectMode(m.id))}
                        aria-current={active ? 'true' : undefined}
                        className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                          active
                            ? isGameboy
                              ? 'bg-[#1e2816] text-[#e4edd0] border-2 border-[#1e2816]'
                              : 'bg-cyan-400 text-slate-950 border border-cyan-300'
                            : iconBtnClass
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Navigation & Utilities */}
              <div className="space-y-2">
                <p
                  className={`text-[11px] font-mono uppercase tracking-wider font-bold ${
                    isGameboy ? 'text-[#1e2816]' : 'text-slate-300'
                  }`}
                >
                  Navigation & Settings
                </p>

                {onOpenRewards && (
                  <button
                    type="button"
                    onClick={() => closeAndRun(onOpenRewards)}
                    className={drawerItemClass}
                  >
                    <span className="flex items-center gap-2.5">
                      <Gift className="w-4 h-4 shrink-0" aria-hidden="true" />
                      Rewards Hub
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => closeAndRun(onOpenLeaderboard)}
                  className={drawerItemClass}
                >
                  <span className="flex items-center gap-2.5">
                    <Trophy className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Global Leaderboard
                  </span>
                </button>

                {onOpenDailyChallenge && (
                  <button
                    type="button"
                    onClick={() => closeAndRun(onOpenDailyChallenge)}
                    className={drawerItemClass}
                  >
                    <span className="flex items-center gap-2.5">
                      <Calendar className="w-4 h-4 shrink-0" aria-hidden="true" />
                      {isDailyChallengeCompleted ? 'Daily Goal (Completed)' : 'Daily Challenge'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => closeAndRun(onOpenSettings)}
                  className={drawerItemClass}
                >
                  <span className="flex items-center gap-2.5">
                    <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Settings & Accessibility
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => closeAndRun(onToggleMusic)}
                  aria-pressed={musicEnabled}
                  className={drawerItemClass}
                >
                  <span className="flex items-center gap-2.5">
                    <Music className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Background Music
                  </span>
                  <span className="text-xs font-mono font-bold uppercase">
                    {musicEnabled ? 'On' : 'Off'}
                  </span>
                </button>

                {canToggleFullscreen && onToggleFullscreen && (
                  <button
                    type="button"
                    onClick={() => closeAndRun(onToggleFullscreen)}
                    className={drawerItemClass}
                  >
                    <span className="flex items-center gap-2.5">
                      {isFullscreen ? (
                        <Minimize2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <Maximize2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      )}
                      {isFullscreen ? 'Exit Full Screen' : 'Enter Full Screen'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => closeAndRun(onOpenProfile)}
                  className={drawerItemClass}
                >
                  <span className="flex items-center gap-2.5">
                    <PixelAvatar
                      avatar={currentUser?.avatar || userProfile.avatar}
                      size="xs"
                      bordered={false}
                    />
                    Player Profile & Avatar
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => closeAndRun(onOpenShare)}
                  className={drawerItemClass}
                >
                  <span className="flex items-center gap-2.5">
                    <Share2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Share Score Card
                  </span>
                </button>

                {onOpenFeedback && (
                  <button
                    type="button"
                    onClick={() => closeAndRun(onOpenFeedback)}
                    className={drawerItemClass}
                  >
                    <span className="flex items-center gap-2.5">
                      <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                      Send Feedback
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => closeAndRun(onOpenHelp)}
                  className={drawerItemClass}
                >
                  <span className="flex items-center gap-2.5">
                    <HelpCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    How to Play & Controls
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => closeAndRun(onOpenInstall)}
                  className={drawerItemClass}
                >
                  <span className="flex items-center gap-2.5">
                    <Smartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Install App
                  </span>
                </button>

                {isAdmin && onOpenAdmin && (
                  <button
                    type="button"
                    onClick={() => closeAndRun(onOpenAdmin)}
                    className={drawerItemClass}
                  >
                    <span className="flex items-center gap-2.5">
                      <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                      Admin Console
                    </span>
                  </button>
                )}

                {authEnabled && currentUser && (
                  <button
                    type="button"
                    onClick={() => closeAndRun(onSignOut)}
                    className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border text-sm font-semibold flex items-center gap-2.5 transition-colors cursor-pointer ${
                      isGameboy
                        ? 'border-[#1e2816] bg-[#1e2816] text-[#e4edd0]'
                        : 'border-rose-500/50 bg-rose-950/50 hover:bg-rose-900/60 text-rose-200'
                    }`}
                  >
                    <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Sign Out
                  </button>
                )}
              </div>
            </div>
          </nav>
        </div>
      )}
    </>
  );
};
