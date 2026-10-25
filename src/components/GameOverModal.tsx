/**
 * Tetris Arcade - Game Over & Results Modal
 * Score celebration, statistics breakdown, name registration, and confetti fanfare.
 */

import React, { useState, useEffect } from 'react';
import confetti from 'canvas-confetti';
import { GameMode, GameStats, UserProfile } from '../types/tetris';
import { getSavedPlayerName, setSavedPlayerName, checkIsHighScore } from '../utils/leaderboard';
import { Trophy, RotateCcw, Award, Check, Palette, Share2, Lock } from 'lucide-react';
import { ThemeConfig } from '../utils/themes';
import { PixelAvatar } from './PixelAvatar';

interface GameOverModalProps {
  isOpen: boolean;
  isVictory: boolean;
  stats: GameStats;
  mode: GameMode;
  themeConfig: ThemeConfig;
  onPlayAgain: () => void;
  onSaveScoreAndOpenLeaderboard: (playerName: string) => void;
  userProfile?: UserProfile;
  onOpenProfile?: () => void;
  onOpenShare?: () => void;
  isGuestLimitReached?: boolean;
  onOpenAuth?: () => void;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({
  isOpen,
  isVictory,
  stats,
  mode,
  themeConfig,
  onPlayAgain,
  onSaveScoreAndOpenLeaderboard,
  userProfile,
  onOpenProfile,
  onOpenShare,
  isGuestLimitReached = false,
  onOpenAuth,
}) => {
  const [playerName, setPlayerName] = useState(() => userProfile?.name || getSavedPlayerName());
  const [isNewHigh, setIsNewHigh] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setPlayerName(userProfile?.name || getSavedPlayerName());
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
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Blocatos</span>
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

        {/* Player Name & Avatar Input */}
        <div className="w-full my-3 text-left">
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-medium text-slate-300">
              Player Name (for Leaderboard):
            </label>
            {onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                className="text-[11px] text-cyan-400 hover:underline flex items-center gap-1"
              >
                <Palette className="w-3 h-3" />
                <span>Change Avatar</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <PixelAvatar avatar={userProfile?.avatar} size="md" glow />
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

        {/* Guest limit reached notice */}
        {isGuestLimitReached && (
          <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <strong>Guest Limit Reached (2/2):</strong> Sign in or sign up is mandatory to play again.
            </span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="w-full flex flex-col gap-2 mt-2">
          <div className="flex flex-col sm:flex-row items-center gap-2">
            <button
              onClick={() => {
                if (isGuestLimitReached && onOpenAuth) {
                  onOpenAuth();
                } else {
                  onPlayAgain();
                }
              }}
              className={`w-full sm:flex-1 py-2.5 px-4 rounded-xl font-bold flex items-center justify-center gap-2 text-sm shadow-md transition-all active:scale-95 ${
                isGuestLimitReached
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/25'
                  : isGameboy
                  ? 'bg-[#2b3820] text-[#9ba87b]'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700'
              }`}
            >
              {isGuestLimitReached ? (
                <>
                  <Lock className="w-4 h-4" />
                  <span>Sign In to Play</span>
                </>
              ) : (
                <>
                  <RotateCcw className="w-4 h-4" />
                  <span>Play Again</span>
                </>
              )}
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

          {/* Interactive Share Score Card Action */}
          {onOpenShare && (
            <button
              type="button"
              onClick={onOpenShare}
              className="w-full py-2.5 px-4 rounded-xl font-bold flex items-center justify-center gap-2 text-sm transition-all shadow-md active:scale-95 bg-gradient-to-r from-pink-500 to-purple-600 hover:from-pink-400 hover:to-purple-500 text-white shadow-pink-500/20"
            >
              <Share2 className="w-4 h-4" />
              <span>Share Score & Brag on Social Media</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
