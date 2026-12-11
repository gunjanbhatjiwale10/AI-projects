/**
 * Blocato® Arcade - Next Queue Preview Component
 * Displays upcoming tetrominoes with adaptive compact/desktop sizing and high contrast.
 */

import React from 'react';
import { TetrominoType } from '../types/tetris';
import { TETROMINO_SHAPES } from '../utils/tetrisLogic';
import { ThemeConfig } from '../utils/themes';

interface NextQueueProps {
  queue: TetrominoType[];
  themeConfig: ThemeConfig;
  count?: number;
  compact?: boolean;
}

export const NextQueue: React.FC<NextQueueProps> = ({
  queue,
  themeConfig,
  count = 4,
  compact = false,
}) => {
  const isGameboy = themeConfig.id === 'gameboy';
  const displayedPieces = queue.slice(0, count);
  const cellClass = compact ? 'w-2 h-2 sm:w-2.5 sm:h-2.5' : 'w-3 h-3 sm:w-3.5 sm:h-3.5';

  return (
    <div
      aria-label={`Next ${displayedPieces.length} pieces`}
      className={`rounded-xl flex flex-col items-center select-none shrink-0 ${
        compact ? 'p-1.5 gap-1 w-14 sm:w-18' : 'p-2.5 md:p-3 gap-2 w-20 md:w-28'
      } ${
        isGameboy
          ? 'bg-[#9ba87b] border-2 border-[#1e2816] text-[#1e2816]'
          : 'bg-slate-900/90 border border-slate-600 text-slate-100 shadow-lg'
      }`}
    >
      <span
        className={`${
          compact ? 'text-[9px]' : 'text-[11px]'
        } font-bold font-arcade tracking-wide self-start`}
      >
        NEXT
      </span>

      <div className={`flex flex-col items-center w-full ${compact ? 'gap-1.5' : 'gap-2.5'}`}>
        {displayedPieces.map((piece, pIdx) => {
          const shape = TETROMINO_SHAPES[piece][0];
          const color = themeConfig.colors[piece];
          const isPrimaryNext = pIdx === 0;

          return (
            <div
              key={`${piece}-${pIdx}`}
              className={`${
                compact ? 'w-10 h-8 sm:w-12 sm:h-10' : 'w-14 h-12 sm:w-16 sm:h-12'
              } flex items-center justify-center ${
                isPrimaryNext ? 'scale-100 opacity-100' : 'scale-90 opacity-85'
              }`}
            >
              <div
                className="grid gap-[1.5px]"
                style={{
                  gridTemplateColumns: `repeat(${shape[0].length}, minmax(0, 1fr))`,
                }}
              >
                {shape.map((row, rIdx) =>
                  row.map((cell, cIdx) => {
                    if (!cell) {
                      return <div key={`${rIdx}-${cIdx}`} className={cellClass} />;
                    }
                    return (
                      <div
                        key={`${rIdx}-${cIdx}`}
                        className={`${cellClass} rounded-xs relative`}
                        style={{
                          backgroundColor: color.primary,
                          boxShadow:
                            isPrimaryNext && color.glow ? `0 0 6px ${color.glow}` : undefined,
                        }}
                      >
                        <div className="absolute inset-0 border-t border-l border-white/40 rounded-xs" />
                        <div className="absolute inset-0 border-b border-r border-black/40 rounded-xs" />
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
