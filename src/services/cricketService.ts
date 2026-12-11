/**
 * Blocato® Arcade - Frontend Cricket Live-Score & Offline Cache Service (PRS v1.2)
 * Fetches normalized matches from /api/cricket/*, caches the last known live snapshot
 * in IndexedDB, and maps offline fallbacks to `cached` freshness (never `LIVE`).
 */

import { idbGetKv, idbSetKv } from '../storage/indexedDb';
import { resolveApiUrl } from '../utils/runtime';
import type {
  CricketFeaturedResponse,
  CricketMatch,
  CricketMatchSummaryResponse,
  CricketPreferences,
} from '../types/cricket';

const CRICKET_CACHE_KEY = 'cricket_live_cache_v1';

export interface CachedCricketFeed {
  matches: CricketMatch[];
  lastUpdatedAt: string;
  cachedAtMs: number;
}

export async function getCachedCricketFeed(): Promise<CachedCricketFeed | null> {
  const cached = await idbGetKv<CachedCricketFeed>(CRICKET_CACHE_KEY);
  if (!cached || !Array.isArray(cached.matches) || cached.matches.length === 0) {
    return null;
  }
  return cached;
}

export async function saveCachedCricketFeed(
  matches: CricketMatch[],
  lastUpdatedAt: string
): Promise<void> {
  if (!Array.isArray(matches) || matches.length === 0) return;
  await idbSetKv<CachedCricketFeed>(CRICKET_CACHE_KEY, {
    matches: matches.slice(0, 5),
    lastUpdatedAt,
    cachedAtMs: Date.now(),
  });
}

/**
 * Resolves offline fallback state cleanly:
 * - If offline caching is enabled AND cached matches exist -> returns `dataFreshness: 'cached'` (NEVER 'fresh'/LIVE).
 * - Otherwise -> returns `displayTicker: false` so the Home Screen ticker stays completely hidden.
 */
export function buildOfflineCricketFallback(
  prefs: CricketPreferences,
  cached: CachedCricketFeed | null
): CricketFeaturedResponse {
  if (!prefs.showLiveTicker || !prefs.showCachedOfflineScores || !cached || cached.matches.length === 0) {
    return {
      success: true,
      displayTicker: false,
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      matches: [],
      providerConfigured: false,
    };
  }

  return {
    success: true,
    displayTicker: true,
    dataFreshness: 'cached',
    lastUpdatedAt: cached.lastUpdatedAt,
    matches: cached.matches.slice(0, prefs.maxTickerMatches),
    providerConfigured: true,
  };
}

