/**
 * Blocato® Arcade - Durable Sync Status, Diagnostics & Queue Recovery Bar
 * (v2.4 FE-031/FE-036 + v2.6 WS-08/WS-09 DEV-077..DEV-089, UI-001, UI-002)
 *
 * Guarantees:
 * - Separates device online/offline connectivity from API server reachability (UI-001).
 * - Displays Last synced (confirmed durable ack only), Last attempt, and consistent counts (DEV-089).
 * - Never truncates the only error diagnostic to an unusable fragment; provides full Error Detail view (UI-002).
 * - Safe manual retry preserves the original idempotencyKey (DEV-085).
 * - Safe dismissal requires explicit user confirmation with clear warning and writes a durable tombstone (DEV-086).
 * - Controlled reconciliation compares client review items against server records without silent deletion (DEV-087).
 */

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  Download,
  HardDrive,
  Info,
  RefreshCw,
  RotateCcw,
  ServerOff,
  ShieldCheck,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  syncQueue,
  type PermanentSyncFailure,
  type SyncStatusSnapshot,
  type SyncUiState,
} from '../sync/syncQueue';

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
    label: 'Device Offline',
    toneClass: 'text-amber-300 border-amber-500/30 bg-amber-500/10',
    dotClass: 'bg-amber-400',
  },
  api_unreachable: {
    label: 'API Unreachable',
    toneClass: 'text-amber-200 border-amber-500/40 bg-amber-500/15',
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
    label: 'Needs Review',
    toneClass: 'text-orange-300 border-orange-500/40 bg-orange-500/15',
    dotClass: 'bg-orange-400',
  },
};

function formatTime(ts: number | null): string {
  if (!ts) return 'Never';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Recorded';
  }
}

