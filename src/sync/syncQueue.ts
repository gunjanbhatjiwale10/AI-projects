/**
 * Blocato® Arcade - Durable Offline Synchronization Outbox, Queue Recovery & Reconciliation
 * (v2.4 FE-031/FE-036 + v2.5 FIX-002 + v2.6 WS-08/WS-09 DEV-077..DEV-089)
 *
 * Guarantees:
 * - Explicit 7-state queue item lifecycle: queued, in_progress, retry_wait, failed_permanent,
 *   needs_review, synced, dismissed_by_user (DEV-083).
 * - Separates device online/offline connectivity from API server reachability (UI-001).
 * - Transient failures (network/408/429/5xx) retry with bounded exponential backoff + jitter;
 *   permanent validation/auth/version/environment errors move immediately to `needs_review` with
 *   complete redacted diagnostic details (DEV-077, DEV-084).
 * - Safe manual retry resends the original immutable submission with the EXACT same
 *   `idempotencyKey` (DEV-085 / AT-SYNC-006).
 * - Safe dismissal requires explicit user confirmation and writes a durable exportable tombstone
 *   before removing the item from Needs Review (DEV-086).
 * - Controlled reconciliation (`reconcileReviewItems`) inspects every review item individually
 *   against backend records (DEV-087 / AT-SYNC-007 / AT-SYNC-008) without ever silently deleting.
 * - `lastSyncedAt` updates ONLY upon confirmed durable server acknowledgement (DEV-081 / DEV-089).
 */

import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  checkStorageQuota,
  generateIdempotencyKey,
  idbAppendDismissedTombstone,
  idbEnqueueSyncItem,
  idbGetAllSyncItems,
  idbGetDismissedTombstones,
  idbGetKv,
  idbPutScore,
  idbRemovePendingSettlement,
  idbRemoveSyncItem,
  idbSavePendingSettlement,
  idbSetKv,
  idbUpdateSessionStatus,
  type DismissedSyncTombstoneRecord,
  type OutboxItemStatus,
  type QueuedScorePayload,
  type StorageQuotaStatus,
  type SyncJobType,
  type SyncOutboxItem,
} from '../storage/indexedDb';
import {
  ScoreSubmissionApiError,
  checkBackendDeploymentParity,
  checkServerScoreReconciliation,
  fetchServerHealthDiagnostics,
  reconcileRewardSettlementApi,
  syncCricketPreferencesToCloud,
  syncProfileToCloud,
  syncSettingsToCloud,
  verifyAndPersistCompetitiveScore,
  type ClientCoinWallet,
  type ClientRewardSettlementSummary,
  type ServerHealthDiagnostics,
  type ServerScoreReconciliationEntry,
} from '../services/cloudService';
import {
  adaptLegacyScoreSubmissionPayload,
  createCorrelationId,
  redactSubmissionPayload,
  type FieldValidationIssue,
  type SyncFailureCategory,
} from '../contracts/scoreSubmissionContract';
import {
  refreshSignedOfflineBootstrap,
  savePendingOfflineLuckyDrawIntent,
} from '../services/offlineConfigService';
import type { SignedLuckyDrawEntitlement } from '../server/offlineSignedConfig';
import type { CricketPreferences } from '../types/cricket';
import type { GameSettings, UserProfile } from '../types/tetris';
import { updateLocalScoreVerificationStatus } from '../utils/leaderboard';
import { CLIENT_API_VERSION, getClientBuildId, resolveApiUrl } from '../utils/runtime';

export type QueueItemState =
  | 'queued'
  | 'in_progress'
  | 'retry_wait'
  | 'failed_permanent'
  | 'needs_review'
  | 'synced'
  | 'dismissed_by_user';

export type SyncUiState =
  | 'online'
  | 'offline'
  | 'api_unreachable'
  | 'syncing'
  | 'pending_sync'
  | 'sync_failed'
  | 'conflict_needs_review';

export type ReconciliationDisposition =
  | 'accepted_by_server'
  | 'safe_to_retry'
  | 'permanently_invalid'
  | 'duplicate'
  | 'unresolved';

export interface PermanentSyncFailure {
  id: string;
  idempotencyKey: string;
  type: SyncJobType;
  state: 'needs_review' | 'failed_permanent';
  payload: Record<string, unknown>;
  createdAt: number;
  reason: string;
  failedAt: number;
  attempts: number;
  isConflict?: boolean;
  errorCategory: SyncFailureCategory;
  errorCode: string;
  errorField?: string;
  errorConstraint?: string;
  correlationId?: string;
  httpStatus?: number | null;
  endpointPath?: string;
  clientBuildId?: string;
  serverBuildId?: string | null;
  redactedPayload?: Record<string, unknown>;
  validationIssues?: FieldValidationIssue[];
  nextAction: string;
  reconciliationDisposition?: ReconciliationDisposition;
}

export interface QueueCounts {
  synced: number;
  queued: number;
  retrying: number;
  needsReview: number;
  dismissed: number;
}

export interface SyncBatchSummary {
  synced: number;
  pending: number;
  retrying: number;
  failed: number;
  conflicted: number;
  atMs: number;
}

export interface QueueReconciliationItemOutcome {
  id: string;
  idempotencyKey: string;
  type: SyncJobType;
  disposition: ReconciliationDisposition;
  reason: string;
  migratedFields?: string[];
  scoreReference?: string;
}

export interface QueueReconciliationReport {
  reconciledAtIso: string;
  totalInspected: number;
  acceptedByServer: number;
  safeToRetry: number;
  permanentlyInvalid: number;
  duplicates: number;
  unresolved: number;
  outcomes: QueueReconciliationItemOutcome[];
}

export interface SyncStatusSnapshot {
  online: boolean;
  apiReachable: boolean;
  autoSyncEnabled: boolean;
  uiState: SyncUiState;
  pendingCount: number;
  retryingCount: number;
  syncedCount: number;
  dismissedCount: number;
  counts: QueueCounts;
  syncing: boolean;
  lastSyncedAt: number | null;
  lastAttemptAt: number | null;
  lastError: string | null;
  lastBatchResult: SyncBatchSummary | null;
  permanentFailures: PermanentSyncFailure[];
  dismissedTombstones: DismissedSyncTombstoneRecord[];
  lastReconciliationReport: QueueReconciliationReport | null;
  clientBuildId: string;
  serverBuildId: string | null;
  apiVersionMismatch: string | null;
  serverHealth: ServerHealthDiagnostics | null;
  lastAutoRecoverySummary: string | null;
  storageQuota: StorageQuotaStatus | null;
}

type SyncListener = (status: SyncStatusSnapshot) => void;

const MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 2000;
const MAX_BACKOFF_MS = 60000;
const DEFAULT_JITTER_RATIO = 0.2;
const PERMANENT_FAILURES_STORAGE_KEY = 'blocato_sync_permanent_failures_v1';
const KV_PERMANENT_FAILURES_KEY = 'blocato_sync_permanent_failures_idb_v26';
const KV_LAST_SYNCED_AT_KEY = 'blocato_sync_last_synced_at_v26';
const KV_SYNCED_COUNT_KEY = 'blocato_sync_confirmed_count_v26';
const KV_AUTO_SYNC_KEY = 'blocato_auto_sync_enabled_v24';
const MAX_PERMANENT_FAILURES = 100;

export interface SettlementUpdateEvent {
  settlement: ClientRewardSettlementSummary;
  wallet?: ClientCoinWallet;
}

type SettlementListener = (event: SettlementUpdateEvent) => void;

