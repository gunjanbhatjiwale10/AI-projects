/**
 * Blocato® Arcade — Competitive Celebration Push Banner
 *
 * Displayed exclusively on Home Screen and Game Over (never during active piece drops).
 * Fires a one-time, reduced-motion-safe confetti burst when a new Admin broadcast appears.
 */

import React, { useEffect } from 'react';
import confetti from 'canvas-confetti';
import { Trophy, Play, X, Sparkles } from 'lucide-react';
import type { ClientCelebrationBroadcast } from '../services/cloudService';
import type { GameMode } from '../types/tetris';
import { GAME_MODE_RULES } from '../config/gameplayConfig';
import { soundEngine } from '../utils/soundEngine';

const celebratedInSession = new Set<string>();

interface CelebrationBannerProps {
  celebration: ClientCelebrationBroadcast | null;
  compact?: boolean;
  soundEnabled?: boolean;
  onPlayMode?: (mode: GameMode) => void;
  onDismiss: (id: string) => void;
}

const STYLE_MAP = {
  gold: {
    container: 'bg-slate-900/95 border-amber-500/40 text-slate-100',
    eyebrow: 'text-amber-400',
    icon: 'text-amber-400',
    cta: 'bg-amber-400 hover:bg-amber-300 text-slate-950',
    colors: ['#f59e0b', '#fbbf24', '#fef08a', '#38bdf8'],
  },
  cyan: {
    container: 'bg-slate-900/95 border-cyan-500/40 text-slate-100',
    eyebrow: 'text-cyan-400',
    icon: 'text-cyan-400',
    cta: 'bg-cyan-400 hover:bg-cyan-300 text-slate-950',
    colors: ['#22d3ee', '#38bdf8', '#a5f3fc', '#f59e0b'],
  },
  emerald: {
    container: 'bg-slate-900/95 border-emerald-500/40 text-slate-100',
    eyebrow: 'text-emerald-400',
    icon: 'text-emerald-400',
    cta: 'bg-emerald-400 hover:bg-emerald-300 text-slate-950',
    colors: ['#10b981', '#34d399', '#a7f3d0', '#fbbf24'],
  },
} as const;

export const CelebrationBanner: React.FC<CelebrationBannerProps> = ({
  celebration,
  compact = false,
  soundEnabled = true,
  onPlayMode,
  onDismiss,
}) => {
  useEffect(() => {
    if (!celebration) return;
    if (celebratedInSession.has(celebration.id)) return;
    celebratedInSession.add(celebration.id);

    const rootReducedMotion =
      typeof document !== 'undefined'
        ? document.documentElement.dataset.reducedMotion
        : undefined;
    const prefersReducedMotion =
      rootReducedMotion === 'true' ||
      (rootReducedMotion !== 'false' &&
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    if (!prefersReducedMotion) {
      const palette = STYLE_MAP[celebration.style]?.colors ?? STYLE_MAP.gold.colors;
      try {
        confetti({
          particleCount: compact ? 45 : 70,
          spread: 68,
          origin: { y: compact ? 0.25 : 0.22 },
          colors: [...palette],
          disableForReducedMotion: true,
        });
      } catch {
        // Ignore if canvas unavailable in headless/SSR environments
      }
    }

    if (soundEnabled) {
      try {
        soundEngine.playLevelUp();
      } catch {
        // Ignore audio context autoplay restrictions
      }
    }
  }, [celebration, compact, soundEnabled]);

  if (!celebration) return null;

  const palette = STYLE_MAP[celebration.style] || STYLE_MAP.gold;
  const targetMode: GameMode = celebration.mode || 'marathon';
  const modeLabel = celebration.mode ? GAME_MODE_RULES[celebration.mode].label : null;

  return (
    <div
      role="region"
      aria-label="Competitive Celebration Announcement"
      className={`w-full rounded-2xl border ${palette.container} ${
        compact ? 'p-3.5 text-left' : 'px-5 py-4'
      } transition-colors`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className={`mt-0.5 shrink-0 ${palette.icon}`}>
            {celebration.highlightPlayerName ? (
              <Trophy className="w-5 h-5" />
            ) : (
              <Sparkles className="w-5 h-5" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono uppercase tracking-wider">
              <span className={`font-bold ${palette.eyebrow}`}>
                {celebration.highlightPlayerName ? 'Champion Spotlight' : 'Arcade Celebration'}
              </span>
              {modeLabel && (
                <>
                  <span className="text-slate-600">·</span>
                  <span className="text-slate-400">{modeLabel}</span>
                </>
              )}
            </div>

            <h3
              className={`font-bold text-slate-100 mt-0.5 leading-snug ${
                compact ? 'text-sm' : 'text-base'
              }`}
            >
              {celebration.title}
            </h3>

            <p className="text-xs text-slate-300 mt-1 leading-relaxed">
              {celebration.message}
            </p>

            {(celebration.highlightPlayerName || typeof celebration.highlightScore === 'number') && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-200">
                {celebration.highlightPlayerName && (
                  <span>
                    Leader:{' '}
                    <strong className="text-white">{celebration.highlightPlayerName}</strong>
                  </span>
                )}
                {typeof celebration.highlightScore === 'number' && celebration.highlightScore > 0 && (
                  <span className={`font-bold tabular-nums ${palette.eyebrow}`}>
                    Target: {celebration.highlightScore.toLocaleString()} pts
                  </span>
                )}
              </div>
            )}

            {onPlayMode && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playButtonClick();
                    onPlayMode(targetMode);
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${palette.cta}`}
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>
                    {celebration.highlightScore
                      ? `Beat Score in ${GAME_MODE_RULES[targetMode].label}`
                      : `Play ${GAME_MODE_RULES[targetMode].label}`}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            soundEngine.playButtonClick();
            onDismiss(celebration.id);
          }}
          aria-label="Dismiss announcement"
          title="Dismiss"
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
