/**
 * Blocato® Arcade - Structured Observability, Usage & Governance Telemetry Module
 * (v2.0 TR-013 + v2.1 Section 19 + v2.4 Section 25.8 + GOV-003 + v2.5 Section 41 / DEV-076)
 *
 * Captures privacy-safe, allowlisted operational, reward settlement, and engagement events
 * without logging access tokens, raw replay payloads, passwords, or unnecessary personal data.
 */

import {
  FREE_ACCESS_BINDING_POLICY,
  ILLUSTRATIVE_COST_SCENARIOS,
} from '../config/governanceConfig.ts';
import {
  ACTIVE_COIN_ECONOMY_CONFIG,
  evaluateProductionCoinIssuanceGate,
  simulateDailyCoinEconomy,
} from '../config/coinEconomyConfig.ts';

export type AllowedTelemetryEvent =
  | 'game_started'
  | 'game_completed'
  | 'replay_verified'
  | 'replay_rejected'
  | 'revive_completed'
  | 'revive_failed'
  | 'milestone_credited'
  | 'reward_eligible'
  | 'reward_pending'
  | 'reward_credited'
  | 'reward_rejected'
  | 'reward_retry'
  | 'reward_reconciled'
  | 'wallet_ledger_mismatch'
  | 'store_corruption_detected'
  | 'achievement_claimed'
  | 'mission_claimed'
  | 'cosmetic_purchased'
  | 'pb_ghost_updated'
  | 'lucky_draw_spin'
  | 'lucky_draw_duplicate_blocked'
  | 'lucky_draw_offline_redeemed'
  | 'streak_day_qualified'
  | 'streak_day_claimed'
  | 'streak_cycle_completed'
  | 'streak_missed_reset'
  | 'treasure_trail_claimed'
  | 'tournament_entry_recorded'
  | 'tournament_payout_claimed'
  | 'seasonal_event_claimed'
  | 'collection_album_viewed'
  | 'player_level_up'
  | 'engagement_cap_triggered'
  | 'offline_config_fetched'
  | 'offline_sync_completed'
  | 'cricket_ticker_toggled'
  | 'cricket_series_selected'
  | 'cricket_match_selected'
  | 'cricket_score_flashed'
  | 'cricket_offline_fallback'
  | 'account_data_exported'
  | 'client_error'
  | 'api_error';

export const ALLOWED_TELEMETRY_EVENTS = new Set<AllowedTelemetryEvent>([
  'game_started',
  'game_completed',
  'replay_verified',
  'replay_rejected',
  'revive_completed',
  'revive_failed',
  'milestone_credited',
  'reward_eligible',
  'reward_pending',
  'reward_credited',
  'reward_rejected',
  'reward_retry',
  'reward_reconciled',
  'wallet_ledger_mismatch',
  'store_corruption_detected',
  'achievement_claimed',
  'mission_claimed',
  'cosmetic_purchased',
  'pb_ghost_updated',
  'lucky_draw_spin',
  'lucky_draw_duplicate_blocked',
  'lucky_draw_offline_redeemed',
  'streak_day_qualified',
  'streak_day_claimed',
  'streak_cycle_completed',
  'streak_missed_reset',
  'treasure_trail_claimed',
  'tournament_entry_recorded',
  'tournament_payout_claimed',
  'seasonal_event_claimed',
  'collection_album_viewed',
  'player_level_up',
  'engagement_cap_triggered',
  'offline_config_fetched',
  'offline_sync_completed',
  'cricket_ticker_toggled',
  'cricket_series_selected',
  'cricket_match_selected',
  'cricket_score_flashed',
  'cricket_offline_fallback',
  'account_data_exported',
  'client_error',
  'api_error',
]);

export type HealthAlertSeverity = 'warning' | 'critical';

export interface OperationalHealthAlert {
  code: string;
  severity: HealthAlertSeverity;
  message: string;
  firstSeenAt: string;
  lastSeenAt: string;
  occurrences: number;
}

