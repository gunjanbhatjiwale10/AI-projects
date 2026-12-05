/**
 * Tetris Arcade - First-Class Mobile Virtual Touch Controls
 * Features multi-touch support, auto-repeat (DAS/ARR), haptic feedback,
 * and high-contrast thumb-zone layout.
 */

import React, { useRef, useEffect } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowDown,
  RotateCw,
  RotateCcw,
  ChevronsDown,
  Repeat,
} from 'lucide-react';
import { ThemeConfig } from '../utils/themes';
import { triggerHapticFeedback } from '../utils/nativeBridge';

interface TouchControlsProps {
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onSoftDrop: () => void;
  onHardDrop: () => void;
  onRotateCW: () => void;
  onRotateCCW: () => void;
  onHold: () => void;
  themeConfig: ThemeConfig;
  hapticEnabled: boolean;
  canHold?: boolean;
  layout?: 'compact' | 'split' | 'classic';
  dasMs?: number;
  arrMs?: number;
}

export const TouchControls: React.FC<TouchControlsProps> = ({
  onMoveLeft,
  onMoveRight,
  onSoftDrop,
  onHardDrop,
  onRotateCW,
  onRotateCCW,
  onHold,
  themeConfig,
  hapticEnabled,
  canHold = true,
  layout = 'split',
  dasMs = 150,
  arrMs = 40,
}) => {
  const isGameboy = themeConfig.id === 'gameboy';

  // Haptic trigger (Capacitor Haptics on Android/iOS, navigator.vibrate on mobile web)
  const triggerHaptic = (duration = 15) => {
    if (!hapticEnabled) return;
    const intensity = duration >= 20 ? 'heavy' : duration >= 15 ? 'medium' : 'light';
    triggerHapticFeedback(intensity, duration);
  };

  // Helper hook for repeatable buttons (DAS + ARR)
  const useRepeatableAction = (action: () => void, isSoftDrop = false) => {
    const timerRef = useRef<number | null>(null);
    const intervalRef = useRef<number | null>(null);

    const stop = () => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (intervalRef.current) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };

    const start = (e: React.TouchEvent | React.MouseEvent) => {
      e.preventDefault();
      triggerHaptic(isSoftDrop ? 10 : 15);
      action(); // Immediate first action
      stop();

      const initialDelay = isSoftDrop ? 60 : dasMs;
      const repeatInterval = isSoftDrop ? 35 : arrMs;

      timerRef.current = window.setTimeout(() => {
        intervalRef.current = window.setInterval(() => {
          action();
          triggerHaptic(8);
        }, repeatInterval);
      }, initialDelay);
    };

    useEffect(() => {
      return () => stop();
    }, []);

    return {
      onTouchStart: start,
      onTouchEnd: stop,
      onTouchCancel: stop,
      onMouseDown: start,
      onMouseUp: stop,
      onMouseLeave: stop,
    };
  };

  const leftHandlers = useRepeatableAction(onMoveLeft);
  const rightHandlers = useRepeatableAction(onMoveRight);
  const softDropHandlers = useRepeatableAction(onSoftDrop, true);

  const handleHardDrop = (e: React.TouchEvent | React.MouseEvent) => {
    e.preventDefault();
    triggerHaptic(30);
    onHardDrop();
  };

  const handleRotateCW = (e: React.TouchEvent | React.MouseEvent) => {
    e.preventDefault();
    triggerHaptic(18);
    onRotateCW();
  };

  const handleRotateCCW = (e: React.TouchEvent | React.MouseEvent) => {
    e.preventDefault();
    triggerHaptic(18);
    onRotateCCW();
  };

  const handleHold = (e: React.TouchEvent | React.MouseEvent) => {
    e.preventDefault();
    if (!canHold) return;
    triggerHaptic(20);
    onHold();
  };

  const btnBaseClass = `touch-manipulation select-none active:scale-90 transition-transform flex items-center justify-center font-bold text-sm rounded-2xl shadow-md ${
    isGameboy
      ? 'bg-[#2b3820] text-[#9ba87b] active:bg-[#1e2816] border border-[#1e2816]'
      : 'bg-slate-800 text-slate-100 active:bg-slate-700 border border-slate-700'
  }`;

  return (
    <div className="w-full max-w-xl mx-auto px-3 py-2 flex items-center justify-between gap-4 select-none touch-none">
      {/* Left Hand: D-Pad Directional Cluster */}
      <div className="flex flex-col items-center gap-1.5">
        <div className="text-[10px] font-mono tracking-wider opacity-60 uppercase text-center w-full">
          Move & Drop
        </div>
        <div className="flex items-center gap-2">
          {/* Move Left */}
          <button
            {...leftHandlers}
            aria-label="Move Left"
            className={`${btnBaseClass} w-13 h-13 sm:w-15 sm:h-15`}
          >
            <ArrowLeft className="w-6 h-6" />
          </button>

          {/* Soft Drop */}
          <button
            {...softDropHandlers}
            aria-label="Soft Drop"
            className={`${btnBaseClass} w-13 h-13 sm:w-15 sm:h-15`}
          >
            <ArrowDown className="w-6 h-6" />
          </button>

          {/* Move Right */}
          <button
            {...rightHandlers}
            aria-label="Move Right"
            className={`${btnBaseClass} w-13 h-13 sm:w-15 sm:h-15`}
          >
            <ArrowRight className="w-6 h-6" />
          </button>
        </div>
      </div>

      {/* Center Utility: Hold Swap */}
      <div className="flex flex-col items-center justify-end pb-1">
        <button
          type="button"
          onTouchStart={handleHold}
          onMouseDown={handleHold}
          disabled={!canHold}
          aria-disabled={!canHold}
          aria-label={canHold ? 'Hold Piece' : 'Hold Piece Locked Until Current Piece Locks'}
          className={`${btnBaseClass} w-11 h-11 sm:w-12 sm:h-12 text-[10px] flex flex-col gap-0.5 ${
            !canHold
              ? 'opacity-40 cursor-not-allowed border-slate-700 text-slate-400'
              : isGameboy
              ? ''
              : 'bg-slate-800/80 text-amber-400 border-amber-500/40'
          }`}
        >
          <Repeat className={`w-4 h-4 ${canHold ? 'text-amber-400' : 'text-slate-500'}`} />
          <span className="text-[9px] font-mono leading-none">{canHold ? 'HOLD' : 'LOCK'}</span>
        </button>
      </div>

      {/* Right Hand: Action Buttons (Rotate CW/CCW, Hard Drop Slam) */}
      <div className="flex flex-col items-center gap-1.5">
        <div className="text-[10px] font-mono tracking-wider opacity-60 uppercase text-center w-full">
          Rotate & Slam
        </div>
        <div className="flex items-center gap-2">
          {/* Rotate CCW */}
          <button
            onTouchStart={handleRotateCCW}
            onMouseDown={handleRotateCCW}
            aria-label="Rotate Counter Clockwise"
            className={`${btnBaseClass} w-12 h-12 sm:w-13 sm:h-13 text-slate-300`}
            title="Rotate CCW (Z)"
          >
            <RotateCcw className="w-5 h-5" />
          </button>

          {/* Rotate CW (Primary Action) */}
          <button
            onTouchStart={handleRotateCW}
            onMouseDown={handleRotateCW}
            aria-label="Rotate Clockwise"
            className={`${btnBaseClass} w-14 h-14 sm:w-16 sm:h-16 ${
              isGameboy
                ? 'bg-[#1e2816] text-[#9ba87b]'
                : 'bg-cyan-600 hover:bg-cyan-500 text-white shadow-cyan-600/30'
            }`}
            title="Rotate CW (↑ / X)"
          >
            <RotateCw className="w-7 h-7" />
          </button>

          {/* Hard Drop Slam Button */}
          <button
            onTouchStart={handleHardDrop}
            onMouseDown={handleHardDrop}
            aria-label="Hard Drop Slam"
            className={`${btnBaseClass} w-13 h-13 sm:w-15 sm:h-15 ${
              isGameboy
                ? 'bg-[#2b3820] text-[#9ba87b]'
                : 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-600/30'
            }`}
            title="Hard Drop Slam (Space)"
          >
            <ChevronsDown className="w-7 h-7" />
          </button>
        </div>
      </div>
    </div>
  );
};
