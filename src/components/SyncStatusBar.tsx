/**
 * Blocato® Arcade - Unobtrusive 6-State Offline Sync Status & Control Bar
 * (v2.4: FE-031 Auto-Sync + Manual Sync Now, FE-036 Sync Status Visibility & Conflict Review)
 *
 * Displays: Online | Offline | Syncing | Pending Sync | Sync Failed | Conflict Needs Review,
 * pending queue count, last synced timestamp, Auto-Sync toggle (ON by default; toggling OFF keeps
 * queued records intact), manual "Sync Now" trigger, low-storage warning, and expandable conflict/failure review.
 */

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Trash2,
  Wifi,
} from 'lucide-react';
import { syncQueue, type SyncStatusSnapshot, type SyncUiState } from '../sync/syncQueue';

interface SyncStatusBarProps {
  compact?: boolean;
  isSignedIn?: boolean;
}

const STATE_META: Record<
  SyncUiState,
  { label: string; toneClass: string; dotClass: string }
> = {
  online: {
    label: 'Online',
    toneClass: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10',
    dotClass: 'bg-emerald-400',
  },
  offline: {
    label: 'Offline',
    toneClass: 'text-amber-300 border-amber-500/30 bg-amber-500/10',
    dotClass: 'bg-amber-400',
  },
  syncing: {
    label: 'Syncing',
    toneClass: 'text-cyan-300 border-cyan-500/30 bg-cyan-500/10',
    dotClass: 'bg-cyan-400 animate-pulse',
  },
  pending_sync: {
    label: 'Pending Sync',
    toneClass: 'text-sky-300 border-sky-500/30 bg-sky-500/10',
    dotClass: 'bg-sky-400',
  },
  sync_failed: {
    label: 'Sync Failed',
    toneClass: 'text-rose-300 border-rose-500/35 bg-rose-500/10',
    dotClass: 'bg-rose-400',
  },
  conflict_needs_review: {
    label: 'Conflict Needs Review',
    toneClass: 'text-orange-300 border-orange-500/40 bg-orange-500/15',
    dotClass: 'bg-orange-400',
  },
};

function formatTime(ts: number | null): string {
  if (!ts) return 'Never';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Synced';
  }
}

export const SyncStatusBar: React.FC<SyncStatusBarProps> = ({ compact = false, isSignedIn = false }) => {
  const [status, setStatus] = useState<SyncStatusSnapshot>(() => syncQueue.getStatus());
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    return syncQueue.subscribe(setStatus);
  }, []);

  const meta = STATE_META[status.uiState];
  const hasIssues = status.permanentFailures.length > 0 || Boolean(status.lastError);
  const lowStorage = Boolean(status.storageQuota?.lowStorageWarning);

  const handleToggleAutoSync = () => {
    void syncQueue.setAutoSyncEnabled(!status.autoSyncEnabled);
  };

  const handleSyncNow = () => {
    void syncQueue.syncNow();
  };

  return (
    <div
      className="w-full rounded-xl border border-slate-700/60 bg-slate-900/75 px-3 py-2 text-xs text-slate-200"
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${meta.toneClass}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />
            {status.uiState === 'offline' ? (
              <CloudOff className="h-3 w-3" aria-hidden="true" />
            ) : status.uiState === 'online' ? (
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            ) : status.uiState === 'syncing' ? (
              <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : status.uiState === 'sync_failed' || status.uiState === 'conflict_needs_review' ? (
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            ) : (
              <Wifi className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{meta.label}</span>
          </span>

          <span className="font-mono text-[11px] text-slate-400">
            {status.pendingCount > 0
              ? `${status.pendingCount} pending`
              : `Last synced: ${formatTime(status.lastSyncedAt)}`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {!compact && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300 select-none">
              <input
                type="checkbox"
                checked={status.autoSyncEnabled}
                onChange={handleToggleAutoSync}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 accent-cyan-400"
              />
              <span>Auto-Sync</span>
            </label>
          )}

          <button
            type="button"
            onClick={handleSyncNow}
            disabled={status.syncing || (!isSignedIn && status.pendingCount === 0)}
            className="inline-flex items-center gap-1 rounded-md border border-cyan-500/35 bg-cyan-500/10 px-2 py-1 font-mono text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-45 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${status.syncing ? 'animate-spin' : ''}`} />
            <span>Sync Now</span>
          </button>

          {(hasIssues || status.lastBatchResult || !compact) && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              aria-label="Toggle sync details"
              className="rounded-md border border-slate-700/70 bg-slate-800/60 p-1 text-slate-300 hover:text-white cursor-pointer"
            >
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>
      </div>

      {lowStorage && status.storageQuota && (
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          <HardDrive className="h-3.5 w-3.5 shrink-0" />
          <span>
            Device storage is {status.storageQuota.percentUsed}% full. Pending offline progress is preserved and will not be deleted automatically — please sync soon or free space.
          </span>
        </div>
      )}

      {expanded && (
        <div className="mt-2 space-y-2 border-t border-slate-700/60 pt-2 text-[11px] text-slate-300">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Auto-Sync:{' '}
              <strong className="text-white">{status.autoSyncEnabled ? 'ON (Default)' : 'OFF (Manual)'}</strong>
              {!status.autoSyncEnabled && ' — queued runs stay saved until you tap Sync Now.'}
            </span>
            {status.lastBatchResult && (
              <span className="font-mono text-slate-400">
                Last batch: {status.lastBatchResult.synced} synced · {status.lastBatchResult.pending} pending
                {status.lastBatchResult.failed > 0 ? ` · ${status.lastBatchResult.failed} failed` : ''}
                {status.lastBatchResult.conflicted > 0 ? ` · ${status.lastBatchResult.conflicted} conflict` : ''}
              </span>
            )}
          </div>

          {status.lastError && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-rose-200">
              {status.lastError}
            </div>
          )}

          {status.permanentFailures.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-semibold text-amber-300">
                Items Needing Review ({status.permanentFailures.length})
              </div>
              {status.permanentFailures.slice(0, 5).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-700/70 bg-slate-800/70 px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-slate-100 truncate">
                      {item.isConflict ? '[CONFLICT] ' : '[FAILED] '}
                      {item.type}
                    </div>
                    <div className="text-slate-400 truncate">{item.reason}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void syncQueue.retryPermanentFailure(item.id)}
                      className="inline-flex items-center gap-1 rounded border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[10px] text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                    >
                      <RotateCcw className="h-2.5 w-2.5" /> Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => syncQueue.dismissPermanentFailure(item.id)}
                      className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-700/60 px-2 py-0.5 text-[10px] text-slate-300 hover:text-white cursor-pointer"
                    >
                      <Trash2 className="h-2.5 w-2.5" /> Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
