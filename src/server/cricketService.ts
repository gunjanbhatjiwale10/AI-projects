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
  findCountryByCode,
  matchInvolvesCountry,
  type CricketFeaturedResponse,
  type CricketMatch,
  type CricketMatchSummaryResponse,
  type CricketSeries,
  type CricketSeriesListResponse,
  type CricketSeriesMatchesResponse,
  type CricketSourceLink,
  type CricketStatusResponse,
} from '../types/cricket.ts';
import { createAutoCricketAdapter } from './liveCricketAdapters.ts';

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
  fetchSeries?(): Promise<CricketSeries[]>;
  fetchSeriesMatches?(seriesId: string): Promise<CricketMatch[]>;
}

/**
 * Default safe adapter when no approved commercial cricket feed provider is configured.
 * Strictly NEVER fabricates or mocks live match scores (PRS v1.2 Section 4.3, v2.4 DEV-061).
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

  async fetchSeries(): Promise<CricketSeries[]> {
    return [];
  }

  async fetchSeriesMatches(_seriesId: string): Promise<CricketMatch[]> {
    return [];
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

const LIVE_FEED_FRESH_TTL_MS = 45 * 1000; // 45s central cache TTL to avoid per-client provider fan-out
const STALE_FALLBACK_TTL_MS = 15 * 60 * 1000; // 15m stale retention if provider temporarily errors

interface CachedLiveSnapshot {
  matches: CricketMatch[];
  sourceUrls: CricketSourceLink[];
  fetchedAtMs: number;
  lastUpdatedAt: string;
}

export class CricketFeedService {
  private readonly freshCache = new BoundedTtlCache<CachedLiveSnapshot>(8, LIVE_FEED_FRESH_TTL_MS);
  private readonly staleCache = new BoundedTtlCache<CachedLiveSnapshot>(8, STALE_FALLBACK_TTL_MS);
  private inFlightSnapshot: Promise<{
    snapshot: CachedLiveSnapshot | null;
    freshness: 'fresh' | 'stale' | 'unavailable';
  }> | null = null;

  constructor(private adapter: CricketProviderAdapter = new UnconfiguredCricketAdapter()) {}

  setAdapter(adapter: CricketProviderAdapter): void {
    this.adapter = adapter;
    this.freshCache.clear();
    this.staleCache.clear();
    this.inFlightSnapshot = null;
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

    if (this.inFlightSnapshot) {
      return this.inFlightSnapshot;
    }

    const fetchPromise = (async () => {
      try {
        const rawMatches = await this.adapter.fetchLiveMatches();
        const matches = Array.isArray(rawMatches) ? rawMatches : [];
        const nowIso = new Date().toISOString();
        const sourceUrls: CricketSourceLink[] = [];
        const seenUris = new Set<string>();
        for (const m of matches) {
          for (const src of m.sourceUrls ?? []) {
            if (!seenUris.has(src.uri)) {
              seenUris.add(src.uri);
              sourceUrls.push(src);
            }
          }
        }
        const snapshot: CachedLiveSnapshot = {
          matches,
          sourceUrls,
          fetchedAtMs: Date.now(),
          lastUpdatedAt:
            matches.length > 0 && matches[0].lastUpdatedAt
              ? matches[0].lastUpdatedAt
              : nowIso,
        };
        this.freshCache.set(cacheKey, snapshot);
        this.staleCache.set(cacheKey, snapshot);
        return { snapshot, freshness: 'fresh' as const };
      } catch (err) {
        auditSecurityEvent('cricket_provider_fetch_failed', {
          provider: this.adapter.name,
          message: err instanceof Error ? err.message.slice(0, 120) : 'unknown_error',
        });
        const stale = this.staleCache.get(cacheKey);
        if (stale) {
          return { snapshot: stale, freshness: 'stale' as const };
        }
        return { snapshot: null, freshness: 'unavailable' as const };
      } finally {
        this.inFlightSnapshot = null;
      }
    })();

    this.inFlightSnapshot = fetchPromise;
    return fetchPromise;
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
    let eligible = snapshot.matches
      .filter((m) => isEligibleCricketMatch(m, options))
      .slice(0, maxMatches);

    // If no IPL/ICC match is live right now, surface active live matches involving the selected country
    if (eligible.length === 0 && options?.countryCode) {
      eligible = snapshot.matches
        .filter((m) => m.status === 'live' && matchInvolvesCountry(m, options.countryCode))
        .slice(0, maxMatches);
    }

    return {
      success: true,
      displayTicker: eligible.length > 0,
      dataFreshness: eligible.length > 0 ? freshness : 'unavailable',
      lastUpdatedAt: eligible.length > 0 ? snapshot.lastUpdatedAt : null,
      matches: eligible,
      providerConfigured: true,
      sourceUrls: eligible.length > 0 ? snapshot.sourceUrls : undefined,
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
        providerName: this.adapter.name,
        sourceUrls: fromSnapshot.sourceUrls ?? snapshot?.sourceUrls,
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

  isFeatureEnabled(): boolean {
    return process.env.CRICKET_TICKER_ENABLED !== 'false';
  }

  getTickerStatus(): CricketStatusResponse {
    const providerConfigured = this.adapter.isConfigured();
    const featureEnabled = this.isFeatureEnabled();
    return {
      featureEnabled,
      providerConfigured,
      providerName: this.adapter.name,
      mode: 'active_game_selectable_decision_b',
      note: providerConfigured
        ? `Live provider '${this.adapter.name}' active.`
        : 'No commercial cricket data provider configured yet (PO-006 / DEV-061). Zero fabricated scores returned.',
    };
  }

  async getSeriesList(countryCode?: string): Promise<CricketSeriesListResponse> {
    const featureEnabled = this.isFeatureEnabled();
    const providerConfigured = this.adapter.isConfigured();
    if (!featureEnabled || !providerConfigured) {
      return {
        success: true,
        featureEnabled,
        providerConfigured,
        dataFreshness: 'unavailable',
        lastUpdatedAt: null,
        series: [],
      };
    }

    try {
      if (typeof this.adapter.fetchSeries === 'function') {
        const series = await this.adapter.fetchSeries();
        return {
          success: true,
          featureEnabled: true,
          providerConfigured: true,
          providerName: this.adapter.name,
          dataFreshness: series.length > 0 ? 'fresh' : 'unavailable',
          lastUpdatedAt: new Date().toISOString(),
          series: Array.isArray(series) ? series : [],
        };
      }

      // Derive series list deterministically from live matches, putting the selected country first
      const { snapshot, freshness } = await this.getUpstreamLiveSnapshot();
      const allMatches = snapshot?.matches ?? [];
      const map = new Map<string, CricketSeries>();

      const cleanCountry =
        typeof countryCode === 'string' && /^[A-Za-z]{2}$/.test(countryCode.trim())
          ? countryCode.trim().toUpperCase()
          : null;

      if (cleanCountry) {
        const countryMatches = allMatches.filter((m) => matchInvolvesCountry(m, cleanCountry));
        if (countryMatches.length > 0) {
          const countryInfo = findCountryByCode(cleanCountry);
          const hasLive = countryMatches.some((m) => m.status === 'live');
          map.set(`country_${cleanCountry.toLowerCase()}`, {
            id: `country_${cleanCountry.toLowerCase()}`,
            name: `${countryInfo.name} Matches`,
            shortName: `${countryInfo.name}`,
            competitionId: 'bilateral',
            status: hasLive ? 'live' : countryMatches[0].status,
            matchCount: countryMatches.length,
          });
        }
      }

      for (const m of allMatches) {
        const sid = m.seriesId || m.competitionId;
        const existing = map.get(sid);
        if (existing) {
          existing.matchCount += 1;
          if (m.status === 'live') {
            existing.status = 'live';
          }
        } else {
          map.set(sid, {
            id: sid,
            name: m.seriesName || m.competitionName,
            shortName: m.competitionShortName,
            competitionId: m.competitionId,
            status: m.status,
            matchCount: 1,
          });
        }
      }
      const series = Array.from(map.values());
      return {
        success: true,
        featureEnabled: true,
        providerConfigured: true,
        providerName: this.adapter.name,
        dataFreshness: series.length > 0 ? freshness : 'unavailable',
        lastUpdatedAt: snapshot?.lastUpdatedAt ?? null,
        series,
        sourceUrls: snapshot?.sourceUrls,
      };
    } catch {
      return {
        success: true,
        featureEnabled: true,
        providerConfigured: true,
        providerName: this.adapter.name,
        dataFreshness: 'unavailable',
        lastUpdatedAt: null,
        series: [],
      };
    }
  }

  async getSeriesMatches(
    seriesId: string,
    countryCode?: string
  ): Promise<CricketSeriesMatchesResponse> {
    const cleanId = seriesId.trim();
    const featureEnabled = this.isFeatureEnabled();
    const providerConfigured = this.adapter.isConfigured();

    if (!cleanId || cleanId.length > 80 || !/^[a-zA-Z0-9_\-]+$/.test(cleanId)) {
      return {
        success: false,
        featureEnabled,
        providerConfigured,
        seriesId: cleanId,
        dataFreshness: 'unavailable',
        lastUpdatedAt: null,
        matches: [],
      };
    }

    if (!featureEnabled || !providerConfigured) {
      return {
        success: true,
        featureEnabled,
        providerConfigured,
        seriesId: cleanId,
        dataFreshness: 'unavailable',
        lastUpdatedAt: null,
        matches: [],
      };
    }

    try {
      if (typeof this.adapter.fetchSeriesMatches === 'function') {
        const matches = await this.adapter.fetchSeriesMatches(cleanId);
        const list = Array.isArray(matches) ? matches : [];
        return {
          success: true,
          featureEnabled: true,
          providerConfigured: true,
          providerName: this.adapter.name,
          seriesId: cleanId,
          dataFreshness: list.length > 0 ? 'fresh' : 'unavailable',
          lastUpdatedAt: list[0]?.lastUpdatedAt ?? new Date().toISOString(),
          matches: list,
        };
      }

      const { snapshot, freshness } = await this.getUpstreamLiveSnapshot();
      const allMatches = snapshot?.matches ?? [];

      let filtered: CricketMatch[];
      if (cleanId.startsWith('country_') && cleanId.length === 10) {
        const targetCode = cleanId.slice('country_'.length).toUpperCase();
        filtered = allMatches.filter((m) => matchInvolvesCountry(m, targetCode));
      } else {
        filtered = allMatches.filter((m) => (m.seriesId || m.competitionId) === cleanId);
        if (countryCode) {
          filtered = [...filtered].sort((a, b) => {
            const aMatch = matchInvolvesCountry(a, countryCode) ? 0 : 1;
            const bMatch = matchInvolvesCountry(b, countryCode) ? 0 : 1;
            if (aMatch !== bMatch) return aMatch - bMatch;
            const aLive = a.status === 'live' ? 0 : 1;
            const bLive = b.status === 'live' ? 0 : 1;
            return aLive - bLive;
          });
        }
      }

      return {
        success: true,
        featureEnabled: true,
        providerConfigured: true,
        providerName: this.adapter.name,
        seriesId: cleanId,
        dataFreshness: filtered.length > 0 ? freshness : 'unavailable',
        lastUpdatedAt: snapshot?.lastUpdatedAt ?? null,
        matches: filtered,
        sourceUrls: snapshot?.sourceUrls,
      };
    } catch {
      return {
        success: true,
        featureEnabled: true,
        providerConfigured: true,
        providerName: this.adapter.name,
        seriesId: cleanId,
        dataFreshness: 'unavailable',
        lastUpdatedAt: null,
        matches: [],
      };
    }
  }
}

export const cricketFeedService = new CricketFeedService(
  createAutoCricketAdapter(process.env, { includePublicRss: true }) ??
    new UnconfiguredCricketAdapter()
);
