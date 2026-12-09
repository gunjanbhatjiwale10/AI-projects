/**
 * Blocato® Arcade - Cricket & Country Preferences Local + IndexedDB Store (PRS v1.2)
 * Defaults to India (IN), India national team, IPL + ICC Events, live-only Home Screen ticker.
 */

import { idbGetKv, idbSetKv } from '../storage/indexedDb';
import {
  DEFAULT_CRICKET_PREFERENCES,
  findCountryByCode,
  type CricketPreferences,
} from '../types/cricket';

const CRICKET_PREFS_STORAGE_KEY = 'blocato_cricket_preferences_v1';
const CRICKET_PREFS_IDB_KEY = 'cricketPreferences';

export function normalizeCricketPreferences(
  raw?: Partial<CricketPreferences> | null
): CricketPreferences {
  const country = findCountryByCode(raw?.countryCode);
  const followedCompetitions = Array.isArray(raw?.followedCompetitions)
    ? raw.followedCompetitions.filter(
        (c): c is 'ipl' | 'icc_events' => c === 'ipl' || c === 'icc_events'
      )
    : [...DEFAULT_CRICKET_PREFERENCES.followedCompetitions];

  const followedTeams = Array.isArray(raw?.followedTeams)
    ? raw.followedTeams
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().toLowerCase())
        .slice(0, 12)
    : [...DEFAULT_CRICKET_PREFERENCES.followedTeams];

  const rawFlash = typeof raw?.flashDurationMs === 'number' ? raw.flashDurationMs : DEFAULT_CRICKET_PREFERENCES.flashDurationMs ?? 1500;
  const flashDurationMs = Math.max(1000, Math.min(2000, Math.round(rawFlash)));

  return {
    countryCode: country.code,
    countryName: country.name,
    followedTeams: followedTeams.length > 0 ? followedTeams : ['india'],
    followedCompetitions,
    showLiveTicker:
      typeof raw?.showLiveTicker === 'boolean'
        ? raw.showLiveTicker
        : DEFAULT_CRICKET_PREFERENCES.showLiveTicker,
    showActiveGameTicker:
      typeof raw?.showActiveGameTicker === 'boolean'
        ? raw.showActiveGameTicker
        : DEFAULT_CRICKET_PREFERENCES.showActiveGameTicker ?? true,
    selectedSeriesId:
      typeof raw?.selectedSeriesId === 'string' && raw.selectedSeriesId.trim()
        ? raw.selectedSeriesId.trim().slice(0, 80)
        : null,
    selectedMatchId:
      typeof raw?.selectedMatchId === 'string' && raw.selectedMatchId.trim()
        ? raw.selectedMatchId.trim().slice(0, 80)
        : null,
    flashDurationMs,
    tickerMode: raw?.tickerMode === 'live_and_recent' ? 'live_and_recent' : 'live_only',
    showCachedOfflineScores:
      typeof raw?.showCachedOfflineScores === 'boolean'
        ? raw.showCachedOfflineScores
        : DEFAULT_CRICKET_PREFERENCES.showCachedOfflineScores,
    matchDetailMode: 'summary',
    maxTickerMatches:
      typeof raw?.maxTickerMatches === 'number'
        ? Math.max(1, Math.min(5, Math.round(raw.maxTickerMatches)))
        : DEFAULT_CRICKET_PREFERENCES.maxTickerMatches,
    preferredLanguage:
      typeof raw?.preferredLanguage === 'string' && raw.preferredLanguage.trim()
        ? raw.preferredLanguage.trim().slice(0, 12)
        : DEFAULT_CRICKET_PREFERENCES.preferredLanguage,
    timezone:
      typeof raw?.timezone === 'string' && raw.timezone.trim()
        ? raw.timezone.trim().slice(0, 60)
        : DEFAULT_CRICKET_PREFERENCES.timezone,
    version: typeof raw?.version === 'number' && raw.version >= 1 ? raw.version : 1,
    updatedAt:
      typeof raw?.updatedAt === 'string' && raw.updatedAt
        ? raw.updatedAt
        : new Date().toISOString(),
  };
}

export function getCricketPreferences(): CricketPreferences {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_CRICKET_PREFERENCES };
  }
  try {
    const raw = localStorage.getItem(CRICKET_PREFS_STORAGE_KEY);
    if (!raw) {
      const defaults = normalizeCricketPreferences(DEFAULT_CRICKET_PREFERENCES);
      localStorage.setItem(CRICKET_PREFS_STORAGE_KEY, JSON.stringify(defaults));
      void idbSetKv(CRICKET_PREFS_IDB_KEY, defaults);
      return defaults;
    }
    return normalizeCricketPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CRICKET_PREFERENCES };
  }
}

export async function hydrateCricketPreferencesFromIdb(): Promise<CricketPreferences> {
  const fromIdb = await idbGetKv<CricketPreferences>(CRICKET_PREFS_IDB_KEY);
  if (fromIdb) {
    const normalized = normalizeCricketPreferences(fromIdb);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(CRICKET_PREFS_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        // ignore
      }
    }
    return normalized;
  }
  return getCricketPreferences();
}

export function saveCricketPreferences(
  updates: Partial<CricketPreferences>
): CricketPreferences {
  const current = getCricketPreferences();
  const next = normalizeCricketPreferences({
    ...current,
    ...updates,
    version:
      typeof updates.version === 'number'
        ? updates.version
        : (current.version || 1) + 1,
    updatedAt: updates.updatedAt || new Date().toISOString(),
  });

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(CRICKET_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  void idbSetKv(CRICKET_PREFS_IDB_KEY, next);
  return next;
}
