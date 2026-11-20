/**
 * Blocato® Arcade - Home Screen Cricket Live-Score Ticker (PRS v1.2: FR-050 – FR-059)
 * Rendered strictly on the Home Screen directly above game-mode selection.
 * Never rendered during active gameplay. Hidden completely when no eligible live or cached match exists.
 */

import React from 'react';
import { ChevronRight } from 'lucide-react';
import type { CricketFeaturedResponse, CricketMatch } from '../types/cricket';
import type { ThemeConfig } from '../utils/themes';

interface CricketTickerProps {
  feed: CricketFeaturedResponse | null;
  onSelectMatch: (match: CricketMatch) => void;
  themeConfig: ThemeConfig;
}

function formatUpdatedTime(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const CricketTicker: React.FC<CricketTickerProps> = ({
  feed,
  onSelectMatch,
  themeConfig,
}) => {
  if (!feed || !feed.displayTicker || !Array.isArray(feed.matches) || feed.matches.length === 0) {
    return null;
  }

  const isGameboy = themeConfig.id === 'gameboy';
  const freshnessLabel =
    feed.dataFreshness === 'fresh'
      ? 'LIVE'
      : feed.dataFreshness === 'cached'
      ? 'CACHED'
      : 'STALE';

  const freshnessColorClass =
    feed.dataFreshness === 'fresh'
      ? isGameboy
        ? 'text-[#1e2816]'
        : 'text-emerald-400'
      : isGameboy
      ? 'text-[#2b3820]'
      : 'text-amber-400';

  const updatedTime = formatUpdatedTime(feed.lastUpdatedAt);

  return (
    <section
      aria-label="Live Cricket Scores"
      className={`rounded-2xl border p-3 sm:p-4 transition-colors ${
        isGameboy
          ? 'bg-[#8b956d] border-2 border-[#2b3820] text-[#1e2816]'
          : 'bg-slate-900/80 border-slate-800/90 text-slate-100'
      }`}
    >
      {/* Header Metadata Line (Zero-Pill Unboxed Format) */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 px-0.5 text-[11px] font-mono">
        <div className="flex items-center gap-2 uppercase tracking-wider font-bold">
          <span className={freshnessColorClass}>{freshnessLabel}</span>
          <span className="text-slate-600">·</span>
          <span className={isGameboy ? 'text-[#1e2816]' : 'text-slate-300'}>
            CRICKET SCORES
          </span>
          <span className="text-slate-600">·</span>
          <span className={isGameboy ? 'text-[#2b3820]' : 'text-slate-400'}>
            IPL &amp; ICC
          </span>
        </div>

        {updatedTime && (
          <span
            className={`tabular-nums ${
              isGameboy ? 'text-[#2b3820]' : 'text-slate-400'
            }`}
          >
            {feed.dataFreshness === 'fresh'
              ? `Updated ${updatedTime}`
              : `Last updated ${updatedTime}`}
          </span>
        )}
      </div>

      {/* Horizontal Scrollable Compact Match Strip */}
      <div className="flex gap-2.5 overflow-x-auto pb-1">
        {feed.matches.map((match) => (
          <button
            key={match.id}
            type="button"
            onClick={() => onSelectMatch(match)}
            className={`min-w-[240px] max-w-[300px] shrink-0 text-left rounded-xl border px-3 py-2.5 min-h-[44px] transition-colors flex flex-col justify-between gap-1.5 ${
              isGameboy
                ? 'bg-[#9ba87b] border-[#2b3820] hover:bg-[#7b855d]'
                : 'bg-slate-950/75 border-slate-800 hover:border-cyan-500/50 hover:bg-slate-900'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider">
              <span className={isGameboy ? 'text-[#2b3820] font-bold' : 'text-cyan-400 font-bold'}>
                {match.competitionShortName}
              </span>
              <span className={`font-bold ${freshnessColorClass}`}>
                {freshnessLabel}
              </span>
            </div>

            <div className="space-y-0.5 text-xs font-mono tabular-nums">
              <div className="flex items-center justify-between gap-3">
                <span className="font-bold truncate">{match.teamA.shortName}</span>
                <span className="font-bold">
                  {match.teamA.score || '—'}
                  {match.teamA.overs ? ` (${match.teamA.overs})` : ''}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="font-bold truncate">{match.teamB.shortName}</span>
                <span className="font-bold">
                  {match.teamB.score || '—'}
                  {match.teamB.overs ? ` (${match.teamB.overs})` : ''}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/70 text-[11px]">
              <span
                className={`truncate ${
                  isGameboy ? 'text-[#2b3820]' : 'text-slate-400'
                }`}
              >
                {match.statusText}
              </span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 text-cyan-400" />
            </div>
          </button>
        ))}
      </div>
    </section>
  );
};
