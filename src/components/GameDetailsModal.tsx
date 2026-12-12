/**
 * Blocato® Arcade - Game Details & Controls Menu Modal
 * Accessible via the in-game HUD "Details" button to keep the main gameplay
 * screen completely clean, distraction-free, and full-screen on mobile & tablet.
 */

import React from 'react';
import { GameMode, GameStats, UserProfile } from '../types/tetris';
import { ThemeConfig } from '../utils/themes';
import { soundEngine } from '../utils/soundEngine';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import {
  X,
  Trophy,
  SlidersHorizontal,
  Layers,
  Volume2,
  VolumeX,
  Music,
  Share2,
  RotateCcw,
  Play,
  Gamepad2,
  Hand,
} from 'lucide-react';

const formatTimeMs = (ms: number): string => {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
};

interface GameDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  stats: GameStats;
  highScore: number;
  gameMode: GameMode;
  onSelectMode: (mode: GameMode) => void;
  onRestart: () => void;
  onOpenLeaderboard: () => void;
  onOpenShare: () => void;
  onOpenHelp: () => void;
  onOpenSettings: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  musicEnabled: boolean;
  onToggleMusic: () => void;
  showTouchButtons: boolean;
  onToggleTouchButtons: () => void;
  gestureControls: boolean;
  onToggleGestureControls: () => void;
  themeConfig: ThemeConfig;
  userProfile: UserProfile;
}

