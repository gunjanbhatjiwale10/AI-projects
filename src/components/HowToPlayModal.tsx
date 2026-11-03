/**
 * Tetris Arcade - How to Play & Controls Guide
 */

import React from 'react';
import { X, Keyboard, Smartphone, Award, Lightbulb } from 'lucide-react';
import { ThemeConfig } from '../utils/themes';

interface HowToPlayModalProps {
  isOpen: boolean;
  onClose: () => void;
  themeConfig: ThemeConfig;
}

export const HowToPlayModal: React.FC<HowToPlayModalProps> = ({
  isOpen,
  onClose,
  themeConfig,
}) => {
  if (!isOpen) return null;

  const isGameboy = themeConfig.id === 'gameboy';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div
        className={`w-full max-w-lg rounded-2xl flex flex-col max-h-[90vh] shadow-2xl overflow-hidden border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800/80">
          <div className="flex items-center gap-1.5">
            <h2 className="text-base sm:text-lg font-bold font-arcade tracking-wide text-cyan-400">
              BLOCATO<span className="text-amber-400 text-xs">®</span> GUIDE
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 text-xs text-slate-300 leading-relaxed">
          {/* Keyboard Controls */}
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
              <Keyboard className="w-4 h-4 text-cyan-400" />
              <span>Keyboard Controls</span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between">
                <span>Move Left / Right</span>
                <div className="flex gap-1">
                  <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-[11px]">←</kbd>
                  <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-[11px]">→</kbd>
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between">
                <span>Soft Drop</span>
                <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-[11px]">↓ / S</kbd>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between">
                <span>Hard Drop (Slam)</span>
                <kbd className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 font-mono text-[11px]">Space</kbd>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between">
                <span>Rotate CW</span>
                <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-[11px]">↑ / X</kbd>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between">
                <span>Rotate CCW</span>
                <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-[11px]">Z / Ctrl</kbd>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between">
                <span>Hold Piece</span>
                <kbd className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 font-mono text-[11px]">C / Shift</kbd>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between">
                <span>Pause Game</span>
                <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[11px]">P / Esc</kbd>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between">
                <span>Quick Restart</span>
                <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[11px]">R</kbd>
              </div>
            </div>
          </div>

          {/* Touch & Mobile Ergonomics */}
          <div className="pt-3 border-t border-slate-800/80">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
              <Smartphone className="w-4 h-4 text-cyan-400" />
              <span>Touch & Gestures (Mobile Friendly)</span>
            </div>

            <div className="space-y-2 bg-slate-950/60 p-3 rounded-xl border border-slate-800">
              <div className="flex items-start gap-2">
                <span className="font-bold text-cyan-400 font-mono">D-Pad:</span>
                <span>Use on-screen buttons on mobile for left, right, soft drop, rotate, and slam.</span>
              </div>
              <div className="flex items-start gap-2">
                <span className="font-bold text-cyan-400 font-mono">Gestures:</span>
                <span>Swipe left/right on matrix to move; flick down quickly to hard drop slam; tap matrix to rotate; swipe up to hold.</span>
              </div>
            </div>
          </div>

          {/* Scoring & Guideline Bonuses */}
          <div className="pt-3 border-t border-slate-800/80">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
              <Award className="w-4 h-4 text-amber-400" />
              <span>Line Wipe Scoring Multipliers</span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="p-2 rounded-lg bg-slate-950/60 border border-slate-800">
                <span className="text-slate-400 block font-semibold">1 Line Wipe (1x):</span>
                <strong className="text-cyan-300 font-mono">100 × Level pts (1x)</strong>
              </div>
              <div className="p-2 rounded-lg bg-slate-950/60 border border-slate-800">
                <span className="text-slate-400 block font-semibold">2 Line Wipe (2x):</span>
                <strong className="text-sky-300 font-mono">200 × Level pts (2x)</strong>
              </div>
              <div className="p-2 rounded-lg bg-slate-950/60 border border-slate-800">
                <span className="text-slate-400 block font-semibold">3 Line Wipe (3x):</span>
                <strong className="text-purple-300 font-mono">300 × Level pts (3x)</strong>
              </div>
              <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/30">
                <span className="text-amber-400 block font-bold">4 Line Wipe (4x Quad):</span>
                <strong className="text-amber-300 font-mono">400 × Level pts (4x + B2B)</strong>
              </div>
            </div>
            <p className="text-[10px] text-cyan-400 font-mono mt-1.5">
              * Score is calculated after line wipes only. Points are not awarded for dropping objects.
            </p>
          </div>

          {/* Pro Tips */}
          <div className="pt-3 border-t border-slate-800/80">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
              <Lightbulb className="w-4 h-4 text-yellow-400" />
              <span>Pro Mechanics</span>
            </div>

            <ul className="list-disc list-inside space-y-1.5 text-slate-400 text-[11px]">
              <li>
                <strong className="text-slate-200">Super Rotation System (SRS):</strong> Pieces kick off walls and floors when rotating near tight obstacles.
              </li>
              <li>
                <strong className="text-slate-200">Lock Delay:</strong> Once a piece touches the ground, you have 0.5s to slide or rotate it before it locks.
              </li>
              <li>
                <strong className="text-slate-200">Back-to-Back:</strong> Consecutive Blocato quads or T-Spins earn a +50% score multiplier!
              </li>
            </ul>
          </div>

          {/* Legal Registered Trademark Notice */}
          <div className="pt-3 border-t border-slate-800/80 text-[10px] text-slate-500 font-mono leading-normal">
            <p className="font-semibold text-slate-400 mb-0.5">TRADEMARK & LEGAL NOTICE:</p>
            <p>
              BLOCATO® is a registered trademark of Gunjan Bhatjiwale. All rights reserved. 
              The unique name, branding, sound design, and presentation are protected under trademark and copyright laws. 
              Unauthorized copying, cloning, or distribution is strictly prohibited without prior written permission.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-800/80 bg-slate-950/50 flex justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-xs font-bold bg-cyan-600 hover:bg-cyan-500 text-white transition-colors"
          >
            Got It!
          </button>
        </div>
      </div>
    </div>
  );
};
