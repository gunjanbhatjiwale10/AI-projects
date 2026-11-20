/**
 * Blocato® Arcade - Provider-Agnostic Cricket Live-Score Backend Service (PRS v1.2)
 * Enforces strict IPL + India-in-ICC-events eligibility filtering, central TTL caching,
 * normalized response contracts, and ZERO fabricated live match data when unconfigured.
 */

import { BoundedTtlCache, auditSecurityEvent } from './security.ts';
import {
  DEFAULT_CRICKET_PREFERENCES,
  SUPPORTED_CRICKET_COMPETITIONS,
  SUPPORTED_CRICKET_TEAMS,
  type CricketFeaturedResponse,
  type CricketMatch,
  type CricketMatchSummaryResponse,
} from '../types/cricket.ts';

export interface CricketFilterOptions {
  countryCode?: string;
  followedTeams?: string[];
  followedCompetitions?: string[];
  maxMatches?: number;
}

export interface CricketProviderAdapter {
  readonly name: string;
  isConfigured(): boolean;
  fetchLiveMatches(): Promise<CricketMatch[]>;
  fetchMatchSummary(matchId: string): Promise<CricketMatch | null>;
}

/**
 * Default safe adapter when no approved commercial cricket feed provider is configured.
 * Strictly NEVER fabricates or mocks live match scores (PRS v1.2 Section 4.3 & OD-04).
 */
export class UnconfiguredCricketAdapter implements CricketProviderAdapter {
  public readonly name = 'unconfigured';

  isConfigured(): boolean {
    return false;
  }

  async fetchLiveMatches(): Promise<CricketMatch[]> {
    return [];
  }

  async fetchMatchSummary(_matchId: string): Promise<CricketMatch | null> {
    return null;
  }
}

function normalizeTeamToken(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
}

/**
 * Checks whether a match involves any of the player's followed national teams (default: India).
 */