export const GameDetailsModal: React.FC<GameDetailsModalProps> = ({
  isOpen,
  onClose,
  stats,
  highScore,
  gameMode,
  onSelectMode,
  onRestart,
  onOpenLeaderboard,
  onOpenShare,
  soundEnabled,
  onToggleSound,
  musicEnabled,
  onToggleMusic,
  showTouchButtons,
  onToggleTouchButtons,
  gestureControls,
  onToggleGestureControls,
  themeConfig,
}) => {
  const dialogRef = useAccessibleDialog(isOpen, onClose);

  if (!isOpen) return null;

  const isGameboy = themeConfig.id === 'gameboy';

  const modes: { id: GameMode; label: string; desc: string }[] = [
    { id: 'marathon', label: 'Marathon', desc: '15 Progression Levels' },
    { id: 'sprint', label: 'Sprint 40L', desc: '40-Line Speedrun' },
    { id: 'ultra', label: 'Ultra 2M', desc: '120s Blitz Attack' },
    { id: 'zen', label: 'Zen Mode', desc: 'Endless Practice' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="game-details-modal-title"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`w-full max-w-lg rounded-2xl flex flex-col max-h-[90dvh] shadow-2xl overflow-hidden border ${
          isGameboy
            ? 'bg-[#8b956d] border-2 border-[#1e2816] text-[#1e2816]'
            : 'bg-slate-900 border-slate-700 text-slate-100'
        }`}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between p-3.5 sm:p-4 border-b ${
            isGameboy
              ? 'border-[#1e2816] bg-[#9ba87b]'
              : 'border-slate-800 bg-slate-950/60'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-lg border flex items-center justify-center ${
                isGameboy
                  ? 'bg-[#1e2816] border-[#1e2816] text-[#e4edd0]'
                  : 'bg-cyan-500/15 border-cyan-400/40 text-cyan-300'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="game-details-modal-title"
                className="text-sm sm:text-base font-bold font-arcade tracking-wide flex items-center"
              >
                GAME DETAILS & CONTROLS
              </h2>
              <span
                className={`text-[10px] block -mt-0.5 ${
                  isGameboy ? 'text-[#2b3820]' : 'text-slate-300'
                }`}
              >
                Screen mode, touch controls, line wipes & audio
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close game details"
            className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
              isGameboy
                ? 'text-[#1e2816] hover:bg-[#7f8c60]'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* 1. Touch & Screen Mode (One-tap Full-Screen Touch Mode) */}
          <div
            className={`p-3.5 rounded-xl border space-y-2.5 ${
              isGameboy
                ? 'bg-[#9ba87b] border-2 border-[#1e2816]'
                : 'bg-slate-950/70 border-cyan-500/30'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 ${
                  isGameboy ? 'text-[#1e2816]' : 'text-cyan-300'
                }`}
              >
                <Gamepad2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Touch & Screen Mode</span>
              </span>
              <span
                className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-md ${
                  isGameboy
                    ? 'bg-[#1e2816] text-[#e4edd0]'
                    : showTouchButtons
                    ? 'bg-slate-800 text-slate-200'
                    : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                }`}
              >
                {showTouchButtons ? 'Buttons Shown' : 'Full-Screen Touch'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onToggleTouchButtons();
              }}
              aria-pressed={!showTouchButtons}
              className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center justify-between gap-2 border transition-all active:scale-[0.99] cursor-pointer ${
                isGameboy
                  ? 'bg-[#1e2816] text-[#e4edd0] border-[#1e2816]'
                  : showTouchButtons
                  ? 'bg-cyan-500/20 hover:bg-cyan-500/30 border-cyan-400/60 text-cyan-100'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
              }`}
            >
              <span className="flex items-center gap-2 text-left">
                <Gamepad2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {showTouchButtons
                    ? 'Hide On-Screen Buttons (Full-Screen Touch)'
                    : 'Show On-Screen Buttons'}
                </span>
              </span>
              <span className="font-mono text-[10px] uppercase tracking-wider opacity-90 shrink-0">
                {showTouchButtons ? 'Expand Board' : 'Restore Pads'}
              </span>
            </button>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <div
                className={`text-[11px] leading-snug ${
                  isGameboy ? 'text-[#1e2816]' : 'text-slate-300'
                }`}
              >
                <span className="font-semibold">Touch Gestures:</span> Swipe ◀▶ Move · Tap Rotate ·
                Drag ▼ Soft Drop · Flick ▼ Hard Drop · Flick ▲ / 2-Finger Hold
              </div>
              {showTouchButtons && (
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playButtonClick();
                    onToggleGestureControls();
                  }}
                  aria-pressed={gestureControls}
                  className={`shrink-0 min-h-[36px] px-2.5 rounded-lg border text-[11px] font-mono font-bold flex items-center gap-1 cursor-pointer ${
                    isGameboy
                      ? gestureControls
                        ? 'bg-[#1e2816] text-[#e4edd0] border-[#1e2816]'
                        : 'bg-[#8b956d] text-[#1e2816] border-[#1e2816]'
                      : gestureControls
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  <Hand className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{gestureControls ? 'On' : 'Off'}</span>
                </button>
              )}
            </div>
          </div>

          {/* 2. Score Summary Banner */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            <div
              className={`p-2.5 rounded-xl border ${
                isGameboy ? 'bg-[#9ba87b] border-[#1e2816]' : 'bg-slate-950/60 border-slate-800'
              }`}
            >
              <span
                className={`text-[10px] uppercase font-mono block ${
                  isGameboy ? 'text-[#2b3820]' : 'text-slate-400'
                }`}
              >
                Score
              </span>
              <span
                className={`text-base font-black font-mono ${
                  isGameboy ? 'text-[#1e2816]' : 'text-amber-400'
                }`}
              >
                {stats.score.toLocaleString()}
              </span>
            </div>
            <div
              className={`p-2.5 rounded-xl border ${
                isGameboy ? 'bg-[#9ba87b] border-[#1e2816]' : 'bg-slate-950/60 border-slate-800'
              }`}
            >
              <span
                className={`text-[10px] uppercase font-mono block ${
                  isGameboy ? 'text-[#2b3820]' : 'text-slate-400'
                }`}
              >
                High Score
              </span>
              <span
                className={`text-base font-black font-mono ${
                  isGameboy ? 'text-[#1e2816]' : 'text-cyan-400'
                }`}
              >
                {Math.max(highScore, stats.score).toLocaleString()}
              </span>
            </div>
            <div
              className={`p-2.5 rounded-xl border ${
                isGameboy ? 'bg-[#9ba87b] border-[#1e2816]' : 'bg-slate-950/60 border-slate-800'
              }`}
            >
              <span
                className={`text-[10px] uppercase font-mono block ${
                  isGameboy ? 'text-[#2b3820]' : 'text-slate-400'
                }`}
              >
                Level
              </span>
              <span
                className={`text-base font-black font-mono ${
                  isGameboy ? 'text-[#1e2816]' : 'text-emerald-400'
                }`}
              >
                {stats.level}
              </span>
            </div>
            <div
              className={`p-2.5 rounded-xl border ${
                isGameboy ? 'bg-[#9ba87b] border-[#1e2816]' : 'bg-slate-950/60 border-slate-800'
              }`}
            >
              <span
                className={`text-[10px] uppercase font-mono block ${
                  isGameboy ? 'text-[#2b3820]' : 'text-slate-400'
                }`}
              >
                Lines
              </span>
              <span
                className={`text-base font-black font-mono ${
                  isGameboy ? 'text-[#1e2816]' : 'text-purple-400'
                }`}
              >
                {stats.lines}
              </span>
            </div>
          </div>

          {/* 3. Detailed Line Wipes Breakdown */}
          <div
            className={`p-3.5 rounded-xl border space-y-2.5 ${
              isGameboy ? 'bg-[#9ba87b] border-[#1e2816]' : 'bg-slate-950/60 border-slate-800'
            }`}
          >
            <div className="flex items-center justify-between">
              <span
                className={`text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 ${
                  isGameboy ? 'text-[#1e2816]' : 'text-amber-400'
                }`}
              >
                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Line Wipe Multiplier Stats</span>
              </span>
              <span
                className={`text-[10px] font-mono ${
                  isGameboy ? 'text-[#2b3820]' : 'text-slate-400'
                }`}
              >
                Lines × Level × Mult
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
              <div
                className={`p-2 rounded-lg border ${
                  isGameboy ? 'bg-[#8b956d] border-[#1e2816]' : 'bg-slate-900 border-slate-800'
                }`}
              >
                <span className={`block text-[10px] ${isGameboy ? 'text-[#2b3820]' : 'text-slate-400'}`}>
                  1x Singles
                </span>
                <strong className={`text-sm ${isGameboy ? 'text-[#1e2816]' : 'text-cyan-400'}`}>
                  {stats.singles}
                </strong>
              </div>
              <div
                className={`p-2 rounded-lg border ${
                  isGameboy ? 'bg-[#8b956d] border-[#1e2816]' : 'bg-slate-900 border-slate-800'
                }`}
              >
                <span className={`block text-[10px] ${isGameboy ? 'text-[#2b3820]' : 'text-slate-400'}`}>
                  2x Doubles
                </span>
                <strong className={`text-sm ${isGameboy ? 'text-[#1e2816]' : 'text-sky-400'}`}>
                  {stats.doubles}
                </strong>
              </div>
              <div
                className={`p-2 rounded-lg border ${
                  isGameboy ? 'bg-[#8b956d] border-[#1e2816]' : 'bg-slate-900 border-slate-800'
                }`}
              >
                <span className={`block text-[10px] ${isGameboy ? 'text-[#2b3820]' : 'text-slate-400'}`}>
                  3x Triples
                </span>
                <strong className={`text-sm ${isGameboy ? 'text-[#1e2816]' : 'text-purple-400'}`}>
                  {stats.triples}
                </strong>
              </div>
              <div
                className={`p-2 rounded-lg border ${
                  isGameboy
                    ? 'bg-[#1e2816] border-[#1e2816] text-[#e4edd0]'
                    : 'bg-amber-500/10 border-amber-500/30'
                }`}
              >
                <span
                  className={`block text-[10px] font-bold ${
                    isGameboy ? 'text-[#e4edd0]' : 'text-amber-400'
                  }`}
                >
                  4x Quad Blocato
                </span>
                <strong className={`text-sm ${isGameboy ? 'text-[#e4edd0]' : 'text-amber-300'}`}>
                  {stats.tetrises}
                </strong>
              </div>
            </div>

            {/* Advanced Move Stats */}
            <div
              className={`grid grid-cols-3 gap-2 text-[10px] font-mono pt-1 border-t ${
                isGameboy ? 'border-[#1e2816]/40 text-[#1e2816]' : 'border-slate-800/60 text-slate-300'
              }`}
            >
              <div
                className={`flex justify-between p-1.5 rounded ${
                  isGameboy ? 'bg-[#8b956d]' : 'bg-slate-900/60'
                }`}
              >
                <span>T-Spins:</span>
                <strong className={isGameboy ? 'text-[#1e2816]' : 'text-purple-400'}>
                  {stats.tSpins}
                </strong>
              </div>
              <div
                className={`flex justify-between p-1.5 rounded ${
                  isGameboy ? 'bg-[#8b956d]' : 'bg-slate-900/60'
                }`}
              >
                <span>Max Combo:</span>
                <strong className={isGameboy ? 'text-[#1e2816]' : 'text-cyan-400'}>
                  x{stats.maxCombo}
                </strong>
              </div>
              <div
                className={`flex justify-between p-1.5 rounded ${
                  isGameboy ? 'bg-[#8b956d]' : 'bg-slate-900/60'
                }`}
              >
                <span>Time:</span>
                <strong className={isGameboy ? 'text-[#1e2816]' : 'text-slate-200'}>
                  {formatTimeMs(stats.timeElapsed)}
                </strong>
              </div>
            </div>

            {/* v2.7 Additive Streak Bonus & Tactical Metrics (FE-042.11) */}
            <div
              className={`grid grid-cols-3 gap-2 text-[10px] font-mono pt-1 border-t ${
                isGameboy ? 'border-[#1e2816]/40 text-[#1e2816]' : 'border-slate-800/60 text-slate-300'
              }`}
            >
              <div
                className={`flex justify-between p-1.5 rounded ${
                  isGameboy ? 'bg-[#8b956d]' : 'bg-slate-900/60'
                }`}
              >
                <span>Streak +:</span>
                <strong className={isGameboy ? 'text-[#1e2816]' : 'text-amber-300'}>
                  +{(stats.consecutiveBonusTotal ?? 0).toLocaleString()}
                </strong>
              </div>
              <div
                className={`flex justify-between p-1.5 rounded ${
                  isGameboy ? 'bg-[#8b956d]' : 'bg-slate-900/60'
                }`}
              >
                <span>Quad/Trip:</span>
                <strong className={isGameboy ? 'text-[#1e2816]' : 'text-purple-300'}>
                  {stats.quadStreak ?? 0}/{stats.tripleStreak ?? 0}
                </strong>
              </div>
              <div
                className={`flex justify-between p-1.5 rounded ${
                  isGameboy ? 'bg-[#8b956d]' : 'bg-slate-900/60'
                }`}
              >
                <span>Rescue:</span>
                <strong className={isGameboy ? 'text-[#1e2816]' : 'text-emerald-300'}>
                  {stats.rescueBricksUsed ?? 0}
                </strong>
              </div>
            </div>
          </div>

          {/* 4. Game Mode Switcher */}
          <div className="space-y-2">
            <span
              className={`text-xs font-bold uppercase tracking-wider block ${
                isGameboy ? 'text-[#1e2816]' : 'text-slate-300'
              }`}
            >
              Switch Game Mode
            </span>
            <div className="grid grid-cols-2 gap-2">
              {modes.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    soundEngine.playButtonClick();
                    onSelectMode(m.id);
                    onClose();
                  }}
                  className={`min-h-[44px] p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                    gameMode === m.id
                      ? isGameboy
                        ? 'border-[#1e2816] bg-[#1e2816] text-[#e4edd0] font-bold'
                        : 'border-cyan-400 bg-cyan-500/15 text-cyan-200 font-bold'
                      : isGameboy
                      ? 'border-[#1e2816] bg-[#9ba87b] text-[#1e2816]'
                      : 'border-slate-800 bg-slate-950/60 text-slate-200 hover:border-slate-600'
                  }`}
                >
                  <div className="text-xs font-arcade">{m.label}</div>
                  <div
                    className={`text-[10px] font-sans mt-0.5 ${
                      gameMode === m.id
                        ? isGameboy
                          ? 'text-[#c9d6a9]'
                          : 'text-cyan-100/80'
                        : isGameboy
                        ? 'text-[#2b3820]'
                        : 'text-slate-400'
                    }`}
                  >
                    {m.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* 5. Quick Audio & Social Shortcuts */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onToggleSound();
              }}
              className={`min-h-[44px] p-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                isGameboy
                  ? 'bg-[#9ba87b] border-[#1e2816] text-[#1e2816]'
                  : 'bg-slate-950/80 border-slate-700 hover:bg-slate-800 text-slate-200'
              }`}
            >
              {soundEnabled ? (
                <Volume2 className={`w-3.5 h-3.5 ${isGameboy ? '' : 'text-cyan-400'}`} />
              ) : (
                <VolumeX className={`w-3.5 h-3.5 ${isGameboy ? '' : 'text-rose-400'}`} />
              )}
              <span>{soundEnabled ? 'SFX On' : 'SFX Muted'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onToggleMusic();
              }}
              className={`min-h-[44px] p-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                isGameboy
                  ? 'bg-[#9ba87b] border-[#1e2816] text-[#1e2816]'
                  : 'bg-slate-950/80 border-slate-700 hover:bg-slate-800 text-slate-200'
              }`}
            >
              <Music
                className={`w-3.5 h-3.5 ${
                  isGameboy ? '' : musicEnabled ? 'text-amber-400' : 'text-slate-500'
                }`}
              />
              <span>{musicEnabled ? 'Music On' : 'Music Off'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenLeaderboard();
              }}
              className={`min-h-[44px] p-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                isGameboy
                  ? 'bg-[#9ba87b] border-[#1e2816] text-[#1e2816]'
                  : 'bg-slate-950/80 border-slate-700 hover:bg-slate-800 text-slate-200'
              }`}
            >
              <Trophy className={`w-3.5 h-3.5 ${isGameboy ? '' : 'text-amber-400'}`} />
              <span>Hall of Fame</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenShare();
              }}
              className={`min-h-[44px] p-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                isGameboy
                  ? 'bg-[#9ba87b] border-[#1e2816] text-[#1e2816]'
                  : 'bg-slate-950/80 border-slate-700 hover:bg-slate-800 text-slate-200'
              }`}
            >
              <Share2 className={`w-3.5 h-3.5 ${isGameboy ? '' : 'text-pink-400'}`} />
              <span>Share Score</span>
            </button>
          </div>
        </div>

        {/* Footer Actions */}
        <div
          className={`p-3.5 border-t flex items-center justify-between gap-2.5 ${
            isGameboy ? 'border-[#1e2816] bg-[#9ba87b]' : 'border-slate-800 bg-slate-950/70'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              onRestart();
              onClose();
            }}
            className={`min-h-[44px] py-2 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              isGameboy
                ? 'bg-[#8b956d] border border-[#1e2816] text-[#1e2816]'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Restart</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className={`flex-1 min-h-[44px] py-2 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-md transition-all active:scale-95 cursor-pointer ${
              isGameboy
                ? 'bg-[#1e2816] text-[#e4edd0]'
                : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-cyan-500/20'
            }`}
          >
            <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            <span>Resume Gameplay</span>
          </button>
        </div>
      </div>
    </div>
  );
};
