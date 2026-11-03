/**
 * Blocato® Arcade - Game Details & Bit Statistics Menu Modal
 * Accessible via the in-game HUD "Menu / Details" button to keep the main
 * gameplay screen completely clean, distraction-free, and fullscreen on mobile & tablet.
 */

import React from 'react';
import { GameMode, GameStats, UserProfile } from '../types/tetris';
import { ThemeConfig } from '../utils/themes';
import { soundEngine } from '../utils/soundEngine';
import {
  X,
  Trophy,
  SlidersHorizontal,
  Flame,
  Zap,
  Clock,
  Layers,
  Award,
  Volume2,
  VolumeX,
  Music,
  Share2,
  HelpCircle,
  RotateCcw,
  Play,
  Settings,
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
  onOpenHelp,
  onOpenSettings,
  soundEnabled,
  onToggleSound,
  musicEnabled,
  onToggleMusic,
  themeConfig,
  userProfile,
}) => {
  if (!isOpen) return null;

  const isGameboy = themeConfig.id === 'gameboy';

  const modes: { id: GameMode; label: string; desc: string }[] = [
    { id: 'marathon', label: 'Marathon', desc: '15 Progression Levels' },
    { id: 'sprint', label: 'Sprint 40L', desc: '40-Line Speedrun' },
    { id: 'ultra', label: 'Ultra 2M', desc: '120s Blitz Attack' },
    { id: 'zen', label: 'Zen Mode', desc: 'Endless Practice' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in">
      <div
        className={`w-full max-w-lg rounded-2xl flex flex-col max-h-[90vh] shadow-2xl overflow-hidden border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-3.5 sm:p-4 border-b border-slate-800 bg-slate-950/40">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold font-arcade tracking-wide flex items-center">
                GAME DETAILS & STATS
              </h2>
              <span className="text-[10px] text-slate-400 block -mt-0.5">
                Full breakdown of line wipes, mode options & settings
              </span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* 1. Score Summary Banner */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800">
              <span className="text-[10px] uppercase font-mono text-slate-400 block">Score</span>
              <span className="text-base font-black font-mono text-amber-400">
                {stats.score.toLocaleString()}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800">
              <span className="text-[10px] uppercase font-mono text-slate-400 block">High Score</span>
              <span className="text-base font-black font-mono text-cyan-400">
                {Math.max(highScore, stats.score).toLocaleString()}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800">
              <span className="text-[10px] uppercase font-mono text-slate-400 block">Level</span>
              <span className="text-base font-black font-mono text-emerald-400">
                {stats.level}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800">
              <span className="text-[10px] uppercase font-mono text-slate-400 block">Lines</span>
              <span className="text-base font-black font-mono text-purple-400">
                {stats.lines}
              </span>
            </div>
          </div>

          {/* 2. Detailed Line Wipes Breakdown */}
          <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                <span>Line Wipe Multiplier Stats</span>
              </span>
              <span className="text-[10px] font-mono text-slate-400">Formula: Lines × Level × Multiplier</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
              <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                <span className="text-slate-400 block text-[10px]">1x Singles</span>
                <strong className="text-cyan-400 text-sm">{stats.singles}</strong>
              </div>
              <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                <span className="text-slate-400 block text-[10px]">2x Doubles</span>
                <strong className="text-sky-400 text-sm">{stats.doubles}</strong>
              </div>
              <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                <span className="text-slate-400 block text-[10px]">3x Triples</span>
                <strong className="text-purple-400 text-sm">{stats.triples}</strong>
              </div>
              <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/30">
                <span className="text-amber-400 block text-[10px] font-bold">4x Quad Blocato</span>
                <strong className="text-amber-300 text-sm">{stats.tetrises}</strong>
              </div>
            </div>

            {/* Advanced Combat/Move Stats */}
            <div className="grid grid-cols-3 gap-2 text-[10px] font-mono pt-1 border-t border-slate-800/60 text-slate-300">
              <div className="flex justify-between p-1.5 rounded bg-slate-900/60">
                <span>T-Spins:</span>
                <strong className="text-purple-400">{stats.tSpins}</strong>
              </div>
              <div className="flex justify-between p-1.5 rounded bg-slate-900/60">
                <span>Max Combo:</span>
                <strong className="text-cyan-400">x{stats.maxCombo}</strong>
              </div>
              <div className="flex justify-between p-1.5 rounded bg-slate-900/60">
                <span>Time:</span>
                <strong className="text-slate-200">{formatTimeMs(stats.timeElapsed)}</strong>
              </div>
            </div>
          </div>

          {/* 3. Game Mode Switcher */}
          <div className="space-y-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300 block">
              Switch Game Mode
            </span>
            <div className="grid grid-cols-2 gap-2">
              {modes.map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    soundEngine.playButtonClick();
                    onSelectMode(m.id);
                    onClose();
                  }}
                  className={`p-2.5 rounded-xl border text-left transition-all ${
                    gameMode === m.id
                      ? 'border-cyan-400 bg-cyan-500/15 text-cyan-300 font-bold'
                      : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-arcade">{m.label}</div>
                  <div className="text-[10px] text-slate-400 font-sans mt-0.5">{m.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* 4. Quick Audio & Controls Shortcuts */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            <button
              onClick={() => {
                soundEngine.playButtonClick();
                onToggleSound();
              }}
              className="p-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 text-slate-300"
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-cyan-400" /> : <VolumeX className="w-3.5 h-3.5 text-rose-400" />}
              <span>{soundEnabled ? 'SFX On' : 'SFX Muted'}</span>
            </button>

            <button
              onClick={() => {
                soundEngine.playButtonClick();
                onToggleMusic();
              }}
              className="p-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 text-slate-300"
            >
              <Music className={`w-3.5 h-3.5 ${musicEnabled ? 'text-amber-400' : 'text-slate-500'}`} />
              <span>{musicEnabled ? 'Music On' : 'Music Off'}</span>
            </button>

            <button
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenLeaderboard();
              }}
              className="p-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 text-slate-300"
            >
              <Trophy className="w-3.5 h-3.5 text-amber-400" />
              <span>Hall of Fame</span>
            </button>

            <button
              onClick={() => {
                soundEngine.playButtonClick();
                onOpenShare();
              }}
              className="p-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 text-slate-300"
            >
              <Share2 className="w-3.5 h-3.5 text-pink-400" />
              <span>Share Score</span>
            </button>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-3.5 border-t border-slate-800 bg-slate-950/70 flex items-center justify-between gap-2.5">
          <button
            onClick={() => {
              onRestart();
              onClose();
            }}
            className="py-2 px-3 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restart Match</span>
          </button>

          <button
            onClick={onClose}
            className="flex-1 py-2 px-4 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center justify-center gap-1.5 shadow-md shadow-cyan-500/20 transition-all active:scale-95"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Resume Gameplay</span>
          </button>
        </div>
      </div>
    </div>
  );
};
