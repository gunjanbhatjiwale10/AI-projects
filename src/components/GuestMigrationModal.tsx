/**
 * Blocato® Arcade - Guest-to-Account Migration Confirmation Modal (Sprint 2: US-008)
 * Transparently previews local profile, settings, and historical guest scores before idempotent migration.
 * Never promotes unverified guest runs to official verified rankings and never deletes local data on failure.
 */

import React, { useState } from 'react';
import { CheckCircle2, AlertCircle, UploadCloud, ShieldAlert, X } from 'lucide-react';
import type { GameSettings, ScoreEntry, UserProfile } from '../types/tetris';
import type { ThemeConfig } from '../utils/themes';
import { PixelAvatar } from './PixelAvatar';
import { migrateGuestDataToAccount } from '../services/cloudService';
import { generateIdempotencyKey } from '../storage/indexedDb';
import { soundEngine } from '../utils/soundEngine';

interface GuestMigrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onMigrated: (migratedScoreCount: number) => void;
  localProfile: UserProfile;
  localSettings: GameSettings;
  localPlayerScores: ScoreEntry[];
  themeConfig: ThemeConfig;
}

export const GuestMigrationModal: React.FC<GuestMigrationModalProps> = ({
  isOpen,
  onClose,
  onMigrated,
  localProfile,
  localSettings,
  localPlayerScores,
  themeConfig,
}) => {
  const [migrationKey] = useState(() => generateIdempotencyKey('guestmig'));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneCount, setDoneCount] = useState<number | null>(null);

  if (!isOpen) return null;

  const isGameboy = themeConfig.id === 'gameboy';

  const handleConfirmMerge = async () => {
    soundEngine.playButtonClick();
    setLoading(true);
    setError(null);
    try {
      const result = await migrateGuestDataToAccount({
        migrationKey,
        localProfile,
        localSettings,
        localPlayerScores,
      });
      setDoneCount(result.migratedScores);
      soundEngine.playLevelUp();
      onMigrated(result.migratedScores);
    } catch (err) {
      // Never delete local data on failure!
      setError(
        err instanceof Error
          ? err.message
          : 'Migration could not finish right now. Your local data remains safely stored on this device.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-fade-in">
      <div
        className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <UploadCloud className="w-5 h-5 text-cyan-400" />
            <div>
              <h2 className="text-sm font-bold font-arcade tracking-wide">
                MERGE LOCAL PROGRESS
              </h2>
              <span className="text-[11px] text-slate-400">
                Link your guest arcade profile & history to your account
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          {doneCount !== null ? (
            <div className="space-y-4 text-center py-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-100">Progress Linked Successfully</h3>
                <p className="text-slate-400">
                  Your avatar, settings, and {doneCount} historical score{doneCount === 1 ? '' : 's'} are now synced to your account.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold min-h-[44px]"
              >
                Continue to Arcade
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 pb-3 border-b border-slate-800">
                <PixelAvatar avatar={localProfile.avatar} size="md" glow />
                <div className="min-w-0">
                  <div className="font-bold text-sm text-slate-100 truncate">{localProfile.name}</div>
                  <div className="text-[11px] text-slate-400 font-mono">
                    {localProfile.title || 'Arcade Novice'} · {localProfile.badges?.length || 0} badges · {localProfile.xp || 0} XP
                  </div>
                </div>
              </div>

              <div className="space-y-2 text-slate-300">
                <div className="flex items-center justify-between py-1 border-b border-slate-800/60">
                  <span>Custom Avatar & Player Title</span>
                  <span className="font-mono text-cyan-400">Included</span>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-slate-800/60">
                  <span>Audio, Theme & Touch Preferences</span>
                  <span className="font-mono text-cyan-400">Included</span>
                </div>
                <div className="flex items-center justify-between py-1">
                  <span>Local Historical Runs</span>
                  <span className="font-mono text-amber-400 tabular-nums">
                    {localPlayerScores.length} record{localPlayerScores.length === 1 ? '' : 's'}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-[11px] text-slate-400 flex items-start gap-2 leading-relaxed">
                <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Historical guest scores transfer to your personal history as <strong className="text-slate-200">Local / Migrated (Unverified)</strong>. New signed-in runs are server-verified for Official Global rankings.
                </span>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={loading}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-400 hover:text-slate-200 hover:bg-slate-800 min-h-[44px]"
                >
                  Skip for Now
                </button>
                <button
                  type="button"
                  onClick={handleConfirmMerge}
                  disabled={loading}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 min-h-[44px]"
                >
                  <UploadCloud className="w-4 h-4" />
                  <span>{loading ? 'Merging Progress...' : 'Merge Local Progress'}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
