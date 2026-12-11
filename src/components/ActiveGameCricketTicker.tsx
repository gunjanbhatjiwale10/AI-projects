/**
 * Blocato® Arcade - Independent Selectable Active-Game Live Cricket Score Ticker
 * (v2.4: FE-038 / PO-006 Decision B / DEV-061..DEV-066 + Country-Aware Live Auto-Discovery)
 *
 * Isolation & Gameplay Safety Guarantees:
 * - Wrapped in its own React ErrorBoundary: any runtime error inside the ticker degrades cleanly
 *   and NEVER crashes, pauses, resets, or alters gameplay physics/scoring/timers.
 * - Mounted in a reserved slim strip ABOVE the gameplay board (zero board overlap).
 * - Opening the Series -> Match selector or toggling ticker visibility NEVER pauses or interrupts play.
 * - Automatically surfaces active live matches for the player's selected country first, and lets
 *   the player switch countries or browse all world live matches right from the ticker popover.
 * - Offline/stale snapshots are visibly labelled OFFLINE or LAST UPDATED with timestamp (NEVER LIVE).
 * - Zero fabricated live scores when no live source is available.
 */

import React, { Component, useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Radio,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react';
import {
  SUPPORTED_COUNTRIES,
  findCountryByCode,
  type CricketDataFreshness,
  type CricketMatch,
  type CricketPreferences,
  type CricketScoreEventType,
  type CricketSeries,
  type CricketSourceLink,
} from '../types/cricket';
import {
  evaluateScoreFlashTransition,
  fetchCricketMatchSummary,
  fetchCricketSeries,
  fetchCricketSeriesMatches,
  getCachedSelectedMatch,
  resolveTickerFreshnessBadge,
  saveCachedSelectedMatch,
} from '../services/cricketService';
import { resolveApiUrl } from '../utils/runtime';

interface ActiveGameCricketTickerProps {
  preferences: CricketPreferences;
  onUpdatePreferences: (updates: Partial<CricketPreferences>) => void;
}

class CricketTickerErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Isolated failure boundary — intentionally does not disrupt active gameplay
  }

  render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

const EVENT_FLASH_STYLE: Record<CricketScoreEventType, string> = {
  none: '',
  runs: 'bg-cyan-400/20 text-cyan-100 ring-1 ring-cyan-400/60',
  four: 'bg-emerald-400/25 text-emerald-100 ring-1 ring-emerald-400/70',
  six: 'bg-amber-400/25 text-amber-100 ring-1 ring-amber-400/80',
  wicket: 'bg-rose-500/25 text-rose-100 ring-1 ring-rose-400/80',
  over_complete: 'bg-indigo-400/20 text-indigo-100 ring-1 ring-indigo-400/60',
};

const EVENT_LABEL: Partial<Record<CricketScoreEventType, string>> = {
  four: 'FOUR',
  six: 'SIX',
  wicket: 'WICKET',
  over_complete: 'OVER',
};

function isFeatureFlagEnabled(): boolean {
  try {
    return import.meta.env.VITE_ENABLE_CRICKET_TICKER !== 'false';
  } catch {
    return true;
  }
}

function formatProviderBadge(providerName?: string | null): string | null {
  if (!providerName) return null;
  const lower = providerName.toLowerCase();
  if (lower.includes('cricapi')) return 'Live via CricketData API';
  if (lower.includes('cricinfo')) return 'Live via ESPNcricinfo';
  if (lower.includes('gemini')) return 'Live via Real-Time Web Search';
  return `Live via ${providerName}`;
}