export const SYNC_JOB_PRIORITY: Record<SyncJobType, number> = {
  sync_config_bootstrap: 10,
  submit_score: 20,
  reconcile_reward_settlement: 25,
  redeem_offline_lucky_draw: 30,
  sync_daily_challenge: 40,
  sync_profile: 50,
  sync_settings: 60,
  sync_cricket_preferences: 70,
  migrate_guest: 80,
};

export function sortOutboxByDependencyOrder(items: SyncOutboxItem[]): SyncOutboxItem[] {
  return [...items].sort((a, b) => {
    const prioDiff = (SYNC_JOB_PRIORITY[a.type] ?? 99) - (SYNC_JOB_PRIORITY[b.type] ?? 99);
    if (prioDiff !== 0) return prioDiff;
    return a.createdAt - b.createdAt;
  });
}

/**
 * Normalizes legacy outbox statuses into the explicit v2.6 7-state model (DEV-083 / DEV-088).
 */
export function normalizeOutboxStatus(status?: OutboxItemStatus): QueueItemState {
  switch (status) {
    case 'queued':
    case 'pending':
      return 'queued';
    case 'in_progress':
    case 'syncing':
      return 'in_progress';
    case 'retry_wait':
    case 'failed':
      return 'retry_wait';
    case 'failed_permanent':
      return 'failed_permanent';
    case 'needs_review':
    case 'conflict':
      return 'needs_review';
    case 'synced':
      return 'synced';
    case 'dismissed_by_user':
      return 'dismissed_by_user';
    default:
      return 'queued';
  }
}

export function deriveSyncUiState(params: {
  online: boolean;
  apiReachable: boolean;
  syncing: boolean;
  pendingCount: number;
  lastError: string | null;
  permanentFailures: PermanentSyncFailure[];
}): SyncUiState {
  if (params.syncing) return 'syncing';
  if (params.permanentFailures.some((f) => f.isConflict)) {
    return 'conflict_needs_review';
  }
  // UI-001: Distinguish device offline from device online + API unreachable
  if (!params.online) {
    return 'offline';
  }
  if (!params.apiReachable) {
    return 'api_unreachable';
  }
  if (params.permanentFailures.length > 0 || (params.lastError && params.pendingCount > 0)) {
    return 'sync_failed';
  }
  if (params.pendingCount > 0) {
    return 'pending_sync';
  }
  return 'online';
}

export function calculateBackoffDelayMs(
  attempts: number,
  options?: { jitterRatio?: number; randomFn?: () => number }
): number {
  const safeAttempts = Math.max(1, attempts);
  const rawBase = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, safeAttempts - 1));
  const jitterRatio = options?.jitterRatio ?? DEFAULT_JITTER_RATIO;
  if (jitterRatio <= 0) {
    return rawBase;
  }
  const rand = (options?.randomFn ?? Math.random)();
  const clampedRand = Math.max(0, Math.min(1, rand));
  const multiplier = 1 + (clampedRand * 2 - 1) * jitterRatio;
  return Math.max(BASE_BACKOFF_MS, Math.min(MAX_BACKOFF_MS, Math.round(rawBase * multiplier)));
}

export function isConflictSyncError(err: unknown): boolean {
  if (err instanceof ScoreSubmissionApiError) {
    return err.evidence.errorCategory === 'conflict';
  }
  const message = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    message.includes('conflict') ||
    message.includes('already redeemed') ||
    message.includes('already consumed') ||
    message.includes('entitlement_expired') ||
    message.includes('entitlement_already_consumed')
  );
}

/**
 * DEV-084: Classifies errors that cannot succeed on blind retry (schema validation,
 * auth/permission denial, environment/version mismatch, conflicts). Transient
 * network/408/429/5xx errors return `false` so they retry with backoff.
 */
export function isPermanentSyncError(err: unknown): boolean {
  if (err instanceof ScoreSubmissionApiError) {
    return err.permanent;
  }
  const message = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  if (!message) return false;
  return (
    isConflictSyncError(err) ||
    message.includes('permission-denied') ||
    message.includes('missing or insufficient permissions') ||
    message.includes('not configured in offline-first build') ||
    message.includes('invalid game mode') ||
    message.includes('valid idempotencykey') ||
    message.includes('invalid_entitlement') ||
    message.includes('authentication required') ||
    message.includes('version mismatch')
  );
}

function deriveNextAction(category: SyncFailureCategory, isConflict: boolean): string {
  if (isConflict || category === 'conflict') {
    return 'Run Reconcile All to verify server status before dismissing.';
  }
  switch (category) {
    case 'network_offline':
      return 'Reconnect to the internet; queued item will sync automatically.';
    case 'server_unreachable':
      return 'Verify API server availability and tap Retry once API is reachable.';
    case 'malformed_response':
      return 'Confirm backend API routing (/api/* proxy) and tap Retry.';
    case 'auth_required':
      return 'Sign in with your verified account, then tap Retry.';
    case 'version_mismatch':
      return 'Refresh or update the app to match the deployed API version, then tap Retry.';
    case 'environment_mismatch':
      return 'Check deployment environment configuration before retrying.';
    case 'validation_schema':
      return 'Run Reconcile All to adapt legacy fields or inspect field constraint details.';
    case 'rate_limited':
      return 'Wait briefly and tap Retry.';
    default:
      return 'Tap Retry to re-submit with the same idempotency key or run Reconcile All.';
  }
}

function hydrateLegacyPermanentFailure(raw: Partial<PermanentSyncFailure>): PermanentSyncFailure {
  const payload = raw.payload && typeof raw.payload === 'object' ? raw.payload : {};
  const id = typeof raw.id === 'string' && raw.id ? raw.id : generateIdempotencyKey('legacy');
  const idempotencyKey =
    typeof raw.idempotencyKey === 'string' && raw.idempotencyKey
      ? raw.idempotencyKey
      : typeof payload.idempotencyKey === 'string' && payload.idempotencyKey
      ? payload.idempotencyKey
      : id;
  const reason = typeof raw.reason === 'string' && raw.reason ? raw.reason : 'Sync failed';
  const isConflict = Boolean(raw.isConflict);
  const errorCategory: SyncFailureCategory =
    raw.errorCategory ||
    (isConflict
      ? 'conflict'
      : reason.toLowerCase().includes('string did not match')
      ? 'malformed_response'
      : 'validation_schema');
  return {
    id,
    idempotencyKey,
    type: raw.type || 'submit_score',
    state: raw.state === 'failed_permanent' ? 'failed_permanent' : 'needs_review',
    payload,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : raw.failedAt || Date.now(),
    reason,
    failedAt: typeof raw.failedAt === 'number' ? raw.failedAt : Date.now(),
    attempts: typeof raw.attempts === 'number' ? raw.attempts : 1,
    isConflict,
    errorCategory,
    errorCode: raw.errorCode || (errorCategory === 'malformed_response' ? 'NON_JSON_RESPONSE' : 'SYNC_REVIEW_REQUIRED'),
    errorField: raw.errorField,
    errorConstraint: raw.errorConstraint,
    correlationId: raw.correlationId,
    httpStatus: raw.httpStatus ?? null,
    endpointPath: raw.endpointPath || (raw.type === 'submit_score' ? '/api/sessions/verify' : undefined),
    clientBuildId: raw.clientBuildId || getClientBuildId(),
    serverBuildId: raw.serverBuildId ?? null,
    redactedPayload: raw.redactedPayload || redactSubmissionPayload(payload),
    validationIssues: Array.isArray(raw.validationIssues) ? raw.validationIssues : [],
    nextAction: raw.nextAction || deriveNextAction(errorCategory, isConflict),
    reconciliationDisposition: raw.reconciliationDisposition,
  };
}

function loadPermanentFailuresSync(): PermanentSyncFailure[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PERMANENT_FAILURES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .slice(0, MAX_PERMANENT_FAILURES)
      .map((entry) => hydrateLegacyPermanentFailure(entry as Partial<PermanentSyncFailure>));
  } catch {
    return [];
  }
}

