/**
 * Tetris Arcade - Hold Queue Component (FE-004 hardened)
 * Accessible button with clear enabled/locked visual & screen-reader states.
 */

import React from 'react';
import { Lock } from 'lucide-react';
import { TetrominoType } from '../types/tetris';
import { TETROMINO_SHAPES } from '../utils/tetrisLogic';
import { ThemeConfig } from '../utils/themes';

interface HoldQueueProps {
  holdPiece: TetrominoType | null;
  canHold: boolean;
  themeConfig: ThemeConfig;
  onHoldClick?: () => void;
}

export const HoldQueue: React.FC<HoldQueueProps> = ({
  holdPiece,
  canHold,
  themeConfig,
  onHoldClick,
}) => {
  const isGameboy = themeConfig.id === 'gameboy';
  const shape = holdPiece ? TETROMINO_SHAPES[holdPiece][0] : null;
  const ariaLabel = !canHold
    ? holdPiece
      ? `Hold slot locked containing ${holdPiece} piece until current piece locks`
      : 'Hold locked until current piece locks'
    : holdPiece
    ? `Swap active piece with held ${holdPiece} piece`
    : 'Hold current piece';

  return (
    <button
      type="button"
      onClick={() => {
        if (canHold) {
          onHoldClick?.();
        }
      }}
      disabled={!canHold}
      aria-disabled={!canHold}
      aria-label={ariaLabel}
      title={canHold ? 'Hold or swap piece (C / Shift)' : 'Hold locked until current piece locks'}
      className={`p-1.5 sm:p-2.5 md:p-3 rounded-xl flex flex-col items-center justify-between transition-all select-none w-14 sm:w-20 md:w-24 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
        canHold
          ? 'cursor-pointer hover:border-cyan-500/60 active:scale-95'
          : 'cursor-not-allowed opacity-70'
      } ${
        isGameboy
          ? 'bg-[#8b956d] border-2 border-[#2b3820] text-[#1e2816]'
          : canHold
          ? 'bg-slate-900/80 border border-slate-700 text-slate-100 shadow-lg'
          : 'bg-slate-900/60 border border-amber-500/30 text-slate-300 shadow-md'
      }`}
    >
      <div className="flex items-center justify-between w-full mb-1">
        <span className="text-[11px] font-bold font-arcade tracking-wide opacity-90">
          HOLD
        </span>
        {!canHold ? (
          <span className="inline-flex items-center gap-0.5 text-[9px] font-mono text-amber-400 font-bold tracking-tight">
            <Lock className="w-2.5 h-2.5" aria-hidden="true" />
            LOCK
          </span>
        ) : (
          <span className="text-[9px] font-mono text-emerald-400 font-semibold tracking-tight">
            RDY
          </span>
        )}
      </div>

      <div className="w-12 h-12 sm:w-16 sm:h-16 flex items-center justify-center relative">
        {shape && holdPiece ? (
          <div
            className={`grid gap-[2px] transition-opacity ${
              !canHold ? 'opacity-40 grayscale' : 'opacity-100'
            }`}
            style={{
              gridTemplateColumns: `repeat(${shape[0].length}, minmax(0, 1fr))`,
            }}
          >
            {shape.map((row, rIdx) =>
              row.map((cell, cIdx) => {
                const color = themeConfig.colors[holdPiece];
                if (!cell) {
                  return <div key={`${rIdx}-${cIdx}`} className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5" />;
                }
                return (
                  <div
                    key={`${rIdx}-${cIdx}`}
                    className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 rounded-xs relative"
                    style={{
                      backgroundColor: color.primary,
                      boxShadow: color.glow ? `0 0 6px ${color.glow}` : undefined,
                    }}
                  >
                    <div className="absolute inset-0 border-t border-l border-white/40 rounded-xs" />
                    <div className="absolute inset-0 border-b border-r border-black/40 rounded-xs" />
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <span className="text-[11px] text-slate-500 font-mono">
            {canHold ? 'Empty' : 'Locked'}
          </span>
        )}
      </div>

      <div className="text-[9px] text-slate-400 font-mono tracking-wider">
        KEY: <kbd className="px-1 py-0.5 bg-slate-800 rounded text-slate-300">C</kbd>
      </div>
    </button>
  );
};