export async function fetchFeaturedCricketMatches(
  prefs: CricketPreferences,
  options?: { isOnline?: boolean; fetchImpl?: typeof fetch }
): Promise<CricketFeaturedResponse> {
  if (!prefs.showLiveTicker || prefs.followedCompetitions.length === 0) {
    return {
      success: true,
      displayTicker: false,
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      matches: [],
      providerConfigured: false,
    };
  }

  const online =
    typeof options?.isOnline === 'boolean'
      ? options.isOnline
      : typeof navigator !== 'undefined'
      ? navigator.onLine
      : true;

  if (!online) {
    const cached = await getCachedCricketFeed();
    return buildOfflineCricketFallback(prefs, cached);
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const params = new URLSearchParams({
    country: prefs.countryCode,
    competitions: prefs.followedCompetitions.join(','),
    teams: prefs.followedTeams.join(','),
    limit: String(prefs.maxTickerMatches),
  });

  const featuredEndpoint = resolveApiUrl(`/api/cricket/featured?${params.toString()}`);
  if (!featuredEndpoint) {
    const cached = await getCachedCricketFeed();
    return buildOfflineCricketFallback(prefs, cached);
  }

  try {
    const res = await fetchFn(featuredEndpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      const cached = await getCachedCricketFeed();
      return buildOfflineCricketFallback(prefs, cached);
    }

    const data = (await res.json()) as CricketFeaturedResponse;
    if (data.displayTicker && data.matches.length > 0 && data.lastUpdatedAt) {
      await saveCachedCricketFeed(data.matches, data.lastUpdatedAt);
    }
    return data;
  } catch {
    const cached = await getCachedCricketFeed();
    return buildOfflineCricketFallback(prefs, cached);
  }
}

export async function fetchCricketMatchSummary(
  matchId: string,
  fallbackMatch?: CricketMatch
): Promise<CricketMatchSummaryResponse> {
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const summaryEndpoint = resolveApiUrl(`/api/cricket/matches/${encodeURIComponent(matchId)}`);

  if (!isOnline || !summaryEndpoint) {
    if (fallbackMatch) {
      return {
        success: true,
        dataFreshness: 'cached',
        lastUpdatedAt: fallbackMatch.lastUpdatedAt,
        match: fallbackMatch,
        providerConfigured: true,
      };
    }
    return {
      success: true,
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      match: null,
      providerConfigured: false,
    };
  }

  try {
    const res = await fetch(summaryEndpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as CricketMatchSummaryResponse;
  } catch {
    if (fallbackMatch) {
      return {
        success: true,
        dataFreshness: 'cached',
        lastUpdatedAt: fallbackMatch.lastUpdatedAt,
        match: fallbackMatch,
        providerConfigured: true,
      };
    }
    return {
      success: true,
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      match: null,
      providerConfigured: false,
    };
  }
}

// ============================================================================
// v2.4 FE-038: Independent Selectable Active-Game Live Cricket Score Ticker
// ============================================================================
const SELECTED_MATCH_CACHE_PREFIX = 'cricket_selected_match_v24:';

export interface CachedSelectedMatchSnapshot {
  schemaVersion: 1;
  match: CricketMatch;
  providerUpdatedAt: string;
  receivedAtMs: number;
}

export async function saveCachedSelectedMatch(match: CricketMatch): Promise<void> {
  if (!match?.id) return;
  await idbSetKv<CachedSelectedMatchSnapshot>(`${SELECTED_MATCH_CACHE_PREFIX}${match.id}`, {
    schemaVersion: 1,
    match,
    providerUpdatedAt: match.lastUpdatedAt,
    receivedAtMs: Date.now(),
  });
}

export async function getCachedSelectedMatch(
  matchId: string
): Promise<CachedSelectedMatchSnapshot | null> {
  if (!matchId) return null;
  return idbGetKv<CachedSelectedMatchSnapshot>(`${SELECTED_MATCH_CACHE_PREFIX}${matchId}`);
}

export async function fetchCricketSeries(
  options?: { countryCode?: string; fetchImpl?: typeof fetch }
): Promise<import('../types/cricket').CricketSeriesListResponse> {
  const query = options?.countryCode
    ? `?country=${encodeURIComponent(options.countryCode.trim().toUpperCase())}`
    : '';
  const endpoint = resolveApiUrl(`/api/cricket/series${query}`);
  if (!endpoint) {
    return {
      success: true,
      featureEnabled: true,
      providerConfigured: false,
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      series: [],
    };
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(endpoint, { method: 'GET', headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as import('../types/cricket').CricketSeriesListResponse;
  } catch {
    return {
      success: true,
      featureEnabled: true,
      providerConfigured: false,
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      series: [],
    };
  }
}

export async function fetchCricketSeriesMatches(
  seriesId: string,
  options?: { countryCode?: string; fetchImpl?: typeof fetch }
): Promise<import('../types/cricket').CricketSeriesMatchesResponse> {
  const query = options?.countryCode
    ? `?country=${encodeURIComponent(options.countryCode.trim().toUpperCase())}`
    : '';
  const endpoint = resolveApiUrl(`/api/cricket/series/${encodeURIComponent(seriesId)}/matches${query}`);
  if (!endpoint) {
    return {
      success: true,
      featureEnabled: true,
      providerConfigured: false,
      seriesId,
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      matches: [],
    };
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(endpoint, { method: 'GET', headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as import('../types/cricket').CricketSeriesMatchesResponse;
  } catch {
    return {
      success: true,
      featureEnabled: true,
      providerConfigured: false,
      seriesId,
      dataFreshness: 'unavailable',
      lastUpdatedAt: null,
      matches: [],
    };
  }
}

/**
 * Resolves the strict FE-038 freshness label for display.
 * Offline, cached, or stale data is NEVER labelled LIVE.
 */
export function resolveTickerFreshnessBadge(params: {
  match: CricketMatch | null;
  dataFreshness: import('../types/cricket').CricketDataFreshness;
  isOnline: boolean;
}): import('../types/cricket').CricketTickerFreshness {
  if (!params.match) return 'UNAVAILABLE';
  if (!params.isOnline) return 'OFFLINE';
  if (params.dataFreshness === 'cached' || params.dataFreshness === 'stale') {
    return 'LAST_UPDATED';
  }
  if (params.dataFreshness === 'unavailable') {
    return 'UNAVAILABLE';
  }
  if (params.match.status === 'live') return 'LIVE';
  if (params.match.status === 'upcoming') return 'UPCOMING';
  return 'COMPLETED';
}

export interface ScoreFlashDecision {
  shouldFlash: boolean;
  eventType: import('../types/cricket').CricketScoreEventType;
  fingerprint: string;
}

export function buildMatchScoreFingerprint(match: CricketMatch | null): string {
  if (!match) return '';
  return [
    match.id,
    match.teamA.score ?? '',
    match.teamA.overs ?? '',
    match.teamB.score ?? '',
    match.teamB.overs ?? '',
    match.lastEvent?.id ?? '',
  ].join('|');
}

/**
 * FE-038 score-change flash evaluator:
 * - Duplicate / unchanged payloads NEVER flash.
 * - Initial load or reconnect from offline suppresses historical flash bursts.
 * - Event-specific accents (`four`, `six`, `wicket`, `over_complete`) are emitted ONLY
 *   when explicitly confirmed by the provider (`lastEvent.confirmedByProvider === true`),
 *   NEVER inferred from a numeric score delta.
 */
export function evaluateScoreFlashTransition(params: {
  previousMatch: CricketMatch | null;
  nextMatch: CricketMatch | null;
  wasOfflineOrInitial: boolean;
  lastFlashedEventId?: string | null;
}): ScoreFlashDecision {
  const nextFingerprint = buildMatchScoreFingerprint(params.nextMatch);
  if (!params.nextMatch || !params.previousMatch || params.wasOfflineOrInitial) {
    return { shouldFlash: false, eventType: 'none', fingerprint: nextFingerprint };
  }
  if (params.previousMatch.id !== params.nextMatch.id) {
    return { shouldFlash: false, eventType: 'none', fingerprint: nextFingerprint };
  }

  const prevFingerprint = buildMatchScoreFingerprint(params.previousMatch);
  if (prevFingerprint === nextFingerprint) {
    return { shouldFlash: false, eventType: 'none', fingerprint: nextFingerprint };
  }

  const confirmedEvent =
    params.nextMatch.lastEvent &&
    params.nextMatch.lastEvent.confirmedByProvider &&
    params.nextMatch.lastEvent.id !== params.lastFlashedEventId
      ? params.nextMatch.lastEvent.type
      : null;

  const scoreChanged =
    params.previousMatch.teamA.score !== params.nextMatch.teamA.score ||
    params.previousMatch.teamA.overs !== params.nextMatch.teamA.overs ||
    params.previousMatch.teamB.score !== params.nextMatch.teamB.score ||
    params.previousMatch.teamB.overs !== params.nextMatch.teamB.overs;

  if (!scoreChanged && !confirmedEvent) {
    return { shouldFlash: false, eventType: 'none', fingerprint: nextFingerprint };
  }

  return {
    shouldFlash: true,
    eventType: confirmedEvent || 'runs',
    fingerprint: nextFingerprint,
  };
}
