/**
 * Tetris Arcade - Hold Queue Component
 */

import React from 'react';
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

  return (
    <div
      onClick={canHold ? onHoldClick : undefined}
      title={canHold ? 'Click to Hold piece (C)' : 'Hold locked until next piece'}
      className={`p-3 rounded-xl flex flex-col items-center justify-between transition-all select-none ${
        canHold && holdPiece ? 'cursor-pointer hover:border-cyan-500/50' : ''
      } ${
        isGameboy
          ? 'bg-[#8b956d] border-2 border-[#2b3820] text-[#1e2816]'
          : 'bg-slate-900/80 border border-slate-800 text-slate-100 shadow-lg'
      }`}
      style={{ minWidth: '96px', minHeight: '110px' }}
    >
      <div className="flex items-center justify-between w-full mb-1">
        <span className="text-[11px] font-bold font-arcade tracking-wide opacity-80">
          HOLD
        </span>
        {!canHold && holdPiece && (
          <span className="text-[9px] font-mono text-amber-400 font-bold tracking-tight">
            LOCK
          </span>
        )}
      </div>

      <div className="w-16 h-16 flex items-center justify-center relative">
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
                  return <div key={`${rIdx}-${cIdx}`} className="w-3.5 h-3.5" />;
                }
                return (
                  <div
                    key={`${rIdx}-${cIdx}`}
                    className="w-3.5 h-3.5 rounded-xs relative"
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
          <span className="text-xs text-slate-500 font-mono italic">Empty</span>
        )}
      </div>

      <div className="text-[9px] text-slate-400 font-mono tracking-wider">
        KEY: <kbd className="px-1 py-0.5 bg-slate-800 rounded text-slate-300">C</kbd>
      </div>
    </div>
  );
};