export function matchInvolvesFollowedTeam(
  match: CricketMatch,
  followedTeams: string[]
): boolean {
  const normalizedSet = new Set(followedTeams.map(normalizeTeamToken));
  if (normalizedSet.size === 0) return false;

  const teamTokens = [
    normalizeTeamToken(match.teamA.id),
    normalizeTeamToken(match.teamA.name),
    normalizeTeamToken(match.teamA.shortName),
    normalizeTeamToken(match.teamB.id),
    normalizeTeamToken(match.teamB.name),
    normalizeTeamToken(match.teamB.shortName),
  ];

  // Map common ISO/short tokens to canonical national IDs
  const expandAliases = (token: string): string[] => {
    if (token === 'ind' || token === 'india') return ['india', 'ind'];
    return [token];
  };

  for (const raw of teamTokens) {
    for (const alias of expandAliases(raw)) {
      if (normalizedSet.has(alias)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Strict Release-1 Cricket Eligibility Rule (PRS v1.2 Section 4.2):
 * - Must be currently LIVE (`status === 'live'`). Upcoming & completed matches are excluded.
 * - IPL (`competitionId === 'ipl'`): ALL participating IPL franchise matches are eligible when IPL is enabled.
 * - ICC Events (`competitionId === 'icc_events'`): ONLY matches involving followed national teams
 *   (default: India only; other national teams in ICC events are excluded by default).
 * - Bilateral international matches and other domestic leagues are strictly excluded.
 */
export function isEligibleCricketMatch(
  match: CricketMatch,
  options?: CricketFilterOptions
): boolean {
  if (!match || match.status !== 'live') {
    return false;
  }

  const followedCompetitions =
    options?.followedCompetitions ?? DEFAULT_CRICKET_PREFERENCES.followedCompetitions;
  const followedTeams =
    options?.followedTeams ?? DEFAULT_CRICKET_PREFERENCES.followedTeams;

  const normalizedCompetitions = new Set(
    followedCompetitions.map((c) => c.trim().toLowerCase())
  );

  if (match.competitionId === 'ipl') {
    return normalizedCompetitions.has('ipl');
  }

  if (match.competitionId === 'icc_events') {
    return (
      normalizedCompetitions.has('icc_events') &&
      matchInvolvesFollowedTeam(match, followedTeams)
    );
  }

  // Explicitly exclude bilateral international matches & other domestic leagues
  return false;
}

const LIVE_FEED_FRESH_TTL_MS = 30 * 1000; // 30s central cache TTL to avoid per-client provider fan-out
const STALE_FALLBACK_TTL_MS = 15 * 60 * 1000; // 15m stale retention if provider temporarily errors

interface CachedLiveSnapshot {
  matches: CricketMatch[];
  fetchedAtMs: number;
  lastUpdatedAt: string;
}

export class CricketFeedService {
  private readonly freshCache = new BoundedTtlCache<CachedLiveSnapshot>(8, LIVE_FEED_FRESH_TTL_MS);
  private readonly staleCache = new BoundedTtlCache<CachedLiveSnapshot>(8, STALE_FALLBACK_TTL_MS);

  constructor(private adapter: CricketProviderAdapter = new UnconfiguredCricketAdapter()) {}

  setAdapter(adapter: CricketProviderAdapter): void {
    this.adapter = adapter;
    this.freshCache.clear();
    this.staleCache.clear();
  }

  getProviderName(): string {
    return this.adapter.name;
  }

  isConfigured(): boolean {
    return this.adapter.isConfigured();
  }

  getSupportedTeams() {
    return SUPPORTED_CRICKET_TEAMS;
  }

  getSupportedCompetitions() {
    return SUPPORTED_CRICKET_COMPETITIONS;
  }

  private async getUpstreamLiveSnapshot(): Promise<{
    snapshot: CachedLiveSnapshot | null;
    freshness: 'fresh' | 'stale' | 'unavailable';
  }> {
    if (!this.adapter.isConfigured()) {
      return { snapshot: null, freshness: 'unavailable' };
    }

    const cacheKey = `live:${this.adapter.name}`;
    const fresh = this.freshCache.get(cacheKey);
    if (fresh) {
      return { snapshot: fresh, freshness: 'fresh' };
    }

    try {
      const rawMatches = await this.adapter.fetchLiveMatches();
      const nowIso = new Date().toISOString();
      const snapshot: CachedLiveSnapshot = {
        matches: Array.isArray(rawMatches) ? rawMatches : [],
        fetchedAtMs: Date.now(),
        lastUpdatedAt:
          rawMatches.length > 0 && rawMatches[0].lastUpdatedAt
            ? rawMatches[0].lastUpdatedAt
            : nowIso,
      };
      this.freshCache.set(cacheKey, snapshot);
      this.staleCache.set(cacheKey, snapshot);
      return { snapshot, freshness: 'fresh' };
    } catch (err) {
      auditSecurityEvent('cricket_provider_fetch_failed', {
        provider: this.adapter.name,
        message: err instanceof Error ? err.message.slice(0, 120) : 'unknown_error',
      });
      const stale = this.staleCache.get(cacheKey);
      if (stale) {
        return { snapshot: stale, freshness: 'stale' };
      }
      return { snapshot: null, freshness: 'unavailable' };
    }
  }

  async getFeaturedMatches(options?: CricketFilterOptions): Promise<CricketFeaturedResponse> {
    const providerConfigured = this.adapter.isConfigured();
    if (!providerConfigured) {
      return {
        success: true,
        displayTicker: false,
        dataFreshness: 'unavailable',
        lastUpdatedAt: null,
        matches: [],
        providerConfigured: false,
      };
    }

    const { snapshot, freshness } = await this.getUpstreamLiveSnapshot();
    if (!snapshot) {
      return {
        success: true,
        displayTicker: false,
        dataFreshness: 'unavailable',
        lastUpdatedAt: null,
        matches: [],
        providerConfigured: true,
      };
    }

    const maxMatches = Math.max(
      1,
      Math.min(5, options?.maxMatches ?? DEFAULT_CRICKET_PREFERENCES.maxTickerMatches)
    );
    const eligible = snapshot.matches
      .filter((m) => isEligibleCricketMatch(m, options))
      .slice(0, maxMatches);

    return {
      success: true,
      displayTicker: eligible.length > 0,
      dataFreshness: eligible.length > 0 ? freshness : 'unavailable',
      lastUpdatedAt: eligible.length > 0 ? snapshot.lastUpdatedAt : null,
      matches: eligible,
      providerConfigured: true,
    };
  }

  async getMatchSummary(matchId: string): Promise<CricketMatchSummaryResponse> {
    const cleanId = matchId.trim();
    if (!cleanId || cleanId.length > 80 || !/^[a-zA-Z0-9_\-]+$/.test(cleanId)) {
      return {
        success: false,
        dataFreshness: 'unavailable',
        lastUpdatedAt: null,
        match: null,
        providerConfigured: this.adapter.isConfigured(),
      };
    }

    if (!this.adapter.isConfigured()) {
      return {
        success: true,
        dataFreshness: 'unavailable',
        lastUpdatedAt: null,
        match: null,
        providerConfigured: false,
      };
    }

    // Check cached live snapshot first to avoid extra upstream requests
    const { snapshot, freshness } = await this.getUpstreamLiveSnapshot();
    const fromSnapshot = snapshot?.matches.find((m) => m.id === cleanId);
    if (fromSnapshot) {
      return {
        success: true,
        dataFreshness: freshness,
        lastUpdatedAt: fromSnapshot.lastUpdatedAt || snapshot?.lastUpdatedAt || null,
        match: fromSnapshot,
        providerConfigured: true,
      };
    }

    try {
      const fetched = await this.adapter.fetchMatchSummary(cleanId);
      return {
        success: true,
        dataFreshness: fetched ? 'fresh' : 'unavailable',
        lastUpdatedAt: fetched?.lastUpdatedAt || null,
        match: fetched,
        providerConfigured: true,
      };
    } catch {
      return {
        success: true,
        dataFreshness: 'unavailable',
        lastUpdatedAt: null,
        match: null,
        providerConfigured: true,
      };
    }
  }
}

export const cricketFeedService = new CricketFeedService();
