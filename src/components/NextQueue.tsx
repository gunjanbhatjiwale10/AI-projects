/**
 * Tetris Arcade - Next Queue Preview Component
 * Displays the upcoming 3 to 5 tetrominoes.
 */

import React from 'react';
import { TetrominoType } from '../types/tetris';
import { TETROMINO_SHAPES } from '../utils/tetrisLogic';
import { ThemeConfig } from '../utils/themes';

interface NextQueueProps {
  queue: TetrominoType[];
  themeConfig: ThemeConfig;
  count?: number;
}

export const NextQueue: React.FC<NextQueueProps> = ({
  queue,
  themeConfig,
  count = 4,
}) => {
  const isGameboy = themeConfig.id === 'gameboy';
  const displayedPieces = queue.slice(0, count);

  return (
    <div
      className={`p-1.5 sm:p-2.5 md:p-3 rounded-xl flex flex-col items-center gap-1.5 sm:gap-2 select-none w-14 sm:w-20 md:w-24 shrink-0 ${
        isGameboy
          ? 'bg-[#8b956d] border-2 border-[#2b3820] text-[#1e2816]'
          : 'bg-slate-900/80 border border-slate-800 text-slate-100 shadow-lg'
      }`}
    >
      <span className="text-[11px] font-bold font-arcade tracking-wide opacity-80 mb-1 self-start">
        NEXT
      </span>

      <div className="flex flex-col items-center gap-2.5 w-full">
        {displayedPieces.map((piece, pIdx) => {
          const shape = TETROMINO_SHAPES[piece][0];
          const color = themeConfig.colors[piece];
          const isPrimaryNext = pIdx === 0;

          return (
            <div
              key={pIdx}
              className={`w-14 h-12 flex items-center justify-center transition-all ${
                isPrimaryNext ? 'scale-100 opacity-100' : 'scale-85 opacity-75'
              }`}
            >
              <div
                className="grid gap-[2px]"
                style={{
                  gridTemplateColumns: `repeat(${shape[0].length}, minmax(0, 1fr))`,
                }}
              >
                {shape.map((row, rIdx) =>
                  row.map((cell, cIdx) => {
                    if (!cell) {
                      return <div key={`${rIdx}-${cIdx}`} className="w-3 h-3" />;
                    }
                    return (
                      <div
                        key={`${rIdx}-${cIdx}`}
                        className="w-3 h-3 rounded-xs relative"
                        style={{
                          backgroundColor: color.primary,
                          boxShadow: isPrimaryNext && color.glow ? `0 0 6px ${color.glow}` : undefined,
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