function formatDateTime(ts: number | null): string {
  if (!ts) return 'Never';
  try {
    return new Date(ts).toLocaleString([], {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(ts);
  }
}

export const SyncStatusBar: React.FC<SyncStatusBarProps> = ({ compact = false, isSignedIn = false }) => {
  const [status, setStatus] = useState<SyncStatusSnapshot>(() => syncQueue.getStatus());
  const [expanded, setExpanded] = useState(false);
  const [selectedDetailId, setSelectedDetailId] = useState<string | null>(null);
  const [confirmDismissId, setConfirmDismissId] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [retryingAll, setRetryingAll] = useState(false);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    return syncQueue.subscribe(setStatus);
  }, []);

  const meta = STATE_META[status.uiState] || STATE_META.online;
  const hasIssues =
    status.permanentFailures.length > 0 ||
    Boolean(status.lastError) ||
    Boolean(status.apiVersionMismatch);
  const lowStorage = Boolean(status.storageQuota?.lowStorageWarning);

  const handleToggleAutoSync = () => {
    void syncQueue.setAutoSyncEnabled(!status.autoSyncEnabled);
  };

  const handleSyncNow = () => {
    setActionMessage(null);
    void syncQueue.syncNow();
  };

  const handleReconcileAll = async () => {
    if (reconciling) return;
    setReconciling(true);
    setActionMessage(null);
    try {
      const report = await syncQueue.reconcileReviewItems({ autoEnqueueSafeToRetry: true });
      setActionMessage(
        `Reconciled ${report.totalInspected} item${report.totalInspected === 1 ? '' : 's'}: ` +
          `${report.acceptedByServer} accepted, ${report.safeToRetry} queued for retry, ` +
          `${report.duplicates} duplicate, ${report.permanentlyInvalid} invalid, ${report.unresolved} unresolved.`
      );
    } finally {
      setReconciling(false);
    }
  };

  const handleRetryAllValid = async () => {
    if (retryingAll) return;
    setRetryingAll(true);
    setActionMessage(null);
    try {
      const result = await syncQueue.retryAllValidPermanentFailures({ autoFlush: true });
      setActionMessage(result.message);
    } finally {
      setRetryingAll(false);
    }
  };

  const handleCheckServerHealth = async () => {
    if (checkingHealth) return;
    setCheckingHealth(true);
    setActionMessage(null);
    try {
      const health = await syncQueue.checkServerHealth();
      if (health.ok) {
        const storageText =
          health.storageMode === 'netlify_blobs'
            ? health.blobsReady
              ? 'Netlify Blobs ready'
              : 'Netlify Blobs degraded'
            : health.storageMode === 'persistent_disk'
              ? 'Persistent disk'
              : 'Local dev store';
        setActionMessage(
          `API ${health.status} (v${health.apiVersion ?? 'unknown'}) · ${storageText}.`
        );
      } else {
        setActionMessage(health.error || 'Unable to reach Blocato API health endpoint.');
      }
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleExportDiagnostics = async () => {
    const json = syncQueue.exportQueueDiagnosticsJson();
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        setActionMessage('Redacted queue diagnostics copied to clipboard.');
        return;
      }
    } catch {
      // Fallback to Blob download below
    }
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `blocato-sync-diagnostics-${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setActionMessage('Redacted queue diagnostics exported.');
    } catch {
      setActionMessage('Unable to export diagnostics in this browser context.');
    }
  };

  const handleConfirmDismiss = async (item: PermanentSyncFailure) => {
    const res = await syncQueue.dismissPermanentFailure(item.id, {
      confirmedByUser: true,
      note: 'User-confirmed dismissal from SyncStatusBar',
    });
    setConfirmDismissId(null);
    if (selectedDetailId === item.id) {
      setSelectedDetailId(null);
    }
    if (res.dismissed) {
      setActionMessage(
        `Dismissed ${item.type} and archived durable tombstone (${res.tombstone?.idempotencyKey.slice(0, 14) ?? item.id}).`
      );
    }
  };

  return (
    <div
      className="w-full rounded-xl border border-slate-700/60 bg-slate-900/75 px-3 py-2 text-xs text-slate-200"
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${meta.toneClass}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />
            {status.uiState === 'offline' ? (
              <CloudOff className="h-3 w-3" aria-hidden="true" />
            ) : status.uiState === 'api_unreachable' ? (
              <ServerOff className="h-3 w-3" aria-hidden="true" />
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

          {/* UI-001: Separate device connectivity vs API reachability */}
          <span className="font-mono text-[10px] text-slate-400">
            Device: <strong className={status.online ? 'text-emerald-300' : 'text-amber-300'}>{status.online ? 'Online' : 'Offline'}</strong>
            {' · '}
            API: <strong className={status.apiReachable ? 'text-emerald-300' : 'text-amber-300'}>{status.apiReachable ? 'Reachable' : 'Unreachable'}</strong>
          </span>

          <span className="font-mono text-[11px] text-slate-400">
            {status.counts.queued + status.counts.retrying > 0
              ? `${status.counts.queued} queued · ${status.counts.retrying} retrying`
              : `Last synced: ${formatTime(status.lastSyncedAt)}`}
            {status.counts.needsReview > 0 ? ` · ${status.counts.needsReview} review` : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!compact && (
            <label className="inline-flex min-h-[38px] sm:min-h-[32px] cursor-pointer items-center gap-1.5 text-[11px] text-slate-300 select-none">
              <input
                type="checkbox"
                checked={status.autoSyncEnabled}
                onChange={handleToggleAutoSync}
                className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-cyan-400"
              />
              <span>Auto-Sync</span>
            </label>
          )}

          <button
            type="button"
            onClick={handleSyncNow}
            disabled={status.syncing || (!isSignedIn && status.pendingCount === 0)}
            className="inline-flex min-h-[40px] sm:min-h-[32px] items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 font-mono text-xs sm:text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-45 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${status.syncing ? 'animate-spin' : ''}`} />
            <span>Sync Now</span>
          </button>

          {(hasIssues || status.lastBatchResult || !compact) && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              aria-label="Toggle sync details"
              className="min-h-[40px] min-w-[40px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center rounded-lg border border-slate-700/70 bg-slate-800/60 text-slate-300 hover:text-white cursor-pointer"
            >
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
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
        <div className="mt-2 space-y-2.5 border-t border-slate-700/60 pt-2 text-[11px] text-slate-300">
          {/* UI-001 & DEV-089: Consistent queue counts, Last synced, Last attempt, and build identifiers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[10px] text-slate-400 bg-slate-950/50 rounded-lg p-2 border border-slate-800">
            <div>
              Last synced (confirmed): <strong className="text-slate-200">{formatDateTime(status.lastSyncedAt)}</strong>
            </div>
            <div>
              Last attempt: <strong className="text-slate-200">{formatDateTime(status.lastAttemptAt)}</strong>
            </div>
            <div>
              Queue counts: <strong className="text-emerald-300">{status.counts.synced} synced</strong>
              {' · '}
              <strong className="text-sky-300">{status.counts.queued} queued</strong>
              {' · '}
              <strong className="text-amber-300">{status.counts.retrying} retrying</strong>
              {' · '}
              <strong className="text-orange-300">{status.counts.needsReview} review</strong>
              {' · '}
              <strong className="text-slate-400">{status.counts.dismissed} dismissed</strong>
            </div>
            <div>
              Build: <strong className="text-slate-200">{status.clientBuildId}</strong>
              {status.serverBuildId ? ` / API ${status.serverBuildId}` : ''}
            </div>
          </div>

          {/* Live API & Durable Storage Health Readout (Post-Deploy Verification) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2">
            <div className="min-w-0 space-y-0.5 text-[11px] text-slate-300">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] tabular-nums">
                <span>
                  API:{' '}
                  <strong
                    className={
                      status.serverHealth?.status === 'healthy'
                        ? 'text-emerald-300'
                        : status.serverHealth?.status === 'degraded'
                          ? 'text-amber-300'
                          : status.serverHealth
                            ? 'text-rose-300'
                            : 'text-slate-400'
                    }
                  >
                    {status.serverHealth?.status === 'healthy'
                      ? 'Healthy'
                      : status.serverHealth?.status === 'degraded'
                        ? 'Degraded'
                        : status.serverHealth
                          ? `Unreachable${status.serverHealth.httpStatus ? ` (HTTP ${status.serverHealth.httpStatus})` : ''}`
                          : status.apiReachable
                            ? 'Reachable'
                            : 'Not Checked'}
                  </strong>
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>
                  Storage:{' '}
                  <strong
                    className={
                      status.serverHealth?.storageMode === 'netlify_blobs'
                        ? status.serverHealth.blobsReady
                          ? 'text-emerald-300'
                          : 'text-amber-300'
                        : status.serverHealth?.ok
                          ? 'text-slate-200'
                          : 'text-slate-400'
                    }
                  >
                    {status.serverHealth?.storageMode === 'netlify_blobs'
                      ? status.serverHealth.blobsReady
                        ? 'Netlify Blobs Ready'
                        : 'Netlify Blobs Degraded'
                      : status.serverHealth?.storageMode === 'persistent_disk'
                        ? 'Persistent Disk'
                        : status.serverHealth?.storageMode === 'ephemeral_dev'
                          ? 'Dev Store'
                          : 'Unknown'}
                  </strong>
                </span>
                {status.serverHealth?.apiVersion && (
                  <>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span className="text-slate-400">
                      v{status.serverHealth.apiVersion}
                    </span>
                  </>
                )}
                {status.serverHealth?.rewardsEnabled !== null && status.serverHealth?.rewardsEnabled !== undefined && (
                  <>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span className={status.serverHealth.rewardsEnabled ? 'text-emerald-300' : 'text-amber-300'}>
                      Rewards: {status.serverHealth.rewardsEnabled ? 'Active' : 'Paused'}
                    </span>
                  </>
                )}
              </div>
              {status.serverHealth?.error && (
                <div className="text-[10px] text-rose-300 break-words">
                  {status.serverHealth.error}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={checkingHealth}
              onClick={() => void handleCheckServerHealth()}
              className="inline-flex min-h-[40px] sm:min-h-[30px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800/80 px-3 font-mono text-xs sm:text-[11px] font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
              <span>{checkingHealth ? 'Checking...' : 'Check API'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Auto-Sync:{' '}
              <strong className="text-white">{status.autoSyncEnabled ? 'ON (Default)' : 'OFF (Manual)'}</strong>
              {!status.autoSyncEnabled && ' — queued runs stay saved until you tap Sync Now.'}
            </span>
            {status.lastBatchResult && (
              <span className="font-mono text-slate-400">
                Last batch: {status.lastBatchResult.synced} synced · {status.lastBatchResult.pending} queued
                {status.lastBatchResult.retrying > 0 ? ` · ${status.lastBatchResult.retrying} retrying` : ''}
                {status.lastBatchResult.failed > 0 ? ` · ${status.lastBatchResult.failed} failed` : ''}
                {status.lastBatchResult.conflicted > 0 ? ` · ${status.lastBatchResult.conflicted} conflict` : ''}
              </span>
            )}
          </div>

          {status.apiVersionMismatch && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-amber-200 break-words">
              <strong>Deployment Parity Warning:</strong> {status.apiVersionMismatch}
            </div>
          )}

          {status.lastError && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-rose-200 break-words whitespace-pre-wrap">
              {status.lastError}
            </div>
          )}

          {status.lastAutoRecoverySummary && (
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-200 break-words">
              {status.lastAutoRecoverySummary}
            </div>
          )}

          {actionMessage && (
            <div className="rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1.5 text-cyan-200 break-words">
              {actionMessage}
            </div>
          )}

          {status.permanentFailures.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="font-semibold text-amber-300 tabular-nums">
                  Items Needing Review ({status.permanentFailures.length})
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={reconciling || retryingAll}
                    onClick={() => void handleReconcileAll()}
                    className="inline-flex min-h-[40px] sm:min-h-[30px] items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs sm:text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{reconciling ? 'Reconciling...' : 'Reconcile All'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={retryingAll || reconciling}
                    onClick={() => void handleRetryAllValid()}
                    className="inline-flex min-h-[40px] sm:min-h-[30px] items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 text-xs sm:text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-50 cursor-pointer"
                  >
                    <RotateCcw className={`h-3.5 w-3.5 ${retryingAll ? 'animate-spin' : ''}`} />
                    <span>{retryingAll ? 'Retrying Valid...' : 'Retry All Valid'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportDiagnostics()}
                    className="inline-flex min-h-[40px] sm:min-h-[30px] items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 text-xs sm:text-[11px] font-semibold text-slate-200 hover:bg-slate-700 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export Diagnostics</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
                {status.permanentFailures.map((item) => {
                  const detailOpen = selectedDetailId === item.id;
                  const confirmingDismiss = confirmDismissId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-700/70 bg-slate-800/70 p-3 space-y-2"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="font-mono text-slate-100 break-words tabular-nums">
                            {item.isConflict ? '[CONFLICT] ' : '[NEEDS REVIEW] '}
                            {item.type}
                            <span className="ml-1.5 text-[10px] text-slate-400">
                              ({item.errorCode} · {item.attempts} attempt{item.attempts === 1 ? '' : 's'})
                            </span>
                          </div>
                          {/* UI-002: Never truncate the primary diagnostic to an unusable fragment */}
                          <div className="text-slate-200 break-words whitespace-pre-wrap leading-relaxed">
                            {item.reason}
                          </div>
                          {item.errorField && (
                            <div className="font-mono text-[10px] text-amber-300 break-words">
                              Field: {item.errorField}
                              {item.errorConstraint ? ` (${item.errorConstraint})` : ''}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setSelectedDetailId(detailOpen ? null : item.id)}
                            className="inline-flex min-h-[40px] sm:min-h-[30px] items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-900/70 px-2.5 text-xs sm:text-[11px] text-slate-200 hover:bg-slate-700 cursor-pointer"
                          >
                            <Info className="h-3.5 w-3.5" />
                            <span>{detailOpen ? 'Hide Details' : 'Details'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void syncQueue.retryPermanentFailure(item.id)}
                            className="inline-flex min-h-[40px] sm:min-h-[30px] items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 text-xs sm:text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Retry
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDismissId(confirmingDismiss ? null : item.id)}
                            className="inline-flex min-h-[40px] sm:min-h-[30px] items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-700/60 px-2.5 text-xs sm:text-[11px] text-slate-300 hover:text-white cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Dismiss
                          </button>
                        </div>
                      </div>

                      {/* UI-002: Full diagnostic detail view */}
                      {detailOpen && (
                        <div className="rounded-lg border border-slate-700 bg-slate-950/80 p-2.5 font-mono text-[10px] text-slate-300 space-y-1 break-words tabular-nums">
                          <div>Operation: {item.type} · State: {item.state}</div>
                          <div>Created: {formatDateTime(item.createdAt)} · Last Failed: {formatDateTime(item.failedAt)}</div>
                          <div>Attempts: {item.attempts} · Category: {item.errorCategory} · HTTP: {item.httpStatus ?? 'N/A'}</div>
                          <div>Endpoint: {item.endpointPath ?? '/api/sessions/verify'}</div>
                          <div>Idempotency Key: {item.idempotencyKey}</div>
                          <div>Correlation ID: {item.correlationId ?? 'N/A'}</div>
                          <div>
                            Builds: client={item.clientBuildId ?? status.clientBuildId}
                            {item.serverBuildId ? ` · server=${item.serverBuildId}` : ''}
                          </div>
                          {item.reconciliationDisposition && (
                            <div>Reconciliation Disposition: {item.reconciliationDisposition}</div>
                          )}
                          <div className="text-cyan-300">Next Action: {item.nextAction}</div>
                        </div>
                      )}

                      {/* DEV-086: Deliberate user-confirmed dismissal with clear warning & tombstone */}
                      {confirmingDismiss && (
                        <div className="rounded-lg border border-amber-500/40 bg-amber-950/60 p-2.5 space-y-2 text-xs text-amber-100">
                          <p className="leading-relaxed">
                            <strong>Confirm dismissal:</strong> This record will no longer be automatically retried. A recoverable redacted tombstone will be archived before dismissal.
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleConfirmDismiss(item)}
                              className="min-h-[40px] sm:min-h-[32px] rounded-lg border border-rose-400/50 bg-rose-500/20 px-3 text-xs font-semibold text-rose-100 hover:bg-rose-500/35 cursor-pointer"
                            >
                              Confirm Dismiss &amp; Save Tombstone
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDismissId(null)}
                              className="min-h-[40px] sm:min-h-[32px] rounded-lg border border-slate-600 bg-slate-800 px-3 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