function savePermanentFailures(failures: PermanentSyncFailure[]): void {
  const capped = failures.slice(0, MAX_PERMANENT_FAILURES);
  void idbSetKv(KV_PERMANENT_FAILURES_KEY, capped).catch(() => {});
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PERMANENT_FAILURES_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    // IndexedDB copy still holds the durable list
  }
}

export async function checkApiReachability(timeoutMs = 3000): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  const healthUrl = resolveApiUrl('/api/health');
  if (!healthUrl || typeof fetch !== 'function') {
    return typeof navigator !== 'undefined' ? navigator.onLine : true;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(healthUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') || '';
    if (ct && !ct.includes('application/json')) {
      return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function computeCounts(params: {
  syncedCount: number;
  pendingCount: number;
  retryingCount: number;
  needsReviewCount: number;
  dismissedCount: number;
}): QueueCounts {
  return {
    synced: params.syncedCount,
    queued: Math.max(0, params.pendingCount - params.retryingCount),
    retrying: params.retryingCount,
    needsReview: params.needsReviewCount,
    dismissed: params.dismissedCount,
  };
}

export class SyncQueueManager {
  private listeners = new Set<SyncListener>();
  private settlementListeners = new Set<SettlementListener>();
  private isProcessing = false;
  private isAutoRecovering = false;
  private autoRecoveredSignature: string | null = null;
  private retryTimer: number | null = null;
  private initialized = false;
  private probeInFlight: Promise<void> | null = null;
  private lastProbeSuccessAtMs = 0;
  private static readonly PROBE_CACHE_TTL_MS = 60_000;
  private status: SyncStatusSnapshot = (() => {
    const initialFailures = loadPermanentFailuresSync();
    const initialOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    return {
      online: initialOnline,
      apiReachable: initialOnline,
      autoSyncEnabled: true,
      uiState: initialOnline ? 'online' : 'offline',
      pendingCount: 0,
      retryingCount: 0,
      syncedCount: 0,
      dismissedCount: 0,
      counts: computeCounts({
        syncedCount: 0,
        pendingCount: 0,
        retryingCount: 0,
        needsReviewCount: initialFailures.length,
        dismissedCount: 0,
      }),
      syncing: false,
      lastSyncedAt: null,
      lastAttemptAt: null,
      lastError: null,
      lastBatchResult: null,
      permanentFailures: initialFailures,
      dismissedTombstones: [],
      lastReconciliationReport: null,
      clientBuildId: getClientBuildId(),
      serverBuildId: null,
      apiVersionMismatch: null,
      serverHealth: null,
      lastAutoRecoverySummary: null,
      storageQuota: null,
    };
  })();

  init(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    window.addEventListener('online', () => {
      this.lastProbeSuccessAtMs = 0;
      this.updateStatus({ online: true, lastError: null });
      void this.probeAndMaybeAutoFlush({ forceProbe: true });
    });

    window.addEventListener('offline', () => {
      this.lastProbeSuccessAtMs = 0;
      this.updateStatus({ online: false, apiReachable: false });
    });

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.status.online) {
          void this.probeAndMaybeAutoFlush();
        }
      });
    }

    if (auth) {
      try {
        onAuthStateChanged(auth, (user) => {
          if (user && this.status.online) {
            void this.probeAndMaybeAutoFlush();
          }
        });
      } catch {
        // Safe no-op in non-browser/test runtimes
      }
    }

    void Promise.all([
      idbGetKv<boolean>(KV_AUTO_SYNC_KEY),
      idbGetKv<PermanentSyncFailure[]>(KV_PERMANENT_FAILURES_KEY),
      idbGetDismissedTombstones(),
      idbGetKv<number>(KV_LAST_SYNCED_AT_KEY),
      idbGetKv<number>(KV_SYNCED_COUNT_KEY),
      this.refreshPendingCount(),
      checkStorageQuota(),
    ]).then(([savedAutoSync, idbFailures, tombstones, savedLastSyncedAt, savedSyncedCount, _count, quota]) => {
      const autoSyncEnabled = typeof savedAutoSync === 'boolean' ? savedAutoSync : true;
      // Merge durable IndexedDB + localStorage review items without dropping any record (DEV-088)
      const mergedMap = new Map<string, PermanentSyncFailure>();
      for (const item of this.status.permanentFailures) {
        mergedMap.set(item.id, item);
      }
      if (Array.isArray(idbFailures)) {
        for (const raw of idbFailures) {
          const hydrated = hydrateLegacyPermanentFailure(raw);
          if (!mergedMap.has(hydrated.id)) {
            mergedMap.set(hydrated.id, hydrated);
          }
        }
      }
      const mergedFailures = Array.from(mergedMap.values()).sort((a, b) => b.failedAt - a.failedAt);
      if (mergedFailures.length > 0) {
        savePermanentFailures(mergedFailures);
      }

      this.updateStatus({
        autoSyncEnabled,
        permanentFailures: mergedFailures,
        dismissedTombstones: tombstones,
        dismissedCount: tombstones.length,
        lastSyncedAt: typeof savedLastSyncedAt === 'number' ? savedLastSyncedAt : this.status.lastSyncedAt,
        syncedCount: typeof savedSyncedCount === 'number' ? savedSyncedCount : this.status.syncedCount,
        storageQuota: quota,
      });
      if (this.status.online) {
        void this.probeAndMaybeAutoFlush();
      }
    });
  }

  /**
   * Fetches live API & durable storage health diagnostics and triggers bounded auto-recovery
   * when signed in and valid queued scores are waiting in Needs Review.
   */
  async checkServerHealth(): Promise<ServerHealthDiagnostics> {
    const health = await fetchServerHealthDiagnostics();
    this.updateStatus({
      apiReachable: health.ok,
      serverHealth: health,
      serverBuildId: health.buildId ?? this.status.serverBuildId,
    });
    if (health.ok && !this.status.apiVersionMismatch && this.status.autoSyncEnabled) {
      await this.maybeAutoRecoverPermanentFailures();
    }
    return health;
  }

  /**
   * Automatically reconciles and re-enqueues valid queued scores once per healthy API
   * reconnect transition for a signed-in user. Preserves original idempotency keys and
   * scores, never alters score values, and never silently discards invalid items.
   */
  async maybeAutoRecoverPermanentFailures(options?: {
    force?: boolean;
    userIdOverride?: string | null;
    serverChecker?: (
      items: Array<{ idempotencyKey: string; sessionId?: string; mode?: QueuedScorePayload['mode'] }>
    ) => Promise<{ ok: boolean; results: ServerScoreReconciliationEntry[]; error?: string }>;
  }): Promise<{
    attempted: boolean;
    reconciledAccepted: number;
    retriedValid: number;
    remainingReview: number;
    summary: string | null;
  }> {
    const reviewItems = this.status.permanentFailures;
    const uid =
      options?.userIdOverride !== undefined
        ? options.userIdOverride
        : auth?.currentUser?.uid ?? null;

    if (
      this.isAutoRecovering ||
      !this.status.apiReachable ||
      this.status.apiVersionMismatch ||
      !uid ||
      reviewItems.length === 0
    ) {
      return {
        attempted: false,
        reconciledAccepted: 0,
        retriedValid: 0,
        remainingReview: reviewItems.length,
        summary: null,
      };
    }

    const signature = `${uid}:${reviewItems
      .map((item) => item.id)
      .sort()
      .join(',')}`;
    if (!options?.force && this.autoRecoveredSignature === signature) {
      return {
        attempted: false,
        reconciledAccepted: 0,
        retriedValid: 0,
        remainingReview: reviewItems.length,
        summary: null,
      };
    }

    this.isAutoRecovering = true;
    this.autoRecoveredSignature = signature;
    try {
      const report = await this.reconcileReviewItems({
        serverChecker: options?.serverChecker,
        autoEnqueueSafeToRetry: true,
      });
      if (report.safeToRetry > 0) {
        await this.flush({ manual: false });
      }
      const recovered = report.acceptedByServer + report.safeToRetry;
      const summary =
        recovered > 0
          ? `Auto-recovered ${recovered} queued item${recovered === 1 ? '' : 's'} (${report.acceptedByServer} confirmed on server, ${report.safeToRetry} retried with original keys).`
          : report.permanentlyInvalid > 0
            ? `Auto-check inspected ${report.totalInspected} item${report.totalInspected === 1 ? '' : 's'}: ${report.permanentlyInvalid} require manual review.`
            : null;
      if (summary) {
        this.updateStatus({ lastAutoRecoverySummary: summary });
      }
      return {
        attempted: true,
        reconciledAccepted: report.acceptedByServer,
        retriedValid: report.safeToRetry,
        remainingReview: this.status.permanentFailures.length,
        summary,
      };
    } finally {
      this.isAutoRecovering = false;
    }
  }

  private probeAndMaybeAutoFlush(options?: { forceProbe?: boolean }): Promise<void> {
    if (this.probeInFlight) {
      return this.probeInFlight;
    }

    const run = async () => {
      const nowMs = Date.now();
      const cacheFresh =
        !options?.forceProbe &&
        this.lastProbeSuccessAtMs > 0 &&
        nowMs - this.lastProbeSuccessAtMs < SyncQueueManager.PROBE_CACHE_TTL_MS &&
        this.status.apiReachable &&
        !this.status.apiVersionMismatch;

      let reachable = this.status.apiReachable;
      let apiVersionMismatch = this.status.apiVersionMismatch;

      if (!cacheFresh) {
        const health = await fetchServerHealthDiagnostics();
        reachable = health.ok;
        let serverBuildId = health.buildId ?? this.status.serverBuildId;
        apiVersionMismatch = null;
        if (reachable) {
          const parity = await checkBackendDeploymentParity();
          serverBuildId = parity.serverBuildId ?? serverBuildId;
          if (parity.ok && !parity.compatible) {
            apiVersionMismatch = parity.mismatchReason || 'Frontend/backend API version mismatch.';
          } else {
            this.lastProbeSuccessAtMs = Date.now();
          }
        } else {
          this.lastProbeSuccessAtMs = 0;
        }
        this.updateStatus({
          apiReachable: reachable,
          serverHealth: health,
          serverBuildId,
          apiVersionMismatch,
        });
      }

      if (reachable && !apiVersionMismatch && this.status.autoSyncEnabled) {
        if (this.status.pendingCount > 0) {
          await this.flush({ manual: false });
        }
        if (this.status.permanentFailures.length > 0) {
          await this.maybeAutoRecoverPermanentFailures();
        }
      }
    };

    this.probeInFlight = run().finally(() => {
      this.probeInFlight = null;
    });
    return this.probeInFlight;
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeSettlementUpdates(listener: SettlementListener): () => void {
    this.settlementListeners.add(listener);
    return () => {
      this.settlementListeners.delete(listener);
    };
  }

  private notifySettlementUpdate(event: SettlementUpdateEvent): void {
    for (const listener of this.settlementListeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors from sync queue processing
      }
    }
  }

  getStatus(): SyncStatusSnapshot {
    return this.status;
  }

  hasPendingChanges(): boolean {
    return this.status.pendingCount > 0 || this.status.permanentFailures.length > 0;
  }

  async setAutoSyncEnabled(enabled: boolean): Promise<void> {
    await idbSetKv(KV_AUTO_SYNC_KEY, enabled);
    this.updateStatus({ autoSyncEnabled: enabled });
    if (enabled && this.status.online) {
      void this.probeAndMaybeAutoFlush();
    }
  }

  async syncNow(): Promise<SyncBatchSummary | null> {
    const deviceOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    const reachable = deviceOnline ? await checkApiReachability() : false;
    this.updateStatus({
      online: deviceOnline,
      apiReachable: reachable,
      lastAttemptAt: Date.now(),
    });
    if (!deviceOnline) {
      this.updateStatus({
        lastError: 'Device is offline. Pending changes remain safely queued on this device.',
      });
      return null;
    }
    if (!reachable) {
      this.updateStatus({
        lastError: 'Device is online, but the Blocato API server is currently unreachable. Pending items remain queued.',
      });
      return null;
    }
    return this.flush({ manual: true });
  }

  private updateStatus(partial: Partial<SyncStatusSnapshot>): void {
    const nextBase = { ...this.status, ...partial };
    const counts = computeCounts({
      syncedCount: nextBase.syncedCount,
      pendingCount: nextBase.pendingCount,
      retryingCount: nextBase.retryingCount,
      needsReviewCount: nextBase.permanentFailures.length,
      dismissedCount: nextBase.dismissedCount,
    });
    const uiState = deriveSyncUiState({
      online: nextBase.online,
      apiReachable: nextBase.apiReachable,
      syncing: nextBase.syncing,
      pendingCount: nextBase.pendingCount,
      lastError: nextBase.lastError,
      permanentFailures: nextBase.permanentFailures,
    });
    this.status = { ...nextBase, counts, uiState };
    for (const listener of this.listeners) {
      listener(this.status);
    }
  }

  private recordPermanentFailure(
    item: SyncOutboxItem,
    err: unknown,
    attempts: number,
    isConflict: boolean,
    exhaustedRetries: boolean
  ): PermanentSyncFailure {
    const message = err instanceof Error ? err.message : String(err || 'Sync failed');
    const apiErr = err instanceof ScoreSubmissionApiError ? err : null;
    const errorCategory: SyncFailureCategory =
      apiErr?.evidence.errorCategory ||
      (isConflict
        ? 'conflict'
        : exhaustedRetries
        ? 'server_unreachable'
        : 'validation_schema');
    const primaryIssue = apiErr?.evidence.validationIssues[0];

    const idempotencyKey =
      typeof item.payload?.idempotencyKey === 'string' && item.payload.idempotencyKey
        ? item.payload.idempotencyKey
        : item.id;

    const entry: PermanentSyncFailure = {
      id: item.id,
      idempotencyKey,
      type: item.type,
      state: exhaustedRetries ? 'needs_review' : 'failed_permanent',
      payload: item.payload,
      createdAt: item.createdAt,
      reason: message,
      failedAt: Date.now(),
      attempts,
      isConflict,
      errorCategory,
      errorCode: apiErr?.evidence.errorCode || item.lastErrorCode || 'SYNC_FAILED',
      errorField: primaryIssue?.field,
      errorConstraint: primaryIssue?.constraint,
      correlationId: apiErr?.evidence.correlationId || item.lastCorrelationId || createCorrelationId('err'),
      httpStatus: apiErr?.evidence.httpStatus ?? null,
      endpointPath:
        apiErr?.evidence.endpointPath ||
        (item.type === 'submit_score' ? '/api/sessions/verify' : undefined),
      clientBuildId: apiErr?.evidence.clientBuildId || getClientBuildId(),
      serverBuildId: apiErr?.evidence.serverBuildId ?? this.status.serverBuildId,
      redactedPayload: apiErr?.evidence.redactedPayload || redactSubmissionPayload(item.payload),
      validationIssues: apiErr?.evidence.validationIssues || [],
      nextAction: deriveNextAction(errorCategory, isConflict),
    };

    const next = [
      entry,
      ...this.status.permanentFailures.filter((f) => f.id !== item.id),
    ].slice(0, MAX_PERMANENT_FAILURES);
    savePermanentFailures(next);
    this.updateStatus({ permanentFailures: next, lastError: message });
    return entry;
  }

  /**
   * DEV-086: Safe dismissal requires explicit user confirmation (`confirmedByUser: true`)
   * and ALWAYS preserves a durable exportable tombstone BEFORE removing the item from Needs Review.
   * Never invoked automatically to clear failures.
   */
  async dismissPermanentFailure(
    id: string,
    options?: { confirmedByUser?: boolean; note?: string }
  ): Promise<{ dismissed: boolean; tombstone?: DismissedSyncTombstoneRecord }> {
    if (!options?.confirmedByUser) {
      return { dismissed: false };
    }
    const target = this.status.permanentFailures.find((f) => f.id === id);
    if (!target) {
      return { dismissed: false };
    }

    const tombstone: DismissedSyncTombstoneRecord = {
      id: target.id,
      idempotencyKey: target.idempotencyKey,
      type: target.type,
      dismissedAt: Date.now(),
      dismissedBy: 'user',
      warningAcknowledged: true,
      originalCreatedAt: target.createdAt,
      attempts: target.attempts,
      lastReason: target.reason,
      errorCode: target.errorCode,
      correlationId: target.correlationId,
      redactedPayload: target.redactedPayload || redactSubmissionPayload(target.payload),
      recoverablePayload: target.payload,
    };

    const updatedTombstones = await idbAppendDismissedTombstone(tombstone);
    const next = this.status.permanentFailures.filter((f) => f.id !== id);
    savePermanentFailures(next);
    this.updateStatus({
      permanentFailures: next,
      dismissedTombstones: updatedTombstones,
      dismissedCount: updatedTombstones.length,
      lastError: next.length === 0 ? null : this.status.lastError,
    });
    return { dismissed: true, tombstone };
  }

  /**
   * DEV-085 / AT-SYNC-006: Safe manual retry resends the original immutable submission using
   * the EXACT same `idempotencyKey`. Never generates a new session or alters score values.
   */
  async retryPermanentFailure(id: string): Promise<boolean> {
    const target = this.status.permanentFailures.find((f) => f.id === id);
    if (!target) return false;

    const preservedIdempotencyKey = target.idempotencyKey || target.id;
    let payloadToEnqueue = target.payload;
    if (target.type === 'submit_score') {
      const { adapted, validation } = adaptLegacyScoreSubmissionPayload(
        target.payload,
        preservedIdempotencyKey
      );
      if (validation.valid) {
        payloadToEnqueue = adapted;
      }
    }

    const nextFailures = this.status.permanentFailures.filter((f) => f.id !== id);
    savePermanentFailures(nextFailures);
    this.updateStatus({ permanentFailures: nextFailures });

    await this.enqueue(target.type, payloadToEnqueue, preservedIdempotencyKey, {
      sessionId:
        typeof payloadToEnqueue?.localScoreId === 'string'
          ? payloadToEnqueue.localScoreId
          : undefined,
      originalCreatedAt: target.createdAt,
    });
    return true;
  }

  /**
   * One-tap batch recovery for Needs Review items (DEV-085 / DEV-087):
   * - Safely adapts legacy `submit_score` payloads via `adaptLegacyScoreSubmissionPayload` without
   *   changing scores or generating new sessions.
   * - Re-enqueues every valid/retryable review item preserving its EXACT original `idempotencyKey`.
   * - Leaves permanently invalid items visible in Needs Review with their exact diagnostic reason
   *   (never silently drops or auto-dismisses any item).
   * - Triggers a single clean sync flush (`syncNow()`) unless `autoFlush: false` is passed.
   */
  async retryAllValidPermanentFailures(options?: {
    autoFlush?: boolean;
  }): Promise<{
    retriedCount: number;
    skippedInvalidCount: number;
    message: string;
  }> {
    const current = [...this.status.permanentFailures];
    if (current.length === 0) {
      return {
        retriedCount: 0,
        skippedInvalidCount: 0,
        message: 'No review items waiting to retry.',
      };
    }

    const toRetry: Array<{
      item: PermanentSyncFailure;
      payload: Record<string, unknown>;
      idempotencyKey: string;
    }> = [];
    const remaining: PermanentSyncFailure[] = [];

    for (const item of current) {
      const preservedKey = item.idempotencyKey || item.id;
      if (item.type === 'submit_score') {
        const { adapted, validation } = adaptLegacyScoreSubmissionPayload(
          item.payload,
          preservedKey
        );
        if (validation.valid) {
          toRetry.push({
            item,
            payload: adapted,
            idempotencyKey: preservedKey,
          });
        } else {
          const primary = validation.issues[0];
          remaining.push({
            ...item,
            state: 'failed_permanent',
            errorCategory: 'validation_schema',
            errorCode: primary?.code || item.errorCode || 'PERMANENTLY_INVALID',
            errorField: primary?.field ?? item.errorField,
            errorConstraint: primary?.constraint ?? item.errorConstraint,
            validationIssues: validation.issues,
            reconciliationDisposition: 'permanently_invalid',
            nextAction:
              'Export diagnostics for support or confirm deliberate dismissal (preserves tombstone).',
          });
        }
      } else {
        toRetry.push({
          item,
          payload: item.payload,
          idempotencyKey: preservedKey,
        });
      }
    }

    if (toRetry.length === 0) {
      savePermanentFailures(remaining);
      this.updateStatus({ permanentFailures: remaining });
      return {
        retriedCount: 0,
        skippedInvalidCount: remaining.length,
        message: `All ${remaining.length} item${remaining.length === 1 ? '' : 's'} have invalid fields and remain in Needs Review.`,
      };
    }

    savePermanentFailures(remaining);
    this.updateStatus({ permanentFailures: remaining });

    for (const entry of toRetry) {
      await this.enqueue(entry.item.type, entry.payload, entry.idempotencyKey, {
        sessionId:
          typeof entry.payload?.localScoreId === 'string'
            ? entry.payload.localScoreId
            : undefined,
        originalCreatedAt: entry.item.createdAt,
        skipAutoFlush: true,
      });
    }

    if (options?.autoFlush !== false) {
      await this.syncNow();
    }

    const message =
      remaining.length > 0
        ? `Retried ${toRetry.length} valid item${toRetry.length === 1 ? '' : 's'} with original keys; ${remaining.length} permanently invalid item${remaining.length === 1 ? '' : 's'} stayed in Needs Review.`
        : `Retried all ${toRetry.length} valid item${toRetry.length === 1 ? '' : 's'} using original idempotency keys.`;

    return {
      retriedCount: toRetry.length,
      skippedInvalidCount: remaining.length,
      message,
    };
  }

  /**
   * DEV-087 / AT-SYNC-007 / AT-SYNC-008: Controlled reconciliation procedure for existing
   * review items (including the observed 19-item backlog).
   * - Inspects every record individually against authoritative server records.
   * - Classifies each item as: `accepted_by_server`, `safe_to_retry`, `permanently_invalid`,
   *   `duplicate`, or `unresolved`.
   * - Only transitions items to synced if server explicitly confirms acceptance.
   * - Never silently deletes or alters scores.
   */
  async reconcileReviewItems(options?: {
    serverChecker?: (
      items: Array<{ idempotencyKey: string; sessionId?: string; mode?: QueuedScorePayload['mode'] }>
    ) => Promise<{ ok: boolean; results: ServerScoreReconciliationEntry[]; error?: string }>;
    autoEnqueueSafeToRetry?: boolean;
  }): Promise<QueueReconciliationReport> {
    const reviewItems = [...this.status.permanentFailures];
    const outcomes: QueueReconciliationItemOutcome[] = [];
    const seenKeys = new Set<string>();

    const scoreItems = reviewItems.filter((item) => item.type === 'submit_score');
    const serverCheckInput = scoreItems.map((item) => ({
      idempotencyKey: item.idempotencyKey,
      sessionId: typeof item.payload?.sessionId === 'string' ? item.payload.sessionId : undefined,
      mode: item.payload?.mode as QueuedScorePayload['mode'] | undefined,
    }));

    const checker = options?.serverChecker ?? checkServerScoreReconciliation;
    const serverResponse =
      serverCheckInput.length > 0
        ? await checker(serverCheckInput)
        : { ok: true, results: [] as ServerScoreReconciliationEntry[] };
    const serverMap = new Map<string, ServerScoreReconciliationEntry>();
    if (serverResponse.ok) {
      for (const entry of serverResponse.results) {
        if (entry.idempotencyKey) {
          serverMap.set(entry.idempotencyKey, entry);
        }
      }
    }

    const remainingFailures: PermanentSyncFailure[] = [];
    let acceptedByServer = 0;
    let safeToRetry = 0;
    let permanentlyInvalid = 0;
    let duplicates = 0;
    let unresolved = 0;
    let newlyConfirmedCount = 0;

    for (const item of reviewItems) {
      const serverMatch = serverMap.get(item.idempotencyKey);

      // 1. Confirmed already accepted on backend (e.g. response lost after commit — AT-SYNC-007)
      if (serverMatch && serverMatch.serverStatus === 'accepted_by_server') {
        acceptedByServer += 1;
        newlyConfirmedCount += 1;
        if (typeof item.payload?.localScoreId === 'string') {
          updateLocalScoreVerificationStatus(item.payload.localScoreId, 'verified', []);
          await idbUpdateSessionStatus(item.payload.localScoreId, 'synced', {
            serverSessionId: serverMatch.sessionId || undefined,
          });
        }
        outcomes.push({
          id: item.id,
          idempotencyKey: item.idempotencyKey,
          type: item.type,
          disposition: 'accepted_by_server',
          reason: `Confirmed accepted on server (ref: ${serverMatch.scoreReference || serverMatch.sessionId}).`,
          scoreReference: serverMatch.scoreReference || serverMatch.sessionId || undefined,
        });
        continue;
      }

      // 2. Duplicate idempotency key already present in this review batch
      if (seenKeys.has(item.idempotencyKey)) {
        duplicates += 1;
        outcomes.push({
          id: item.id,
          idempotencyKey: item.idempotencyKey,
          type: item.type,
          disposition: 'duplicate',
          reason: 'Duplicate queue entry sharing an identical idempotencyKey already represented in reconciliation.',
        });
        continue;
      }
      seenKeys.add(item.idempotencyKey);

      // 3. Score submission contract inspection & safe legacy adaptation (AT-SYNC-003)
      if (item.type === 'submit_score') {
        if (!serverResponse.ok) {
          unresolved += 1;
          remainingFailures.push({
            ...item,
            reconciliationDisposition: 'unresolved',
            nextAction: 'Server could not be reached for reconciliation check. Retry once API is reachable.',
          });
          outcomes.push({
            id: item.id,
            idempotencyKey: item.idempotencyKey,
            type: item.type,
            disposition: 'unresolved',
            reason: serverResponse.error || 'Server reconciliation check unavailable.',
          });
          continue;
        }

        const { adapted, migratedFields, validation } = adaptLegacyScoreSubmissionPayload(
          item.payload,
          item.idempotencyKey
        );

        if (validation.valid) {
          safeToRetry += 1;
          outcomes.push({
            id: item.id,
            idempotencyKey: item.idempotencyKey,
            type: item.type,
            disposition: 'safe_to_retry',
            reason:
              migratedFields.length > 0
                ? `Valid legacy payload safely adapted (${migratedFields.join(', ')}) preserving score and idempotencyKey.`
                : 'Valid canonical payload not yet on server; safe to retry with original idempotencyKey.',
            migratedFields,
          });
          if (options?.autoEnqueueSafeToRetry) {
            await this.enqueue(item.type, adapted, item.idempotencyKey, {
              sessionId:
                typeof adapted.localScoreId === 'string' ? adapted.localScoreId : undefined,
              originalCreatedAt: item.createdAt,
              skipAutoFlush: true,
            });
          } else {
            remainingFailures.push({
              ...item,
              payload: adapted,
              reconciliationDisposition: 'safe_to_retry',
              nextAction: 'Safe to retry with preserved idempotencyKey.',
            });
          }
        } else {
          permanentlyInvalid += 1;
          const primary = validation.issues[0];
          const reason = primary
            ? `Permanently invalid field "${primary.field}": ${primary.message} (${primary.constraint}).`
            : 'Payload fails canonical score contract.';
          remainingFailures.push({
            ...item,
            state: 'failed_permanent',
            errorCategory: 'validation_schema',
            errorCode: primary?.code || 'PERMANENTLY_INVALID',
            errorField: primary?.field,
            errorConstraint: primary?.constraint,
            validationIssues: validation.issues,
            reconciliationDisposition: 'permanently_invalid',
            reason,
            nextAction: 'Export diagnostics for support or confirm deliberate dismissal (preserves tombstone).',
          });
          outcomes.push({
            id: item.id,
            idempotencyKey: item.idempotencyKey,
            type: item.type,
            disposition: 'permanently_invalid',
            reason,
          });
        }
        continue;
      }

      // 4. Non-score review items remain visible as unresolved for explicit user action
      unresolved += 1;
      remainingFailures.push({
        ...item,
        reconciliationDisposition: 'unresolved',
      });
      outcomes.push({
        id: item.id,
        idempotencyKey: item.idempotencyKey,
        type: item.type,
        disposition: 'unresolved',
        reason: 'Non-score item retained in Needs Review for explicit retry or confirmed dismissal.',
      });
    }

    savePermanentFailures(remainingFailures);
    const nextSyncedCount = this.status.syncedCount + newlyConfirmedCount;
    let nextLastSyncedAt = this.status.lastSyncedAt;
    if (newlyConfirmedCount > 0) {
      nextLastSyncedAt = Date.now();
      await idbSetKv(KV_LAST_SYNCED_AT_KEY, nextLastSyncedAt);
      await idbSetKv(KV_SYNCED_COUNT_KEY, nextSyncedCount);
    }

    const report: QueueReconciliationReport = {
      reconciledAtIso: new Date().toISOString(),
      totalInspected: reviewItems.length,
      acceptedByServer,
      safeToRetry,
      permanentlyInvalid,
      duplicates,
      unresolved,
      outcomes,
    };

    this.updateStatus({
      permanentFailures: remainingFailures,
      syncedCount: nextSyncedCount,
      lastSyncedAt: nextLastSyncedAt,
      lastReconciliationReport: report,
    });

    return report;
  }

  /**
   * Export privacy-safe, non-secret queue diagnostics including review items,
   * dismissed tombstones, and reconciliation report (DEV-077, DEV-086, EV-003).
   */
  exportQueueDiagnosticsJson(): string {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        clientBuildId: this.status.clientBuildId,
        clientApiVersion: CLIENT_API_VERSION,
        serverBuildId: this.status.serverBuildId,
        online: this.status.online,
        apiReachable: this.status.apiReachable,
        lastSyncedAt: this.status.lastSyncedAt,
        lastAttemptAt: this.status.lastAttemptAt,
        counts: this.status.counts,
        reviewItems: this.status.permanentFailures.map((f) => ({
          id: f.id,
          idempotencyKey: f.idempotencyKey,
          type: f.type,
          state: f.state,
          createdAt: f.createdAt,
          failedAt: f.failedAt,
          attempts: f.attempts,
          errorCategory: f.errorCategory,
          errorCode: f.errorCode,
          errorField: f.errorField,
          errorConstraint: f.errorConstraint,
          correlationId: f.correlationId,
          httpStatus: f.httpStatus,
          endpointPath: f.endpointPath,
          reason: f.reason,
          reconciliationDisposition: f.reconciliationDisposition,
          redactedPayload: f.redactedPayload || redactSubmissionPayload(f.payload),
        })),
        dismissedTombstones: this.status.dismissedTombstones.map((t) => ({
          id: t.id,
          idempotencyKey: t.idempotencyKey,
          type: t.type,
          dismissedAt: t.dismissedAt,
          dismissedBy: t.dismissedBy,
          warningAcknowledged: t.warningAcknowledged,
          attempts: t.attempts,
          errorCode: t.errorCode,
          correlationId: t.correlationId,
          lastReason: t.lastReason,
          redactedPayload: t.redactedPayload,
        })),
        lastReconciliationReport: this.status.lastReconciliationReport,
      },
      null,
      2
    );
  }

  /**
   * Test/recovery helper to seed review items (e.g., reproducing an existing 19-item backlog).
   */
  seedReviewItemsForRecovery(items: PermanentSyncFailure[]): void {
    const hydrated = items.map((item) => hydrateLegacyPermanentFailure(item));
    savePermanentFailures(hydrated);
    this.updateStatus({ permanentFailures: hydrated });
  }

  async refreshPendingCount(): Promise<number> {
    const items = await idbGetAllSyncItems();
    const retryingCount = items.filter(
      (i) => normalizeOutboxStatus(i.status) === 'retry_wait'
    ).length;
    this.updateStatus({ pendingCount: items.length, retryingCount });
    return items.length;
  }

  async enqueue(
    type: SyncJobType,
    payload: Record<string, unknown>,
    idempotencyKey?: string,
    options?: { sessionId?: string; originalCreatedAt?: number; skipAutoFlush?: boolean }
  ): Promise<string> {
    const id = idempotencyKey || generateIdempotencyKey(type);
    const item: SyncOutboxItem = {
      id,
      type,
      payload,
      createdAt: options?.originalCreatedAt ?? Date.now(),
      attempts: 0,
      nextRetryAt: Date.now(),
      status: 'queued',
      sessionId: options?.sessionId,
    };
    await idbEnqueueSyncItem(item);
    await this.refreshPendingCount();

    if (!options?.skipAutoFlush && this.status.online && this.status.autoSyncEnabled) {
      void this.flush({ manual: false });
    }
    return id;
  }

  async enqueueProfileSync(profile: UserProfile): Promise<string> {
    return this.enqueue('sync_profile', { profile });
  }

  async enqueueSettingsSync(settings: GameSettings, version: number): Promise<string> {
    return this.enqueue('sync_settings', { settings, version });
  }

  async enqueueCricketPreferencesSync(preferences: CricketPreferences): Promise<string> {
    return this.enqueue('sync_cricket_preferences', { preferences });
  }

  async enqueueScoreSubmission(scorePayload: QueuedScorePayload): Promise<string> {
    const uid = auth.currentUser?.uid;
    if (uid && auth.currentUser?.emailVerified && scorePayload.mode !== 'zen') {
      await idbSavePendingSettlement(uid, {
        idempotencyKey: scorePayload.idempotencyKey,
        sessionId: scorePayload.sessionId,
        localScoreId: scorePayload.localScoreId,
        mode: scorePayload.mode,
        status: 'pending',
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      });
    }
    return this.enqueue(
      'submit_score',
      scorePayload as unknown as Record<string, unknown>,
      scorePayload.idempotencyKey,
      { sessionId: scorePayload.localScoreId }
    );
  }

  async enqueueRewardSettlementReconcile(params: {
    sessionId?: string;
    idempotencyKey: string;
    localScoreId?: string;
    mode: QueuedScorePayload['mode'];
  }): Promise<string> {
    const uid = auth.currentUser?.uid;
    if (uid && auth.currentUser?.emailVerified) {
      await idbSavePendingSettlement(uid, {
        idempotencyKey: params.idempotencyKey,
        sessionId: params.sessionId,
        localScoreId: params.localScoreId,
        mode: params.mode,
        status: 'pending',
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      });
    }
    return this.enqueue(
      'reconcile_reward_settlement',
      {
        sessionId: params.sessionId,
        idempotencyKey: params.idempotencyKey,
        localScoreId: params.localScoreId,
        mode: params.mode,
      },
      `reconcile_${params.idempotencyKey}`,
      { sessionId: params.localScoreId }
    );
  }

  async enqueueOfflineLuckyDrawRedemption(
    entitlement: SignedLuckyDrawEntitlement
  ): Promise<string> {
    return this.enqueue(
      'redeem_offline_lucky_draw',
      { entitlement },
      `ld_redeem_${entitlement.entitlementId}`
    );
  }

  async flush(options?: { manual?: boolean }): Promise<SyncBatchSummary | null> {
    if (this.isProcessing) return null;
    if (!options?.manual && !this.status.autoSyncEnabled) {
      await this.refreshPendingCount();
      return null;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.updateStatus({ online: false, apiReachable: false });
      return null;
    }

    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified) {
      await this.refreshPendingCount();
      return null;
    }

    this.isProcessing = true;
    const attemptStartedAt = Date.now();
    this.updateStatus({ syncing: true, lastAttemptAt: attemptStartedAt });

    let synced = 0;
    let failed = 0;
    let conflicted = 0;

    try {
      const rawItems = await idbGetAllSyncItems();
      const items = sortOutboxByDependencyOrder(rawItems);
      const now = Date.now();
      let earliestNextRetry: number | null = null;

      for (const item of items) {
        if (!options?.manual && item.nextRetryAt > now) {
          earliestNextRetry =
            earliestNextRetry === null
              ? item.nextRetryAt
              : Math.min(earliestNextRetry, item.nextRetryAt);
          continue;
        }

        // Transition explicitly to `in_progress` (DEV-083)
        await idbEnqueueSyncItem({ ...item, status: 'in_progress' });

        try {
          await this.processItem(item);
          // DEV-081 / DEV-089: Only remove & advance `lastSyncedAt` AFTER durable server ack
          await idbRemoveSyncItem(item.id);
          synced += 1;
          const confirmedAt = Date.now();
          const nextSyncedTotal = this.status.syncedCount + 1;
          await idbSetKv(KV_LAST_SYNCED_AT_KEY, confirmedAt);
          await idbSetKv(KV_SYNCED_COUNT_KEY, nextSyncedTotal);
          this.updateStatus({
            lastSyncedAt: confirmedAt,
            syncedCount: nextSyncedTotal,
            lastError: null,
            apiReachable: true,
          });
        } catch (err) {
          const nextAttempts = item.attempts + 1;
          const message = err instanceof Error ? err.message : 'Sync failed';
          const apiErr = err instanceof ScoreSubmissionApiError ? err : null;
          const isConflict = isConflictSyncError(err);
          const permanentError = isPermanentSyncError(err);
          const exhaustedRetries = !permanentError && nextAttempts >= MAX_ATTEMPTS;

          if (
            apiErr?.evidence.errorCategory === 'server_unreachable' ||
            apiErr?.evidence.errorCategory === 'network_offline'
          ) {
            this.updateStatus({ apiReachable: false });
          }

          if (permanentError || exhaustedRetries) {
            // DEV-084 / DEV-088: Never drop records; move to visible `needs_review`/`failed_permanent`
            await idbRemoveSyncItem(item.id);
            if (isConflict) {
              conflicted += 1;
            } else {
              failed += 1;
            }
            if (item.sessionId) {
              await idbUpdateSessionStatus(
                item.sessionId,
                isConflict ? 'conflict' : 'rejected',
                { rejectionReason: message }
              );
            }
            this.recordPermanentFailure(item, err, nextAttempts, isConflict, exhaustedRetries);
          } else {
            failed += 1;
            const delay = calculateBackoffDelayMs(nextAttempts);
            const updated: SyncOutboxItem = {
              ...item,
              attempts: nextAttempts,
              nextRetryAt: Date.now() + delay,
              status: 'retry_wait',
              lastError: message,
              lastErrorCode: apiErr?.evidence.errorCode,
              lastCorrelationId: apiErr?.evidence.correlationId,
            };
            await idbEnqueueSyncItem(updated);
            earliestNextRetry =
              earliestNextRetry === null
                ? updated.nextRetryAt
                : Math.min(earliestNextRetry, updated.nextRetryAt);
            this.updateStatus({ lastError: message });
          }
        }
      }

      if (earliestNextRetry !== null && typeof window !== 'undefined' && this.status.autoSyncEnabled) {
        if (this.retryTimer) window.clearTimeout(this.retryTimer);
        const waitMs = Math.max(1000, earliestNextRetry - Date.now());
        this.retryTimer = window.setTimeout(() => {
          void this.flush({ manual: false });
        }, waitMs);
      }

      const remaining = await this.refreshPendingCount();
      const summary: SyncBatchSummary = {
        synced,
        pending: remaining,
        retrying: this.status.retryingCount,
        failed,
        conflicted,
        atMs: Date.now(),
      };
      const quota = await checkStorageQuota();
      this.updateStatus({ lastBatchResult: summary, storageQuota: quota });
      return summary;
    } finally {
      this.isProcessing = false;
      const remaining = await this.refreshPendingCount();
      this.updateStatus({ syncing: false, pendingCount: remaining });
    }
  }

  private async processItem(item: SyncOutboxItem): Promise<void> {
    switch (item.type) {
      case 'sync_config_bootstrap': {
        await refreshSignedOfflineBootstrap();
        break;
      }
      case 'sync_profile': {
        const profile = item.payload.profile as UserProfile;
        await syncProfileToCloud(profile);
        break;
      }
      case 'sync_settings': {
        const settings = item.payload.settings as GameSettings;
        const version = Number(item.payload.version || 1);
        await syncSettingsToCloud(settings, version);
        break;
      }
      case 'sync_cricket_preferences': {
        const preferences = item.payload.preferences as CricketPreferences;
        await syncCricketPreferencesToCloud(preferences);
        break;
      }
      case 'redeem_offline_lucky_draw': {
        const entitlement = item.payload.entitlement as SignedLuckyDrawEntitlement;
        const endpoint = resolveApiUrl('/api/liveops/lucky-draw/redeem-offline');
        const fbUser = auth.currentUser;
        if (!endpoint || !fbUser) {
          throw new Error('Offline Lucky Draw redemption requires server connection and sign-in.');
        }
        const token = await fbUser.getIdToken();
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Correlation-Id': createCorrelationId('ldr'),
            'X-Blocato-Client-Build': getClientBuildId(),
            'X-Blocato-Client-Api-Version': CLIENT_API_VERSION,
          },
          body: JSON.stringify({ entitlement, idempotencyKey: item.id }),
        });
        const rawText = await res.text();
        let data: { ok?: boolean; error?: string; reason?: string } | null = null;
        try {
          data = JSON.parse(rawText) as { ok?: boolean; error?: string; reason?: string };
        } catch {
          throw new Error(`Offline Lucky Draw endpoint returned non-JSON HTTP ${res.status}.`);
        }
        if (!res.ok || !data?.ok) {
          const reason = data?.reason || data?.error || 'Lucky Draw entitlement conflict.';
          await savePendingOfflineLuckyDrawIntent(fbUser.uid, {
            entitlement,
            queuedAtMs: item.createdAt,
            status: 'rejected',
            rejectionReason: reason,
          });
          throw new Error(reason);
        }
        await savePendingOfflineLuckyDrawIntent(fbUser.uid, {
          entitlement,
          queuedAtMs: item.createdAt,
          status: 'redeemed',
        });
        break;
      }
      case 'submit_score': {
        const payload = item.payload as unknown as QueuedScorePayload;
        const result = await verifyAndPersistCompetitiveScore(payload);
        // DEV-081: Require durable backend acceptance + stable sessionId before transitioning to synced
        if (!result.accepted || !result.sessionId) {
          throw new Error(
            result.reasonCodes?.length
              ? `Score submission rejected by server: ${result.reasonCodes.join(', ')}`
              : 'Score submission was not accepted by the server.'
          );
        }

        if (result.serverBuildId) {
          this.updateStatus({ serverBuildId: result.serverBuildId });
        }

        const nextStatus = result.validationStatus === 'verified' ? 'verified' : 'flagged';
        updateLocalScoreVerificationStatus(
          payload.localScoreId,
          nextStatus,
          result.reasonCodes
        );
        await idbUpdateSessionStatus(
          payload.localScoreId,
          nextStatus === 'verified' ? 'synced' : 'rejected',
          {
            serverSessionId: result.sessionId,
            rejectionReason: nextStatus === 'verified' ? undefined : result.reasonCodes.join(', '),
          }
        );
        await idbPutScore({
          id: payload.localScoreId,
          playerName: payload.playerName,
          avatar: payload.avatar,
          mode: payload.mode,
          score: result.verifiedScore,
          lines: result.lines,
          level: result.level,
          timeMs: payload.elapsedMs,
          date: payload.date,
          isLocalPlayer: true,
          validationStatus: nextStatus,
          reasonCodes: result.reasonCodes,
          sessionId: result.sessionId,
          revived: Boolean(result.revived),
          reviveCount: result.reviveCount ?? 0,
          reviveTransactionId: result.reviveTransactionId,
        });

        const uid = auth.currentUser?.uid;
        if (result.rewardSettlement) {
          if (result.rewardSettlement.status === 'pending') {
            await this.enqueueRewardSettlementReconcile({
              sessionId: result.sessionId || payload.sessionId,
              idempotencyKey: payload.idempotencyKey,
              localScoreId: payload.localScoreId,
              mode: payload.mode,
            });
          } else if (uid) {
            await idbRemovePendingSettlement(uid, payload.idempotencyKey);
          }
          this.notifySettlementUpdate({ settlement: result.rewardSettlement });
        } else if (uid && nextStatus !== 'verified') {
          await idbRemovePendingSettlement(uid, payload.idempotencyKey);
        }
        break;
      }
      case 'reconcile_reward_settlement': {
        const sessionId =
          typeof item.payload.sessionId === 'string' ? item.payload.sessionId : undefined;
        const originalIdempotencyKey =
          typeof item.payload.idempotencyKey === 'string'
            ? item.payload.idempotencyKey
            : item.id.replace(/^reconcile_/, '');
        const response = await reconcileRewardSettlementApi({
          sessionId,
          idempotencyKey: originalIdempotencyKey,
        });
        if (!response.ok || !response.settlement) {
          throw new Error(response.error || 'Pending reward settlement not yet confirmed.');
        }
        if (response.settlement.status === 'pending') {
          throw new Error('Reward settlement is still pending backend wallet commit.');
        }
        const uid = auth.currentUser?.uid;
        if (uid) {
          await idbRemovePendingSettlement(uid, originalIdempotencyKey);
        }
        this.notifySettlementUpdate({
          settlement: response.settlement,
          wallet: response.wallet,
        });
        break;
      }
      default:
        break;
    }
  }
}

export const syncQueue = new SyncQueueManager();
