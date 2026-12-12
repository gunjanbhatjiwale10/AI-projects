/**
 * Blocato® Arcade - Terms & Conditions Agreement Modal
 * Mandatory agreement to terms of service, privacy policy, trademark acknowledgement,
 * and 2-game guest limitation before gameplay can start.
 */

import React, { useState } from 'react';
import { ThemeConfig } from '../utils/themes';
import { soundEngine } from '../utils/soundEngine';
import { RELEASE_FEATURES } from '../config/releaseFeatures';
import {
  FileText,
  ShieldCheck,
  Check,
  AlertCircle,
  Gamepad2,
  Lock,
  Sparkles,
  ExternalLink,
} from 'lucide-react';

interface TermsModalProps {
  isOpen: boolean;
  onAccept: () => void;
  onDecline: () => void;
  themeConfig: ThemeConfig;
}

export const TermsModal: React.FC<TermsModalProps> = ({
  isOpen,
  onAccept,
  onDecline,
  themeConfig,
}) => {
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [agreedFairPlay, setAgreedFairPlay] = useState(false);
  const [agreedTrademark, setAgreedTrademark] = useState(false);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  if (!isOpen) return null;

  const isGameboy = themeConfig.id === 'gameboy';
  const allChecked = agreedTerms && agreedFairPlay && agreedTrademark;

  const handleSelectAll = (checked: boolean) => {
    soundEngine.playButtonClick();
    setAgreedTerms(checked);
    setAgreedFairPlay(checked);
    setAgreedTrademark(checked);
    setErrorNotice(null);
  };

  const handleConfirmAccept = () => {
    if (!allChecked) {
      soundEngine.playButtonClick();
      setErrorNotice('Please agree to all terms and conditions before starting the game.');
      return;
    }

    soundEngine.playLevelUp();
    try {
      localStorage.setItem('blocato_terms_agreed_v1', 'true');
      localStorage.setItem('blocato_terms_agreed_timestamp', new Date().toISOString());
    } catch {
      // fallback
    }
    onAccept();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md animate-fade-in">
      <div
        className={`w-full max-w-xl rounded-2xl flex flex-col max-h-[92vh] shadow-2xl overflow-hidden border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold font-arcade tracking-wide flex items-center">
                BLOCATO<span className="text-amber-400 text-xs ml-0.5">®</span> ARCADE TERMS
              </h2>
              <span className="text-[11px] text-slate-400 block -mt-0.5">
                Player agreement & legal conditions required before starting
              </span>
            </div>
          </div>
        </div>

        {/* Scrollable Terms Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs text-slate-300 leading-relaxed font-sans">
          <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-200 text-xs">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              <div>
                <strong>Player Agreement:</strong>{' '}
                {RELEASE_FEATURES.enforceGuestGameLimit
                  ? 'You must read and agree to all terms and conditions below before starting a game. Guests receive a free 2-game pass, after which sign-up is mandatory.'
                  : 'Blocato® Arcade is currently open Free-to-Play with unlimited gameplay across all 4 modes. Player accounts and cloud sync will arrive in an upcoming update.'}
              </div>
            </div>
          </div>

          {/* Section 1: Terms of Service & Access */}
          <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5" />
              <span>
                {RELEASE_FEATURES.enforceGuestGameLimit
                  ? '1. Terms of Service & 2-Game Guest Limit'
                  : '1. Terms of Service & Free-to-Play Access'}
              </span>
            </h3>
            <p className="text-slate-400">
              {RELEASE_FEATURES.enforceGuestGameLimit ? (
                <>
                  By accessing Blocato® Arcade, you agree to comply with all arcade rules. Guest players are allowed a trial of <strong>two (2) games</strong>. Following the completion of two games, player registration (sign up or sign in) is <strong>mandatory</strong>. Only authenticated candidates with verified profiles may access unlimited gameplay, daily challenges, and leaderboard ranking.
                </>
              ) : (
                <>
                  By accessing Blocato® Arcade, you agree to comply with all arcade rules. All four modes (Marathon, Sprint 40L, Ultra 2M, and Zen) are <strong>100% Free-to-Play</strong> with unlimited games, local high-score tracking, and custom pixel avatars saved on your device. Optional cloud accounts and global sync will be introduced in an upcoming update.
                </>
              )}
            </p>
          </div>

          {/* Section 2: Fair Play & Scoring */}
          <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
              <Gamepad2 className="w-3.5 h-3.5" />
              <span>2. Fair Play & Line Wipe Scoring Rule</span>
            </h3>
            <p className="text-slate-400">
              Gameplay scores are calculated strictly based on line wipes: <strong>1 line wipe awards 1x multiplier, 2 lines wipe awards 2x multiplier, 3 lines wipe awards 3x multiplier, and 4 lines (Quad Blocato) wipe awards 4x multiplier</strong> (scaled by game level, combos, and T-spins). Automated scripts, botting, or score memory tampering will result in immediate leaderboard disqualification.
            </p>
          </div>

          {/* Section 3: Proprietary Rights & Trademark */}
          <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-rose-400 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              <span>3. Proprietary Rights & Registered Trademark</span>
            </h3>
            <p className="text-slate-400">
              <strong>BLOCATO® is a proprietary registered trademark. © 2026 Gunjan Bhatjiwale. All Rights Reserved.</strong> Any unauthorized copying, cloning, rebranding, commercial distribution, or asset extraction of this software, name, brand, or design without prior written authorization is strictly prohibited under international copyright and intellectual property laws.
            </p>
          </div>

          {/* Section 4: Privacy & Authentication */}
          <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-purple-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>4. Privacy & Social Account Authentication</span>
            </h3>
            <p className="text-slate-400">
              We respect your privacy. Third-party authentication via Facebook, LinkedIn, X, Google Play Games, Apple App Store, or Email with optional mobile phone number is used exclusively for verified gamer identity, cloud score persistence, and security verification. Your credentials are encrypted and never sold or shared.
            </p>
          </div>

          {/* Explicit Checkboxes */}
          <div className="pt-2 border-t border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between pb-1">
              <span className="text-xs font-bold text-slate-200">Required Acknowledgements:</span>
              <button
                type="button"
                onClick={() => handleSelectAll(!allChecked)}
                className="text-[11px] text-cyan-400 hover:text-cyan-300 font-semibold"
              >
                {allChecked ? 'Deselect All' : 'Select All'}
              </button>
            </div>

            <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-slate-700 cursor-pointer select-none transition-all">
              <input
                type="checkbox"
                checked={agreedTerms}
                onChange={(e) => {
                  setAgreedTerms(e.target.checked);
                  setErrorNotice(null);
                  soundEngine.playButtonClick();
                }}
                className="mt-0.5 rounded border-slate-700 text-cyan-500 focus:ring-cyan-400 focus:ring-offset-0 bg-slate-900 w-4 h-4"
              />
              <span className="text-[11px] text-slate-300">
                I agree to the <strong>Blocato® Arcade Terms of Service</strong> and acknowledge that guest play is limited to 2 games, after which registration is mandatory.
              </span>
            </label>

            <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-slate-700 cursor-pointer select-none transition-all">
              <input
                type="checkbox"
                checked={agreedFairPlay}
                onChange={(e) => {
                  setAgreedFairPlay(e.target.checked);
                  setErrorNotice(null);
                  soundEngine.playButtonClick();
                }}
                className="mt-0.5 rounded border-slate-700 text-cyan-500 focus:ring-cyan-400 focus:ring-offset-0 bg-slate-900 w-4 h-4"
              />
              <span className="text-[11px] text-slate-300">
                I agree to the <strong>Fair Play & Line Wipe Scoring Rules</strong> (1 line 1x, 2 line 2x, 3 line 3x, 4 line 4x multiplier).
              </span>
            </label>

            <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-slate-700 cursor-pointer select-none transition-all">
              <input
                type="checkbox"
                checked={agreedTrademark}
                onChange={(e) => {
                  setAgreedTrademark(e.target.checked);
                  setErrorNotice(null);
                  soundEngine.playButtonClick();
                }}
                className="mt-0.5 rounded border-slate-700 text-cyan-500 focus:ring-cyan-400 focus:ring-offset-0 bg-slate-900 w-4 h-4"
              />
              <span className="text-[11px] text-slate-300">
                I acknowledge the <strong>Proprietary Registered Trademark Notice</strong> (BLOCATO® © 2026 Gunjan Bhatjiwale) and accept the Privacy Policy.
              </span>
            </label>
          </div>

          {errorNotice && (
            <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorNotice}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/70 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onDecline}
            className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors"
          >
            Decline & Exit
          </button>

          <button
            type="button"
            onClick={handleConfirmAccept}
            className={`px-6 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all shadow-lg active:scale-95 ${
              allChecked
                ? 'bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 shadow-cyan-500/25 cursor-pointer'
                : 'bg-slate-800 text-slate-500 cursor-not-allowed opacity-70'
            }`}
          >
            <Check className="w-4 h-4" />
            <span>Agree & Continue to Game</span>
          </button>
        </div>
      </div>
    </div>
  );
};
