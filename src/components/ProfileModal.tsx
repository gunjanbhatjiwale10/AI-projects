/**
 * Blocato Arcade - User Profile & Pixel Art Avatar Modal
 * Preset library, AI-generated avatar with Gemini, and interactive 10x10 pixel canvas editor.
 */

import React, { useState, useRef, useEffect } from 'react';
import { UserProfile } from '../types/tetris';
import {
  PRESET_AVATARS,
  RETRO_PALETTE,
  createEmptyAvatarGrid,
  encodeAvatarGrid,
  resolveAvatarGrid,
  saveUserProfile,
} from '../utils/avatars';
import { PixelAvatar } from './PixelAvatar';
import { soundEngine } from '../utils/soundEngine';
import { AuthUser } from '../types/auth';
import {
  X,
  Sparkles,
  Palette,
  Grid,
  Check,
  User,
  RotateCcw,
  Eraser,
  PenTool,
  PaintBucket,
  AlertCircle,
  Loader2,
  Wand2,
  Share2,
  LogIn,
  ShieldCheck,
  Award,
  Lock,
} from 'lucide-react';
import { ThemeConfig } from '../utils/themes';
import { CHALLENGE_POOL } from '../utils/dailyChallenge';
import {
  deleteAccountAndData,
  resendAccountEmailVerification,
  sendAccountPasswordReset,
  updateProfilePrivacyApi,
  type ClientLiveOpsSnapshot,
} from '../services/cloudService';
import type { ProgressionSnapshot } from '../server/progressionStore';
import {
  DEFAULT_PROFILE_PRIVACY,
  computePlayerLevelFromXp,
  type ProfilePrivacySettings,
} from '../config/liveOpsConfig';
import {
  getProviderDisplayLabel,
  refreshEmailVerificationStatus,
} from '../utils/auth';
import { syncQueue, type SyncStatusSnapshot } from '../sync/syncQueue';
import {
  SUPPORTED_COUNTRIES,
  findCountryByCode,
  type CricketPreferences,
} from '../types/cricket';
import {
  getCricketPreferences,
  saveCricketPreferences,
} from '../services/cricketPreferences';
import { resolveApiUrl } from '../utils/runtime';
import { RELEASE_FEATURES } from '../config/releaseFeatures';

interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: UserProfile;
  onProfileUpdated: (updated: UserProfile) => void;
  cricketPreferences?: CricketPreferences;
  onCricketPreferencesUpdated?: (updated: CricketPreferences) => void;
  themeConfig: ThemeConfig;
  currentUser?: AuthUser | null;
  syncStatus?: SyncStatusSnapshot;
  liveOps?: ClientLiveOpsSnapshot | null;
  progression?: ProgressionSnapshot | null;
  onLiveOpsUpdated?: (snapshot: ClientLiveOpsSnapshot) => void;
  onOpenAuth?: () => void;
  authEnabled?: boolean;
  onOpenShare?: () => void;
  onOpenDailyChallenge?: () => void;
  onAccountDeleted?: () => void;
  onEmailVerifiedRefresh?: () => void;
}

type TabMode = 'presets' | 'ai' | 'editor' | 'badges' | 'account';

const SUGGESTED_PROMPTS = [
  'Cyberpunk samurai with neon mask',
  'Retro 8-bit dragon with fire breath',
  'Neon astronaut with golden visor',
  'Pixel wizard with glowing purple eyes',
  'Golden phoenix bird with fiery crest',
  'Retro arcade ghost with teal glow',
];

