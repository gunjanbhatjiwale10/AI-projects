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
