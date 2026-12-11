/**
 * Blocato® Arcade - Hold Queue Component (FE-004 hardened)
 * Accessible button with responsive compact/desktop sizing and all-theme high contrast.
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
  compact?: boolean;
}

export const HoldQueue: React.FC<HoldQueueProps> = ({
  holdPiece,
  canHold,
  themeConfig,
  onHoldClick,
  compact = false,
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

  const cellClass = compact ? 'w-2 h-2 sm:w-2.5 sm:h-2.5' : 'w-3 h-3 sm:w-3.5 sm:h-3.5';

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
      className={`rounded-xl flex flex-col items-center justify-between transition-all select-none shrink-0 min-h-[44px] ${
        compact ? 'p-1.5 w-14 sm:w-18' : 'p-2.5 md:p-3 w-20 md:w-28'
      } ${
        canHold
          ? 'cursor-pointer hover:border-cyan-400 active:scale-95'
          : 'cursor-not-allowed opacity-75'
      } ${
        isGameboy
          ? 'bg-[#9ba87b] border-2 border-[#1e2816] text-[#1e2816]'
          : canHold
          ? 'bg-slate-900/90 border border-slate-600 text-slate-100 shadow-lg'
          : 'bg-slate-900/75 border border-amber-500/40 text-slate-200 shadow-md'
      }`}
    >
      <div className="flex items-center justify-between w-full gap-1 mb-1">
        <span className={`${compact ? 'text-[9px]' : 'text-[11px]'} font-bold font-arcade tracking-wide`}>
          HOLD
        </span>
        {!canHold ? (
          <span
            className={`inline-flex items-center gap-0.5 text-[9px] font-mono font-bold tracking-tight ${
              isGameboy ? 'text-[#1e2816]' : 'text-amber-300'
            }`}
          >
            <Lock className="w-2.5 h-2.5" aria-hidden="true" />
            {!compact && 'LOCK'}
          </span>
        ) : (
          !compact && (
            <span
              className={`text-[9px] font-mono font-semibold tracking-tight ${
                isGameboy ? 'text-[#1e2816]' : 'text-emerald-300'
              }`}
            >
              RDY
            </span>
          )
        )}
      </div>

      <div
        className={`${
          compact ? 'w-10 h-10 sm:w-12 sm:h-12' : 'w-14 h-14 sm:w-16 sm:h-16'
        } flex items-center justify-center relative`}
      >
        {shape && holdPiece ? (
          <div
            className={`grid gap-[1.5px] transition-opacity ${
              !canHold ? 'opacity-45 grayscale' : 'opacity-100'
            }`}
            style={{
              gridTemplateColumns: `repeat(${shape[0].length}, minmax(0, 1fr))`,
            }}
          >
            {shape.map((row, rIdx) =>
              row.map((cell, cIdx) => {
                const color = themeConfig.colors[holdPiece];
                if (!cell) {
                  return <div key={`${rIdx}-${cIdx}`} className={cellClass} />;
                }
                return (
                  <div
                    key={`${rIdx}-${cIdx}`}
                    className={`${cellClass} rounded-xs relative`}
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
          <span
            className={`text-[10px] font-mono ${
              isGameboy ? 'text-[#2b3820]' : 'text-slate-400'
            }`}
          >
            {canHold ? 'Empty' : 'Locked'}
          </span>
        )}
      </div>

      {!compact && (
        <div
          className={`text-[9px] font-mono tracking-wider mt-1 ${
            isGameboy ? 'text-[#1e2816]' : 'text-slate-300'
          }`}
        >
          KEY:{' '}
          <kbd
            className={`px-1 py-0.5 rounded font-bold ${
              isGameboy ? 'bg-[#2b3820] text-[#e4edd0]' : 'bg-slate-800 text-slate-100'
            }`}
          >
            C
          </kbd>
        </div>
      )}
    </button>
  );
};
