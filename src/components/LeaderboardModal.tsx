/**
 * Blocato® Arcade - High Score Leaderboard Modal (Sprint 4: US-015, US-016)
 * Separates Official Global (Server-Verified) rankings from Local & Legacy History,
 * clearly classifies Sample/Demo and Local/Unverified scores, and preserves JSON export/import.
 */

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { GameMode, ScoreEntry } from '../types/tetris';
import {
  getScoresByMode,
  resetScoresToDefault,
  exportScoresAsJSON,
  importScoresFromJSON,
} from '../utils/leaderboard';
import { fetchOfficialLeaderboard } from '../services/cloudService';
import {
  getLeaderboardCycleWindow,
  type LeaderboardCycle,
} from '../utils/leaderboardCycles';
import {
  Trophy,
  X,
  Download,
  Upload,
  RotateCcw,
  Search,
  Check,
  User,
  Share2,
  ShieldCheck,
  Globe,
  HardDrive,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { ThemeConfig } from '../utils/themes';
import { PixelAvatar } from './PixelAvatar';
import { soundEngine } from '../utils/soundEngine';
import { RELEASE_FEATURES } from '../config/releaseFeatures';

interface LeaderboardModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentMode: GameMode;
  themeConfig: ThemeConfig;
  highlightScoreId?: string;
  refreshToken?: number;
  onOpenProfile?: () => void;
  onShareScore?: (entry: ScoreEntry) => void;
}

type SourceTab = 'official' | 'local';
type OfficialMode = 'marathon' | 'sprint' | 'ultra';

const PAGE_SIZE = 15;

