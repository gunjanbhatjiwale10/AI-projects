/**
 * Blocato® Arcade - Structured Observability & Engagement Analytics Module
 * (v2.0 TR-013 + v2.1 Section 19 Engagement Monitoring)
 *
 * Captures privacy-safe, allowlisted operational and engagement events without logging
 * secrets, tokens, or personal identifiable information (PII).
 */

export type AllowedTelemetryEvent =
  | 'game_started'
  | 'game_completed'
  | 'replay_verified'
  | 'replay_rejected'
  | 'revive_completed'
  | 'revive_failed'
  | 'milestone_credited'
  | 'achievement_claimed'
  | 'mission_claimed'
  | 'cosmetic_purchased'
  | 'pb_ghost_updated'
  | 'lucky_draw_spin'
  | 'lucky_draw_duplicate_blocked'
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
  'achievement_claimed',
  'mission_claimed',
  'cosmetic_purchased',
  'pb_ghost_updated',
  'lucky_draw_spin',
  'lucky_draw_duplicate_blocked',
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
  'client_error',
  'api_error',
]);

interface RecordedTelemetryEntry {
  event: AllowedTelemetryEvent;
  timestampMs: number;
  mode?: string;
  code?: string;
}

const MAX_RECENT_EVENTS = 250;

class ObservabilityService {
  private readonly startedAtMs = Date.now();
  private readonly buildVersion = process.env.APP_BUILD_VERSION || '2.1.0-rc1';
  private readonly environment = process.env.VITE_APP_ENV || process.env.NODE_ENV || 'development';
  private readonly counters: Record<AllowedTelemetryEvent, number> = {
    game_started: 0,
    game_completed: 0,
    replay_verified: 0,
    replay_rejected: 0,
    revive_completed: 0,
    revive_failed: 0,
    milestone_credited: 0,
    achievement_claimed: 0,
    mission_claimed: 0,
    cosmetic_purchased: 0,
    pb_ghost_updated: 0,
    lucky_draw_spin: 0,
    lucky_draw_duplicate_blocked: 0,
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
    client_error: 0,
    api_error: 0,
  };
  /** Section 19: Lucky Draw reward band distribution monitoring vs configured odds */
  private readonly luckyDrawDistribution: Record<string, number> = {};
  private readonly recent: RecordedTelemetryEntry[] = [];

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

  recordLuckyDrawBand(bandId: string): void {
    const safeKey = String(bandId).slice(0, 32);
    this.luckyDrawDistribution[safeKey] = (this.luckyDrawDistribution[safeKey] || 0) + 1;
  }

  getHealthSnapshot() {
    return {
      ok: true,
      version: this.buildVersion,
      environment: this.environment,
      uptimeSec: Math.floor((Date.now() - this.startedAtMs) / 1000),
      timestamp: new Date().toISOString(),
    };
  }

  getAnalyticsSummary() {
    return {
      version: this.buildVersion,
      environment: this.environment,
      uptimeSec: Math.floor((Date.now() - this.startedAtMs) / 1000),
      counters: { ...this.counters },
      luckyDrawDistribution: { ...this.luckyDrawDistribution },
      recentCount: this.recent.length,
    };
  }
}

export const observability = new ObservabilityService();
