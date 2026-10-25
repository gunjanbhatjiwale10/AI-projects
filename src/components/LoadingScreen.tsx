/**
 * Blocato® Arcade - Loading & Stuck Recovery Screen
 * Retro 8-bit ROM boot sequence with emergency unfreeze & auto-recovery mechanism.
 */

import React, { useState, useEffect } from 'react';
import { RefreshCw, AlertTriangle, Play, Sparkles } from 'lucide-react';
import { soundEngine } from '../utils/soundEngine';

interface LoadingScreenProps {
  onLoaded: () => void;
  onEmergencyReset?: () => void;
}

export const LoadingScreen: React.FC<LoadingScreenProps> = ({
  onLoaded,
  onEmergencyReset,
}) => {
  const [progress, setProgress] = useState(15);
  const [statusText, setStatusText] = useState('BOOTING BLOCATO® ROM 1.0.4...');
  const [showStuckButton, setShowStuckButton] = useState(false);

  useEffect(() => {
    // Stage 1
    const t1 = setTimeout(() => {
      setProgress(45);
      setStatusText('INITIALIZING SUPER ROTATION SYSTEM (SRS)...');
    }, 400);

    // Stage 2
    const t2 = setTimeout(() => {
      setProgress(78);
      setStatusText('TUNING PROCEDURAL CHIPTUNE AUDIO & VOICE...');
    }, 850);

    // Stage 3
    const t3 = setTimeout(() => {
      setProgress(100);
      setStatusText('ARCADE READY! INSERT COIN.');
    }, 1250);

    // Completion
    const t4 = setTimeout(() => {
      onLoaded();
    }, 1500);

    // If still on screen after 3.5 seconds, display the Stuck / Emergency Reset action
    const tStuck = setTimeout(() => {
      setShowStuckButton(true);
    }, 3200);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      clearTimeout(t4);
      clearTimeout(tStuck);
    };
  }, [onLoaded]);

  const handleForceUnfreeze = () => {
    soundEngine.playLevelUp();
    if (onEmergencyReset) {
      onEmergencyReset();
    }
    onLoaded();
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#030712] flex flex-col items-center justify-center p-4 select-none text-slate-100">
      {/* Subtle CRT lines background */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(56,189,248,0.12),transparent_70%)]" />

      {/* Retro Arcade Cabinet Emblem */}
      <div className="relative z-10 flex flex-col items-center max-w-sm w-full text-center">
        {/* Animated Tetromino Blocks Grid */}
        <div className="grid grid-cols-4 gap-1 p-3 rounded-2xl bg-slate-900/90 border border-cyan-500/30 shadow-2xl shadow-cyan-500/20 mb-6">
          <div className="w-6 h-6 rounded bg-cyan-400 animate-pulse shadow-sm shadow-cyan-400" />
          <div className="w-6 h-6 rounded bg-amber-400 animate-bounce delay-100" />
          <div className="w-6 h-6 rounded bg-purple-500 animate-pulse delay-200" />
          <div className="w-6 h-6 rounded bg-rose-500 animate-bounce delay-300" />
          <div className="w-6 h-6 rounded bg-blue-500 animate-bounce delay-200" />
          <div className="w-6 h-6 rounded bg-emerald-500 animate-pulse delay-100" />
          <div className="w-6 h-6 rounded bg-orange-500 animate-bounce" />
          <div className="w-6 h-6 rounded bg-cyan-400 animate-pulse" />
        </div>

        {/* Title */}
        <h1 className="text-2xl sm:text-3xl font-extrabold font-arcade text-cyan-400 tracking-wider mb-1 flex items-center justify-center">
          BLOCATO<span className="text-amber-400 text-xs ml-1 font-sans">®</span>
          <span className="text-xs font-mono ml-2 py-0.5 px-1.5 rounded bg-cyan-500/20 text-cyan-300">
            ARCADE
          </span>
        </h1>

        <span className="text-[10px] font-mono text-slate-400 uppercase tracking-widest mb-6">
          REGISTERED TRADEMARK · ARCADE ENGINE
        </span>

        {/* Progress Bar */}
        <div className="w-full space-y-2 mb-4">
          <div className="w-full h-2.5 rounded-full bg-slate-950 border border-slate-800 overflow-hidden p-0.5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-blue-500 transition-all duration-300 shadow-sm shadow-cyan-500/50"
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="text-[11px] font-mono font-bold text-cyan-300 truncate tracking-wide">
            {statusText}
          </div>
        </div>

        {/* Emergency Stuck Button */}
        {showStuckButton && (
          <div className="mt-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs space-y-2 animate-fade-in w-full">
            <div className="flex items-center justify-center gap-1.5 font-bold text-amber-400">
              <AlertTriangle className="w-4 h-4" />
              <span>Game taking longer than usual?</span>
            </div>
            <p className="text-[11px] text-slate-300">
              Click below to force recover and unfreeze the game loop immediately.
            </p>
            <button
              onClick={handleForceUnfreeze}
              className="w-full py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 shadow-md shadow-amber-500/30 transition-all active:scale-95"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Force Unfreeze & Play</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
