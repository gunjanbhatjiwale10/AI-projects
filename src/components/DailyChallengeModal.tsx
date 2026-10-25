/**
 * Blocato® Arcade - Daily Challenge & Digital Badges Modal
 * Tracks 24-hour rotating player goals and showcases unlocked digital badges.
 */

import React, { useState, useEffect } from 'react';
import { DailyChallenge } from '../types/challenge';
import { UserProfile } from '../types/tetris';
import { formatTimeUntilReset } from '../utils/dailyChallenge';
import { soundEngine } from '../utils/soundEngine';
import {
  X,
  Calendar,
  CheckCircle2,
  Clock,
  Sparkles,
  Trophy,
  Award,
  Zap,
  Play,
  Share2,
} from 'lucide-react';
import { ThemeConfig } from '../utils/themes';

interface DailyChallengeModalProps {
  isOpen: boolean;
  onClose: () => void;
  challenge: DailyChallenge;
  userProfile: UserProfile;
  onStartChallenge: () => void;
  onShareBadge?: (badgeTitle: string) => void;
  themeConfig: ThemeConfig;
}

export const DailyChallengeModal: React.FC<DailyChallengeModalProps> = ({
  isOpen,
  onClose,
  challenge,
  userProfile,
  onStartChallenge,
  onShareBadge,
  themeConfig,
}) => {
  const [timeLeft, setTimeLeft] = useState(formatTimeUntilReset());

  useEffect(() => {
    if (!isOpen) return;
    const interval = setInterval(() => {
      setTimeLeft(formatTimeUntilReset());
    }, 1000);
    return () => clearInterval(interval);
  }, [isOpen]);

  if (!isOpen) return null;

  const isGameboy = themeConfig.id === 'gameboy';
  const progressPercent = Math.min(
    100,
    Math.round((challenge.currentValue / challenge.targetValue) * 100)
  );

  const earnedBadges = userProfile.badges || [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-sm animate-fade-in">
      <div
        className={`w-full max-w-xl rounded-2xl flex flex-col max-h-[92vh] shadow-2xl overflow-hidden border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Calendar className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-base sm:text-lg font-bold font-arcade tracking-wide flex items-center">
                DAILY CHALLENGE <span className="text-amber-400 text-xs ml-1 font-sans">24H</span>
              </h2>
              <span className="text-[11px] text-slate-400 block -mt-0.5">
                Complete daily goal to unlock exclusive profile digital badges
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

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Today's Challenge Main Card */}
          <div
            className={`p-4 sm:p-5 rounded-2xl border relative overflow-hidden ${
              challenge.completed
                ? 'bg-emerald-950/20 border-emerald-500/40 shadow-lg shadow-emerald-500/10'
                : 'bg-slate-950/80 border-amber-500/30 shadow-lg shadow-amber-500/10'
            }`}
          >
            {/* Top Bar with Timer */}
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="px-2.5 py-1 rounded-full text-[10px] font-mono font-bold tracking-wider uppercase bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center gap-1.5">
                <Sparkles className="w-3 h-3" />
                TODAY'S MISSION
              </span>

              <div className="flex items-center gap-1 text-[11px] font-mono text-slate-400">
                <Clock className="w-3.5 h-3.5 text-cyan-400" />
                <span>Resets in:</span>
                <strong className="text-cyan-400 tabular-nums">{timeLeft}</strong>
              </div>
            </div>

            {/* Mission Title & Description */}
            <h3 className="text-base sm:text-lg font-bold text-slate-100 flex items-center gap-2">
              <span>{challenge.title}</span>
              {challenge.completed && (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              )}
            </h3>
            <p className="text-xs text-slate-300 mt-1 leading-relaxed">
              {challenge.description}
            </p>

            {/* Progress Bar */}
            <div className="mt-4 space-y-1.5">
              <div className="flex justify-between text-xs font-mono">
                <span className="text-slate-400">Goal Progress</span>
                <span className="font-bold text-slate-200">
                  {challenge.currentValue.toLocaleString()} / {challenge.targetValue.toLocaleString()} ({progressPercent}%)
                </span>
              </div>
              <div className="w-full h-3 rounded-full bg-slate-800 overflow-hidden p-0.5 border border-slate-700/60">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    challenge.completed
                      ? 'bg-gradient-to-r from-emerald-500 to-teal-400 shadow-sm shadow-emerald-500/50'
                      : 'bg-gradient-to-r from-amber-500 to-orange-400'
                  }`}
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>

            {/* Reward Showcase Card */}
            <div className="mt-4 p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className="w-11 h-11 rounded-xl flex items-center justify-center text-xl shrink-0 border shadow-md"
                  style={{
                    backgroundColor: `${challenge.badgeReward.color}20`,
                    borderColor: `${challenge.badgeReward.color}60`,
                  }}
                >
                  {challenge.badgeReward.icon}
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-100">
                      {challenge.badgeReward.name}
                    </span>
                    <span
                      className="text-[9px] px-1.5 py-0.2 rounded font-mono font-bold uppercase tracking-wider"
                      style={{
                        backgroundColor: `${challenge.badgeReward.color}25`,
                        color: challenge.badgeReward.color,
                      }}
                    >
                      {challenge.badgeReward.rarity}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400 block -mt-0.5">
                    {challenge.badgeReward.description}
                  </span>
                </div>
              </div>

              <div className="text-right shrink-0">
                <span className="text-[10px] font-mono text-slate-400 block">BONUS</span>
                <span className="text-xs font-mono font-bold text-amber-400">
                  +{challenge.xpReward} XP
                </span>
              </div>
            </div>

            {/* Quick Action */}
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => {
                  soundEngine.playButtonClick();
                  onStartChallenge();
                  onClose();
                }}
                className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-md transition-all active:scale-95 ${
                  challenge.completed
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                    : 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/25'
                }`}
              >
                <Play className="w-4 h-4 fill-current" />
                <span>{challenge.completed ? 'Play More Today' : 'Start Daily Challenge'}</span>
              </button>

              {challenge.completed && onShareBadge && (
                <button
                  onClick={() => onShareBadge(challenge.badgeReward.name)}
                  className="py-2.5 px-3.5 rounded-xl text-xs font-bold bg-pink-500/20 hover:bg-pink-500/30 text-pink-300 border border-pink-500/40 flex items-center gap-1.5"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share Badge</span>
                </button>
              )}
            </div>
          </div>

          {/* Player Digital Badges Showcase */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-mono uppercase text-slate-400 tracking-wider flex items-center gap-1.5 font-semibold">
                <Award className="w-4 h-4 text-cyan-400" />
                Your Profile Digital Badges ({earnedBadges.length})
              </span>
              <span className="text-[11px] font-mono text-amber-400 font-bold">
                Level XP: {userProfile.xp || 0}
              </span>
            </div>

            {earnedBadges.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-800 text-center text-xs text-slate-500">
                No badges earned yet. Complete today's daily challenge to unlock your first digital badge!
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {earnedBadges.map((badge) => (
                  <div
                    key={badge.id}
                    className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center gap-2.5 transition-all hover:border-slate-700"
                  >
                    <div
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-lg shrink-0 border"
                      style={{
                        backgroundColor: `${badge.color}20`,
                        borderColor: `${badge.color}50`,
                      }}
                    >
                      {badge.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-200 truncate">
                        {badge.name}
                      </div>
                      <span
                        className="text-[9px] font-mono font-bold uppercase tracking-wider block"
                        style={{ color: badge.color }}
                      >
                        {badge.rarity}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-3 bg-slate-950/60 border-t border-slate-800 text-center text-[10px] font-mono text-slate-500">
          DAILY ROTATION EVERY 24 HOURS · MIDNIGHT RESET · REGISTERED BLOCATO® LEAGUE
        </div>
      </div>
    </div>
  );
};