const ActiveGameCricketTickerInner: React.FC<ActiveGameCricketTickerProps> = ({
  preferences,
  onUpdatePreferences,
}) => {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [seriesList, setSeriesList] = useState<CricketSeries[]>([]);
  const [activeTabSeriesId, setActiveTabSeriesId] = useState<string | null>(null);
  const [seriesMatches, setSeriesMatches] = useState<CricketMatch[]>([]);
  const [providerConfigured, setProviderConfigured] = useState<boolean>(false);
  const [providerName, setProviderName] = useState<string | null>(null);
  const [sourceUrls, setSourceUrls] = useState<CricketSourceLink[]>([]);
  const [loadingSelector, setLoadingSelector] = useState(false);
  const [autoLoading, setAutoLoading] = useState(false);
  const [autoSelectedMatchId, setAutoSelectedMatchId] = useState<string | null>(null);

  const [selectedMatch, setSelectedMatch] = useState<CricketMatch | null>(null);
  const [freshness, setFreshness] = useState<CricketDataFreshness>('unavailable');
  const [flashEvent, setFlashEvent] = useState<CricketScoreEventType>('none');

  const prevMatchRef = useRef<CricketMatch | null>(null);
  const wasOfflineOrInitialRef = useRef<boolean>(true);
  const lastFlashedEventIdRef = useRef<string | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const userClearedMatchRef = useRef<boolean>(false);

  const visible = preferences.showActiveGameTicker !== false;
  const countryCode = (preferences.countryCode || 'IN').trim().toUpperCase();
  const countryInfo = findCountryByCode(countryCode);
  const countrySeriesId = `country_${countryCode.toLowerCase()}`;
  const selectedSeriesId = preferences.selectedSeriesId || null;
  const pinnedMatchId = preferences.selectedMatchId || null;
  const effectiveMatchId = pinnedMatchId || autoSelectedMatchId;
  const flashDurationMs = Math.max(1000, Math.min(2000, preferences.flashDurationMs ?? 1500));

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => {
      setIsOnline(false);
      wasOfflineOrInitialRef.current = true;
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const applyIncomingMatch = useCallback(
    (incoming: CricketMatch | null, nextFreshness: CricketDataFreshness) => {
      if (incoming) {
        void saveCachedSelectedMatch(incoming);
        if (incoming.sourceUrls && incoming.sourceUrls.length > 0) {
          setSourceUrls(incoming.sourceUrls);
        }
      }

      const decision = evaluateScoreFlashTransition({
        previousMatch: prevMatchRef.current,
        nextMatch: incoming,
        wasOfflineOrInitial: wasOfflineOrInitialRef.current || nextFreshness !== 'fresh',
        lastFlashedEventId: lastFlashedEventIdRef.current,
      });

      prevMatchRef.current = incoming;
      if (incoming && nextFreshness === 'fresh') {
        wasOfflineOrInitialRef.current = false;
      }

      setSelectedMatch(incoming);
      setFreshness(nextFreshness);

      if (decision.shouldFlash && !prefersReducedMotion) {
        if (incoming?.lastEvent?.id) {
          lastFlashedEventIdRef.current = incoming.lastEvent.id;
        }
        setFlashEvent(decision.eventType);
        if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = window.setTimeout(() => {
          setFlashEvent('none');
        }, flashDurationMs);
      }
    },
    [flashDurationMs, prefersReducedMotion]
  );

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Auto-discover the top active live match for the selected country first (falls back to top live world match)
  useEffect(() => {
    if (!visible || pinnedMatchId || !isOnline || userClearedMatchRef.current) {
      return;
    }

    let cancelled = false;
    setAutoLoading(true);

    const discoverTopMatch = async () => {
      try {
        const seriesRes = await fetchCricketSeries({ countryCode });
        if (cancelled) return;
        setProviderConfigured(seriesRes.providerConfigured);
        if (seriesRes.providerName) setProviderName(seriesRes.providerName);
        if (seriesRes.sourceUrls && seriesRes.sourceUrls.length > 0) {
          setSourceUrls(seriesRes.sourceUrls);
        }
        setSeriesList(seriesRes.series);

        if (!seriesRes.providerConfigured || seriesRes.series.length === 0) {
          return;
        }

        // Strongly prefer the player's selected country series if it has an active live match
        const countrySeries = seriesRes.series.find((s) => s.id === countrySeriesId);
        const preferredSeries =
          (countrySeries && countrySeries.status === 'live' ? countrySeries : null) ??
          countrySeries ??
          seriesRes.series.find((s) => s.status === 'live') ??
          seriesRes.series[0];

        if (!preferredSeries) return;
        setActiveTabSeriesId(preferredSeries.id);

        const matchesRes = await fetchCricketSeriesMatches(preferredSeries.id, { countryCode });
        if (cancelled) return;
        setSeriesMatches(matchesRes.matches);
        if (matchesRes.providerName) setProviderName(matchesRes.providerName);
        if (matchesRes.sourceUrls && matchesRes.sourceUrls.length > 0) {
          setSourceUrls(matchesRes.sourceUrls);
        }

        const topMatch =
          matchesRes.matches.find((m) => m.status === 'live') ?? matchesRes.matches[0];
        if (topMatch) {
          setAutoSelectedMatchId(topMatch.id);
          applyIncomingMatch(topMatch, matchesRes.dataFreshness);
        }
      } finally {
        if (!cancelled) {
          setAutoLoading(false);
        }
      }
    };

    void discoverTopMatch();
    return () => {
      cancelled = true;
    };
  }, [visible, pinnedMatchId, isOnline, countryCode, countrySeriesId, applyIncomingMatch]);

  // Load cached match immediately on mount/selection change, then stream or poll live updates
  useEffect(() => {
    if (!visible || !effectiveMatchId) {
      setSelectedMatch(null);
      setFreshness('unavailable');
      prevMatchRef.current = null;
      wasOfflineOrInitialRef.current = true;
      return;
    }

    let cancelled = false;
    wasOfflineOrInitialRef.current = true;

    const hydrateAndFetch = async () => {
      const cached = await getCachedSelectedMatch(effectiveMatchId);
      if (!cancelled && cached?.match) {
        applyIncomingMatch(cached.match, 'cached');
      }

      if (!isOnline) {
        return;
      }

      const liveRes = await fetchCricketMatchSummary(effectiveMatchId, cached?.match);
      if (cancelled) return;
      setProviderConfigured(liveRes.providerConfigured);
      if (liveRes.providerName) setProviderName(liveRes.providerName);
      if (liveRes.sourceUrls && liveRes.sourceUrls.length > 0) {
        setSourceUrls(liveRes.sourceUrls);
      }
      if (liveRes.match) {
        applyIncomingMatch(liveRes.match, liveRes.dataFreshness);
      }
    };

    void hydrateAndFetch();

    // Try SSE push channel first when online, with graceful polling fallback
    let eventSource: EventSource | null = null;
    let pollTimer: number | null = null;

    if (isOnline) {
      const sseUrl = resolveApiUrl(
        `/api/cricket/stream?matchId=${encodeURIComponent(effectiveMatchId)}`
      );
      if (sseUrl && typeof EventSource !== 'undefined') {
        try {
          eventSource = new EventSource(sseUrl);
          eventSource.addEventListener('score_update', (evt) => {
            if (cancelled) return;
            try {
              const parsed = JSON.parse((evt as MessageEvent).data) as {
                match?: CricketMatch | null;
                dataFreshness?: CricketDataFreshness;
                providerConfigured?: boolean;
              };
              if (typeof parsed.providerConfigured === 'boolean') {
                setProviderConfigured(parsed.providerConfigured);
              }
              if (parsed.match) {
                applyIncomingMatch(parsed.match, parsed.dataFreshness || 'fresh');
              }
            } catch {
              // Ignore malformed SSE frame
            }
          });
        } catch {
          eventSource = null;
        }
      }

      pollTimer = window.setInterval(() => {
        void fetchCricketMatchSummary(effectiveMatchId, prevMatchRef.current ?? undefined).then(
          (res) => {
            if (cancelled) return;
            setProviderConfigured(res.providerConfigured);
            if (res.providerName) setProviderName(res.providerName);
            if (res.sourceUrls && res.sourceUrls.length > 0) {
              setSourceUrls(res.sourceUrls);
            }
            if (res.match) {
              applyIncomingMatch(res.match, res.dataFreshness);
            }
          }
        );
      }, 30000);
    }

    return () => {
      cancelled = true;
      if (eventSource) eventSource.close();
      if (pollTimer) window.clearInterval(pollTimer);
    };
  }, [visible, effectiveMatchId, isOnline, applyIncomingMatch]);

  const loadSeriesAndMatches = useCallback(
    async (preferredSeriesId: string | null, targetCountryCode: string) => {
      setLoadingSelector(true);
      try {
        const res = await fetchCricketSeries({ countryCode: targetCountryCode });
        setProviderConfigured(res.providerConfigured);
        if (res.providerName) setProviderName(res.providerName);
        if (res.sourceUrls && res.sourceUrls.length > 0) {
          setSourceUrls(res.sourceUrls);
        }
        setSeriesList(res.series);

        const targetCountryTabId = `country_${targetCountryCode.toLowerCase()}`;
        const targetSeries =
          preferredSeriesId && res.series.some((s) => s.id === preferredSeriesId)
            ? preferredSeriesId
            : res.series.find((s) => s.id === targetCountryTabId)?.id ||
              res.series.find((s) => s.status === 'live')?.id ||
              res.series[0]?.id ||
              null;

        setActiveTabSeriesId(targetSeries);
        if (targetSeries && res.providerConfigured) {
          const mRes = await fetchCricketSeriesMatches(targetSeries, {
            countryCode: targetCountryCode,
          });
          setSeriesMatches(mRes.matches);
          if (mRes.sourceUrls && mRes.sourceUrls.length > 0) {
            setSourceUrls(mRes.sourceUrls);
          }
        } else {
          setSeriesMatches([]);
        }
      } finally {
        setLoadingSelector(false);
      }
    },
    []
  );

  const handleToggleSelector = () => {
    const nextOpen = !selectorOpen;
    setSelectorOpen(nextOpen);
    if (nextOpen) {
      void loadSeriesAndMatches(activeTabSeriesId || selectedSeriesId, countryCode);
    }
  };

  const handleSelectSeries = (seriesId: string) => {
    setActiveTabSeriesId(seriesId);
    onUpdatePreferences({ selectedSeriesId: seriesId });
    void fetchCricketSeriesMatches(seriesId, { countryCode }).then((res) => {
      setSeriesMatches(res.matches);
      if (res.sourceUrls && res.sourceUrls.length > 0) {
        setSourceUrls(res.sourceUrls);
      }
    });
  };

  const handleSelectCountry = (nextCode: string) => {
    const chosen = findCountryByCode(nextCode);
    userClearedMatchRef.current = false;
    setAutoSelectedMatchId(null);
    onUpdatePreferences({
      countryCode: chosen.code,
      countryName: chosen.name,
      selectedSeriesId: `country_${chosen.code.toLowerCase()}`,
      selectedMatchId: null,
    });
    void loadSeriesAndMatches(`country_${chosen.code.toLowerCase()}`, chosen.code);
  };

  const handleSelectMatch = (match: CricketMatch) => {
    userClearedMatchRef.current = false;
    setAutoSelectedMatchId(match.id);
    onUpdatePreferences({
      selectedSeriesId: activeTabSeriesId || match.seriesId || match.competitionId,
      selectedMatchId: match.id,
      showActiveGameTicker: true,
    });
    setSelectorOpen(false);
  };

  if (!isFeatureFlagEnabled()) {
    return null;
  }

  const badge = resolveTickerFreshnessBadge({
    match: selectedMatch,
    dataFreshness: freshness,
    isOnline,
  });

  const activeSources =
    selectedMatch?.sourceUrls && selectedMatch.sourceUrls.length > 0
      ? selectedMatch.sourceUrls
      : sourceUrls;
  const providerSubtitle = formatProviderBadge(providerName);
  const hasCountryTab = seriesList.some((s) => s.id === countrySeriesId);

  if (!visible) {
    return (
      <div
        data-no-gesture="true"
        className="w-full max-w-4xl mx-auto px-2 pb-1 flex justify-end"
      >
        <button
          type="button"
          onClick={() => onUpdatePreferences({ showActiveGameTicker: true })}
          onMouseDown={(e) => e.preventDefault()}
          className="inline-flex items-center gap-1 rounded-md border border-slate-700/70 bg-slate-900/80 px-2.5 py-1 text-[10px] font-mono text-slate-300 hover:text-cyan-200 cursor-pointer"
        >
          <Eye className="h-3 w-3" aria-hidden="true" />
          <span>Show Cricket Ticker</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-no-gesture="true"
      className="relative w-full max-w-4xl mx-auto px-2 pb-1.5 z-20"
      aria-label="Live Cricket Score Ticker"
    >
      <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-700/70 bg-slate-950/90 px-2.5 py-1 text-[11px] text-slate-200 backdrop-blur-sm">
        {/* Left: Status Badge + Compact Single-Match Score */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider shrink-0 ${
              badge === 'LIVE'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : badge === 'OFFLINE' || badge === 'LAST_UPDATED'
                ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                : 'bg-slate-800 text-slate-300 border border-slate-700'
            }`}
          >
            {badge === 'OFFLINE' ? (
              <WifiOff className="h-2.5 w-2.5" aria-hidden="true" />
            ) : (
              <Radio
                className={`h-2.5 w-2.5 ${badge === 'LIVE' ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
            )}
            <span>{badge.replace('_', ' ')}</span>
          </span>

          {selectedMatch ? (
            <div className="flex items-center gap-2 min-w-0 truncate">
              <span className="font-mono text-[10px] text-slate-400 hidden sm:inline shrink-0">
                {selectedMatch.competitionShortName}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 font-mono font-semibold transition-all duration-300 truncate ${
                  flashEvent !== 'none' ? EVENT_FLASH_STYLE[flashEvent] : 'text-slate-100'
                }`}
              >
                <span>
                  {selectedMatch.teamA.shortName}{' '}
                  {selectedMatch.teamA.score ? selectedMatch.teamA.score : '—'}
                  {selectedMatch.teamA.overs ? ` (${selectedMatch.teamA.overs})` : ''}
                </span>
                <span className="text-slate-400">vs</span>
                <span>
                  {selectedMatch.teamB.shortName}{' '}
                  {selectedMatch.teamB.score ? selectedMatch.teamB.score : ''}
                  {selectedMatch.teamB.overs ? ` (${selectedMatch.teamB.overs})` : ''}
                </span>
                {flashEvent !== 'none' && EVENT_LABEL[flashEvent] && (
                  <span className="ml-1 rounded bg-black/40 px-1 text-[9px] font-extrabold tracking-widest">
                    {EVENT_LABEL[flashEvent]}
                  </span>
                )}
              </span>
              {(badge === 'OFFLINE' || badge === 'LAST_UPDATED') && selectedMatch.lastUpdatedAt && (
                <span className="font-mono text-[10px] text-amber-300/90 hidden md:inline shrink-0">
                  Updated{' '}
                  {new Date(selectedMatch.lastUpdatedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              )}
            </div>
          ) : (
            <span className="font-mono text-[10px] text-slate-300 truncate">
              {autoLoading
                ? `Checking live ${countryInfo.name} cricket matches...`
                : providerConfigured
                ? `Select a live cricket match (${countryInfo.code})`
                : 'Cricket Ticker · Select Match'}
            </span>
          )}
        </div>

        {/* Right: Non-interrupting Selector & Hide controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleSelector}
            onMouseDown={(e) => e.preventDefault()}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-cyan-200 hover:border-cyan-500/50 cursor-pointer"
          >
            <span>{selectedMatch ? `${countryCode} · Switch` : 'Select Match'}</span>
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onUpdatePreferences({ showActiveGameTicker: false })}
            onMouseDown={(e) => e.preventDefault()}
            title="Hide cricket ticker"
            aria-label="Hide cricket ticker"
            className="rounded border border-slate-700/70 bg-slate-900 p-1 text-slate-300 hover:text-white cursor-pointer"
          >
            <EyeOff className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Lightweight Popover Selector (never pauses or resets active game) */}
      {selectorOpen && (
        <div
          data-no-gesture="true"
          className="absolute right-2 top-full mt-1 w-84 max-w-[calc(100vw-1rem)] rounded-xl border border-slate-700 bg-slate-900/95 p-3 shadow-2xl backdrop-blur-md z-30 text-xs text-slate-200"
        >
          <div className="flex items-center justify-between pb-2 border-b border-slate-800">
            <div>
              <span className="font-bold text-slate-100 block">Live Cricket Matches</span>
              {providerSubtitle && (
                <span className="text-[10px] font-mono text-emerald-300 block">
                  {providerSubtitle}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  void loadSeriesAndMatches(activeTabSeriesId || selectedSeriesId, countryCode)
                }
                onMouseDown={(e) => e.preventDefault()}
                className="p-1.5 text-slate-300 hover:text-cyan-300 cursor-pointer"
                title="Refresh matches"
                aria-label="Refresh cricket matches"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loadingSelector ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                onClick={() => setSelectorOpen(false)}
                onMouseDown={(e) => e.preventDefault()}
                className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
                title="Close selector"
                aria-label="Close cricket match selector"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Selected Country Filter (instant switch without leaving gameplay) */}
          <div className="mt-2 flex items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <label
              htmlFor="ticker-country-select"
              className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-300 shrink-0"
            >
              <Globe className="w-3 h-3 text-cyan-400" aria-hidden="true" />
              <span>Country:</span>
            </label>
            <select
              id="ticker-country-select"
              value={countryCode}
              onChange={(e) => handleSelectCountry(e.target.value)}
              className="flex-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-mono text-slate-100 focus:border-cyan-400 focus:outline-none"
            >
              {SUPPORTED_COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          {!providerConfigured ? (
            <div className="py-3 text-[11px] text-slate-300 leading-relaxed">
              No live cricket feed source is reachable right now. Live match scores are never
              fabricated. Your game continues uninterrupted.
            </div>
          ) : seriesList.length === 0 ? (
            <div className="py-3 text-[11px] text-slate-300">
              No active or live cricket matches were found right now. Tap refresh to check again.
            </div>
          ) : (
            <div className="mt-2 space-y-2">
              {!hasCountryTab && (
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-1 text-[10px] text-slate-300">
                  No active match for <strong>{countryInfo.name}</strong> right now — showing live
                  world matches below.
                </div>
              )}

              <div className="flex flex-wrap gap-1">
                {seriesList.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleSelectSeries(s.id)}
                    onMouseDown={(e) => e.preventDefault()}
                    className={`rounded-md border px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                      (activeTabSeriesId || seriesList[0]?.id) === s.id
                        ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:text-white'
                    }`}
                  >
                    {s.shortName} ({s.matchCount})
                  </button>
                ))}
              </div>

              <div className="max-h-44 overflow-y-auto space-y-1">
                {seriesMatches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectMatch(m)}
                    onMouseDown={(e) => e.preventDefault()}
                    className={`w-full text-left rounded-lg border px-2.5 py-1.5 transition-colors cursor-pointer ${
                      effectiveMatchId === m.id
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-100'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-600 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px] font-semibold">
                      <span className="truncate">
                        {m.teamA.shortName}
                        {m.teamA.score ? ` ${m.teamA.score}` : ''} vs {m.teamB.shortName}
                        {m.teamB.score ? ` ${m.teamB.score}` : ''}
                      </span>
                      <span
                        className={`text-[9px] uppercase font-bold shrink-0 ${
                          m.status === 'live' ? 'text-emerald-300' : 'text-slate-400'
                        }`}
                      >
                        {m.status}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-300 truncate">{m.statusText}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Official / Grounded Source Attribution */}
          {activeSources.length > 0 && (
            <div className="mt-2 pt-2 border-t border-slate-800 space-y-1">
              <span className="text-[9px] uppercase tracking-wider font-mono text-slate-400 block">
                Verified Sources
              </span>
              <div className="flex flex-wrap gap-1.5">
                {activeSources.slice(0, 3).map((src) => (
                  <a
                    key={src.uri}
                    href={src.uri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[10px] font-mono text-cyan-300 hover:text-cyan-200 underline underline-offset-2 max-w-[240px] truncate"
                  >
                    <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{src.title}</span>
                  </a>
                ))}
              </div>
            </div>
          )}

          {effectiveMatchId && (
            <div className="mt-2 pt-2 border-t border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  userClearedMatchRef.current = true;
                  setAutoSelectedMatchId(null);
                  onUpdatePreferences({ selectedMatchId: null });
                  setSelectorOpen(false);
                }}
                onMouseDown={(e) => e.preventDefault()}
                className="text-[10px] text-slate-400 hover:text-rose-300 cursor-pointer"
              >
                Clear Selected Match
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const ActiveGameCricketTicker: React.FC<ActiveGameCricketTickerProps> = (props) => (
  <CricketTickerErrorBoundary>
    <ActiveGameCricketTickerInner {...props} />
  </CricketTickerErrorBoundary>
);
