/**
 * Blocato® Arcade - Adaptive Virtual Touch Controls
 * Supports both Portrait/Tablet Bottom Bar and Landscape 3-Column Handheld Side Clusters,
 * with multi-touch DAS/ARR auto-repeat, haptic feedback, and >= 44px WCAG touch targets.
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
  orientation?: 'bottom' | 'landscape_left' | 'landscape_right';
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
  orientation = 'bottom',
  dasMs = 150,
  arrMs = 40,
}) => {
  const isGameboy = themeConfig.id === 'gameboy';

  const triggerHaptic = (duration = 15) => {
    if (!hapticEnabled) return;
    const intensity = duration >= 20 ? 'heavy' : duration >= 15 ? 'medium' : 'light';
    triggerHapticFeedback(intensity, duration);
  };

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
      action();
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

  const btnBaseClass = `touch-manipulation select-none active:scale-95 transition-transform flex items-center justify-center font-bold text-sm rounded-2xl shadow-md min-w-[44px] min-h-[44px] ${
    isGameboy
      ? 'bg-[#2b3820] text-[#e4edd0] active:bg-[#1e2816] border-2 border-[#1e2816]'
      : 'bg-slate-800 text-slate-50 active:bg-slate-700 border border-slate-600'
  }`;

  // Landscape Left Cluster: D-Pad + Hold
  if (orientation === 'landscape_left') {
    return (
      <div
        aria-label="Movement touch controls"
        className="flex flex-col items-center gap-2 select-none touch-none w-full"
      >
        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            {...leftHandlers}
            aria-label="Move Left"
            className={`${btnBaseClass} w-12 h-12`}
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            {...rightHandlers}
            aria-label="Move Right"
            className={`${btnBaseClass} w-12 h-12`}
          >
            <ArrowRight className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            {...softDropHandlers}
            aria-label="Soft Drop"
            className={`${btnBaseClass} w-12 h-12`}
          >
            <ArrowDown className="w-5 h-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onTouchStart={handleHold}
            onMouseDown={handleHold}
            disabled={!canHold}
            aria-disabled={!canHold}
            aria-label={canHold ? 'Hold Piece' : 'Hold Piece Locked Until Current Piece Locks'}
            className={`${btnBaseClass} w-12 h-12 text-[10px] flex flex-col gap-0.5 ${
              !canHold
                ? 'opacity-45 cursor-not-allowed'
                : isGameboy
                ? ''
                : 'bg-slate-800 text-amber-300 border-amber-500/50'
            }`}
          >
            <Repeat className="w-4 h-4" aria-hidden="true" />
            <span className="text-[9px] font-mono leading-none">{canHold ? 'HOLD' : 'LOCK'}</span>
          </button>
        </div>
      </div>
    );
  }

  // Landscape Right Cluster: Rotate CCW / CW + Hard Drop Slam
  if (orientation === 'landscape_right') {
    return (
      <div
        aria-label="Rotation and drop touch controls"
        className="flex flex-col items-center gap-2 select-none touch-none w-full"
      >
        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            onTouchStart={handleRotateCCW}
            onMouseDown={handleRotateCCW}
            aria-label="Rotate Counter Clockwise"
            className={`${btnBaseClass} w-12 h-12`}
            title="Rotate CCW (Z)"
          >
            <RotateCcw className="w-5 h-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onTouchStart={handleRotateCW}
            onMouseDown={handleRotateCW}
            aria-label="Rotate Clockwise"
            className={`${btnBaseClass} w-13 h-13 ${
              isGameboy
                ? 'bg-[#1e2816] text-[#e4edd0]'
                : 'bg-cyan-600 hover:bg-cyan-500 text-white border-cyan-400/60 shadow-cyan-600/30'
            }`}
            title="Rotate CW"
          >
            <RotateCw className="w-6 h-6" aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          onTouchStart={handleHardDrop}
          onMouseDown={handleHardDrop}
          aria-label="Hard Drop Slam"
          className={`${btnBaseClass} w-full max-w-[112px] h-12 gap-1.5 ${
            isGameboy
              ? 'bg-[#2b3820] text-[#e4edd0]'
              : 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400/60 shadow-rose-600/30'
          }`}
          title="Hard Drop Slam (Space)"
        >
          <ChevronsDown className="w-5 h-5" aria-hidden="true" />
          <span className="text-[10px] font-mono uppercase tracking-wider">Drop</span>
        </button>
      </div>
    );
  }

  // Portrait / Tablet Bottom Bar
  return (
    <div
      aria-label="Gameplay touch controls"
      className="w-full max-w-xl mx-auto px-2 sm:px-3 py-1.5 flex items-center justify-between gap-2 sm:gap-4 select-none touch-none"
    >
      {/* Left Hand: D-Pad Directional Cluster */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          {...leftHandlers}
          aria-label="Move Left"
          className={`${btnBaseClass} w-12 h-12 sm:w-14 sm:h-14`}
        >
          <ArrowLeft className="w-5 h-5 sm:w-6 sm:h-6" aria-hidden="true" />
        </button>

        <button
          type="button"
          {...softDropHandlers}
          aria-label="Soft Drop"
          className={`${btnBaseClass} w-12 h-12 sm:w-14 sm:h-14`}
        >
          <ArrowDown className="w-5 h-5 sm:w-6 sm:h-6" aria-hidden="true" />
        </button>

        <button
          type="button"
          {...rightHandlers}
          aria-label="Move Right"
          className={`${btnBaseClass} w-12 h-12 sm:w-14 sm:h-14`}
        >
          <ArrowRight className="w-5 h-5 sm:w-6 sm:h-6" aria-hidden="true" />
        </button>
      </div>

      {/* Center Utility: Hold Swap */}
      <button
        type="button"
        onTouchStart={handleHold}
        onMouseDown={handleHold}
        disabled={!canHold}
        aria-disabled={!canHold}
        aria-label={canHold ? 'Hold Piece' : 'Hold Piece Locked Until Current Piece Locks'}
        className={`${btnBaseClass} w-11 h-11 sm:w-12 sm:h-12 text-[10px] flex flex-col gap-0.5 shrink-0 ${
          !canHold
            ? 'opacity-45 cursor-not-allowed'
            : isGameboy
            ? ''
            : 'bg-slate-800 text-amber-300 border-amber-500/50'
        }`}
      >
        <Repeat
          className={`w-4 h-4 ${
            isGameboy ? '' : canHold ? 'text-amber-300' : 'text-slate-400'
          }`}
          aria-hidden="true"
        />
        <span className="text-[9px] font-mono leading-none">{canHold ? 'HOLD' : 'LOCK'}</span>
      </button>

      {/* Right Hand: Action Buttons (Rotate CCW, Rotate CW, Hard Drop) */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onTouchStart={handleRotateCCW}
          onMouseDown={handleRotateCCW}
          aria-label="Rotate Counter Clockwise"
          className={`${btnBaseClass} w-11 h-11 sm:w-13 sm:h-13`}
          title="Rotate CCW (Z)"
        >
          <RotateCcw className="w-5 h-5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onTouchStart={handleRotateCW}
          onMouseDown={handleRotateCW}
          aria-label="Rotate Clockwise"
          className={`${btnBaseClass} w-13 h-13 sm:w-15 sm:h-15 ${
            isGameboy
              ? 'bg-[#1e2816] text-[#e4edd0]'
              : 'bg-cyan-600 hover:bg-cyan-500 text-white border-cyan-400/60 shadow-cyan-600/30'
          }`}
          title="Rotate CW"
        >
          <RotateCw className="w-6 h-6 sm:w-7 sm:h-7" aria-hidden="true" />
        </button>

        <button
          type="button"
          onTouchStart={handleHardDrop}
          onMouseDown={handleHardDrop}
          aria-label="Hard Drop Slam"
          className={`${btnBaseClass} w-12 h-12 sm:w-14 sm:h-14 ${
            isGameboy
              ? 'bg-[#2b3820] text-[#e4edd0]'
              : 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400/60 shadow-rose-600/30'
          }`}
          title="Hard Drop Slam (Space)"
        >
          <ChevronsDown className="w-6 h-6 sm:w-7 sm:h-7" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