export interface RewardEventMeta {
  rewardType?: string;
  policyVersion?: string;
  mode?: string;
  reasonCode?: string;
  coins?: number;
  duplicate?: boolean;
  istDayKey?: string;
}

interface RecordedTelemetryEntry {
  event: AllowedTelemetryEvent;
  timestampMs: number;
  mode?: string;
  code?: string;
}

const MAX_RECENT_EVENTS = 250;

class ObservabilityService {
  private readonly startedAtMs = Date.now();
  private readonly buildVersion = process.env.APP_BUILD_VERSION || '2.5.0-rc1';
  private readonly environment = process.env.VITE_APP_ENV || process.env.NODE_ENV || 'development';
  private apiRequestCount = 0;
  private readonly counters: Record<AllowedTelemetryEvent, number> = {
    game_started: 0,
    game_completed: 0,
    replay_verified: 0,
    replay_rejected: 0,
    revive_completed: 0,
    revive_failed: 0,
    milestone_credited: 0,
    reward_eligible: 0,
    reward_pending: 0,
    reward_credited: 0,
    reward_rejected: 0,
    reward_retry: 0,
    reward_reconciled: 0,
    wallet_ledger_mismatch: 0,
    store_corruption_detected: 0,
    achievement_claimed: 0,
    mission_claimed: 0,
    cosmetic_purchased: 0,
    pb_ghost_updated: 0,
    lucky_draw_spin: 0,
    lucky_draw_duplicate_blocked: 0,
    lucky_draw_offline_redeemed: 0,
    streak_day_qualified: 0,
    streak_day_claimed: 0,
    streak_cycle_completed: 0,
    streak_missed_reset: 0,
    treasure_trail_claimed: 0,
    tournament_entry_recorded: 0,
    tournament_payout_claimed: 0,
    seasonal_event_claimed: 0,
    collection_album_viewed: 0,
    player_level_up: 0,
    engagement_cap_triggered: 0,
    offline_config_fetched: 0,
    offline_sync_completed: 0,
    cricket_ticker_toggled: 0,
    cricket_series_selected: 0,
    cricket_match_selected: 0,
    cricket_score_flashed: 0,
    cricket_offline_fallback: 0,
    account_data_exported: 0,
    client_error: 0,
    api_error: 0,
  };
  /** Section 19: Lucky Draw reward band distribution monitoring vs configured odds */
  private readonly luckyDrawDistribution: Record<string, number> = {};
  /** Section 41: Privacy-minimized reward breakdown counters */
  private readonly rewardMetrics = {
    byRewardType: {} as Record<string, number>,
    byPolicyVersion: {} as Record<string, number>,
    byMode: {} as Record<string, number>,
    byReasonCode: {} as Record<string, number>,
    dailyCoinIssuanceByDay: {} as Record<string, number>,
    duplicateSuppressions: 0,
    storeWriteFailures: 0,
    capViolationsBlocked: 0,
  };
  private readonly alerts = new Map<string, OperationalHealthAlert>();
  private readonly recent: RecordedTelemetryEntry[] = [];

  recordApiRequest(): void {
    this.apiRequestCount += 1;
  }

  record(event: AllowedTelemetryEvent, meta?: { mode?: string; code?: string }): void {
    if (!ALLOWED_TELEMETRY_EVENTS.has(event)) return;
    this.counters[event] += 1;
    this.recent.push({
      event,
      timestampMs: Date.now(),
      mode: meta?.mode ? String(meta.mode).slice(0, 24) : undefined,
      code: meta?.code ? String(meta.code).slice(0, 48) : undefined,
    });
    if (this.recent.length > MAX_RECENT_EVENTS) {
      this.recent.shift();
    }
  }