export const LeaderboardModal: React.FC<LeaderboardModalProps> = ({
  isOpen,
  onClose,
  currentMode: initialMode,
  themeConfig,
  highlightScoreId,
  refreshToken = 0,
  onOpenProfile,
  onShareScore,
}) => {
  const defaultOfficialMode: OfficialMode =
    initialMode === 'sprint' || initialMode === 'ultra' ? initialMode : 'marathon';

  const [sourceTab, setSourceTab] = useState<SourceTab>(
    RELEASE_FEATURES.externalLoginEnabled ? 'official' : 'local'
  );
  const [officialMode, setOfficialMode] = useState<OfficialMode>(defaultOfficialMode);
  const [officialCycle, setOfficialCycle] = useState<LeaderboardCycle>('all_time');
  const [localTab, setLocalTab] = useState<GameMode | 'all'>(initialMode);
  const [searchQuery, setSearchQuery] = useState('');
  const [copySuccess, setCopySuccess] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  // Official Leaderboard State
  const [officialEntries, setOfficialEntries] = useState<ScoreEntry[]>([]);
  const [officialPage, setOfficialPage] = useState(1);
  const [officialTotal, setOfficialTotal] = useState(0);
  const [officialHasMore, setOfficialHasMore] = useState(false);
  const [officialLoading, setOfficialLoading] = useState(false);
  const [officialError, setOfficialError] = useState<string | null>(null);
  const [officialFromCache, setOfficialFromCache] = useState(false);
  const [officialCachedAtMs, setOfficialCachedAtMs] = useState<number | undefined>(undefined);

  const isGameboy = themeConfig.id === 'gameboy';
  const activeCycleWindow = useMemo(
    () => getLeaderboardCycleWindow(officialCycle),
    [officialCycle]
  );

  const loadOfficialScores = useCallback(
    async (mode: OfficialMode, page: number, cycle: LeaderboardCycle) => {
      setOfficialLoading(true);
      setOfficialError(null);
      try {
        const result = await fetchOfficialLeaderboard(mode, page, PAGE_SIZE, cycle);
        setOfficialEntries(result.entries);
        setOfficialTotal(result.totalCount);
        setOfficialHasMore(result.hasMore);
        setOfficialFromCache(Boolean(result.fromCache));
        setOfficialCachedAtMs(result.cachedAtMs);
      } catch {
        setOfficialError(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? 'You are currently offline. Switch to Local & Legacy History to view saved device scores.'
            : 'Unable to load official rankings right now. Try refreshing in a moment.'
        );
        setOfficialEntries([]);
        setOfficialFromCache(true);
      } finally {
        setOfficialLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (isOpen) {
      const nextOfficialMode: OfficialMode =
        initialMode === 'sprint' || initialMode === 'ultra' ? initialMode : 'marathon';
      setOfficialMode(nextOfficialMode);
      setOfficialPage(1);
      setLocalTab(initialMode);
    }
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (isOpen && sourceTab === 'official') {
      void loadOfficialScores(officialMode, officialPage, officialCycle);
    }
  }, [isOpen, sourceTab, officialMode, officialPage, officialCycle, refreshToken, loadOfficialScores]);

  useEffect(() => {
    if (isOpen && refreshToken > 0) {
      setRefreshTrigger((t) => t + 1);
    }
  }, [isOpen, refreshToken]);

  const localScores = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const _ = refreshTrigger;
    if (localTab === 'all') {
      return getScoresByMode();
    }
    return getScoresByMode(localTab);
  }, [localTab, refreshTrigger]);

  const activeList = sourceTab === 'official' ? officialEntries : localScores;

  const filteredScores = useMemo(() => {
    if (!searchQuery.trim()) return activeList;
    const q = searchQuery.toLowerCase();
    return activeList.filter((s) => s.playerName.toLowerCase().includes(q));
  }, [activeList, searchQuery]);

  if (!isOpen) return null;

  const isSprintView =
    (sourceTab === 'official' && officialMode === 'sprint') ||
    (sourceTab === 'local' && localTab === 'sprint');

  const formatDuration = (ms: number) => {
    const totalSecs = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    const hundredths = Math.floor((Math.max(0, ms) % 1000) / 10);
    return `${mins}m ${secs.toString().padStart(2, '0')}.${hundredths
      .toString()
      .padStart(2, '0')}s`;
  };

  const renderStatusText = (entry: ScoreEntry) => {
    if (entry.validationStatus === 'verified') {
      return (
        <span className="text-[10px] font-mono text-emerald-400">
          Verified
        </span>
      );
    }
    if (entry.isSample || entry.validationStatus === 'sample_demo') {
      return (
        <span className="text-[10px] font-mono text-slate-500">
          Sample / Demo
        </span>
      );
    }
    if (entry.validationStatus === 'flagged') {
      return (
        <span className="text-[10px] font-mono text-amber-400">
          Flagged / Unverified
        </span>
      );
    }
    if (entry.validationStatus === 'local_migrated') {
      return (
        <span className="text-[10px] font-mono text-slate-400">
          Migrated / Unverified
        </span>
      );
    }
    return (
      <span className="text-[10px] font-mono text-amber-300/90">
        Pending Verification
      </span>
    );
  };

  const handleExport = () => {
    const json = exportScoresAsJSON();
    navigator.clipboard.writeText(json).then(() => {
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    });
  };

  const handleImportSubmit = () => {
    if (!importText.trim()) return;
    const success = importScoresFromJSON(importText);
    if (success) {
      setShowImport(false);
      setImportText('');
      setImportError(null);
      setRefreshTrigger((prev) => prev + 1);
    } else {
      setImportError('Invalid score data format. Please paste valid JSON.');
    }
  };

  const handleReset = () => {
    if (window.confirm('Reset local leaderboard to default sample Hall of Fame records?')) {
      resetScoresToDefault();
      setRefreshTrigger((prev) => prev + 1);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div
        className={`w-full max-w-2xl rounded-2xl flex flex-col max-h-[90vh] shadow-2xl overflow-hidden border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <Trophy className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-base sm:text-lg font-bold font-arcade tracking-wide flex items-center">
                BLOCATO<span className="text-amber-400 text-xs ml-0.5">®</span> LEADERBOARD
              </h2>
              <p className="text-[11px] text-slate-400 font-mono">
                {sourceTab === 'official'
                  ? 'Official Global · Server-verified Marathon, Sprint 40L & Ultra 2M · Revived runs marked'
                  : 'Local & Legacy History · Device runs (Pending Verification until synced) & Sample Hall of Fame'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Source Switcher: Official Global vs Local & Legacy */}
        <div className="px-4 pt-3 pb-2 border-b border-slate-800/60 flex flex-wrap items-center justify-between gap-2 bg-slate-950/40">
          <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-xl border border-slate-800 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                setSourceTab('official');
                setOfficialPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors ${
                sourceTab === 'official'
                  ? 'bg-emerald-500 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Official Global</span>
            </button>
            <button
              type="button"
              onClick={() => {
                soundEngine.playButtonClick();
                setSourceTab('local');
              }}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors ${
                sourceTab === 'local'
                  ? 'bg-cyan-500 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Local & Legacy</span>
            </button>
          </div>

          {sourceTab === 'official' && (
            <div className="flex items-center gap-2">
              <span
                className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  officialFromCache
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                    : 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                }`}
              >
                {officialFromCache
                  ? officialCachedAtMs
                    ? `CACHED / OFFLINE · ${new Date(officialCachedAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                    : 'CACHED / OFFLINE'
                  : 'LIVE'}
              </span>
              <button
                type="button"
                onClick={() => void loadOfficialScores(officialMode, officialPage, officialCycle)}
                disabled={officialLoading}
                className="px-2.5 py-1.5 rounded-lg text-xs text-slate-300 hover:text-cyan-300 hover:bg-slate-800 flex items-center gap-1.5 font-mono transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${officialLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          )}
        </div>

        {/* Phase 5: Competitive Cycle Selector (All-Time / Weekly UTC / Monthly UTC) */}
        {sourceTab === 'official' && (
          <div className="px-4 py-2 border-b border-slate-800/60 bg-slate-950/30 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1" role="tablist" aria-label="Leaderboard Cycle">
              {(
                [
                  { id: 'all_time', label: 'All-Time' },
                  { id: 'weekly', label: 'Weekly (UTC)' },
                  { id: 'monthly', label: 'Monthly (UTC)' },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={officialCycle === c.id}
                  onClick={() => {
                    soundEngine.playButtonClick();
                    setOfficialCycle(c.id);
                    setOfficialPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                    officialCycle === c.id
                      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              {activeCycleWindow.resetLabel}
            </span>
          </div>
        )}

        {/* Mode Tabs & Search */}
        <div className="px-4 py-3 border-b border-slate-800/60 flex flex-wrap items-center justify-between gap-3">
          {sourceTab === 'official' ? (
            <div className="flex items-center gap-1 p-1 bg-slate-950/60 rounded-xl text-xs font-semibold">
              {(
                [
                  { id: 'marathon', label: 'Marathon' },
                  { id: 'sprint', label: 'Sprint (40L)' },
                  { id: 'ultra', label: 'Ultra (2M)' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setOfficialMode(tab.id);
                    setOfficialPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-lg transition-colors ${
                    officialMode === tab.id
                      ? isGameboy
                        ? 'bg-[#2b3820] text-[#9ba87b]'
                        : 'bg-cyan-500 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-1 p-1 bg-slate-950/60 rounded-xl text-xs font-semibold">
              {(
                [
                  { id: 'marathon', label: 'Marathon' },
                  { id: 'sprint', label: 'Sprint (40L)' },
                  { id: 'ultra', label: 'Ultra (2M)' },
                  { id: 'all', label: 'All' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setLocalTab(tab.id)}
                  className={`px-3 py-1.5 rounded-lg transition-colors ${
                    localTab === tab.id
                      ? isGameboy
                        ? 'bg-[#2b3820] text-[#9ba87b]'
                        : 'bg-cyan-500 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {/* Search bar */}
          <div className="relative flex-1 sm:flex-initial min-w-[160px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Filter player..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-slate-950/80 border border-slate-800 focus:border-cyan-500 focus:outline-none text-slate-200"
            />
          </div>
        </div>

        {/* Scores Table */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {sourceTab === 'official' && officialLoading ? (
            <div className="py-12 text-center text-xs text-slate-400 font-mono">
              Loading verified global rankings...
            </div>
          ) : sourceTab === 'official' && officialError ? (
            <div className="py-10 px-4 text-center space-y-2">
              <AlertCircle className="w-6 h-6 text-amber-400 mx-auto" />
              <p className="text-xs text-slate-300">{officialError}</p>
            </div>
          ) : filteredScores.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <ShieldCheck className="w-7 h-7 text-slate-600 mx-auto" />
              <p className="text-sm text-slate-400">
                {sourceTab === 'official'
                  ? RELEASE_FEATURES.externalLoginEnabled
                    ? `No verified ${officialMode} scores recorded yet. Sign in and finish a run to claim #1!`
                    : `Global cloud leaderboards will arrive in an upcoming update. Switch to Local & Legacy History to view your saved ${officialMode} scores!`
                  : 'No local scores found in this category.'}
              </p>
              {sourceTab === 'official' && (
                <p className="text-[11px] text-slate-500 font-mono">
                  {RELEASE_FEATURES.externalLoginEnabled
                    ? 'Zen mode & unverified guest runs are excluded from official global tables.'
                    : 'Your local high scores are saved automatically on this device across all 4 modes.'}
                </p>
              )}
            </div>
          ) : (
            <div className="w-full">
              {/* Table header */}
              <div className="grid grid-cols-12 gap-2 px-3 py-2 text-[11px] font-mono uppercase text-slate-400 border-b border-slate-800/60 font-semibold">
                <div className="col-span-1">#</div>
                <div className="col-span-5">Player</div>
                <div className="col-span-3 text-right">
                  {isSprintView ? 'Time / Score' : 'Score'}
                </div>
                <div className="col-span-2 text-right">Lines/Lvl</div>
                <div className="col-span-1 text-right">Share</div>
              </div>

              {/* Rows */}
              <div className="divide-y divide-slate-800/40">
                {filteredScores.map((entry, index) => {
                  const absoluteRank =
                    sourceTab === 'official'
                      ? (officialPage - 1) * PAGE_SIZE + index + 1
                      : index + 1;
                  const isHighlighted = entry.id === highlightScoreId;
                  const rankDisplay =
                    absoluteRank === 1
                      ? '🥇'
                      : absoluteRank === 2
                      ? '🥈'
                      : absoluteRank === 3
                      ? '🥉'
                      : `${absoluteRank}`;

                  return (
                    <div
                      key={entry.id}
                      className={`grid grid-cols-12 gap-2 px-3 py-2.5 text-xs items-center rounded-lg transition-colors ${
                        isHighlighted
                          ? 'bg-cyan-500/15 border border-cyan-500/40'
                          : 'hover:bg-slate-800/40'
                      }`}
                    >
                      {/* Rank */}
                      <div className="col-span-1 font-bold font-mono tabular-nums">
                        {absoluteRank <= 3 ? (
                          <span className="text-base">{rankDisplay}</span>
                        ) : (
                          <span className="text-slate-400">{rankDisplay}</span>
                        )}
                      </div>

                      {/* Player Name, Avatar & Clean Inline Status */}
                      <div className="col-span-5 flex items-center gap-2 min-w-0">
                        <PixelAvatar avatar={entry.avatar} size="xs" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-slate-200 truncate">
                              {entry.playerName}
                            </span>
                            {entry.isLocalPlayer && (
                              <span className="text-[10px] font-mono text-cyan-400 shrink-0">
                                · YOU
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500">
                            {renderStatusText(entry)}
                            {(entry.revived || (entry.reviveCount ?? 0) > 0) && (
                              <span className="text-[10px] font-mono font-semibold text-amber-400">
                                · Revived
                              </span>
                            )}
                            {entry.date && <span>· {entry.date}</span>}
                          </div>
                        </div>
                      </div>

                      {/* Score / Time */}
                      <div className="col-span-3 text-right font-mono tabular-nums font-bold">
                        {isSprintView && entry.lines >= 40 ? (
                          <div className="text-cyan-400">
                            {formatDuration(entry.timeMs)}
                            <div className="text-[10px] text-slate-400 font-normal">
                              {entry.score.toLocaleString()} pts
                            </div>
                          </div>
                        ) : (
                          <span className="text-amber-400">
                            {entry.score.toLocaleString()}
                          </span>
                        )}
                      </div>

                      {/* Lines & Level */}
                      <div className="col-span-2 text-right font-mono tabular-nums text-slate-300">
                        {entry.lines} <span className="text-slate-500">/ Lv</span>
                        {entry.level}
                      </div>

                      {/* Share Action */}
                      <div className="col-span-1 flex items-center justify-end">
                        {onShareScore && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              soundEngine.playButtonClick();
                              onShareScore(entry);
                            }}
                            title={`Share ${entry.playerName}'s score`}
                            className="p-1.5 rounded hover:bg-cyan-500/20 text-cyan-400 hover:text-cyan-300 transition-colors"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Official Pagination Controls */}
              {sourceTab === 'official' && officialTotal > PAGE_SIZE && (
                <div className="flex items-center justify-between pt-3 mt-2 border-t border-slate-800/60 text-xs font-mono text-slate-400">
                  <span>
                    Page {officialPage} · {officialTotal} verified run{officialTotal === 1 ? '' : 's'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={officialPage <= 1 || officialLoading}
                      onClick={() => setOfficialPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 flex items-center gap-1"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>
                    <button
                      type="button"
                      disabled={!officialHasMore || officialLoading}
                      onClick={() => setOfficialPage((p) => p + 1)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 flex items-center gap-1"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Import JSON Expandable Panel (Local Tab) */}
        {showImport && sourceTab === 'local' && (
          <div className="p-4 bg-slate-950 border-t border-slate-800">
            <label className="block text-xs font-semibold mb-1 text-slate-300">
              Paste Local JSON Score History (imported scores remain Local / Unverified):
            </label>
            <textarea
              rows={3}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder='[{"playerName": "TetraMaster", "score": 150000, ...}]'
              className="w-full p-2 text-xs font-mono bg-slate-900 border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-cyan-500 mb-2"
            />
            {importError && (
              <div className="text-xs text-rose-400 mb-2">{importError}</div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleImportSubmit}
                className="px-3 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg"
              >
                Import Local Data
              </button>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="p-3 sm:p-4 border-t border-slate-800/80 bg-slate-950/40 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            {sourceTab === 'local' && (
              <>
                <button
                  type="button"
                  onClick={handleExport}
                  title="Copy Local Leaderboard JSON to Clipboard"
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1.5 transition-colors font-medium"
                >
                  {copySuccess ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-400">Copied!</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      <span>Export JSON</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShowImport(!showImport)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1.5 transition-colors font-medium"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import</span>
                </button>
              </>
            )}

            {onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                className="px-3 py-1.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 flex items-center gap-1.5 transition-colors font-medium"
              >
                <User className="w-3.5 h-3.5" />
                <span>My Profile & Avatar</span>
              </button>
            )}
          </div>

          {sourceTab === 'local' ? (
            <button
              type="button"
              onClick={handleReset}
              className="px-3 py-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 flex items-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Samples</span>
            </button>
          ) : (
            <span className="text-[11px] font-mono text-slate-500">
              Line-wipe ruleset · Revived runs marked · Zen excluded
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
