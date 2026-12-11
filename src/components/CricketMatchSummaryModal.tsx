/**
 * Blocato® Arcade - Compact Cricket Match Summary Modal (PRS v1.2: FR-054)
 * Displays concise match summary only (teams, competition, score, status, freshness, timestamp).
 * Explicitly excludes full scorecards and ball-by-ball commentary.
 */

import React, { useEffect, useState } from 'react';
import { ExternalLink, X, RefreshCw } from 'lucide-react';
import type { CricketDataFreshness, CricketMatch } from '../types/cricket';
import { fetchCricketMatchSummary } from '../services/cricketService';
import type { ThemeConfig } from '../utils/themes';

interface CricketMatchSummaryModalProps {
  match: CricketMatch | null;
  initialFreshness: CricketDataFreshness;
  onClose: () => void;
  themeConfig: ThemeConfig;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Unavailable';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unavailable';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CricketMatchSummaryModal: React.FC<CricketMatchSummaryModalProps> = ({
  match,
  initialFreshness,
  onClose,
  themeConfig,
}) => {
  const [activeMatch, setActiveMatch] = useState<CricketMatch | null>(match);
  const [freshness, setFreshness] = useState<CricketDataFreshness>(initialFreshness);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    setActiveMatch(match);
    setFreshness(initialFreshness);
  }, [match, initialFreshness]);

  if (!activeMatch) return null;

  const isGameboy = themeConfig.id === 'gameboy';
  const freshnessLabel =
    freshness === 'fresh'
      ? 'LIVE'
      : freshness === 'cached'
      ? 'CACHED'
      : freshness === 'stale'
      ? 'STALE'
      : 'UNAVAILABLE';

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await fetchCricketMatchSummary(activeMatch.id, activeMatch);
      if (res.match) {
        setActiveMatch(res.match);
      }
      setFreshness(res.dataFreshness);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Cricket Match Summary"
    >
      <div
        className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden ${
          isGameboy
            ? 'bg-[#8b956d] border-2 border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider">
              <span
                className={
                  freshness === 'fresh'
                    ? 'text-emerald-400 font-bold'
                    : 'text-amber-400 font-bold'
                }
              >
                {freshnessLabel}
              </span>
              <span className="text-slate-600">·</span>
              <span className="text-cyan-400 font-bold">{activeMatch.competitionShortName}</span>
            </div>
            <h2 className="text-sm sm:text-base font-bold mt-0.5">
              {activeMatch.competitionName}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close match summary"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 min-w-[44px] min-h-[44px] flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary Scoreboard */}
        <div className="p-5 space-y-4">
          <div className="rounded-xl bg-slate-950/75 border border-slate-800 p-4 space-y-3 font-mono tabular-nums">
            <div className="flex items-baseline justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-100 truncate">
                  {activeMatch.teamA.name}
                </div>
                <div className="text-[11px] text-slate-400">{activeMatch.teamA.shortName}</div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-base font-bold text-slate-100">
                  {activeMatch.teamA.score || 'Yet to bat'}
                </div>
                {activeMatch.teamA.overs && (
                  <div className="text-[11px] text-slate-400">{activeMatch.teamA.overs} ov</div>
                )}
              </div>
            </div>

            <div className="border-t border-slate-800/80 pt-3 flex items-baseline justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-100 truncate">
                  {activeMatch.teamB.name}
                </div>
                <div className="text-[11px] text-slate-400">{activeMatch.teamB.shortName}</div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-base font-bold text-slate-100">
                  {activeMatch.teamB.score || 'Yet to bat'}
                </div>
                {activeMatch.teamB.overs && (
                  <div className="text-[11px] text-slate-400">{activeMatch.teamB.overs} ov</div>
                )}
              </div>
            </div>
          </div>

          {/* Match Status & Metadata */}
          <div className="space-y-1.5 text-xs">
            <p className="font-semibold text-slate-200">{activeMatch.statusText}</p>
            {activeMatch.venue && (
              <p className="text-slate-400">Venue: {activeMatch.venue}</p>
            )}
            <p className="text-[11px] font-mono text-slate-400 tabular-nums">
              Status: {freshnessLabel} · Last updated {formatDateTime(activeMatch.lastUpdatedAt)}
            </p>
            {activeMatch.sourceUrls && activeMatch.sourceUrls.length > 0 && (
              <div className="pt-2 border-t border-slate-800/80 space-y-1">
                <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block">
                  Verified Sources
                </span>
                <div className="flex flex-wrap gap-2">
                  {activeMatch.sourceUrls.slice(0, 4).map((src) => (
                    <a
                      key={src.uri}
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-mono text-cyan-300 hover:text-cyan-200 underline underline-offset-2"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{src.title}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-semibold flex items-center gap-1.5 min-h-[44px] transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh Summary'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold min-h-[44px] transition-colors"
          >
            Back to Arcade
          </button>
        </div>
      </div>
    </div>
  );
};