  /**
   * Section 41: Record privacy-minimized reward settlement lifecycle events.
   * Never accepts or stores tokens, raw replay payloads, emails, or user PII.
   */
  recordRewardEvent(
    event:
      | 'reward_eligible'
      | 'reward_pending'
      | 'reward_credited'
      | 'reward_rejected'
      | 'reward_retry'
      | 'reward_reconciled'
      | 'wallet_ledger_mismatch',
    meta?: RewardEventMeta
  ): void {
    this.record(event, { mode: meta?.mode, code: meta?.reasonCode });
    if (meta?.rewardType) {
      const k = String(meta.rewardType).slice(0, 32);
      this.rewardMetrics.byRewardType[k] = (this.rewardMetrics.byRewardType[k] || 0) + 1;
    }
    if (meta?.policyVersion) {
      const k = String(meta.policyVersion).slice(0, 48);
      this.rewardMetrics.byPolicyVersion[k] = (this.rewardMetrics.byPolicyVersion[k] || 0) + 1;
    }
    if (meta?.mode) {
      const k = String(meta.mode).slice(0, 24);
      this.rewardMetrics.byMode[k] = (this.rewardMetrics.byMode[k] || 0) + 1;
    }
    if (meta?.reasonCode) {
      const k = String(meta.reasonCode).slice(0, 48);
      this.rewardMetrics.byReasonCode[k] = (this.rewardMetrics.byReasonCode[k] || 0) + 1;
      if (k.includes('CAP_REACHED')) {
        this.rewardMetrics.capViolationsBlocked += 1;
      }
    }
    if (meta?.duplicate) {
      this.rewardMetrics.duplicateSuppressions += 1;
    }
    if (event === 'reward_credited' && typeof meta?.coins === 'number' && meta.coins > 0) {
      const dayKey = meta.istDayKey || new Date().toISOString().slice(0, 10);
      this.rewardMetrics.dailyCoinIssuanceByDay[dayKey] =
        (this.rewardMetrics.dailyCoinIssuanceByDay[dayKey] || 0) + Math.floor(meta.coins);
    }
    if (event === 'wallet_ledger_mismatch') {
      this.recordHealthAlert(
        'WALLET_LEDGER_MISMATCH',
        'critical',
        'Wallet balance diverged from immutable transaction ledger sum.'
      );
    }
  }

  recordStoreWriteFailure(storeName: string, reasonCode = 'WRITE_FAILED'): void {
    this.rewardMetrics.storeWriteFailures += 1;
    this.record('api_error', { code: `${storeName}_${reasonCode}` });
    if (this.rewardMetrics.storeWriteFailures >= 3) {
      this.recordHealthAlert(
        'REPEATED_STORE_WRITE_FAILURES',
        'warning',
        `Repeated durable store write failures detected (${this.rewardMetrics.storeWriteFailures}).`
      );
    }
  }

  recordStoreCorruption(storeName: string): void {
    this.record('store_corruption_detected', { code: storeName });
    this.recordHealthAlert(
      `STORE_CORRUPTED_${String(storeName).toUpperCase().slice(0, 24)}`,
      'critical',
      `Persisted state corruption detected in ${storeName}; automatic empty reset blocked for safe recovery.`
    );
  }

  recordHealthAlert(code: string, severity: HealthAlertSeverity, message: string): void {
    const safeCode = String(code).slice(0, 64);
    const nowIso = new Date().toISOString();
    const existing = this.alerts.get(safeCode);
    if (existing) {
      existing.lastSeenAt = nowIso;
      existing.occurrences += 1;
      existing.severity = severity === 'critical' ? 'critical' : existing.severity;
      existing.message = String(message).slice(0, 200);
    } else {
      this.alerts.set(safeCode, {
        code: safeCode,
        severity,
        message: String(message).slice(0, 200),
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        occurrences: 1,
      });
    }
  }

  clearHealthAlert(code: string): void {
    this.alerts.delete(code);
  }

  getHealthAlerts(): OperationalHealthAlert[] {
    return Array.from(this.alerts.values());
  }

  recordLuckyDrawBand(bandId: string): void {
    const safeKey = String(bandId).slice(0, 32);
    this.luckyDrawDistribution[safeKey] = (this.luckyDrawDistribution[safeKey] || 0) + 1;
  }

