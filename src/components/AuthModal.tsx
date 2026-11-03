/**
 * Blocato® Arcade - Sign In & Sign Up Modal
 * Supports Facebook, LinkedIn, X, Google Play Store, Apple App Store, and Email with optional Mobile Number.
 */

import React, { useState } from 'react';
import { AuthProvider, AuthUser } from '../types/auth';
import {
  SOCIAL_PROVIDERS,
  signInWithSocial,
  signUpWithEmail,
  signInWithEmail,
} from '../utils/auth';
import { soundEngine } from '../utils/soundEngine';
import {
  X as CloseIcon,
  Mail,
  Lock,
  Phone,
  User,
  CheckCircle,
  AlertCircle,
  Gamepad2,
  Smartphone,
  Sparkles,
  ArrowRight,
  FileText,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { ThemeConfig } from '../utils/themes';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess: (user: AuthUser) => void;
  themeConfig: ThemeConfig;
  initialMode?: 'signin' | 'signup';
  isMandatory?: boolean;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onAuthSuccess,
  themeConfig,
  initialMode = 'signin',
  isMandatory = false,
}) => {
  const [tab, setTab] = useState<'signin' | 'signup'>(isMandatory ? 'signup' : initialMode);

  // Form fields
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phoneNumber, setPhoneNumber] = useState(''); // Optional mobile number
  const [selectedSocial, setSelectedSocial] = useState<AuthProvider | null>(null);
  const [socialUsername, setSocialUsername] = useState('');
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [showTermsDetails, setShowTermsDetails] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const isGameboy = themeConfig.id === 'gameboy';

  // Handle Social Sign-in click
  const handleSocialClick = (provider: AuthProvider) => {
    soundEngine.playButtonClick();
    setSelectedSocial(provider);
    setError(null);
  };

  // Confirm Social Login
  const handleConfirmSocialLogin = (provider: AuthProvider) => {
    soundEngine.playButtonClick();

    if (!agreedTerms) {
      setError('Please review and check the Terms & Conditions agreement below before signing in.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      setTimeout(() => {
        const user = signInWithSocial(provider, socialUsername, phoneNumber);
        try {
          localStorage.setItem('blocato_terms_agreed_v1', 'true');
        } catch {
          // ignore
        }
        soundEngine.playLevelUp();
        setLoading(false);
        onAuthSuccess(user);
        onClose();
      }, 400);
    } catch {
      setLoading(false);
      setError('Unable to authenticate with ' + provider);
    }
  };

  // Handle Email Submit (Sign In or Sign Up)
  const handleEmailSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    soundEngine.playButtonClick();
    setError(null);

    if (!agreedTerms) {
      setError('Please review and check the Terms & Conditions agreement below before signing in.');
      return;
    }

    if (!email.trim() || !password.trim()) {
      setError('Please provide both email and password.');
      return;
    }

    if (password.length < 4) {
      setError('Password should be at least 4 characters.');
      return;
    }

    setLoading(true);

    try {
      setTimeout(() => {
        let user: AuthUser;
        if (tab === 'signup') {
          user = signUpWithEmail(name, email, password, phoneNumber);
        } else {
          user = signInWithEmail(email, password);
        }
        try {
          localStorage.setItem('blocato_terms_agreed_v1', 'true');
        } catch {
          // ignore
        }
        soundEngine.playLevelUp();
        setLoading(false);
        onAuthSuccess(user);
        onClose();
      }, 400);
    } catch {
      setLoading(false);
      setError('Authentication failed. Please check your credentials.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-sm animate-fade-in">
      <div
        className={`w-full max-w-md rounded-2xl flex flex-col shadow-2xl overflow-hidden border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Gamepad2 className="w-5 h-5 text-cyan-400" />
            <div>
              <h2 className="text-base sm:text-lg font-bold font-arcade tracking-wide flex items-center">
                BLOCATO<span className="text-cyan-400 text-xs ml-0.5">®</span> ACCOUNT
              </h2>
              <span className="text-[11px] text-slate-400 block -mt-0.5">
                Cloud save, leaderboard verified badges & social ranks
              </span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <CloseIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Mandatory Sign In Notice if guest games exceeded */}
        {isMandatory && (
          <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
            <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <strong className="text-amber-300 block font-bold">Mandatory Registration Required</strong>
              <span>You have completed your 2 free guest games. Sign in or register below to continue playing. Only signed-in candidates are eligible to play!</span>
            </div>
          </div>
        )}

        {/* Tab Toggle: Sign In vs Sign Up */}
        <div className="flex border-b border-slate-800 bg-slate-950/40 p-1">
          <button
            onClick={() => {
              setTab('signin');
              setSelectedSocial(null);
              setError(null);
            }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
              tab === 'signin'
                ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign In
          </button>
          <button
            onClick={() => {
              setTab('signup');
              setSelectedSocial(null);
              setError(null);
            }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
              tab === 'signup'
                ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Create Account (Sign Up)
          </button>
        </div>

        {/* Body Content */}
        <div className="p-4 sm:p-5 overflow-y-auto max-h-[75vh] space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {/* Social Provider Modal / Quick Connect View */}
          {selectedSocial ? (
            <div className="p-4 rounded-xl bg-slate-950/80 border border-cyan-500/30 space-y-3 animate-fade-in">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-cyan-400 uppercase font-mono flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  Connect with {selectedSocial.toUpperCase()}
                </span>
                <button
                  onClick={() => setSelectedSocial(null)}
                  className="text-xs text-slate-400 hover:text-slate-200"
                >
                  Change Provider
                </button>
              </div>

              <p className="text-xs text-slate-300">
                Register or log in via your {selectedSocial === 'playstore' ? 'Google Play Store / Games' : selectedSocial === 'appstore' ? 'Apple App Store ID' : selectedSocial === 'x' ? 'X account' : selectedSocial === 'facebook' ? 'Facebook account' : 'LinkedIn account'}.
              </p>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Gamer Handle / Username:
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 text-xs font-mono">
                    @
                  </span>
                  <input
                    type="text"
                    value={socialUsername}
                    onChange={(e) => setSocialUsername(e.target.value)}
                    placeholder="e.g. SpeedDemon99"
                    className="w-full pl-7 pr-3 py-2 text-xs rounded-lg bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold text-slate-300">
                    Mobile Number:
                  </label>
                  <span className="text-[10px] text-cyan-400 font-mono font-medium">
                    (Optional)
                  </span>
                </div>
                <div className="relative">
                  <Phone className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="tel"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="+1 (555) 000-0000"
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <span className="text-[10px] text-slate-500 mt-1 block">
                  Used for optional 2FA recovery & SMS score tournament alerts.
                </span>
              </div>

              {/* Terms and Conditions Agreement during Sign In / Sign Up */}
              <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-left space-y-2">
                <label className="flex items-start gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={agreedTerms}
                    onChange={(e) => setAgreedTerms(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-cyan-400 focus:ring-offset-0 cursor-pointer"
                  />
                  <span className="text-[11px] text-slate-300 leading-tight">
                    I agree to the <strong className="text-cyan-400">Blocato® Terms & Conditions</strong> and Fair Play line wipe scoring rules (1x, 2x, 3x, 4x multipliers).
                  </span>
                </label>

                <button
                  type="button"
                  onClick={() => setShowTermsDetails(!showTermsDetails)}
                  className="w-full flex items-center justify-between text-[10px] font-mono text-cyan-400 hover:text-cyan-300 pt-1 border-t border-slate-800/80"
                >
                  <span className="flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 text-emerald-400" />
                    <span>{showTermsDetails ? 'Hide Terms Summary' : 'Read Key Terms & Rules'}</span>
                  </span>
                  {showTermsDetails ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>

                {showTermsDetails && (
                  <div className="text-[10px] text-slate-400 space-y-1.5 pt-1.5 border-t border-slate-800/50">
                    <p className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" />
                      <span><strong>2-Game Guest Limit:</strong> Registration is mandatory after 2 games to preserve leaderboard integrity.</span>
                    </p>
                    <p className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                      <span><strong>Scoring System:</strong> Line wipe points = 1 line 1x, 2 lines 2x, 3 lines 3x, 4 lines 4x.</span>
                    </p>
                    <p className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                      <span><strong>Account Security:</strong> Your gamer ID and cloud high scores are protected across devices.</span>
                    </p>
                  </div>
                )}
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedSocial(null)}
                  className="px-3 py-2 text-xs text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmSocialLogin(selectedSocial)}
                  disabled={loading || !agreedTerms}
                  className={`flex-1 py-2 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-md transition-all ${
                    agreedTerms
                      ? 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-cyan-500/20'
                      : 'bg-slate-800 text-slate-500 cursor-not-allowed opacity-60'
                  }`}
                >
                  {loading ? (
                    <span>Connecting...</span>
                  ) : (
                    <>
                      <CheckCircle className="w-3.5 h-3.5" />
                      <span>Confirm & Play</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* 1. Fast Social Sign-In Grid */}
              <div className="space-y-2">
                <span className="text-[11px] font-mono uppercase text-slate-400 tracking-wider block">
                  Fast Social Registration & Login:
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {/* Google Play Store */}
                  <button
                    type="button"
                    onClick={() => handleSocialClick('playstore')}
                    className="p-2.5 rounded-xl border border-emerald-500/30 bg-emerald-950/20 hover:bg-emerald-950/40 hover:border-emerald-500/60 text-left flex items-center gap-2.5 transition-all group"
                  >
                    <div className="w-7 h-7 rounded-lg bg-emerald-500 flex items-center justify-center text-slate-950 font-bold shrink-0 shadow-sm shadow-emerald-500/30">
                      <Gamepad2 className="w-4 h-4 fill-current" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-100 group-hover:text-emerald-300 truncate">
                        Google Play Games
                      </div>
                      <div className="text-[10px] text-emerald-400/80 truncate">
                        Android & Cloud Saves
                      </div>
                    </div>
                  </button>

                  {/* Apple App Store */}
                  <button
                    type="button"
                    onClick={() => handleSocialClick('appstore')}
                    className="p-2.5 rounded-xl border border-slate-700 bg-slate-950 hover:bg-slate-800/80 hover:border-slate-500 text-left flex items-center gap-2.5 transition-all group"
                  >
                    <div className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center text-slate-950 font-bold shrink-0">
                      <Smartphone className="w-4 h-4 fill-current" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-100 group-hover:text-cyan-300 truncate">
                        Apple App Store
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        iOS & Game Center
                      </div>
                    </div>
                  </button>

                  {/* X (formerly Twitter) */}
                  <button
                    type="button"
                    onClick={() => handleSocialClick('x')}
                    className="p-2.5 rounded-xl border border-slate-800 bg-black hover:bg-slate-900 hover:border-slate-600 text-left flex items-center gap-2.5 transition-all group"
                  >
                    <div className="w-7 h-7 rounded-lg bg-white flex items-center justify-center text-black font-black text-sm shrink-0">
                      𝕏
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-100 group-hover:text-cyan-300 truncate">
                        Sign in with X
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        Share & brag scores
                      </div>
                    </div>
                  </button>

                  {/* Facebook */}
                  <button
                    type="button"
                    onClick={() => handleSocialClick('facebook')}
                    className="p-2.5 rounded-xl border border-blue-600/30 bg-blue-950/20 hover:bg-blue-950/40 hover:border-blue-500/60 text-left flex items-center gap-2.5 transition-all group"
                  >
                    <div className="w-7 h-7 rounded-lg bg-[#1877F2] flex items-center justify-center text-white font-bold text-sm shrink-0">
                      f
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-100 group-hover:text-blue-300 truncate">
                        Facebook Gaming
                      </div>
                      <div className="text-[10px] text-blue-400/80 truncate">
                        Challenge friends
                      </div>
                    </div>
                  </button>

                  {/* LinkedIn */}
                  <button
                    type="button"
                    onClick={() => handleSocialClick('linkedin')}
                    className="sm:col-span-2 p-2.5 rounded-xl border border-sky-600/30 bg-sky-950/20 hover:bg-sky-950/40 hover:border-sky-500/60 text-left flex items-center gap-2.5 transition-all group"
                  >
                    <div className="w-7 h-7 rounded-lg bg-[#0A66C2] flex items-center justify-center text-white font-bold text-xs shrink-0">
                      in
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-100 group-hover:text-sky-300 truncate">
                        LinkedIn Gaming
                      </div>
                      <div className="text-[10px] text-sky-400/80 truncate">
                        Connect professional arcade scores & tournament rankings
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              {/* Divider */}
              <div className="relative flex items-center justify-center my-3">
                <div className="border-t border-slate-800 w-full" />
                <span className="bg-slate-900 px-3 text-[10px] font-mono uppercase text-slate-500">
                  Or with email & mobile
                </span>
                <div className="border-t border-slate-800 w-full" />
              </div>

              {/* 2. Email & Password Form */}
              <form onSubmit={handleEmailSubmit} className="space-y-3">
                {tab === 'signup' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Display Name:
                    </label>
                    <div className="relative">
                      <User className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                      <input
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Your Arcade Handle"
                        className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Email Address:
                  </label>
                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="player@example.com"
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Password:
                  </label>
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                </div>

                {/* Optional Mobile Phone Number as requested */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold text-slate-300">
                      Mobile Number:
                    </label>
                    <span className="text-[10px] text-cyan-400 font-mono font-medium">
                      (Optional)
                    </span>
                  </div>
                  <div className="relative">
                    <Phone className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="+1 (555) 000-0000"
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                  <span className="text-[10px] text-slate-500 mt-1 block">
                    Optional mobile contact for tournament SMS notifications & account security.
                  </span>
                </div>

                {/* Terms and Conditions Agreement during Sign In / Sign Up */}
                <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-left space-y-2">
                  <label className="flex items-start gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={agreedTerms}
                      onChange={(e) => setAgreedTerms(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-cyan-400 focus:ring-offset-0 cursor-pointer"
                    />
                    <span className="text-[11px] text-slate-300 leading-tight">
                      I agree to the <strong className="text-cyan-400">Blocato® Terms & Conditions</strong> and Fair Play line wipe scoring rules (1x, 2x, 3x, 4x multipliers).
                    </span>
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowTermsDetails(!showTermsDetails)}
                    className="w-full flex items-center justify-between text-[10px] font-mono text-cyan-400 hover:text-cyan-300 pt-1 border-t border-slate-800/80"
                  >
                    <span className="flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-emerald-400" />
                      <span>{showTermsDetails ? 'Hide Terms Summary' : 'Read Key Terms & Rules'}</span>
                    </span>
                    {showTermsDetails ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>

                  {showTermsDetails && (
                    <div className="text-[10px] text-slate-400 space-y-1.5 pt-1.5 border-t border-slate-800/50">
                      <p className="flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" />
                        <span><strong>2-Game Guest Limit:</strong> Sign-up is mandatory after 2 games to preserve leaderboard integrity.</span>
                      </p>
                      <p className="flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                        <span><strong>Scoring Multipliers:</strong> 1 line wipe = 1x, 2 lines = 2x, 3 lines = 3x, 4 lines = 4x.</span>
                      </p>
                      <p className="flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                        <span><strong>Account Security:</strong> Your gamer ID and cloud high scores are protected across devices.</span>
                      </p>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading || !agreedTerms}
                  className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-md transition-all active:scale-95 ${
                    agreedTerms
                      ? 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-cyan-500/20'
                      : 'bg-slate-800 text-slate-500 cursor-not-allowed opacity-60'
                  }`}
                >
                  {loading ? (
                    <span>Processing...</span>
                  ) : (
                    <>
                      <span>{tab === 'signup' ? 'Agree & Create Free Account' : 'Agree & Sign In'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </form>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="p-3 bg-slate-950/60 border-t border-slate-800 text-center text-[10px] text-slate-500 font-mono">
          BLOCATO<span className="text-amber-500">®</span> SECURE AUTH · Cloud Save & High Score Protection
        </div>
      </div>
    </div>
  );
};
