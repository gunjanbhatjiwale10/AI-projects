/**
 * Tetris Arcade - Header Navigation Component
 */

import React from 'react';
import { GameMode, GameStatus, ThemeId } from '../types/tetris';
import { Volume2, VolumeX, Music, Trophy, Settings, HelpCircle, Pause, Play, RotateCcw, Smartphone } from 'lucide-react';
import { soundEngine } from '../utils/soundEngine';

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
        {/* Brand Zone */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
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
          </div>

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

          {/* Leaderboard Trigger */}
          <button
            onClick={() => {
              soundEngine.playButtonClick();
              onOpenLeaderboard();
            }}
            title="High Score Leaderboard"
            className={`px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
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
