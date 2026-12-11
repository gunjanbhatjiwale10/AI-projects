/**
 * Blocato® Arcade — Admin Operations Dashboard
 *
 * Auto-unlocked strictly for server-verified admin operators.
 * Houses:
 * 1. Global Overview & Player Activity Directory
 * 2. Sync & System Health (including SyncStatusBar diagnostics hidden from regular players)
 * 3. Competitive Celebration Push Broadcaster (with live preview)
 * 4. Player Feedback Inbox (filter, search, status updates, admin notes)
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  X,
  RefreshCw,
  Users,
  Activity,
  Megaphone,
  MessageSquare,
  ShieldCheck,
  Search,
  Star,
  Trash2,
  StopCircle,
  CheckCircle2,
  AlertCircle,
  Send,
  Coins,
  Trophy,
  Server,
} from 'lucide-react';
import type { GameMode } from '../types/tetris';
import {
  fetchAdminOverview,
  fetchAdminCelebrations,
  publishAdminCelebration,
  deleteAdminCelebration,
  fetchAdminFeedback,
  updateAdminFeedback,
  type ClientAdminOverviewResponse,
  type ClientCelebrationBroadcast,
  type ClientCelebrationStyle,
  type ClientFeedbackCategory,
  type ClientFeedbackStatus,
  type ClientPlayerFeedbackEntry,
} from '../services/cloudService';
import { SyncStatusBar } from './SyncStatusBar';
import { CelebrationBanner } from './CelebrationBanner';
import { GAME_MODE_RULES } from '../config/gameplayConfig';

type AdminTab = 'overview' | 'sync' | 'celebrations' | 'feedback';

interface AdminDashboardModalProps {
  isOpen: boolean;
  onClose: () => void;
  adminEmail: string | null;
  onCelebrationsChanged?: () => void;
}

const CELEBRATION_PRESETS: Array<{
  label: string;
  title: string;
  message: string;
  style: ClientCelebrationStyle;
  mode?: GameMode;
}> = [
  {
    label: 'Champion Spotlight',
    title: 'New Arena Leader!',
    message: 'A new top run just set the pace on the global leaderboard. Drop in and claim the crown!',
    style: 'gold',
    mode: 'marathon',
  },
  {
    label: 'Sprint Rush',
    title: '40-Line Speed Challenge',
    message: 'Sprint 40L competition is heating up. Clock your cleanest 40-line finish today!',
    style: 'cyan',
    mode: 'sprint',
  },
  {
    label: 'Weekend Push',
    title: 'Weekend Rank Climb',
    message: 'Two minutes on the clock in Ultra 2M — stack your combos and lock a verified leaderboard score!',
    style: 'emerald',
    mode: 'ultra',
  },
];

function formatRelativeTime(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export const AdminDashboardModal: React.FC<AdminDashboardModalProps> = ({
  isOpen,
  onClose,
  adminEmail,
  onCelebrationsChanged,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Overview & Health state
  const [overviewData, setOverviewData] = useState<ClientAdminOverviewResponse | null>(null);
  const [playerQuery, setPlayerQuery] = useState<string>('');

  // Celebrations state
  const [broadcasts, setBroadcasts] = useState<ClientCelebrationBroadcast[]>([]);
  const [celTitle, setCelTitle] = useState<string>('');
  const [celMessage, setCelMessage] = useState<string>('');
  const [celPlayer, setCelPlayer] = useState<string>('');
  const [celScore, setCelScore] = useState<string>('');
  const [celMode, setCelMode] = useState<GameMode | ''>('marathon');
  const [celStyle, setCelStyle] = useState<ClientCelebrationStyle>('gold');
  const [celDurationHours, setCelDurationHours] = useState<number>(24);
  const [publishing, setPublishing] = useState<boolean>(false);
  const [celNotice, setCelNotice] = useState<string | null>(null);

  // Feedback Inbox state
  const [feedbackEntries, setFeedbackEntries] = useState<ClientPlayerFeedbackEntry[]>([]);
  const [feedbackCounts, setFeedbackCounts] = useState({
    total: 0,
    new: 0,
    reviewed: 0,
    resolved: 0,
  });
  const [feedbackStatusFilter, setFeedbackStatusFilter] = useState<'all' | ClientFeedbackStatus>('all');
  const [feedbackCategoryFilter, setFeedbackCategoryFilter] = useState<'all' | ClientFeedbackCategory>('all');
  const [feedbackSearch, setFeedbackSearch] = useState<string>('');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [updatingFeedbackId, setUpdatingFeedbackId] = useState<string | null>(null);

  const loadAllAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [ov, cels, fb] = await Promise.all([
      fetchAdminOverview(),
      fetchAdminCelebrations(),
      fetchAdminFeedback(),
    ]);
    if (!ov.ok) {
      setError(ov.error || 'Unable to load admin operations data.');
    } else {
      setOverviewData(ov);
    }
    if (cels.ok) {
      setBroadcasts(cels.broadcasts);
    }
    if (fb.ok) {
      setFeedbackEntries(fb.entries);
      setFeedbackCounts(fb.counts);
      const nextDrafts: Record<string, string> = {};
      for (const entry of fb.entries) {
        nextDrafts[entry.id] = entry.adminNote || '';
      }
      setNoteDrafts(nextDrafts);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (isOpen) {
      void loadAllAdminData();
    }
  }, [isOpen, loadAllAdminData]);

  const filteredPlayers = useMemo(() => {
    const players = overviewData?.overview?.recentPlayers ?? [];
    const q = playerQuery.trim().toLowerCase();
    if (!q) return players;
    return players.filter(
      (p) =>
        p.displayName.toLowerCase().includes(q) ||
        p.userKey.toLowerCase().includes(q) ||
        (p.bestMode && p.bestMode.toLowerCase().includes(q))
    );
  }, [overviewData?.overview?.recentPlayers, playerQuery]);

  const filteredFeedback = useMemo(() => {
    const q = feedbackSearch.trim().toLowerCase();
    return feedbackEntries.filter((entry) => {
      if (feedbackStatusFilter !== 'all' && entry.status !== feedbackStatusFilter) return false;
      if (feedbackCategoryFilter !== 'all' && entry.category !== feedbackCategoryFilter) return false;
      if (
        q &&
        !entry.message.toLowerCase().includes(q) &&
        !entry.playerName.toLowerCase().includes(q) &&
        !(entry.adminNote || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [feedbackEntries, feedbackStatusFilter, feedbackCategoryFilter, feedbackSearch]);

  if (!isOpen) return null;

  const overview = overviewData?.overview;
  const health = overviewData?.health;
  const reconciliation = overviewData?.reconciliation;

  const previewBroadcast: ClientCelebrationBroadcast | null =
    celTitle.trim().length >= 2 || celMessage.trim().length >= 2
      ? {
          id: 'preview_only',
          title: celTitle.trim() || 'Celebration Title',
          message: celMessage.trim() || 'Your competitive announcement appears here.',
          highlightPlayerName: celPlayer.trim() || undefined,
          highlightScore: celScore.trim() ? Number(celScore) || undefined : undefined,
          mode: celMode || undefined,
          style: celStyle,
          active: true,
          createdAtMs: Date.now(),
          expiresAtMs: Date.now() + celDurationHours * 3600 * 1000,
          createdBy: adminEmail || 'Admin',
        }
      : null;

  const handlePublishCelebration = async (e: React.FormEvent) => {
    e.preventDefault();
    setCelNotice(null);
    if (celTitle.trim().length < 2 || celMessage.trim().length < 2) {
      setCelNotice('Title and message are required.');
      return;
    }
    setPublishing(true);
    const parsedScore = celScore.trim() ? Number(celScore) : undefined;
    const res = await publishAdminCelebration({
      title: celTitle.trim(),
      message: celMessage.trim(),
      highlightPlayerName: celPlayer.trim() || undefined,
      highlightScore:
        typeof parsedScore === 'number' && Number.isFinite(parsedScore) && parsedScore > 0
          ? parsedScore
          : undefined,
      mode: celMode || undefined,
      style: celStyle,
      durationHours: celDurationHours,
    });
    setPublishing(false);

    if (!res.ok) {
      setCelNotice(res.error || 'Failed to publish celebration.');
      return;
    }

    setCelTitle('');
    setCelMessage('');
    setCelPlayer('');
    setCelScore('');
    setCelNotice('Celebration push published to all players.');
    await loadAllAdminData();
    onCelebrationsChanged?.();
  };

  const handleRemoveBroadcast = async (id: string, hard: boolean) => {
    const res = await deleteAdminCelebration(id, hard);
    if (res.ok) {
      await loadAllAdminData();
      onCelebrationsChanged?.();
    }
  };

  const handleUpdateFeedback = async (id: string, status: ClientFeedbackStatus) => {
    setUpdatingFeedbackId(id);
    const res = await updateAdminFeedback(id, {
      status,
      adminNote: noteDrafts[id] ?? '',
    });
    setUpdatingFeedbackId(null);
    if (res.ok && res.entry) {
      setFeedbackEntries((prev) => prev.map((e) => (e.id === id ? res.entry! : e)));
      await loadAllAdminData();
    }
  };

  const navItems: Array<{
    id: AdminTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }> = [
    { id: 'overview', label: 'Overview & Players', icon: Users },
    { id: 'sync', label: 'Sync & Health', icon: Activity },
    {
      id: 'celebrations',
      label: 'Celebration Push',
      icon: Megaphone,
      count: overview?.activeCelebrationsCount,
    },
    {
      id: 'feedback',
      label: 'Feedback Inbox',
      icon: MessageSquare,
      count: feedbackCounts.new,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-md flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Admin Operations Console"
    >
      {/* Top Bar */}
      <div className="shrink-0 border-b border-slate-800 bg-slate-950 px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <ShieldCheck className="w-5 h-5 text-cyan-400 shrink-0" />
          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-bold text-slate-100 truncate">
              Blocato Admin Operations
            </h1>
            <p className="text-[11px] font-mono text-slate-400 truncate">
              Verified operator{adminEmail ? ` · ${adminEmail}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAllAdminData()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Admin Console"
            className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body Layout */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
        {/* Navigation Rail / Mobile Tabs */}
        <nav
          aria-label="Admin sections"
          className="shrink-0 md:w-56 border-b md:border-b-0 md:border-r border-slate-800 bg-slate-950/70 p-2 sm:p-3 flex md:flex-col gap-1 overflow-x-auto"
        >
          {navItems.map(({ id, label, icon: Icon, count }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-between gap-2 whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{label}</span>
                </span>
                {typeof count === 'number' && count > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-amber-300">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Main Workspace */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-6xl mx-auto space-y-6">
            {error && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* TAB 1: GLOBAL OVERVIEW & PLAYERS */}
            {activeTab === 'overview' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-slate-100">Global Overview</h2>
                    <p className="text-xs text-slate-400">
                      Live aggregated metrics across durable sessions, wallets, and verified leaderboards.
                    </p>
                  </div>
                  {overview?.generatedAtIso && (
                    <span className="text-[11px] font-mono text-slate-500">
                      Updated {new Date(overview.generatedAtIso).toLocaleTimeString()}
                    </span>
                  )}
                </div>

                {/* KPI Grid */}
                <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                  {[
                    {
                      label: 'Total Players',
                      value: overview?.totalUniqueUsers ?? 0,
                      accent: 'text-slate-100',
                    },
                    {
                      label: 'Active (24h)',
                      value: overview?.activeUsers24h ?? 0,
                      accent: 'text-emerald-400',
                    },
                    {
                      label: 'Active (7d)',
                      value: overview?.activeUsers7d ?? 0,
                      accent: 'text-cyan-400',
                    },
                    {
                      label: 'Verified Games',
                      value: overview?.totalVerifiedScores ?? 0,
                      accent: 'text-slate-100',
                    },
                    {
                      label: 'Gold Coins',
                      value: overview?.totalGoldCoinsInCirculation ?? 0,
                      accent: 'text-amber-400',
                    },
                    {
                      label: 'Unread Feedback',
                      value: overview?.unreadFeedbackCount ?? 0,
                      accent:
                        (overview?.unreadFeedbackCount ?? 0) > 0
                          ? 'text-amber-300'
                          : 'text-slate-400',
                    },
                  ].map((kpi) => (
                    <div
                      key={kpi.label}
                      className="p-4 rounded-xl bg-slate-900 border border-slate-800"
                    >
                      <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                        {kpi.label}
                      </div>
                      <div
                        className={`text-2xl font-bold font-mono tabular-nums mt-1 ${kpi.accent}`}
                      >
                        {kpi.value.toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Mode Breakdown Strip */}
                <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    <Trophy className="w-4 h-4 text-amber-400" />
                    <span>Verified Runs by Mode</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-6 text-xs font-mono tabular-nums">
                    <span>
                      <span className="text-slate-400">Marathon: </span>
                      <strong className="text-cyan-300">
                        {(overview?.modeBreakdown.marathon ?? 0).toLocaleString()}
                      </strong>
                    </span>
                    <span>
                      <span className="text-slate-400">Sprint 40L: </span>
                      <strong className="text-amber-300">
                        {(overview?.modeBreakdown.sprint ?? 0).toLocaleString()}
                      </strong>
                    </span>
                    <span>
                      <span className="text-slate-400">Ultra 2M: </span>
                      <strong className="text-pink-300">
                        {(overview?.modeBreakdown.ultra ?? 0).toLocaleString()}
                      </strong>
                    </span>
                    <span>
                      <span className="text-slate-400">Sessions Started: </span>
                      <strong className="text-slate-100">
                        {(overview?.totalSessionsStarted ?? 0).toLocaleString()}
                      </strong>
                    </span>
                  </div>
                </div>

                {/* Global Players Table */}
                <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
                  <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-100">
                        Global Player Activity
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        Showing up to 100 most recently active players (IDs masked for privacy).
                      </p>
                    </div>
                    <div className="relative w-full sm:w-64">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={playerQuery}
                        onChange={(e) => setPlayerQuery(e.target.value)}
                        placeholder="Search player or mode..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-400">
                          <th className="py-2.5 px-4">Player</th>
                          <th className="py-2.5 px-4">Best Score</th>
                          <th className="py-2.5 px-4">Mode</th>
                          <th className="py-2.5 px-4 text-right">Verified</th>
                          <th className="py-2.5 px-4 text-right">Sessions</th>
                          <th className="py-2.5 px-4 text-right">Coins</th>
                          <th className="py-2.5 px-4 text-right">Last Active</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {filteredPlayers.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-8 text-center text-slate-500">
                              {loading ? 'Loading global player data...' : 'No matching players recorded yet.'}
                            </td>
                          </tr>
                        ) : (
                          filteredPlayers.map((player) => (
                            <tr key={player.userKey} className="hover:bg-slate-800/40">
                              <td className="py-2.5 px-4">
                                <div className="font-semibold text-slate-100">
                                  {player.displayName}
                                </div>
                                <div className="text-[10px] font-mono text-slate-500">
                                  {player.userKey}
                                </div>
                              </td>
                              <td className="py-2.5 px-4 font-mono font-bold text-amber-300 tabular-nums">
                                {player.bestScore.toLocaleString()}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-slate-300">
                                {player.bestMode ? GAME_MODE_RULES[player.bestMode].label : '—'}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                                {player.verifiedGames}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400">
                                {player.sessionsStarted}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-300">
                                <span className="inline-flex items-center gap-1 justify-end">
                                  <Coins className="w-3 h-3 text-amber-400" />
                                  {player.coinBalance.toLocaleString()}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono text-slate-400">
                                {formatRelativeTime(player.lastActiveMs)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: SYNC & SYSTEM HEALTH */}
            {activeTab === 'sync' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-lg font-bold text-slate-100">Sync &amp; System Health</h2>
                  <p className="text-xs text-slate-400">
                    Client sync queue recovery, server storage health, and reward settlement invariants (hidden from regular players).
                  </p>
                </div>

                {/* Embedded Client Sync Bar & Full Sync Recovery Panel */}
                <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                  <div className="text-xs font-mono uppercase tracking-wider text-slate-400">
                    Live Device &amp; API Sync Monitor
                  </div>
                  <SyncStatusBar isSignedIn={true} />
                </div>

                {/* Server Health & Storage */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                        <Server className="w-3.5 h-3.5 text-cyan-400" />
                        Backend API
                      </span>
                      <span
                        className={`text-xs font-mono font-bold ${
                          health?.ok ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {health?.ok ? 'Healthy' : 'Unavailable'}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-slate-300 space-y-1">
                      <div>API Version: {health?.apiVersion || '—'}</div>
                      <div>Build: {health?.buildId || '—'}</div>
                      <div>Uptime: {typeof health?.uptimeSec === 'number' ? `${health.uptimeSec}s` : '—'}</div>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono uppercase tracking-wider text-slate-400">
                        Durable Storage
                      </span>
                      <span
                        className={`text-xs font-mono font-bold ${
                          health?.storage?.durableStorageActive ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      >
                        {health?.storage?.durableStorageActive ? 'Active' : 'Local'}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-slate-300 space-y-1">
                      <div>Runtime: {health?.storage?.runtime || 'node-server'}</div>
                      <div>
                        Netlify Blobs:{' '}
                        {health?.storage?.netlifyBlobsAvailable ? 'Connected' : 'Not active (local)'}
                      </div>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono uppercase tracking-wider text-slate-400">
                        Reward Reconciliation
                      </span>
                      <span
                        className={`text-xs font-mono font-bold ${
                          (reconciliation?.invariantViolations ?? 0) === 0
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {(reconciliation?.invariantViolations ?? 0) === 0
                          ? 'Invariants OK'
                          : `${reconciliation?.invariantViolations} Issue(s)`}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-slate-300 space-y-1 tabular-nums">
                      <div>Credited: {reconciliation?.creditedSettlements ?? 0}</div>
                      <div>Pending: {reconciliation?.pendingSettlements ?? 0}</div>
                      <div>Failed: {reconciliation?.failedSettlements ?? 0}</div>
                    </div>
                  </div>
                </div>

                {/* Server Observability Counters */}
                {health?.counters && (
                  <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                    <h3 className="text-xs font-mono uppercase tracking-wider text-slate-400 mb-3">
                      Server Telemetry Counters
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                      {Object.entries(health.counters).map(([key, value]) => (
                        <div
                          key={key}
                          className="p-2.5 rounded-lg bg-slate-950 border border-slate-800/80 flex items-center justify-between gap-2"
                        >
                          <span className="text-slate-400 truncate">{key.replace(/_/g, ' ')}</span>
                          <span className="text-slate-100 font-bold shrink-0">
                            {Number(value).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: CELEBRATION PUSH BROADCASTER */}
            {activeTab === 'celebrations' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-lg font-bold text-slate-100">
                    Competitive Celebration Push
                  </h2>
                  <p className="text-xs text-slate-400">
                    Broadcast milestone celebrations and leaderboard spotlights to players on Home &amp; Game Over (never interrupts active drops).
                  </p>
                </div>

                {/* Quick Presets */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400 mr-1">
                    Quick Presets:
                  </span>
                  {CELEBRATION_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setCelTitle(preset.title);
                        setCelMessage(preset.message);
                        setCelStyle(preset.style);
                        setCelMode(preset.mode || '');
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 whitespace-nowrap cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Composer Form */}
                  <form
                    onSubmit={handlePublishCelebration}
                    className="p-5 rounded-xl bg-slate-900 border border-slate-800 space-y-4"
                  >
                    <h3 className="text-sm font-bold text-slate-100">Create Celebration Push</h3>

                    <div>
                      <label className="block text-xs text-slate-300 mb-1">Title *</label>
                      <input
                        type="text"
                        maxLength={80}
                        value={celTitle}
                        onChange={(e) => setCelTitle(e.target.value)}
                        placeholder="e.g. New Marathon Champion!"
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-cyan-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs text-slate-300 mb-1">Message *</label>
                      <textarea
                        rows={3}
                        maxLength={240}
                        value={celMessage}
                        onChange={(e) => setCelMessage(e.target.value)}
                        placeholder="Challenge players to beat the record or join today's push..."
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-cyan-500 resize-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-slate-300 mb-1">
                          Featured Player (optional)
                        </label>
                        <input
                          type="text"
                          maxLength={30}
                          value={celPlayer}
                          onChange={(e) => setCelPlayer(e.target.value)}
                          placeholder="Player name"
                          className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-cyan-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-300 mb-1">
                          Target Score (optional)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={50000000}
                          value={celScore}
                          onChange={(e) => setCelScore(e.target.value)}
                          placeholder="e.g. 25000"
                          className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-slate-100 font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs text-slate-300 mb-1">Mode</label>
                        <select
                          value={celMode}
                          onChange={(e) => setCelMode(e.target.value as GameMode | '')}
                          className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
                        >
                          <option value="">All Modes</option>
                          <option value="marathon">Marathon</option>
                          <option value="sprint">Sprint 40L</option>
                          <option value="ultra">Ultra 2M</option>
                          <option value="zen">Zen</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs text-slate-300 mb-1">Accent</label>
                        <select
                          value={celStyle}
                          onChange={(e) => setCelStyle(e.target.value as ClientCelebrationStyle)}
                          className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
                        >
                          <option value="gold">Gold Trophy</option>
                          <option value="cyan">Cyan Arcade</option>
                          <option value="emerald">Emerald Surge</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs text-slate-300 mb-1">Duration</label>
                        <select
                          value={celDurationHours}
                          onChange={(e) => setCelDurationHours(Number(e.target.value))}
                          className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
                        >
                          <option value={6}>6 hours</option>
                          <option value={24}>24 hours</option>
                          <option value={48}>48 hours</option>
                          <option value={72}>3 days</option>
                          <option value={168}>7 days</option>
                        </select>
                      </div>
                    </div>

                    {celNotice && (
                      <div className="text-xs font-mono text-cyan-300">{celNotice}</div>
                    )}

                    <button
                      type="submit"
                      disabled={publishing}
                      className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-slate-950 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{publishing ? 'Publishing...' : 'Push Celebration to Players'}</span>
                    </button>
                  </form>

                  {/* Live Preview + Broadcast History */}
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <div className="text-xs font-mono uppercase tracking-wider text-slate-400">
                        Live Player Preview
                      </div>
                      {previewBroadcast ? (
                        <CelebrationBanner
                          celebration={previewBroadcast}
                          soundEnabled={false}
                          onDismiss={() => {}}
                        />
                      ) : (
                        <div className="p-6 rounded-xl bg-slate-900 border border-dashed border-slate-800 text-center text-xs text-slate-500">
                          Start typing or select a preset to preview how players see this celebration.
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
                      <div className="px-4 py-3 border-b border-slate-800 text-xs font-bold text-slate-200">
                        Active &amp; Past Broadcasts ({broadcasts.length})
                      </div>
                      <div className="divide-y divide-slate-800/80 max-h-80 overflow-y-auto">
                        {broadcasts.length === 0 ? (
                          <div className="p-6 text-center text-xs text-slate-500">
                            No celebration pushes published yet.
                          </div>
                        ) : (
                          broadcasts.map((b) => {
                            const isLive = b.active && b.expiresAtMs > Date.now();
                            return (
                              <div key={b.id} className="p-3.5 flex items-start justify-between gap-3">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 text-[11px] font-mono">
                                    <span
                                      className={
                                        isLive
                                          ? 'text-emerald-400 font-bold'
                                          : 'text-slate-500'
                                      }
                                    >
                                      {isLive ? 'LIVE' : 'ENDED'}
                                    </span>
                                    <span className="text-slate-600">·</span>
                                    <span className="text-slate-400">
                                      {formatRelativeTime(b.createdAtMs)}
                                    </span>
                                  </div>
                                  <div className="text-xs font-bold text-slate-100 mt-0.5 truncate">
                                    {b.title}
                                  </div>
                                  <div className="text-xs text-slate-400 line-clamp-2 mt-0.5">
                                    {b.message}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {isLive && (
                                    <button
                                      type="button"
                                      onClick={() => void handleRemoveBroadcast(b.id, false)}
                                      title="End celebration now"
                                      className="p-1.5 rounded-lg text-amber-300 hover:bg-slate-800 cursor-pointer"
                                    >
                                      <StopCircle className="w-4 h-4" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void handleRemoveBroadcast(b.id, true)}
                                    title="Delete permanently"
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: FEEDBACK INBOX */}
            {activeTab === 'feedback' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-100">Player Feedback Inbox</h2>
                    <p className="text-xs text-slate-400">
                      Review ratings, gameplay suggestions, and bug reports submitted by players.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={feedbackSearch}
                        onChange={(e) => setFeedbackSearch(e.target.value)}
                        placeholder="Search messages..."
                        className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                    <select
                      value={feedbackCategoryFilter}
                      onChange={(e) =>
                        setFeedbackCategoryFilter(e.target.value as 'all' | ClientFeedbackCategory)
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-200"
                    >
                      <option value="all">All Topics</option>
                      <option value="gameplay">Gameplay</option>
                      <option value="rewards">Rewards</option>
                      <option value="idea">Feature Idea</option>
                      <option value="bug">Bug Report</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                </div>

                {/* Status Filter Bar */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: `All (${feedbackCounts.total})` },
                      { id: 'new', label: `New (${feedbackCounts.new})` },
                      { id: 'reviewed', label: `Reviewed (${feedbackCounts.reviewed})` },
                      { id: 'resolved', label: `Resolved (${feedbackCounts.resolved})` },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFeedbackStatusFilter(item.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap cursor-pointer ${
                        feedbackStatusFilter === item.id
                          ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {/* Feedback List */}
                <div className="space-y-3">
                  {filteredFeedback.length === 0 ? (
                    <div className="p-8 rounded-xl bg-slate-900 border border-slate-800 text-center text-xs text-slate-500">
                      No player feedback matches the selected filters yet.
                    </div>
                  ) : (
                    filteredFeedback.map((entry) => (
                      <div
                        key={entry.id}
                        className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-slate-100">{entry.playerName}</span>
                            <span className="text-slate-600">·</span>
                            <span className="font-mono uppercase text-[11px] text-cyan-300">
                              {entry.category}
                            </span>
                            {entry.mode && (
                              <>
                                <span className="text-slate-600">·</span>
                                <span className="font-mono text-[11px] text-slate-400">
                                  {GAME_MODE_RULES[entry.mode].label}
                                  {typeof entry.lastScore === 'number'
                                    ? ` (${entry.lastScore.toLocaleString()} pts)`
                                    : ''}
                                </span>
                              </>
                            )}
                            <span className="text-slate-600">·</span>
                            <span className="font-mono text-[11px] text-slate-500">
                              {formatRelativeTime(entry.createdAtMs)}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <div className="flex items-center gap-0.5" aria-label={`${entry.rating} out of 5 stars`}>
                              {[1, 2, 3, 4, 5].map((s) => (
                                <Star
                                  key={s}
                                  className={`w-3.5 h-3.5 ${
                                    s <= entry.rating
                                      ? 'text-amber-400 fill-amber-400'
                                      : 'text-slate-700'
                                  }`}
                                />
                              ))}
                            </div>
                            <span
                              className={`text-[11px] font-mono font-bold uppercase ${
                                entry.status === 'resolved'
                                  ? 'text-emerald-400'
                                  : entry.status === 'reviewed'
                                  ? 'text-cyan-400'
                                  : 'text-amber-300'
                              }`}
                            >
                              {entry.status}
                            </span>
                          </div>
                        </div>

                        <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                          {entry.message}
                        </p>

                        <div className="pt-2 border-t border-slate-800/80 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <input
                            type="text"
                            maxLength={300}
                            value={noteDrafts[entry.id] ?? ''}
                            onChange={(e) =>
                              setNoteDrafts((prev) => ({
                                ...prev,
                                [entry.id]: e.target.value,
                              }))
                            }
                            placeholder="Optional admin note..."
                            className="flex-1 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                          />
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={updatingFeedbackId === entry.id}
                              onClick={() => void handleUpdateFeedback(entry.id, 'reviewed')}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-cyan-300 whitespace-nowrap cursor-pointer disabled:opacity-60"
                            >
                              Mark Reviewed
                            </button>
                            <button
                              type="button"
                              disabled={updatingFeedbackId === entry.id}
                              onClick={() => void handleUpdateFeedback(entry.id, 'resolved')}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-60"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Resolve</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
