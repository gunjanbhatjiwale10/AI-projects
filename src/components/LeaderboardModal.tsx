/**
 * Tetris Arcade - High Score Leaderboard Modal
 * Multi-mode rankings, persistent storage, JSON export/import, and Hall of Fame.
 */

import React, { useState, useMemo } from 'react';
import { GameMode, ScoreEntry } from '../types/tetris';
import {
  getScoresByMode,
  resetScoresToDefault,
  clearAllScores,
  exportScoresAsJSON,
  importScoresFromJSON,
} from '../utils/leaderboard';
import { Trophy, X, Download, Upload, RotateCcw, Medal, Search, Check, User, Share2 } from 'lucide-react';
import { ThemeConfig } from '../utils/themes';
import { PixelAvatar } from './PixelAvatar';
import { soundEngine } from '../utils/soundEngine';

interface LeaderboardModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentMode: GameMode;
  themeConfig: ThemeConfig;
  highlightScoreId?: string;
  onOpenProfile?: () => void;
  onShareScore?: (entry: ScoreEntry) => void;
}

export const LeaderboardModal: React.FC<LeaderboardModalProps> = ({
  isOpen,
  onClose,
  currentMode: initialMode,
  themeConfig,
  highlightScoreId,
  onOpenProfile,
  onShareScore,
}) => {
  const [activeTab, setActiveTab] = useState<GameMode | 'all'>(initialMode);
  const [searchQuery, setSearchQuery] = useState('');
  const [copySuccess, setCopySuccess] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const isGameboy = themeConfig.id === 'gameboy';

  const scores = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const _ = refreshTrigger;
    if (activeTab === 'all') {
      return getScoresByMode();
    }
    return getScoresByMode(activeTab);
  }, [activeTab, refreshTrigger]);

  const filteredScores = useMemo(() => {
    if (!searchQuery.trim()) return scores;
    const q = searchQuery.toLowerCase();
    return scores.filter((s) => s.playerName.toLowerCase().includes(q));
  }, [scores, searchQuery]);

  if (!isOpen) return null;

  const formatDuration = (ms: number) => {
    const totalSecs = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    const hundredths = Math.floor((Math.max(0, ms) % 1000) / 10);
    return `${mins}m ${secs.toString().padStart(2, '0')}.${hundredths.toString().padStart(2, '0')}s`;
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
    if (window.confirm('Reset leaderboard to default Hall of Fame records?')) {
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
            <h2 className="text-base sm:text-lg font-bold font-arcade tracking-wide flex items-center">
              BLOCATO<span className="text-amber-400 text-xs ml-0.5">®</span> LEADERBOARD
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Tabs & Search */}
        <div className="px-4 py-3 border-b border-slate-800/60 flex flex-wrap items-center justify-between gap-3">
          {/* Tabs */}
          <div className="flex items-center gap-1 p-1 bg-slate-950/60 rounded-xl text-xs font-semibold">
            {(
              [
                { id: 'marathon', label: 'Marathon' },
                { id: 'sprint', label: 'Sprint (40L)' },
                { id: 'ultra', label: 'Ultra (2M)' },
                { id: 'all', label: 'All Modes' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  activeTab === tab.id
                    ? isGameboy
                      ? 'bg-[#2b3820] text-[#9ba87b]'
                      : 'bg-cyan-500 text-slate-950 shadow-sm shadow-cyan-500/20'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search bar */}
          <div className="relative flex-1 sm:flex-initial min-w-[160px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search player..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-slate-950/80 border border-slate-800 focus:border-cyan-500 focus:outline-none text-slate-200"
            />
          </div>
        </div>

        {/* Scores Table */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {filteredScores.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 italic">
              No high scores found in this category. Complete a game to set one!
            </div>
          ) : (
            <div className="w-full">
              {/* Table header */}
              <div className="grid grid-cols-12 gap-2 px-3 py-2 text-[11px] font-mono uppercase text-slate-400 border-b border-slate-800/60 font-semibold">
                <div className="col-span-1">#</div>
                <div className="col-span-4">Player</div>
                <div className="col-span-3 text-right">
                  {activeTab === 'sprint' ? 'Time / Score' : 'Score'}
                </div>
                <div className="col-span-2 text-right">Lines/Lvl</div>
                <div className="col-span-2 text-right">Date</div>
              </div>

              {/* Rows */}
              <div className="divide-y divide-slate-800/40">
                {filteredScores.map((entry, index) => {
                  const isHighlighted = entry.id === highlightScoreId;
                  const isTop3 = index < 3;
                  const rankBadge =
                    index === 0
                      ? '🥇'
                      : index === 1
                      ? '🥈'
                      : index === 2
                      ? '🥉'
                      : `${index + 1}`;

                  return (
                    <div
                      key={entry.id}
                      className={`grid grid-cols-12 gap-2 px-3 py-2.5 text-xs items-center rounded-lg transition-colors ${
                        isHighlighted
                          ? 'bg-cyan-500/15 border border-cyan-500/40 font-medium'
                          : 'hover:bg-slate-800/40'
                      }`}
                    >
                      {/* Rank */}
                      <div className="col-span-1 font-bold font-mono">
                        {isTop3 ? (
                          <span className="text-base">{rankBadge}</span>
                        ) : (
                          <span className="text-slate-400">{rankBadge}</span>
                        )}
                      </div>

                      {/* Player Name & Avatar */}
                      <div className="col-span-4 flex items-center gap-2 truncate">
                        <PixelAvatar avatar={entry.avatar} size="xs" />
                        <span className="font-semibold text-slate-200 truncate">
                          {entry.playerName}
                        </span>
                        {entry.isLocalPlayer && (
                          <span className="text-[9px] px-1 rounded bg-cyan-500/20 text-cyan-400 font-mono shrink-0">
                            YOU
                          </span>
                        )}
                      </div>

                      {/* Score / Time */}
                      <div className="col-span-3 text-right font-mono tabular-nums font-bold">
                        {activeTab === 'sprint' && entry.lines === 40 ? (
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

                      {/* Date & Interactive Share Action */}
                      <div className="col-span-2 flex items-center justify-end gap-1.5 font-mono text-[11px] text-slate-400">
                        <span className="hidden sm:inline truncate">{entry.date}</span>
                        {onShareScore && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              soundEngine.playButtonClick();
                              onShareScore(entry);
                            }}
                            title={`Share ${entry.playerName}'s score of ${entry.score.toLocaleString()}`}
                            className="p-1 rounded hover:bg-cyan-500/20 text-cyan-400 hover:text-cyan-300 transition-colors"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Import JSON Expandable Panel */}
        {showImport && (
          <div className="p-4 bg-slate-950 border-t border-slate-800">
            <label className="block text-xs font-semibold mb-1 text-slate-300">
              Paste JSON Leaderboard Data:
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
                onClick={() => setShowImport(false)}
                className="px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
              <button
                onClick={handleImportSubmit}
                className="px-3 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg"
              >
                Save Data
              </button>
            </div>
          </div>
        )}

        {/* Footer Actions: Export, Import, Reset */}
        <div className="p-3 sm:p-4 border-t border-slate-800/80 bg-slate-950/40 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              onClick={handleExport}
              title="Copy Leaderboard JSON to Clipboard"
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
              onClick={() => setShowImport(!showImport)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1.5 transition-colors font-medium"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import</span>
            </button>
            {onOpenProfile && (
              <button
                onClick={() => {
                  onOpenProfile();
                }}
                className="px-3 py-1.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 flex items-center gap-1.5 transition-colors font-medium"
              >
                <User className="w-3.5 h-3.5" />
                <span>My Profile & Avatar</span>
              </button>
            )}
          </div>

          <button
            onClick={handleReset}
            className="px-3 py-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 flex items-center gap-1.5 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Defaults</span>
          </button>
        </div>
      </div>
    </div>
  );
};
