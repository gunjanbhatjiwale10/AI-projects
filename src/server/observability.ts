/**
 * Blocato® Arcade - Structured Observability & Product Analytics Module
 * (v2.0: TR-013 Observability & Section 11 Analytics)
 *
 * Captures privacy-safe, allowlisted operational and gameplay events without logging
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
  'client_error',
  'api_error',
]);

interface RecordedTelemetryEntry {
  event: AllowedTelemetryEvent;
  timestampMs: number;
  mode?: string;
  code?: string;
}

const MAX_RECENT_EVENTS = 200;

class ObservabilityService {
  private readonly startedAtMs = Date.now();
  private readonly buildVersion = process.env.APP_BUILD_VERSION || '2.0.0-rc1';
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
    client_error: 0,
    api_error: 0,
  };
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
      recentCount: this.recent.length,
    };
  }
}

export const observability = new ObservabilityService();
