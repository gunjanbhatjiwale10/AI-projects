/**
 * Blocato® Arcade - Real Firebase Authentication Modal (Sprint 2: US-006, US-009)
 * Supports Google Sign-In (popup) and Email/Password (Sign In, Create Account, Password Recovery).
 * Terms & Conditions acceptance is collected during sign-in/sign-up.
 */

import React, { useState, useEffect, useRef } from 'react';
import { AuthUser } from '../types/auth';
import {
  formatFirebaseAuthError,
  getCurrentHostname,
  getFirebaseAuthorizedDomainsUrl,
  hasAcceptedTermsLocally,
  isPopupBlockedError,
  isUnauthorizedDomainError,
  markTermsAcceptedLocally,
  requestPasswordReset,
  signInWithAppleAccount,
  signInWithEmailAccount,
  signInWithFacebookAccount,
  signInWithGoogleAccount,
  signInWithTwitterAccount,
  signUpWithEmailAccount,
} from '../utils/auth';
import { soundEngine } from '../utils/soundEngine';
import { getPlatformName, isNativeApp } from '../utils/runtime';
import {
  X as CloseIcon,
  Mail,
  Lock,
  Phone,
  User,
  AlertCircle,
  Gamepad2,
  ArrowRight,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  KeyRound,
  Copy,
  Check,
  ExternalLink,
} from 'lucide-react';
import { ThemeConfig } from '../utils/themes';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess: (user: AuthUser, needsGuestMigrationPrompt: boolean) => void;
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
  const [tab, setTab] = useState<'signin' | 'signup' | 'recover'>(
    isMandatory ? 'signup' : initialMode
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [agreedTerms, setAgreedTerms] = useState<boolean>(() => hasAcceptedTermsLocally());
  const [highlightTerms, setHighlightTerms] = useState(false);
  const [showTermsDetails, setShowTermsDetails] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(null);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const [domainCopied, setDomainCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeOAuthProvider, setActiveOAuthProvider] = useState<string | null>(null);

  const termsCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialMode);
      setAgreedTerms((prev) => prev || hasAcceptedTermsLocally());
      setHighlightTerms(false);
      setError(null);
      setUnauthorizedDomain(null);
      setPopupBlocked(false);
      setDomainCopied(false);
      setNotice(null);
      setActiveOAuthProvider(null);
    }
  }, [isOpen, initialMode, isMandatory]);

  if (!isOpen) return null;

  const isGameboy = themeConfig.id === 'gameboy';
  const nativeMobile = isNativeApp();
  const platformName = getPlatformName();
  const showAppleOnCurrentPlatform = !nativeMobile || platformName === 'ios';
  const showFacebookAndXOnCurrentPlatform = !nativeMobile;

  const handleCopyDomain = async () => {
    if (!unauthorizedDomain) return;
    soundEngine.playButtonClick();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(unauthorizedDomain);
      } else {
        const temp = document.createElement('textarea');
        temp.value = unauthorizedDomain;
        temp.setAttribute('readonly', '');
        temp.style.position = 'absolute';
        temp.style.left = '-9999px';
        document.body.appendChild(temp);
        temp.select();
        document.execCommand('copy');
        document.body.removeChild(temp);
      }
      setDomainCopied(true);
      window.setTimeout(() => setDomainCopied(false), 2000);
    } catch {
      setDomainCopied(false);
    }
  };

  /**
   * One-tap Social Sign-In:
   * Invokes Firebase Auth immediately within the user click gesture (never blocked by an unchecked Terms box).
   * Inline consent text beneath the social buttons records Terms agreement cleanly.
   */
  const handleOAuthSignIn = async (
    providerKey: 'google' | 'apple' | 'facebook' | 'twitter',
    providerLabel: string,
    signInFn: (phone?: string) => Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean }>
  ) => {
    soundEngine.playButtonClick();
    setError(null);
    setUnauthorizedDomain(null);
    setPopupBlocked(false);
    setHighlightTerms(false);
    setDomainCopied(false);
    setNotice(null);
    setAgreedTerms(true);
    setLoading(true);
    setActiveOAuthProvider(providerKey);

    try {
      const { user, needsGuestMigrationPrompt } = await signInFn(phoneNumber);
      markTermsAcceptedLocally();
      soundEngine.playLevelUp();
      onAuthSuccess(user, needsGuestMigrationPrompt);
      onClose();
    } catch (err) {
      if (isUnauthorizedDomainError(err)) {
        setUnauthorizedDomain(getCurrentHostname());
      }
      if (isPopupBlockedError(err)) {
        setPopupBlocked(true);
      }
      setError(formatFirebaseAuthError(err, providerLabel));
    } finally {
      setLoading(false);
      setActiveOAuthProvider(null);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    soundEngine.playButtonClick();
    setError(null);
    setUnauthorizedDomain(null);
    setPopupBlocked(false);
    setHighlightTerms(false);
    setNotice(null);

    if (tab === 'recover') {
      if (!email.trim()) {
        setError('Enter your registered email address to receive a password reset link.');
        return;
      }
      setLoading(true);
      try {
        await requestPasswordReset(email);
        setNotice('Password reset instructions sent. Check your inbox and spam folder.');
      } catch (err) {
        setError(formatFirebaseAuthError(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (tab === 'signup' && !agreedTerms) {
      setHighlightTerms(true);
      setError('Please check the Terms & Conditions box below to create your account.');
      termsCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    if (!email.trim() || !password.trim()) {
      setError('Please enter both your email address and password.');
      return;
    }

    if (tab === 'signup' && password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setLoading(true);
    try {
      if (tab === 'signup') {
        const { user, needsGuestMigrationPrompt, verificationEmailSent } =
          await signUpWithEmailAccount(name, email, password, phoneNumber);
        markTermsAcceptedLocally();
        soundEngine.playLevelUp();
        onAuthSuccess(user, needsGuestMigrationPrompt);
        if (verificationEmailSent && !user.emailVerified) {
          setNotice('Account created! Verify the link sent to your email to unlock official leaderboards.');
          setTimeout(() => onClose(), 1800);
        } else {
          onClose();
        }
      } else {
        const { user, needsGuestMigrationPrompt } = await signInWithEmailAccount(email, password);
        markTermsAcceptedLocally();
        soundEngine.playLevelUp();
        onAuthSuccess(user, needsGuestMigrationPrompt);
        onClose();
      }
    } catch (err) {
      setError(formatFirebaseAuthError(err, 'Email/Password'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isMandatory ? 'Sign in required to continue playing' : 'Blocato Account'}
      data-mandatory-auth-lock={isMandatory ? 'true' : 'false'}
      className={`fixed inset-0 flex items-center justify-center p-3 sm:p-4 animate-fade-in overflow-y-auto ${
        isMandatory
          ? 'z-[70] bg-slate-950/95 backdrop-blur-md'
          : 'z-50 bg-black/85 backdrop-blur-sm'
      }`}
    >
      <div
        className={`w-full max-w-md rounded-2xl flex flex-col shadow-2xl overflow-hidden border my-auto ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            {isMandatory ? (
              <Lock className="w-5 h-5 text-amber-400 shrink-0" aria-hidden="true" />
            ) : (
              <Gamepad2 className="w-5 h-5 text-cyan-400 shrink-0" aria-hidden="true" />
            )}
            <div>
              <h2 className="text-base sm:text-lg font-bold font-arcade tracking-wide flex items-center">
                BLOCATO<span className="text-cyan-400 text-xs ml-0.5">®</span> ACCOUNT
              </h2>
              <span className="text-[11px] text-slate-400 block -mt-0.5">
                {isMandatory
                  ? 'Free guest trial completed · Sign in to unlock unlimited play'
                  : 'Cloud profiles · Verified official leaderboards · Cross-device sync'}
              </span>
            </div>
          </div>
          {!isMandatory && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close account modal"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors min-w-[40px] min-h-[40px] flex items-center justify-center"
            >
              <CloseIcon className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Mandatory Sign-In Lock Notice after 2 Free Guest Games */}
        {isMandatory && (
          <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-100">
            <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong className="text-amber-300 block font-bold">
                2 of 2 Free Guest Games Used — Sign In Required
              </strong>
              <span>
                Gameplay stays locked until you sign in or create a free account below. Unlimited modes, cloud saves, and verified leaderboards unlock immediately.
              </span>
            </div>
          </div>
        )}

        {/* Mode Switcher */}
        <div className="flex border-b border-slate-800 bg-slate-950/50 p-1 gap-1">
          <button
            type="button"
            onClick={() => {
              setTab('signin');
              setError(null);
              setUnauthorizedDomain(null);
              setPopupBlocked(false);
              setHighlightTerms(false);
              setNotice(null);
            }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-colors min-h-[38px] ${
              tab === 'signin'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('signup');
              setError(null);
              setUnauthorizedDomain(null);
              setPopupBlocked(false);
              setHighlightTerms(false);
              setNotice(null);
            }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-colors min-h-[38px] ${
              tab === 'signup'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('recover');
              setError(null);
              setUnauthorizedDomain(null);
              setPopupBlocked(false);
              setHighlightTerms(false);
              setNotice(null);
            }}
            className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors min-h-[38px] ${
              tab === 'recover'
                ? 'bg-cyan-500 text-slate-950 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Reset
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto max-h-[75vh] space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                <span className="leading-relaxed">{error}</span>
              </div>

              {popupBlocked && typeof window !== 'undefined' && (
                <div className="pt-2 border-t border-rose-500/20 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                  <span>Pop-ups may be blocked inside embedded previews.</span>
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200 font-semibold underline underline-offset-2"
                  >
                    <span>Open App in New Tab</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}

              {unauthorizedDomain && (
                <div className="pt-2 border-t border-rose-500/20 space-y-2 text-[11px]">
                  <p className="text-slate-300 leading-relaxed">
                    Add this hostname under{' '}
                    <strong className="text-slate-100">
                      Firebase Console → Authentication → Settings → Authorized domains
                    </strong>
                    , then retry Google Sign-In:
                  </p>

                  <div className="flex items-center gap-2 bg-slate-950/90 border border-slate-800 rounded-lg px-2.5 py-1.5">
                    <code className="flex-1 font-mono text-[11px] text-cyan-300 truncate select-all">
                      {unauthorizedDomain}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopyDomain}
                      className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold flex items-center gap-1 transition-colors shrink-0 min-h-[28px]"
                    >
                      {domainCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-300">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-cyan-400" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <a
                      href={getFirebaseAuthorizedDomainsUrl()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-cyan-300 hover:text-cyan-200 font-semibold underline underline-offset-2"
                    >
                      <span>Open Authorized Domains in Firebase Console</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <span className="text-slate-400">
                      Or use Email &amp; Password below.
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {notice && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {tab !== 'recover' && (
            <>
              {/* Primary Provider: One-Tap Google Sign-In + Additional Social Providers */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => handleOAuthSignIn('google', 'Google', signInWithGoogleAccount)}
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2.5 border transition-colors min-h-[44px] bg-white hover:bg-slate-100 active:bg-slate-200 text-slate-900 border-slate-200 shadow-sm disabled:opacity-60"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3a7.17 7.17 0 0 1-10.67-3.77H1.4v3.09A12 12 0 0 0 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.39 14.33A7.2 7.2 0 0 1 5.01 12c0-.81.14-1.6.38-2.33V6.58H1.4A12 12 0 0 0 0 12c0 1.94.46 3.77 1.4 5.42l3.99-3.09z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.4 6.58l3.99 3.09c.95-2.85 3.6-4.9 6.61-4.9z"
                    />
                  </svg>
                  <span>
                    {activeOAuthProvider === 'google' ? 'Connecting to Google...' : 'Continue with Google'}
                  </span>
                </button>

                {/* Platform-truthful social providers (BR-012):
                    - Web: Google, Apple, Facebook, X
                    - Native iOS: Google + Apple (Facebook/X deferred on native mobile)
                    - Native Android: Google (Apple/Facebook/X deferred on native Android) */}
                {showFacebookAndXOnCurrentPlatform ? (
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleOAuthSignIn('apple', 'Apple', signInWithAppleAccount)}
                      disabled={loading}
                      className="py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors min-h-[44px] bg-slate-950 hover:bg-slate-800 text-white border-slate-700 disabled:opacity-60"
                    >
                      <svg className="w-3.5 h-3.5 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
                      </svg>
                      <span>{activeOAuthProvider === 'apple' ? '...' : 'Apple'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOAuthSignIn('facebook', 'Facebook', signInWithFacebookAccount)}
                      disabled={loading}
                      className="py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors min-h-[44px] bg-[#1877F2]/20 hover:bg-[#1877F2]/30 text-blue-200 border-[#1877F2]/50 disabled:opacity-60"
                    >
                      <svg className="w-3.5 h-3.5 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M24 12.07C24 5.41 18.63 0 12 0S0 5.41 0 12.07c0 6.02 4.39 11.01 10.13 11.93v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.69.24 2.69.24v2.97h-1.52c-1.49 0-1.96.93-1.96 1.89v2.26h3.33l-.53 3.49h-2.8V24C19.61 23.08 24 18.09 24 12.07z" />
                      </svg>
                      <span>{activeOAuthProvider === 'facebook' ? '...' : 'Facebook'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOAuthSignIn('twitter', 'X', signInWithTwitterAccount)}
                      disabled={loading}
                      className="py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors min-h-[44px] bg-slate-950 hover:bg-slate-800 text-slate-100 border-slate-700 disabled:opacity-60"
                    >
                      <svg className="w-3.5 h-3.5 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                      </svg>
                      <span>{activeOAuthProvider === 'twitter' ? '...' : 'X'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {showAppleOnCurrentPlatform && (
                      <button
                        type="button"
                        onClick={() => handleOAuthSignIn('apple', 'Apple', signInWithAppleAccount)}
                        disabled={loading}
                        className="w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 border transition-colors min-h-[44px] bg-slate-950 hover:bg-slate-800 text-white border-slate-700 disabled:opacity-60"
                      >
                        <svg className="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
                        </svg>
                        <span>
                          {activeOAuthProvider === 'apple' ? 'Connecting to Apple...' : 'Continue with Apple'}
                        </span>
                      </button>
                    )}
                    <p className="text-[11px] text-slate-400 text-center leading-snug">
                      Facebook and X sign-in are web-only in this build (deferred on native mobile).
                    </p>
                  </div>
                )}

                <p className="text-[11px] text-slate-400 text-center leading-snug pt-0.5">
                  By continuing with{' '}
                  {showFacebookAndXOnCurrentPlatform
                    ? 'Google, Apple, Facebook, or X'
                    : showAppleOnCurrentPlatform
                    ? 'Google or Apple'
                    : 'Google'}
                  , you agree to the{' '}
                  <button
                    type="button"
                    onClick={() => setShowTermsDetails((prev) => !prev)}
                    className="text-cyan-400 hover:text-cyan-300 underline underline-offset-2 font-medium"
                  >
                    Blocato Arcade Terms &amp; Fair Play Rules
                  </button>
                  .
                </p>
              </div>

              {/* Divider */}
              <div className="relative flex items-center justify-center">
                <div className="border-t border-slate-800 w-full" />
                <span className="bg-slate-900 px-3 text-[10px] font-mono uppercase text-slate-500 whitespace-nowrap">
                  Or with Email & Password
                </span>
                <div className="border-t border-slate-800 w-full" />
              </div>
            </>
          )}

          {/* Email / Password / Recovery Form */}
          <form onSubmit={handleEmailSubmit} className="space-y-3">
            {tab === 'recover' && (
              <div className="text-xs text-slate-300 leading-relaxed flex items-start gap-2">
                <KeyRound className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                <span>
                  Enter the email linked to your Blocato Arcade account and we will send a password reset link.
                </span>
              </div>
            )}

            {tab === 'signup' && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Display Name
                </label>
                <div className="relative">
                  <User className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    maxLength={30}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your Arcade Handle"
                    className="w-full pl-9 pr-3 py-2.5 text-xs rounded-lg bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="player@example.com"
                  className="w-full pl-9 pr-3 py-2.5 text-xs rounded-lg bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>

            {tab !== 'recover' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold text-slate-300">
                    Password
                  </label>
                  {tab === 'signin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setTab('recover');
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-[11px] text-cyan-400 hover:text-cyan-300"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full pl-9 pr-3 py-2.5 text-xs rounded-lg bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
            )}

            {tab === 'signup' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold text-slate-300">
                    Mobile Number
                  </label>
                  <span className="text-[10px] text-slate-500 font-mono">Optional</span>
                </div>
                <div className="relative">
                  <Phone className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="tel"
                    maxLength={32}
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="+1 (555) 000-0000"
                    className="w-full pl-9 pr-3 py-2.5 text-xs rounded-lg bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
            )}

            {/* Terms & Conditions Disclosure (Checkbox required for Email Sign-Up; expandable rules always accessible) */}
            {tab !== 'recover' && (
              <div
                ref={termsCardRef}
                className={`p-3 rounded-xl bg-slate-950/80 border text-left space-y-2 transition-colors ${
                  highlightTerms
                    ? 'border-amber-400 ring-2 ring-amber-400/30'
                    : 'border-slate-800'
                }`}
              >
                {tab === 'signup' && (
                  <label className="flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={agreedTerms}
                      onChange={(e) => {
                        setAgreedTerms(e.target.checked);
                        if (e.target.checked) {
                          setHighlightTerms(false);
                          setError(null);
                        }
                      }}
                      className="mt-0.5 w-4 h-4 rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-cyan-400 cursor-pointer shrink-0"
                    />
                    <span className="text-xs text-slate-300 leading-snug">
                      I agree to the <strong className="text-cyan-400">Blocato Arcade Terms &amp; Conditions</strong> and Fair Play line-wipe scoring rules (1L 1x · 2L 2x · 3L 3x · 4L 4x).
                    </span>
                  </label>
                )}

                <button
                  type="button"
                  onClick={() => setShowTermsDetails(!showTermsDetails)}
                  className={`w-full flex items-center justify-between text-[11px] font-mono text-cyan-400 hover:text-cyan-300 ${
                    tab === 'signup' ? 'pt-1.5 border-t border-slate-800/80' : ''
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{showTermsDetails ? 'Hide Key Terms & Fair Play Rules' : 'Read Key Terms & Fair Play Rules'}</span>
                  </span>
                  {showTermsDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {showTermsDetails && (
                  <div className="text-[11px] text-slate-400 space-y-1.5 pt-1.5 border-t border-slate-800/50 leading-relaxed">
                    <p>
                      <strong className="text-slate-200">2-Game Guest Limit:</strong> Registration is required after 2 free guest runs to protect leaderboard integrity.
                    </p>
                    <p>
                      <strong className="text-slate-200">Line-Wipe Scoring:</strong> Points are calculated exclusively after line wipes (1L 1x, 2L 2x, 3L 3x, 4L 4x) with zero drop points.
                    </p>
                    <p>
                      <strong className="text-slate-200">Server Verification:</strong> Official rankings validate session nonces and line-clear telemetry server-side.
                    </p>
                  </div>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors min-h-[44px] bg-cyan-500 hover:bg-cyan-400 text-slate-950 disabled:opacity-60"
            >
              {loading ? (
                <span>Processing...</span>
              ) : (
                <>
                  <span>
                    {tab === 'recover'
                      ? 'Send Password Reset Email'
                      : tab === 'signup'
                      ? 'Agree & Create Account'
                      : 'Sign In with Email'}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </form>
        </div>

        {/* Footer */}
        <div className="p-3 bg-slate-950/60 border-t border-slate-800 text-center text-[10px] text-slate-500 font-mono">
          BLOCATO<span className="text-amber-500">®</span> IDENTITY ·{' '}
          {showFacebookAndXOnCurrentPlatform
            ? 'Google · Apple · Facebook · X · Email'
            : showAppleOnCurrentPlatform
            ? 'Google · Apple · Email'
            : 'Google · Email'}
        </div>
      </div>
    </div>
  );
};
