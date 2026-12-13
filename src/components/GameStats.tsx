/**
 * Blocato Arcade - Score, Level, Lines & Timer Dashboard
 */

import React from 'react';
import { GameMode, GameStats as GameStatsType } from '../types/tetris';
import { ThemeConfig } from '../utils/themes';
import { Share2 } from 'lucide-react';

interface GameStatsProps {
  stats: GameStatsType;
  highScore: number;
  gameMode: GameMode;
  themeConfig: ThemeConfig;
  onOpenShare?: () => void;
}

export const GameStats: React.FC<GameStatsProps> = ({
  stats,
  highScore,
  gameMode,
  themeConfig,
  onOpenShare,
}) => {
  const isGameboy = themeConfig.id === 'gameboy';

  // Format milliseconds into MM:SS.ss
  const formatTime = (ms: number) => {
    const totalSecs = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    const hundredths = Math.floor((Math.max(0, ms) % 1000) / 10);
    return `${mins.toString().padStart(2, '0')}:${secs
      .toString()
      .padStart(2, '0')}.${hundredths.toString().padStart(2, '0')}`;
  };

  // For Sprint mode: count 0/40 lines
  // For Ultra mode: countdown from 120s (2 minutes)
  const isSprint = gameMode === 'sprint';
  const isUltra = gameMode === 'ultra';

  const ultraTimeRemaining = isUltra ? Math.max(0, 120000 - stats.timeElapsed) : 0;

  return (
    <div
      className={`p-3.5 rounded-xl flex flex-col gap-3 select-none ${
        isGameboy
          ? 'bg-[#8b956d] border-2 border-[#2b3820] text-[#1e2816]'
          : 'bg-slate-900/80 border border-slate-800 text-slate-100 shadow-lg'
      }`}
      style={{ minWidth: '150px' }}
    >
      {/* Primary Score */}
      <div>
        <span className="text-[10px] uppercase font-mono tracking-wider text-slate-400 block mb-0.5">
          Score
        </span>
        <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums tracking-tight">
          {stats.score.toLocaleString()}
        </div>
      </div>

      {/* High Score */}
      <div>
        <span className="text-[10px] uppercase font-mono tracking-wider text-slate-400 block mb-0.5">
          High Score
        </span>
        <div className="text-sm font-bold font-mono tabular-nums text-amber-400">
          {Math.max(stats.score, highScore).toLocaleString()}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800/60">
        {/* Level */}
        <div>
          <span className="text-[10px] uppercase font-mono tracking-wider text-slate-400 block">
            Level
          </span>
          <div className="text-base font-bold font-mono tabular-nums">
            {stats.level}
          </div>
        </div>

        {/* Lines */}
        <div>
          <span className="text-[10px] uppercase font-mono tracking-wider text-slate-400 block">
            {isSprint ? 'Lines Left' : 'Lines'}
          </span>
          <div className="text-base font-bold font-mono tabular-nums text-cyan-400">
            {isSprint ? Math.max(0, 40 - stats.lines) : stats.lines}
          </div>
        </div>
      </div>

      {/* Time Tracker */}
      <div className="pt-1 border-t border-slate-800/60">
        <span className="text-[10px] uppercase font-mono tracking-wider text-slate-400 block mb-0.5">
          {isUltra ? 'Time Remaining' : 'Time'}
        </span>
        <div
          className={`text-sm sm:text-base font-bold font-mono tabular-nums ${
            isUltra && ultraTimeRemaining < 20000 ? 'text-red-400 animate-pulse' : 'text-slate-300'
          }`}
        >
          {formatTime(isUltra ? ultraTimeRemaining : stats.timeElapsed)}
        </div>
      </div>

      {/* Dynamic Indicators: Combo & Back-to-Back */}
      {(stats.combo > 0 || stats.backToBack) && (
        <div className="pt-1 border-t border-slate-800/60 flex flex-col gap-1">
          {stats.combo > 0 && (
            <div className="text-xs font-arcade text-amber-400 font-bold">
              COMBO x{stats.combo}
            </div>
          )}
          {stats.backToBack && (
            <div className="text-[10px] font-mono font-bold text-emerald-400 uppercase tracking-tight">
              ⚡ Back-to-Back
            </div>
          )}
        </div>
      )}

      {/* Share Current Score Card Button */}
      {onOpenShare && (
        <button
          type="button"
          onClick={onOpenShare}
          className="mt-1 w-full py-1.5 px-2 rounded-lg bg-pink-500/10 hover:bg-pink-500/20 text-pink-400 border border-pink-500/30 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
        >
          <Share2 className="w-3 h-3" />
          <span>Share Run Card</span>
        </button>
      )}
    </div>
  );
};