const TITLES = [
  'Arcade Novice',
  'Line Clearer',
  'Speed Demon',
  'T-Spin Specialist',
  'Arcade Veteran',
  'Block Grandmaster',
  'Blocato Arcade Champion',
];

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  onClose,
  userProfile,
  onProfileUpdated,
  cricketPreferences,
  onCricketPreferencesUpdated,
  themeConfig,
  currentUser,
  syncStatus,
  liveOps = null,
  progression = null,
  onLiveOpsUpdated,
  onOpenAuth,
  authEnabled = RELEASE_FEATURES.externalLoginEnabled,
  onOpenShare,
  onOpenDailyChallenge,
  onAccountDeleted,
  onEmailVerifiedRefresh,
}) => {
  const [activeTab, setActiveTab] = useState<TabMode>('presets');
  const [name, setName] = useState(userProfile.name);
  const [title, setTitle] = useState(userProfile.title || 'Arcade Novice');
  const [countryCode, setCountryCode] = useState(userProfile.countryCode || 'IN');
  const [selectedAvatar, setSelectedAvatar] = useState(userProfile.avatar);

  // Cricket Live Ticker Preferences (Default India, IPL + ICC Events)
  const [localCricketPrefs, setLocalCricketPrefs] = useState<CricketPreferences>(() =>
    cricketPreferences || getCricketPreferences()
  );

  // FE-028 Profile Showcase Privacy Settings (server-authoritative when signed in)
  const [privacyPrefs, setPrivacyPrefs] = useState<ProfilePrivacySettings>(
    () => liveOps?.profilePrivacy || DEFAULT_PROFILE_PRIVACY
  );
  const [privacySaving, setPrivacySaving] = useState(false);

  // Editor State
  const [editorGrid, setEditorGrid] = useState<string[][]>(() =>
    resolveAvatarGrid(userProfile.avatar)
  );
  const [selectedColor, setSelectedColor] = useState<string>('#38bdf8'); // Default Neon Cyan
  const [activeTool, setActiveTool] = useState<'pencil' | 'eraser' | 'bucket'>('pencil');
  const [isDrawing, setIsDrawing] = useState(false);

  // AI Generator State
  const [aiPrompt, setAiPrompt] = useState('');
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiGeneratedGrid, setAiGeneratedGrid] = useState<string[][] | null>(null);
  const [aiCharacterName, setAiCharacterName] = useState<string | null>(null);

  // Account Lifecycle State (Recovery & Two-Step Deletion)
  const [accountMessage, setAccountMessage] = useState<string | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  const canvasContainerRef = useRef<HTMLDivElement>(null);

  // Sync when modal opens
  useEffect(() => {
    if (isOpen) {
      setName(userProfile.name);
      setTitle(userProfile.title || 'Arcade Novice');
      setCountryCode(userProfile.countryCode || 'IN');
      setSelectedAvatar(userProfile.avatar);
      setEditorGrid(resolveAvatarGrid(userProfile.avatar));
      setLocalCricketPrefs(cricketPreferences || getCricketPreferences());
      setPrivacyPrefs(liveOps?.profilePrivacy || DEFAULT_PROFILE_PRIVACY);
      setAiError(null);
    }
  }, [isOpen, userProfile, cricketPreferences, liveOps?.profilePrivacy]);

  if (!isOpen) return null;

  const showcaseLevel =
    liveOps?.playerLevel || computePlayerLevelFromXp(progression?.totalXp ?? userProfile.xp ?? 0);

  const handleTogglePrivacy = async (
    key: keyof ProfilePrivacySettings,
    nextVal: boolean
  ) => {
    const next: ProfilePrivacySettings = { ...privacyPrefs, [key]: nextVal };
    setPrivacyPrefs(next);
    if (!currentUser?.emailVerified) return;
    setPrivacySaving(true);
    setAccountError(null);
    try {
      const res = await updateProfilePrivacyApi(next);
      if (res.ok && res.snapshot) {
        onLiveOpsUpdated?.(res.snapshot);
        setAccountMessage('Profile showcase privacy preferences saved.');
      } else {
        setAccountError(res.error || 'Could not update profile privacy.');
      }
    } finally {
      setPrivacySaving(false);
    }
  };

  const isGameboy = themeConfig.id === 'gameboy';

  // Handle cell click / drag for pixel art drawing
  const applyToolToCell = (r: number, c: number) => {
    setEditorGrid((prev) => {
      const next = prev.map((row) => [...row]);
      if (activeTool === 'eraser') {
        next[r][c] = '';
      } else if (activeTool === 'pencil') {
        next[r][c] = selectedColor;
      } else if (activeTool === 'bucket') {
        const targetColor = next[r][c];
        const fillGrid = (startR: number, startC: number, oldColor: string, newColor: string) => {
          if (oldColor === newColor) return;
          const queue: [number, number][] = [[startR, startC]];
          const visited = new Set<string>();

          while (queue.length > 0) {
            const [cr, cc] = queue.pop()!;
            const key = `${cr},${cc}`;
            if (visited.has(key)) continue;
            visited.add(key);

            if (cr < 0 || cr >= 10 || cc < 0 || cc >= 10) continue;
            if (next[cr][cc] !== oldColor) continue;

            next[cr][cc] = newColor;
            queue.push([cr + 1, cc], [cr - 1, cc], [cr, cc + 1], [cr, cc - 1]);
          }
        };
        fillGrid(r, c, targetColor, selectedColor);
      }
      return next;
    });
  };

  const handleCellPointerDown = (r: number, c: number) => {
    setIsDrawing(true);
    applyToolToCell(r, c);
  };

  const handleCellPointerEnter = (r: number, c: number) => {
    if (isDrawing && activeTool !== 'bucket') {
      applyToolToCell(r, c);
    }
  };

  const handlePointerUp = () => {
    setIsDrawing(false);
  };

  // AI Avatar Generator Handler
  const handleGenerateAiAvatar = async (promptToUse?: string) => {
    const textPrompt = (promptToUse || aiPrompt).trim();
    if (!textPrompt) return;

    soundEngine.playButtonClick();
    setIsAiLoading(true);
    setAiError(null);

    try {
      const endpoint = resolveApiUrl('/api/ai-avatar');
      if (!endpoint) {
        throw new Error(
          'AI Avatar generation requires an online backend URL (VITE_API_BASE_URL). You can pick any Preset Avatar or draw your own in Pixel Canvas offline!'
        );
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: textPrompt }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Server responded with ${res.status}`);
      }

      const data = await res.json();
      if (!data.grid || !Array.isArray(data.grid) || data.grid.length !== 10) {
        throw new Error('Invalid grid format returned by AI');
      }

      setAiGeneratedGrid(data.grid);
      setAiCharacterName(data.name || 'AI Avatar');
      soundEngine.playLevelUp();
    } catch (err: unknown) {
      console.error('AI Avatar error:', err);
      const msg = err instanceof Error ? err.message : 'Failed to generate avatar';
      setAiError(msg);
    } finally {
      setIsAiLoading(false);
    }
  };

  // Load preset into editor
  const handleLoadPresetToEditor = (presetId: string) => {
    const preset = PRESET_AVATARS[presetId];
    if (preset) {
      setEditorGrid(preset.grid.map((row) => [...row]));
      setActiveTab('editor');
      soundEngine.playButtonClick();
    }
  };

  // Apply editor grid as active avatar
  const handleApplyEditorAvatar = () => {
    const encoded = encodeAvatarGrid(editorGrid);
    setSelectedAvatar(encoded);
    soundEngine.playButtonClick();
  };

  // Save full profile & country/cricket preferences locally and enqueue cloud sync
  const handleSaveProfile = () => {
    soundEngine.playButtonClick();
    const country = findCountryByCode(countryCode);
    const updated = saveUserProfile({
      name: name.trim() || 'Arcade Player',
      avatar: selectedAvatar,
      title: title.trim(),
      countryCode: country.code,
      countryName: country.name,
    });
    const updatedCricket = saveCricketPreferences({
      ...localCricketPrefs,
      countryCode: country.code,
      countryName: country.name,
    });
    if (currentUser && currentUser.emailVerified) {
      void syncQueue.enqueueProfileSync(updated);
      void syncQueue.enqueueCricketPreferencesSync(updatedCricket);
    }
    onProfileUpdated(updated);
    onCricketPreferencesUpdated?.(updatedCricket);
    onClose();
  };

  const handlePasswordRecovery = async () => {
    if (!currentUser?.email) return;
    setAccountBusy(true);
    setAccountError(null);
    setAccountMessage(null);
    try {
      await sendAccountPasswordReset(currentUser.email);
      setAccountMessage(`Password reset email sent to ${currentUser.email}.`);
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Unable to send reset email.');
    } finally {
      setAccountBusy(false);
    }
  };

  const handleResendVerification = async () => {
    setAccountBusy(true);
    setAccountError(null);
    setAccountMessage(null);
    try {
      await resendAccountEmailVerification();
      setAccountMessage('Verification email sent. Check your inbox and then click Refresh Verification.');
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Unable to resend verification email.');
    } finally {
      setAccountBusy(false);
    }
  };

  const handleRefreshVerification = async () => {
    setAccountBusy(true);
    setAccountError(null);
    try {
      const verified = await refreshEmailVerificationStatus();
      if (verified) {
        setAccountMessage('Email verified! Cloud profile sync and official leaderboards are unlocked.');
        onEmailVerifiedRefresh?.();
      } else {
        setAccountMessage('Email is not verified yet. Open the verification link in your inbox first.');
      }
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Unable to check verification status.');
    } finally {
      setAccountBusy(false);
    }
  };

  const handleExportAccountData = async () => {
    setAccountBusy(true);
    setAccountError(null);
    setAccountMessage(null);
    try {
      const endpoint = resolveApiUrl('/api/account/export');
      if (!endpoint) {
        throw new Error('Data export requires an active backend connection.');
      }
      const { auth } = await import('../lib/firebase');
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        throw new Error('Sign in required to export your account data.');
      }
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Unable to export account data.');
      }
      const exportPayload = await res.json();
      const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `blocato-account-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setAccountMessage('Account data exported as JSON (wallet, progression, live-ops, and verified scores).');
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Unable to export account data.');
    } finally {
      setAccountBusy(false);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') return;
    setAccountBusy(true);
    setAccountError(null);
    setAccountMessage(null);
    try {
      const result = await deleteAccountAndData();
      if (result.status === 'completed') {
        setShowDeleteConfirm(false);
        setDeleteConfirmText('');
        onAccountDeleted?.();
        onClose();
      } else {
        // Never claim completion if deletion requires recent reauth or hit a partial failure (BR-008, SEC-A11)
        setAccountError(result.message);
      }
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Account deletion failed. Please try again.');
    } finally {
      setAccountBusy(false);
    }
  };

  return (
    <div
      onPointerUp={handlePointerUp}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in"
    >
      <div
        className={`w-full max-w-xl rounded-2xl flex flex-col max-h-[92vh] shadow-2xl overflow-hidden border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <User className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base sm:text-lg font-bold font-arcade tracking-wide flex items-center">
              PLAYER PROFILE <span className="text-cyan-400 text-xs ml-1.5 font-sans">& AVATAR</span>
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Current Profile Card Preview */}
        <div className="px-4 py-3 bg-slate-950/70 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="relative group shrink-0">
              <PixelAvatar
                avatar={selectedAvatar}
                size="lg"
                glow
                className="ring-2 ring-cyan-500/50"
              />
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={15}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your Name"
                  className="text-base font-bold text-slate-100 bg-transparent border-b border-slate-700 focus:border-cyan-400 focus:outline-none px-1 py-0.5 w-full max-w-[200px]"
                />
                <span className="text-[10px] text-slate-500 font-mono">
                  {name.length}/15
                </span>
              </div>

              <div className="mt-1 flex items-center gap-2 flex-wrap">
                <select
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="text-xs bg-slate-900 border border-slate-800 rounded px-2 py-0.5 text-cyan-400 font-medium focus:outline-none"
                >
                  {TITLES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>

                <select
                  value={countryCode}
                  onChange={(e) => {
                    const nextCode = e.target.value;
                    const chosen = findCountryByCode(nextCode);
                    setCountryCode(chosen.code);
                    setLocalCricketPrefs((prev) => ({
                      ...prev,
                      countryCode: chosen.code,
                      countryName: chosen.name,
                    }));
                  }}
                  aria-label="Player Country"
                  className="text-xs bg-slate-900 border border-slate-800 rounded px-2 py-0.5 text-slate-200 font-medium focus:outline-none focus:border-cyan-500"
                >
                  {SUPPORTED_COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>

                {currentUser ? (
                  <span className="text-[11px] text-emerald-400 flex items-center gap-1 font-mono">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>
                      {getProviderDisplayLabel(currentUser.provider)} ·{' '}
                      {currentUser.emailVerified ? 'Verified' : 'Verify Email'}
                    </span>
                  </span>
                ) : authEnabled && onOpenAuth ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAuth();
                    }}
                    className="text-[11px] text-cyan-400 hover:underline flex items-center gap-1"
                  >
                    <LogIn className="w-3 h-3" />
                    <span>Sign in for cloud sync</span>
                  </button>
                ) : (
                  <span className="text-[11px] text-emerald-400 font-mono">
                    Free-to-Play · Saved on This Device
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Share Profile Card Button */}
          {onOpenShare && (
            <button
              type="button"
              onClick={() => {
                onOpenShare();
              }}
              className="py-1.5 px-3 rounded-xl bg-pink-500/10 hover:bg-pink-500/20 text-pink-400 border border-pink-500/30 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all self-start sm:self-auto"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share Gamer Card</span>
            </button>
          )}
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-800 bg-slate-950/40 px-4 pt-2">
          <button
            onClick={() => setActiveTab('presets')}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border-b-2 transition-all ${
              activeTab === 'presets'
                ? 'border-cyan-400 text-cyan-400 bg-slate-900/60'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
            <span>Preset Avatars</span>
          </button>

          <button
            onClick={() => setActiveTab('ai')}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border-b-2 transition-all ${
              activeTab === 'ai'
                ? 'border-purple-400 text-purple-400 bg-slate-900/60'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-purple-400" />
            <span>AI Generator</span>
          </button>

          <button
            onClick={() => setActiveTab('editor')}
            className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 text-xs font-semibold border-b-2 transition-all ${
              activeTab === 'editor'
                ? 'border-amber-400 text-amber-400 bg-slate-900/60'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Palette className="w-3.5 h-3.5 text-amber-400" />
            <span>Pixel Canvas</span>
          </button>

          <button
            onClick={() => setActiveTab('badges')}
            className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 text-xs font-semibold border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'badges'
                ? 'border-yellow-400 text-yellow-400 bg-slate-900/60'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Award className="w-3.5 h-3.5 text-yellow-400" />
            <span>Badges</span>
            {userProfile.badges && userProfile.badges.length > 0 && (
              <span className="text-[10px] font-mono text-yellow-300">
                ({userProfile.badges.length})
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('account')}
            className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 text-xs font-semibold border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'account'
                ? 'border-emerald-400 text-emerald-400 bg-slate-900/60'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Account</span>
          </button>
        </div>

        {/* Tab Content Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {/* TAB 1: PRESETS */}
          {activeTab === 'presets' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-400">
                Choose an official 8-bit retro avatar to represent your high scores in the Hall of Fame:
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {Object.entries(PRESET_AVATARS).map(([key, def]) => {
                  const isSelected = selectedAvatar === def.id;
                  return (
                    <div
                      key={key}
                      onClick={() => {
                        setSelectedAvatar(def.id);
                        soundEngine.playButtonClick();
                      }}
                      className={`relative p-3 rounded-xl border flex flex-col items-center cursor-pointer transition-all ${
                        isSelected
                          ? 'border-cyan-400 bg-cyan-500/10 shadow-lg shadow-cyan-500/15'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700 hover:bg-slate-900/80'
                      }`}
                    >
                      {isSelected && (
                        <div className="absolute top-2 right-2 p-0.5 rounded-full bg-cyan-400 text-slate-950">
                          <Check className="w-3 h-3" />
                        </div>
                      )}

                      <PixelAvatar directGrid={def.grid} size="lg" glow={isSelected} />

                      <span className="mt-2 text-xs font-semibold text-slate-200 text-center truncate w-full">
                        {def.name}
                      </span>
                      <span className="text-[10px] text-slate-500 font-mono">
                        {def.category}
                      </span>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleLoadPresetToEditor(key);
                        }}
                        className="mt-2 text-[10px] text-cyan-400 hover:underline"
                      >
                        Customize in Canvas →
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 2: AI AVATAR GENERATOR */}
          {activeTab === 'ai' && (
            <div className="space-y-4">
              <div className="p-3 bg-purple-950/30 border border-purple-500/30 rounded-xl text-xs text-purple-200">
                <strong className="text-purple-300 flex items-center gap-1.5 mb-1 font-semibold">
                  <Wand2 className="w-4 h-4 text-purple-400" />
                  Gemini AI Pixel Art Studio
                </strong>
                Describe any character, hero, creature, or arcade symbol. Gemini will generate a custom 10x10 retro pixel matrix in real-time.
              </div>

              {/* Input Form */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-300">
                  Character Prompt:
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="e.g. Cyberpunk samurai with neon mask..."
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleGenerateAiAvatar();
                    }}
                    className="flex-1 px-3 py-2 text-xs rounded-xl bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-purple-400"
                  />
                  <button
                    onClick={() => handleGenerateAiAvatar()}
                    disabled={isAiLoading || !aiPrompt.trim()}
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white flex items-center gap-1.5 shadow-md shadow-purple-600/30 transition-all active:scale-95"
                  >
                    {isAiLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Crafting...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>Generate</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Prompt Suggestions */}
              <div>
                <span className="text-[11px] font-mono text-slate-400 block mb-1.5">
                  Try one of these prompt ideas:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {SUGGESTED_PROMPTS.map((p) => (
                    <button
                      key={p}
                      onClick={() => {
                        setAiPrompt(p);
                        handleGenerateAiAvatar(p);
                      }}
                      className="px-2.5 py-1 text-[11px] rounded-lg bg-slate-950 border border-slate-800 text-slate-300 hover:border-purple-500/50 hover:text-purple-300 transition-colors"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              {/* Error Message */}
              {aiError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{aiError}</span>
                </div>
              )}

              {/* AI Generated Result Preview */}
              {aiGeneratedGrid && (
                <div className="p-4 rounded-xl bg-slate-950/80 border border-purple-500/40 flex flex-col sm:flex-row items-center justify-between gap-4 mt-4 animate-fade-in">
                  <div className="flex items-center gap-4">
                    <PixelAvatar directGrid={aiGeneratedGrid} size="xl" glow />
                    <div>
                      <span className="text-xs font-mono text-purple-400 font-bold block">
                        AI Generated Pixel Art
                      </span>
                      <h4 className="text-sm font-bold text-slate-100">
                        {aiCharacterName || 'Custom AI Character'}
                      </h4>
                      <p className="text-[11px] text-slate-400">10x10 retro color matrix</p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                    <button
                      onClick={() => {
                        const encoded = encodeAvatarGrid(aiGeneratedGrid);
                        setSelectedAvatar(encoded);
                        soundEngine.playButtonClick();
                      }}
                      className="px-3.5 py-2 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center justify-center gap-1.5 transition-all shadow-md shadow-cyan-500/20"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Use Avatar</span>
                    </button>

                    <button
                      onClick={() => {
                        setEditorGrid(aiGeneratedGrid.map((r) => [...r]));
                        setActiveTab('editor');
                        soundEngine.playButtonClick();
                      }}
                      className="px-3 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center gap-1.5"
                    >
                      <Palette className="w-3.5 h-3.5" />
                      <span>Tweak in Canvas</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: PIXEL ART CANVAS EDITOR */}
          {activeTab === 'editor' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                {/* 10x10 Interactive Grid */}
                <div
                  ref={canvasContainerRef}
                  className="p-2.5 bg-slate-950 rounded-2xl border border-slate-800 shadow-inner select-none touch-none inline-block"
                >
                  <div
                    className="grid grid-cols-10 gap-0.5"
                    style={{ width: '220px', height: '220px' }}
                  >
                    {editorGrid.map((row, r) =>
                      row.map((cellColor, c) => (
                        <div
                          key={`${r}-${c}`}
                          onPointerDown={() => handleCellPointerDown(r, c)}
                          onPointerEnter={() => handleCellPointerEnter(r, c)}
                          className={`w-full h-full rounded-[2px] transition-colors cursor-crosshair border border-slate-800/40 relative ${
                            !cellColor
                              ? 'bg-slate-900/50 hover:bg-slate-800'
                              : 'hover:brightness-110'
                          }`}
                          style={{
                            backgroundColor: cellColor || undefined,
                          }}
                        />
                      ))
                    )}
                  </div>
                </div>

                {/* Canvas Controls & Tools */}
                <div className="flex-1 w-full space-y-3">
                  {/* Tool Selection */}
                  <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
                    <button
                      onClick={() => setActiveTool('pencil')}
                      className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-all ${
                        activeTool === 'pencil'
                          ? 'bg-cyan-500 text-slate-950 font-bold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <PenTool className="w-3.5 h-3.5" />
                      <span>Pencil</span>
                    </button>

                    <button
                      onClick={() => setActiveTool('eraser')}
                      className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-all ${
                        activeTool === 'eraser'
                          ? 'bg-cyan-500 text-slate-950 font-bold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Eraser className="w-3.5 h-3.5" />
                      <span>Eraser</span>
                    </button>

                    <button
                      onClick={() => setActiveTool('bucket')}
                      className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-all ${
                        activeTool === 'bucket'
                          ? 'bg-cyan-500 text-slate-950 font-bold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <PaintBucket className="w-3.5 h-3.5" />
                      <span>Fill</span>
                    </button>
                  </div>

                  {/* Retro Palette */}
                  <div>
                    <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider block mb-1.5">
                      Retro Palette
                    </span>
                    <div className="grid grid-cols-7 gap-1.5">
                      {RETRO_PALETTE.map((p) => {
                        const isChosen =
                          activeTool !== 'eraser' && selectedColor === p.hex && p.hex !== '';
                        const isTrans = p.hex === '';
                        return (
                          <button
                            key={p.name}
                            type="button"
                            title={p.name}
                            onClick={() => {
                              if (isTrans) {
                                setActiveTool('eraser');
                              } else {
                                setSelectedColor(p.hex);
                                if (activeTool === 'eraser') setActiveTool('pencil');
                              }
                            }}
                            className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-all ${
                              isChosen
                                ? 'scale-110 ring-2 ring-cyan-400 border-white'
                                : 'border-slate-700 hover:scale-105'
                            }`}
                            style={{
                              backgroundColor: p.hex || '#0f172a',
                            }}
                          >
                            {isTrans && (
                              <Eraser className="w-3 h-3 text-slate-400" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Actions: Clear & Set as Avatar */}
                  <div className="flex gap-2 pt-2">
                    <button
                      onClick={() => {
                        setEditorGrid(createEmptyAvatarGrid());
                        soundEngine.playButtonClick();
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Clear Grid</span>
                    </button>
                    <button
                      onClick={handleApplyEditorAvatar}
                      className="flex-1 py-1.5 px-3 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center justify-center gap-1.5 shadow-md shadow-amber-500/20"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Set as Avatar</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: PLAYER LEVEL SHOWCASE & DIGITAL BADGES (FE-028) */}
          {activeTab === 'badges' && (
            <div className="space-y-4">
              {/* Server-Authoritative Player Level & XP Curve (FE-028) */}
              <div className="p-3.5 rounded-xl bg-slate-950/75 border border-cyan-500/30 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-400">
                      Player Level Showcase · Server-Authoritative XP
                    </div>
                    <h4 className="text-sm font-bold text-white mt-0.5">
                      Level {showcaseLevel.level} · {showcaseLevel.title}
                    </h4>
                  </div>
                  <div className="text-right font-mono">
                    <div className="text-xs font-bold text-amber-300 tabular-nums">
                      {showcaseLevel.totalXp.toLocaleString()} XP
                    </div>
                    <div className="text-[10px] text-slate-400 tabular-nums">
                      {showcaseLevel.xpIntoLevel} / {showcaseLevel.xpForNextLevel} to Lv.
                      {showcaseLevel.level + 1}
                    </div>
                  </div>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-400 to-amber-400 transition-all"
                    style={{ width: `${showcaseLevel.progressPct}%` }}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2 text-[11px] pt-1">
                  <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                    <div className="text-slate-400">Verified Games</div>
                    <div className="font-mono font-bold text-white tabular-nums">
                      {progression?.totalVerifiedGames ?? 0}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                    <div className="text-slate-400">Collection</div>
                    <div className="font-mono font-bold text-cyan-300 tabular-nums">
                      {liveOps
                        ? `${liveOps.collectionAlbum.ownedCount}/${liveOps.collectionAlbum.totalCount}`
                        : `${progression?.ownedCosmetics.length ?? 0}/8`}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                    <div className="text-slate-400">Live-Ops Badges</div>
                    <div className="font-mono font-bold text-amber-300 tabular-nums">
                      {(liveOps?.collectionAlbum.earnedSetBadges.length ?? 0) +
                        (liveOps?.earnedBadges.length ?? 0)}
                    </div>
                  </div>
                </div>
                <p className="text-[10px] text-slate-500">
                  Curve: 150 + (Level − 1) × 100 XP per level. Level and showcase badges are cosmetic only and never affect scoring or gameplay.
                </p>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-yellow-500/10 border border-yellow-500/20">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-yellow-500/20 text-yellow-400 flex items-center justify-center text-xl font-bold border border-yellow-500/30">
                    🏆
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-yellow-400 uppercase tracking-wider">
                      Arcade Trophy Showcase
                    </h4>
                    <p className="text-[11px] text-slate-400">
                      Earn unique digital badges by completing 24-hour Daily Challenges, Cosmetic Sets &amp; Treasure Trail!
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs font-black text-amber-300 font-mono">
                    {showcaseLevel.totalXp} XP
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {userProfile.badges?.length || 0} Daily Badges
                  </div>
                </div>
              </div>

              {/* Badges Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {CHALLENGE_POOL.map((challenge) => {
                  const badge = challenge.badgeReward;
                  const earned = userProfile.badges?.find((b) => b.id === badge.id);
                  const isEarned = Boolean(earned);

                  return (
                    <div
                      key={badge.id}
                      className={`relative p-3 rounded-xl border transition-all flex items-start gap-3 ${
                        isEarned
                          ? 'border-yellow-500/40 bg-yellow-500/5 shadow-md shadow-yellow-500/10'
                          : 'border-slate-800 bg-slate-950/40 opacity-70'
                      }`}
                    >
                      <div
                        className={`w-11 h-11 rounded-xl flex items-center justify-center text-2xl flex-shrink-0 border ${
                          isEarned
                            ? 'bg-gradient-to-br from-amber-500/20 to-yellow-500/10 border-yellow-500/50 shadow-inner'
                            : 'bg-slate-900 border-slate-800 grayscale'
                        }`}
                        style={{
                          boxShadow: isEarned ? `0 0 15px ${badge.color}40` : undefined,
                        }}
                      >
                        {badge.icon}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1 mb-0.5">
                          <h5
                            className={`text-xs font-bold truncate ${
                              isEarned ? 'text-slate-100' : 'text-slate-400'
                            }`}
                          >
                            {badge.name}
                          </h5>
                          <span
                            className={`text-[9px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded ${
                              badge.rarity === 'legendary'
                                ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                                : badge.rarity === 'epic'
                                ? 'bg-purple-500/20 text-purple-400 border border-purple-500/30'
                                : 'bg-sky-500/20 text-sky-400 border border-sky-500/30'
                            }`}
                          >
                            {badge.rarity}
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                          {badge.description}
                        </p>

                        <div className="mt-1.5 flex items-center justify-between text-[10px]">
                          {isEarned ? (
                            <span className="text-emerald-400 font-semibold flex items-center gap-1 font-mono">
                              <Check className="w-3 h-3" />
                              <span>Unlocked</span>
                            </span>
                          ) : (
                            <span className="text-slate-500 flex items-center gap-1 font-mono">
                              <Lock className="w-3 h-3" />
                              <span>Daily Challenge Goal</span>
                            </span>
                          )}
                          <span className="text-amber-400 font-mono font-bold">
                            +{challenge.xpReward} XP
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {onOpenDailyChallenge && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenDailyChallenge();
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 transition-all active:scale-[0.98]"
                  >
                    <Award className="w-4 h-4" />
                    <span>View Today's 24-Hour Daily Challenge</span>
                  </button>
                </div>
              )}
            </div>
          )}
          {/* TAB 5: ACCOUNT, COUNTRY & CRICKET PREFERENCES */}
          {activeTab === 'account' && (
            <div className="space-y-4 text-xs">
              {/* Country & Cricket Live Ticker Preferences (Available to all players, synced when signed in) */}
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-bold text-slate-100">Country &amp; Cricket Ticker</div>
                    <div className="text-[11px] text-slate-400">
                      Shown on Home Screen only when an eligible live match is active. Never interrupts gameplay.
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="profile-country-select" className="text-slate-300 font-medium">
                    Country (Changeable Anytime)
                  </label>
                  <select
                    id="profile-country-select"
                    value={countryCode}
                    onChange={(e) => {
                      const chosen = findCountryByCode(e.target.value);
                      setCountryCode(chosen.code);
                      setLocalCricketPrefs((prev) => ({
                        ...prev,
                        countryCode: chosen.code,
                        countryName: chosen.name,
                      }));
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-100 text-xs focus:outline-none focus:border-cyan-500"
                  >
                    {SUPPORTED_COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <label className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer">
                    <span className="text-slate-300">Show Home Live Ticker</span>
                    <input
                      type="checkbox"
                      checked={localCricketPrefs.showLiveTicker}
                      onChange={(e) =>
                        setLocalCricketPrefs((prev) => ({
                          ...prev,
                          showLiveTicker: e.target.checked,
                        }))
                      }
                      className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-cyan-500"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer">
                    <span className="text-slate-300">Cached Scores Offline</span>
                    <input
                      type="checkbox"
                      checked={localCricketPrefs.showCachedOfflineScores}
                      onChange={(e) =>
                        setLocalCricketPrefs((prev) => ({
                          ...prev,
                          showCachedOfflineScores: e.target.checked,
                        }))
                      }
                      className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-cyan-500"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer">
                    <span className="text-slate-300">IPL (All Franchises)</span>
                    <input
                      type="checkbox"
                      checked={localCricketPrefs.followedCompetitions.includes('ipl')}
                      onChange={(e) =>
                        setLocalCricketPrefs((prev) => {
                          const next = e.target.checked
                            ? Array.from(new Set([...prev.followedCompetitions, 'ipl' as const]))
                            : prev.followedCompetitions.filter((c) => c !== 'ipl');
                          return { ...prev, followedCompetitions: next };
                        })
                      }
                      className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-cyan-500"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer">
                    <span className="text-slate-300">ICC Events (India)</span>
                    <input
                      type="checkbox"
                      checked={localCricketPrefs.followedCompetitions.includes('icc_events')}
                      onChange={(e) =>
                        setLocalCricketPrefs((prev) => {
                          const next = e.target.checked
                            ? Array.from(
                                new Set([...prev.followedCompetitions, 'icc_events' as const])
                              )
                            : prev.followedCompetitions.filter((c) => c !== 'icc_events');
                          return { ...prev, followedCompetitions: next };
                        })
                      }
                      className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-cyan-500"
                    />
                  </label>
                </div>
              </div>

              {!currentUser ? (
                <div className="py-5 text-center space-y-3">
                  <ShieldCheck className="w-8 h-8 text-slate-500 mx-auto" />
                  {authEnabled ? (
                    <>
                      <p className="text-slate-300">
                        Sign in with Google, Apple, Facebook, X, or Email/Password to back up your profile across devices and submit official verified leaderboard scores.
                      </p>
                      {onOpenAuth && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenAuth();
                          }}
                          className="px-5 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs"
                        >
                          Sign In / Create Account
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="text-slate-200 font-semibold">
                        Free-to-Play Local Profile Active
                      </p>
                      <p className="text-slate-400 max-w-md mx-auto">
                        Your display name, custom pixel avatar, cricket preferences, and high scores are saved automatically on this device. Cloud accounts and cross-device sync will arrive in an upcoming update.
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <>
                  {accountError && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                      <span>{accountError}</span>
                    </div>
                  )}

                  {accountMessage && (
                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 flex items-start gap-2">
                      <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{accountMessage}</span>
                    </div>
                  )}

                  {/* Account Summary */}
                  <div className="space-y-2 pb-4 border-b border-slate-800">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Signed-in Email</span>
                      <span className="font-mono text-slate-200">{currentUser.email}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Provider</span>
                      <span className="font-mono text-cyan-400 uppercase">{currentUser.provider}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Email Verification</span>
                      <span
                        className={`font-mono ${
                          currentUser.emailVerified ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {currentUser.emailVerified ? 'Verified' : 'Pending Verification'}
                      </span>
                    </div>
                    {syncStatus && (
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Offline Sync Status</span>
                        <span className="font-mono text-slate-300">
                          {!syncStatus.online
                            ? `Offline · ${syncStatus.pendingCount} queued`
                            : syncStatus.syncing
                            ? 'Syncing...'
                            : syncStatus.pendingCount > 0
                            ? `${syncStatus.pendingCount} pending`
                            : 'Synced'}
                        </span>
                      </div>
                    )}
                    {syncStatus && syncStatus.permanentFailures.length > 0 && (
                      <div className="mt-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-amber-300 font-semibold">
                            Sync Action Needed ({syncStatus.permanentFailures.length})
                          </div>
                          <button
                            type="button"
                            onClick={() => void syncQueue.reconcileReviewItems({ autoEnqueueSafeToRetry: true })}
                            className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 text-[10px] font-semibold"
                          >
                            Reconcile All
                          </button>
                        </div>
                        {syncStatus.permanentFailures.slice(0, 5).map((failure) => (
                          <div
                            key={failure.id}
                            className="flex flex-wrap items-start justify-between gap-2 text-[11px] bg-slate-950/60 px-2.5 py-2 rounded-lg border border-slate-800"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-mono text-slate-200 break-words">
                                {failure.type} ({failure.errorCode})
                              </div>
                              <div className="text-slate-300 break-words whitespace-pre-wrap mt-0.5">
                                {failure.reason}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void syncQueue.retryPermanentFailure(failure.id)}
                                className="px-2 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 font-semibold"
                              >
                                Retry
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void syncQueue.dismissPermanentFailure(failure.id, {
                                    confirmedByUser: true,
                                    note: 'Confirmed dismissal from ProfileModal',
                                  })
                                }
                                title="Stops automatic retries and archives a recoverable tombstone"
                                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                              >
                                Dismiss (Archive)
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* FE-028 Profile Showcase Privacy Controls */}
                  <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5">
                    <div>
                      <div className="font-bold text-slate-100">
                        Profile Showcase Privacy (FE-028)
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Choose which profile showcase fields are visible before social or friends features are enabled.
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer">
                        <span className="text-slate-300">Show Verified Statistics publicly</span>
                        <input
                          type="checkbox"
                          disabled={privacySaving}
                          checked={privacyPrefs.showVerifiedStatsPublic}
                          onChange={(e) =>
                            void handleTogglePrivacy('showVerifiedStatsPublic', e.target.checked)
                          }
                          className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-cyan-500"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer">
                        <span className="text-slate-300">Show Collection Album &amp; Set Badges</span>
                        <input
                          type="checkbox"
                          disabled={privacySaving}
                          checked={privacyPrefs.showCollectionPublic}
                          onChange={(e) =>
                            void handleTogglePrivacy('showCollectionPublic', e.target.checked)
                          }
                          className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-cyan-500"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer">
                        <span className="text-slate-300">Show Mode Personal Bests</span>
                        <input
                          type="checkbox"
                          disabled={privacySaving}
                          checked={privacyPrefs.showPersonalBestsPublic}
                          onChange={(e) =>
                            void handleTogglePrivacy('showPersonalBestsPublic', e.target.checked)
                          }
                          className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-cyan-500"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Email Verification Banner if needed */}
                  {!currentUser.emailVerified && (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                      <p className="text-amber-200 leading-relaxed">
                        Verify your email address to unlock cloud profile syncing and official server-verified leaderboard rankings.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={accountBusy}
                          onClick={handleResendVerification}
                          className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold"
                        >
                          Resend Verification Email
                        </button>
                        <button
                          type="button"
                          disabled={accountBusy}
                          onClick={handleRefreshVerification}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold"
                        >
                          I&apos;ve Verified — Refresh
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Password Recovery */}
                  {currentUser.provider === 'email' && (
                    <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-800">
                      <div>
                        <div className="font-semibold text-slate-200">Password Recovery</div>
                        <div className="text-[11px] text-slate-400">
                          Send a secure password reset link to your registered email.
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={accountBusy}
                        onClick={handlePasswordRecovery}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold shrink-0"
                      >
                        Reset Password
                      </button>
                    </div>
                  )}

                  {/* Portable User Data Export (GOV-008) */}
                  <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-800">
                    <div>
                      <div className="font-semibold text-slate-200">Export My Data (JSON)</div>
                      <div className="text-[11px] text-slate-400">
                        Download your verified scores, wallet ledger, achievements, and live-ops records.
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={accountBusy}
                      onClick={() => void handleExportAccountData()}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/35 hover:bg-cyan-500/25 text-cyan-200 font-semibold shrink-0"
                    >
                      Export JSON
                    </button>
                  </div>

                  {/* Two-Step Confirmed Account Deletion */}
                  <div className="pt-2 space-y-2.5">
                    <div>
                      <div className="font-semibold text-rose-400">Delete Account & Cloud Profile</div>
                      <div className="text-[11px] text-slate-400 leading-relaxed">
                        Permanently removes your public arcade profile, private settings, and revokes your active session.
                      </div>
                    </div>

                    {!showDeleteConfirm ? (
                      <button
                        type="button"
                        onClick={() => setShowDeleteConfirm(true)}
                        className="px-3.5 py-2 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/15 font-semibold transition-colors"
                      >
                        Request Account Deletion
                      </button>
                    ) : (
                      <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 space-y-2.5">
                        {syncStatus && (syncStatus.pendingCount > 0 || syncStatus.permanentFailures.length > 0) && (
                          <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[11px] leading-relaxed">
                            <strong>Warning (FE-036):</strong> You have{' '}
                            {syncStatus.pendingCount + syncStatus.permanentFailures.length} unsynced local item(s) waiting to upload. Deleting your account now will permanently discard pending offline progress.
                          </div>
                        )}
                        <p className="text-rose-200">
                          Type <strong className="font-mono text-rose-300">DELETE</strong> below to confirm permanent account deletion:
                        </p>
                        <input
                          type="text"
                          value={deleteConfirmText}
                          onChange={(e) => setDeleteConfirmText(e.target.value)}
                          placeholder="Type DELETE to confirm"
                          className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-rose-500/40 text-slate-100 font-mono text-xs focus:outline-none focus:border-rose-400"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setShowDeleteConfirm(false);
                              setDeleteConfirmText('');
                            }}
                            className="px-3 py-1.5 rounded-lg text-slate-400 hover:text-slate-200"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={accountBusy || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
                            onClick={handleConfirmDeleteAccount}
                            className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-bold"
                          >
                            {accountBusy ? 'Deleting...' : 'Confirm Permanent Deletion'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <PixelAvatar avatar={selectedAvatar} size="sm" />
            <span className="text-xs text-slate-300 font-medium">
              Ready to display on leaderboard
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-slate-200"
            >
              Cancel
            </button>
            <button
              onClick={handleSaveProfile}
              className="px-5 py-2 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center gap-1.5 shadow-md shadow-cyan-500/30 transition-all active:scale-95"
            >
              <Check className="w-4 h-4" />
              <span>Save Profile</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