  getHealthSnapshot() {
    const coinEconomyGate = evaluateProductionCoinIssuanceGate(ACTIVE_COIN_ECONOMY_CONFIG);
    const alerts = this.getHealthAlerts();
    const hasCriticalAlert = alerts.some((a) => a.severity === 'critical');
    return {
      ok: !hasCriticalAlert,
      status: hasCriticalAlert ? 'degraded' : 'healthy',
      version: this.buildVersion,
      environment: this.environment,
      uptimeSec: Math.floor((Date.now() - this.startedAtMs) / 1000),
      timestamp: new Date().toISOString(),
      coinEconomyGate,
      alerts,
    };
  }

  getAnalyticsSummary() {
    return {
      version: this.buildVersion,
      environment: this.environment,
      uptimeSec: Math.floor((Date.now() - this.startedAtMs) / 1000),
      counters: { ...this.counters },
      luckyDrawDistribution: { ...this.luckyDrawDistribution },
      rewardMetrics: {
        byRewardType: { ...this.rewardMetrics.byRewardType },
        byPolicyVersion: { ...this.rewardMetrics.byPolicyVersion },
        byMode: { ...this.rewardMetrics.byMode },
        byReasonCode: { ...this.rewardMetrics.byReasonCode },
        dailyCoinIssuanceByDay: { ...this.rewardMetrics.dailyCoinIssuanceByDay },
        duplicateSuppressions: this.rewardMetrics.duplicateSuppressions,
        storeWriteFailures: this.rewardMetrics.storeWriteFailures,
        capViolationsBlocked: this.rewardMetrics.capViolationsBlocked,
      },
      alerts: this.getHealthAlerts(),
      recentCount: this.recent.length,
    };
  }

  getUsageAndCostReport() {
    const coinEconomyGate = evaluateProductionCoinIssuanceGate(ACTIVE_COIN_ECONOMY_CONFIG);
    return {
      version: this.buildVersion,
      environment: this.environment,
      uptimeSec: Math.floor((Date.now() - this.startedAtMs) / 1000),
      policy: FREE_ACCESS_BINDING_POLICY,
      coinEconomyGate,
      runtimeUsage: {
        apiRequestsSinceStart: this.apiRequestCount,
        verifiedReplays: this.counters.replay_verified,
        rejectedReplays: this.counters.replay_rejected,
        rewardsEligible: this.counters.reward_eligible,
        rewardsPending: this.counters.reward_pending,
        rewardsCredited: this.counters.reward_credited,
        rewardsRejected: this.counters.reward_rejected,
        rewardsRetried: this.counters.reward_retry,
        rewardsReconciled: this.counters.reward_reconciled,
        walletLedgerMismatches: this.counters.wallet_ledger_mismatch,
        duplicateSuppressions: this.rewardMetrics.duplicateSuppressions,
        offlineConfigBootstraps: this.counters.offline_config_fetched,
        offlineLuckyDrawRedemptions: this.counters.lucky_draw_offline_redeemed,
        accountDataExports: this.counters.account_data_exported,
        apiErrors: this.counters.api_error,
      },
      economySimulation: {
        baseline1x: simulateDailyCoinEconomy({
          dailyActiveSignedInUsers: 250,
          avgQualifyingSessionsPerUser: 4,
          avgMilestoneCoinsPerUserPerDay: 25,
          avgReviveSpendRatePerUserPerDay: 0.35,
        }),
        growth5x: simulateDailyCoinEconomy({
          dailyActiveSignedInUsers: 1250,
          avgQualifyingSessionsPerUser: 4,
          avgMilestoneCoinsPerUserPerDay: 25,
          avgReviveSpendRatePerUserPerDay: 0.35,
        }),
        growth10x: simulateDailyCoinEconomy({
          dailyActiveSignedInUsers: 2500,
          avgQualifyingSessionsPerUser: 4,
          avgMilestoneCoinsPerUserPerDay: 25,
          avgReviveSpendRatePerUserPerDay: 0.35,
        }),
      },
      illustrativeScenarios: ILLUSTRATIVE_COST_SCENARIOS,
    };
  }
}

export const observability = new ObservabilityService();
