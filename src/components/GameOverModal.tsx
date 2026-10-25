/**
 * Tetris Arcade - Game Over & Results Modal
 * Score celebration, statistics breakdown, name registration, and confetti fanfare.
 */

import React, { useState, useEffect } from 'react';
import confetti from 'canvas-confetti';
import { GameMode, GameStats } from '../types/tetris';
import { getSavedPlayerName, setSavedPlayerName, checkIsHighScore } from '../utils/leaderboard';
import { Trophy, RotateCcw, Award, Check } from 'lucide-react';
import { ThemeConfig } from '../utils/themes';

interface GameOverModalProps {
  isOpen: boolean;
  isVictory: boolean;
  stats: GameStats;
  mode: GameMode;
  themeConfig: ThemeConfig;
  onPlayAgain: () => void;
  onSaveScoreAndOpenLeaderboard: (playerName: string) => void;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({
  isOpen,
  isVictory,
  stats,
  mode,
  themeConfig,
  onPlayAgain,
  onSaveScoreAndOpenLeaderboard,
}) => {
  const [playerName, setPlayerName] = useState(() => getSavedPlayerName());
  const [isNewHigh, setIsNewHigh] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setHasSaved(false);
      const isHigh = checkIsHighScore(stats.score, mode);
      setIsNewHigh(isHigh);

      if (isVictory || isHigh) {
        try {
          confetti({
            particleCount: 100,
            spread: 70,
            origin: { y: 0.6 },
          });
        } catch {
          // ignore if canvas not supported
        }
      }
    }
  }, [isOpen, isVictory, stats.score, mode]);

  if (!isOpen) return null;

  const handleSaveAndLeaderboard = () => {
    const finalName = playerName.trim() || 'Player 1';
    setSavedPlayerName(finalName);
    setHasSaved(true);
    onSaveScoreAndOpenLeaderboard(finalName);
  };

  const isGameboy = themeConfig.id === 'gameboy';

  const formatDuration = (ms: number) => {
    const totalSecs = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    const hundredths = Math.floor((Math.max(0, ms) % 1000) / 10);
    return `${mins}m ${secs.toString().padStart(2, '0')}.${hundredths.toString().padStart(2, '0')}s`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-fade-in">
      <div
        className={`w-full max-w-md rounded-2xl p-6 shadow-2xl flex flex-col items-center text-center border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Banner */}
        <div className="mb-2">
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
          <span className="text-xs text-slate-400 mt-1 block">
            Mode: <strong className="text-slate-200 capitalize">{mode}</strong>
          </span>
        </div>

        {/* High Score Celebration Badge */}
        {isNewHigh && (
          <div className="my-2 px-3 py-1 bg-amber-500/20 text-amber-400 border border-amber-500/40 rounded-full text-xs font-bold flex items-center gap-1.5 animate-pulse">
            <Trophy className="w-3.5 h-3.5" />
            <span>NEW TOP RECORD!</span>
          </div>
        )}

        {/* Big Final Score */}
        <div className="my-3">
          <span className="text-[11px] uppercase font-mono tracking-wider text-slate-400 block">
            Final Score
          </span>
          <div className="text-3xl sm:text-4xl font-extrabold font-mono tabular-nums text-amber-400">
            {stats.score.toLocaleString()}
          </div>
        </div>

        {/* Detailed Stats Grid */}
        <div className="w-full grid grid-cols-3 gap-2 p-3 bg-slate-950/60 rounded-xl my-3 text-xs border border-slate-800/80">
          <div>
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Lines</span>
            <span className="font-bold font-mono text-sm text-cyan-400">{stats.lines}</span>
          </div>
          <div>
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Level</span>
            <span className="font-bold font-mono text-sm">{stats.level}</span>
          </div>
          <div>
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Time</span>
            <span className="font-bold font-mono text-sm">{formatDuration(stats.timeElapsed)}</span>
          </div>
          <div className="pt-2 border-t border-slate-800">
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Tetrises</span>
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

        {/* Player Name Input */}
        <div className="w-full my-3 text-left">
          <label className="block text-xs font-medium text-slate-300 mb-1">
            Player Name (for Leaderboard):
          </label>
          <div className="flex gap-2">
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

        {/* Action Buttons */}
        <div className="w-full flex flex-col sm:flex-row items-center gap-2.5 mt-2">
          <button
            onClick={onPlayAgain}
            className={`w-full sm:flex-1 py-2.5 px-4 rounded-xl font-bold flex items-center justify-center gap-2 text-sm shadow-md transition-all active:scale-95 ${
              isGameboy
                ? 'bg-[#2b3820] text-[#9ba87b]'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700'
            }`}
          >
            <RotateCcw className="w-4 h-4" />
            <span>Play Again</span>
          </button>

          <button
            onClick={handleSaveAndLeaderboard}
            className={`w-full sm:flex-1 py-2.5 px-4 rounded-xl font-bold flex items-center justify-center gap-2 text-sm shadow-md transition-all active:scale-95 ${
              isGameboy
                ? 'bg-[#1e2816] text-[#9ba87b]'
                : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-cyan-500/25'
            }`}
          >
            {hasSaved ? (
              <>
                <Check className="w-4 h-4" />
                <span>Saved!</span>
              </>
            ) : (
              <>
                <Trophy className="w-4 h-4" />
                <span>Save to Board</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
