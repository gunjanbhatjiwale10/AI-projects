/**
 * Tetris Arcade - Main Application Entry Point
 * Complete Guideline Mechanics, SRS, Procedural Audio, Touch D-Pad, and High Score Leaderboard.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ActivePiece,
  BoardMatrix,
  GameMode,
  GameSettings,
  GameStats as GameStatsType,
  GameStatus,
  Point,
  TetrominoType,
  ThemeId,
  UserProfile,
} from './types/tetris';
import {
  BOARD_COLS,
  BOARD_TOTAL_ROWS,
  BUFFER_ROWS,
  BagRandomizer,
  calculateScore,
  clearLinesFromMatrix,
  createEmptyBoard,
  findCompletedLines,
  getDropInterval,
  getGhostPosition,
  getSpawnPosition,
  isTSpinMove,
  isValidPosition,
  lockPieceToMatrix,
  tryRotate,
} from './utils/tetrisLogic';
import { soundEngine } from './utils/soundEngine';
import {
  getScoresByMode,
  getLocalPlayerScoresOnly,
  saveScoreEntry,
  getSavedPlayerName,
} from './utils/leaderboard';
import { getUserProfile } from './utils/avatars';
import { AuthUser, ShareScoreData } from './types/auth';
import {
  subscribeToAuthChanges,
  refreshEmailVerificationStatus,
  signOutUser,
} from './utils/auth';
import {
  initNativeShell,
  registerNativeAppLifecycleHandler,
  registerNativeBackButtonHandler,
} from './utils/nativeBridge';
import { THEMES } from './utils/themes';
import {
  migrateLegacyLocalStorageToIndexedDb,
  generateIdempotencyKey,
  idbSetKv,
} from './storage/indexedDb';
import { syncQueue, type SyncStatusSnapshot } from './sync/syncQueue';
import {
  claimGameCoinReward,
  fetchActiveCelebrations,
  fetchAdminMe,
  fetchCoinWalletWithStatus,
  fetchLiveOpsSnapshotWithStatus,
  fetchProgression,
  loadCricketPreferencesFromCloud,
  reconcileRewardSettlementApi,
  requestSessionRevive,
  sendTelemetryEvent,
  startCompetitiveSession,
  type ActiveCompetitiveSession,
  type ClientCelebrationBroadcast,
  type ClientCoinRewardResponse,
  type ClientLiveOpsSnapshot,
  type ClientMilestoneStatus,
  type ClientRewardSettlementSummary,
  type LiveOpsLoadState,
} from './services/cloudService';
import type { ClearEvent, PiecePlacement } from './server/antiCheat';
import type {
  AchievementProgressView,
  ProgressionSnapshot,
} from './server/progressionStore';
import { COIN_ECONOMY_CONFIG } from './config/gameplayConfig';
import { RELEASE_FEATURES } from './config/releaseFeatures';
import type { BoostType } from './config/v27RulesetConfig';
import {
  applyDeterministicReviveRecovery,
  evaluateSlowMotionMilestone,
  executeHoldTransition,
  type SlowMotionEvent,
} from './utils/gameplayEnhancements';
import {
  activateBoostInState,
  applyStackShieldRecovery,
  buildRowCollapsePlan,
  createInitialBoostSessionState,
  createInitialConsecutiveStreakState,
  createRescueActivePiece,
  evaluateConsecutiveClearBonus,
  getRescueBrickGhostPosition,
  hasStackDangerHeight,
  isValidRescueBrickPosition,
  lockRescueBrickToMatrix,
  resolveUnifiedGravityModifier,
  syncSeededRescueMilestones,
  tickBoostSessionState,
  type BoostSessionState,
  type ConsecutiveClearStreakState,
  type RescueBrickEvent,
} from './utils/v27Gameplay';
import {
  buildGhostCheckpointsFromRun,
  evaluateGhostPaceDelta,
  type PersonalBestGhostRecord,
} from './utils/leaderboardCycles';
import {
  getLocalPersonalBestGhost,
  saveLocalPersonalBestGhostIfBetter,
} from './utils/localProgression';
import type {
  CricketFeaturedResponse,
  CricketMatch,
  CricketPreferences,
} from './types/cricket';
import {
  getCricketPreferences,
  hydrateCricketPreferencesFromIdb,
  saveCricketPreferences,
} from './services/cricketPreferences';
import { fetchFeaturedCricketMatches } from './services/cricketService';
import {
  MAX_FREE_GUEST_GAMES,
  evaluateGuestGameStart,
  persistGuestGameStartAcrossStores,
  readSyncLocalGuestCount,
  reconcileAllGuestQuotaStores,
  reconcileMonotonicGuestCount,
  shouldEngageGuestHardLock,
} from './utils/guestQuota';

import { Header } from './components/Header';
import { TetrisBoard } from './components/TetrisBoard';
import { HoldQueue } from './components/HoldQueue';
import { NextQueue } from './components/NextQueue';
import { GameStats } from './components/GameStats';
import { TouchControls } from './components/TouchControls';
import { LeaderboardModal } from './components/LeaderboardModal';
import { GameOverModal } from './components/GameOverModal';
import { ProfileModal } from './components/ProfileModal';
import { AuthModal } from './components/AuthModal';
import { GuestMigrationModal } from './components/GuestMigrationModal';
import { ScoreShareModal } from './components/ScoreShareModal';
import { SettingsModal } from './components/SettingsModal';
import { HowToPlayModal } from './components/HowToPlayModal';
import { InstallAppModal } from './components/InstallAppModal';
import { HomeScreen, type HomeLiveOpsSummary } from './components/HomeScreen';
import { LoadingScreen } from './components/LoadingScreen';
import { DailyChallengeModal } from './components/DailyChallengeModal';
import { TermsModal } from './components/TermsModal';
import { GameDetailsModal } from './components/GameDetailsModal';
import { CricketMatchSummaryModal } from './components/CricketMatchSummaryModal';
import { ActiveGameCricketTicker } from './components/ActiveGameCricketTicker';
import { MidGameBoostBar } from './components/MidGameBoostBar';
import { refreshSignedOfflineBootstrap } from './services/offlineConfigService';
import {
  ProgressionHubModal,
  type ProgressionTab,
} from './components/ProgressionHubModal';
import { FeedbackModal } from './components/FeedbackModal';
import { AdminDashboardModal } from './components/AdminDashboardModal';
import {
  Home,
  SlidersHorizontal,
  Pause,
  Play,
  RotateCcw,
  Maximize2,
  Minimize2,
  Gamepad2,
} from 'lucide-react';
import { useViewportFit } from './hooks/useViewportFit';
import {
  TouchGestureRecognizer,
  isInteractiveTouchTarget,
} from './utils/touchGestures';
import { getDailyChallenge, recordChallengeProgress } from './utils/dailyChallenge';
import { DailyChallenge, Badge } from './types/challenge';

const DEFAULT_SETTINGS: GameSettings = {
  soundVolume: 0.5,
  musicVolume: 0.35,
  soundEnabled: true,
  musicEnabled: true,
  musicMode: 'menu_only',
  aiVoiceEnabled: true,
  ghostPiece: true,
  enablePersonalBestGhost: true,
  gridLines: true,
  screenShake: true,
  hapticFeedback: true,
  theme: 'neon',
  das: 150,
  arr: 40,
  touchLayout: 'split',
  touchControlsVisibility: 'auto',
  gestureControls: true,
  highContrast: false,
  largeText: false,
  reducedMotion: 'system',
  keyBindings: {
    moveLeft: 'ArrowLeft',
    moveRight: 'ArrowRight',
    softDrop: 'ArrowDown',
    hardDrop: 'Space',
    rotateCW: 'ArrowUp',
    rotateCCW: 'KeyZ',
    hold: 'KeyC',
    pause: 'KeyP',
    restart: 'KeyR',
  },
};

const INITIAL_STATS: GameStatsType = {
  score: 0,
  lines: 0,
  level: 1,
  combo: -1,
  backToBack: false,
  singles: 0,
  doubles: 0,
  triples: 0,
  tetrises: 0,
  tSpins: 0,
  maxCombo: 0,
  piecesDropped: 0,
  timeElapsed: 0,
  consecutiveBonusTotal: 0,
  quadStreak: 0,
  tripleStreak: 0,
  maxQuadStreak: 0,
  maxTripleStreak: 0,
  rescueBricksUsed: 0,
  boostsUsed: 0,
};

export default function App() {
  // Settings State
  const [settings, setSettings] = useState<GameSettings>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('tetris_arcade_settings_v1');
        if (stored) return { ...DEFAULT_SETTINGS, ...JSON.parse(stored) };
      } catch {
        // fallback
      }
    }
    return DEFAULT_SETTINGS;
  });

  // Game Core States
  const [gameMode, setGameMode] = useState<GameMode>('marathon');
  const [gameStatus, setGameStatus] = useState<GameStatus>('idle');
  const [board, setBoard] = useState<BoardMatrix>(() => createEmptyBoard());
  const [activePiece, setActivePiece] = useState<ActivePiece | null>(null);
  const [holdPiece, setHoldPiece] = useState<TetrominoType | null>(null);
  const [canHold, setCanHold] = useState(true);
  const [stats, setStats] = useState<GameStatsType>(INITIAL_STATS);
  const [clearingRows, setClearingRows] = useState<number[]>([]);
  const [screenShake, setScreenShake] = useState(false);
  const [floatingText, setFloatingText] = useState<{
    id: string;
    text: string;
    subtext?: string;
    color: string;
  } | null>(null);

  // User Profile, Avatar & Cricket Preferences State
  const [userProfile, setUserProfile] = useState<UserProfile>(() => getUserProfile());
  const [cricketPreferences, setCricketPreferences] = useState<CricketPreferences>(() =>
    getCricketPreferences()
  );
  const [cricketFeed, setCricketFeed] = useState<CricketFeaturedResponse | null>(null);
  const [selectedCricketMatch, setSelectedCricketMatch] = useState<CricketMatch | null>(null);

  // Authentication State (Real Firebase Auth: Google, Apple, Facebook, X & Email/Password)
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [isGuestMigrationOpen, setIsGuestMigrationOpen] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>(() => syncQueue.getStatus());

  // Interactive Score Share State
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [shareData, setShareData] = useState<ShareScoreData>({
    playerName: userProfile.name,
    avatar: userProfile.avatar,
    score: 0,
    lines: 0,
    level: 1,
    mode: 'marathon',
  });

  // Modals & Navigation Views
  const [currentView, setCurrentView] = useState<'home' | 'game'>('home');
  const [srAnnouncement, setSrAnnouncement] = useState<string>('');
  const [touchModeHintVisible, setTouchModeHintVisible] = useState(false);
  const hasShownTouchHintRef = useRef(false);
  const touchHintTimerRef = useRef<number | null>(null);
  const gameStageRef = useRef<HTMLElement | null>(null);
  const viewportFit = useViewportFit(
    gameStageRef,
    settings.touchControlsVisibility ?? 'auto',
    currentView === 'game'
  );

  // Resolve effective reduced motion (manual toggle or OS preference)
  const isReducedMotion = React.useMemo(() => {
    if (settings.reducedMotion === 'on') return true;
    if (settings.reducedMotion === 'off') return false;
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }, [settings.reducedMotion]);

  // Sync accessibility modes to root HTML dataset for instant CSS updates
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.highContrast = settings.highContrast ? 'true' : 'false';
    root.dataset.largeText = settings.largeText ? 'true' : 'false';
    if (settings.reducedMotion === 'on') {
      root.dataset.reducedMotion = 'true';
    } else if (settings.reducedMotion === 'off') {
      root.dataset.reducedMotion = 'false';
    } else {
      delete root.dataset.reducedMotion;
    }
  }, [settings.highContrast, settings.largeText, settings.reducedMotion]);

  const [isLoadingScreenOpen, setIsLoadingScreenOpen] = useState(true);
  const [dailyChallenge, setDailyChallenge] = useState<DailyChallenge>(() => getDailyChallenge());
  const [isChallengeOpen, setIsChallengeOpen] = useState(false);
  const [isLeaderboardOpen, setIsLeaderboardOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isInstallOpen, setIsInstallOpen] = useState(false);
  const [isGameDetailsOpen, setIsGameDetailsOpen] = useState(false);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [activeCelebrations, setActiveCelebrations] = useState<ClientCelebrationBroadcast[]>([]);
  const [dismissedCelebrationIds, setDismissedCelebrationIds] = useState<string[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem('blocato_dismissed_celebrations_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
        }
      } catch {
        // ignore
      }
    }
    return [];
  });
  const [lastSavedScoreId, setLastSavedScoreId] = useState<string | undefined>();
  const [leaderboardRefreshToken, setLeaderboardRefreshToken] = useState<number>(0);

  // Terms & Conditions Agreement State
  const [hasAgreedToTerms, setHasAgreedToTerms] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('blocato_terms_agreed_v1') === 'true';
    }
    return false;
  });
  const [isTermsOpen, setIsTermsOpen] = useState(false);
  const [pendingModeStart, setPendingModeStart] = useState<GameMode | null>(null);

  // Guest games limit tracker (2 free games consumed immediately on start; mandatory Sign-In lock thereafter)
  const [authHydrated, setAuthHydrated] = useState(false);
  const [guestGamesCount, setGuestGamesCount] = useState<number>(() => readSyncLocalGuestCount());
  const guestGamesCountRef = useRef<number>(guestGamesCount);
  guestGamesCountRef.current = guestGamesCount;
  const [activeGuestRunInProgress, setActiveGuestRunInProgress] = useState(false);
  const activeGuestRunInProgressRef = useRef<boolean>(false);
  activeGuestRunInProgressRef.current = activeGuestRunInProgress;
  const [isAuthMandatory, setIsAuthMandatory] = useState(false);

  const isGuestHardLocked =
    RELEASE_FEATURES.enforceGuestGameLimit &&
    shouldEngageGuestHardLock({
      authHydrated,
      isAuthenticated: Boolean(currentUser),
      guestGamesUsed: guestGamesCount,
      activeGuestRunInProgress,
    });

  // v1.4 Gameplay Enhancements State (FE-001 Slow-Motion, FE-002 Wallet & Revive, FE-007 Pause, FE-008 Summary)
  const [pauseReason, setPauseReason] = useState<'manual' | 'background' | null>(null);
  const [slowMotionRemainingMs, setSlowMotionRemainingMs] = useState<number>(0);
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const walletBalanceRef = useRef<number | null>(null);
  walletBalanceRef.current = walletBalance;
  const [walletStale, setWalletStale] = useState<boolean>(false);
  const [walletReviveCost, setWalletReviveCost] = useState<number>(COIN_ECONOMY_CONFIG.reviveCostCoins);
  const walletReviveCostRef = useRef<number>(COIN_ECONOMY_CONFIG.reviveCostCoins);
  walletReviveCostRef.current = walletReviveCost;
  const [walletMilestones, setWalletMilestones] = useState<ClientMilestoneStatus[]>([]);
  const [lastCoinReward, setLastCoinReward] = useState<ClientCoinRewardResponse | null>(null);
  const [lastRewardSettlement, setLastRewardSettlement] =
    useState<ClientRewardSettlementSummary | null>(null);
  const [pendingSettlementCount, setPendingSettlementCount] = useState<number>(0);
  const [reconcilingReward, setReconcilingReward] = useState<boolean>(false);
  const [reviveUsed, setReviveUsed] = useState<boolean>(false);
  const [reviveTransactionId, setReviveTransactionId] = useState<string | null>(null);
  const [reviveLoading, setReviveLoading] = useState<boolean>(false);
  const [reviveError, setReviveError] = useState<string | null>(null);
  const [lastGameOverReason, setLastGameOverReason] = useState<'top_out' | 'sprint_complete' | 'ultra_timeout' | null>(null);
  const [previousBestScore, setPreviousBestScore] = useState<number>(0);
  const [sessionUnlockedBadges, setSessionUnlockedBadges] = useState<Badge[]>([]);

  // v2.0 / v2.1 / v2.5 Engagement, Progression, Live-Ops, Cosmetic Shop & Personal-Best Ghost State
  const [progressionSnapshot, setProgressionSnapshot] = useState<ProgressionSnapshot | null>(null);
  const [liveOpsSnapshot, setLiveOpsSnapshot] = useState<ClientLiveOpsSnapshot | null>(null);
  const [liveOpsLoadError, setLiveOpsLoadError] = useState<string | null>(null);
  const [liveOpsLoadState, setLiveOpsLoadState] = useState<LiveOpsLoadState>('unauthenticated');
  const [isProgressionOpen, setIsProgressionOpen] = useState(false);
  const [progressionInitialTab, setProgressionInitialTab] = useState<ProgressionTab>('lucky_draw');
  const [newlyUnlockedAchievements, setNewlyUnlockedAchievements] = useState<AchievementProgressView[]>([]);
  const [localGhostVersion, setLocalGhostVersion] = useState(0);
  const progressionRef = useRef<ProgressionSnapshot | null>(null);
  progressionRef.current = progressionSnapshot;

  // Refs for loop, physics & competitive session anti-cheat
  const bagRef = useRef<BagRandomizer>(new BagRandomizer());
  const nextQueueRef = useRef<TetrominoType[]>([]);
  const [nextQueueDisplay, setNextQueueDisplay] = useState<TetrominoType[]>([]);
  const lockTimerRef = useRef<number | null>(null);
  const lineClearTimerRef = useRef<number | null>(null);
  const lockResetsCountRef = useRef(0);
  const lastMoveWasRotateRef = useRef(false);
  const dropTimerRef = useRef<number | null>(null);
  const gameClockRef = useRef<number | null>(null);
  const gameStartTimeRef = useRef<number>(0);
  const pauseStartedAtRef = useRef<number | null>(null);
  const pausedDurationMsRef = useRef<number>(0);
  const slowMotionRemainingRef = useRef<number>(0);
  const slowMotionFactorRef = useRef<number>(1);
  const triggeredSlowMoMilestonesRef = useRef<number[]>([]);
  const slowMotionEventsRef = useRef<SlowMotionEvent[]>([]);
  // v2.7 Gameplay Enhancements State & Refs (FE-039..FE-042)
  const [boostState, setBoostState] = useState<BoostSessionState>(() =>
    createInitialBoostSessionState('marathon', 1)
  );
  const boostStateRef = useRef<BoostSessionState>(boostState);
  boostStateRef.current = boostState;
  const streakStateRef = useRef<ConsecutiveClearStreakState>(
    createInitialConsecutiveStreakState()
  );
  const rescueBrickEventsRef = useRef<RescueBrickEvent[]>([]);
  const standardPiecesLockedRef = useRef<number>(0);
  const suspendedStandardPieceRef = useRef<TetrominoType | null>(null);
  const activeRescueSourceRef = useRef<'seeded_milestone' | 'gap_repair_boost' | null>(null);
  const activeRescueMilestoneRef = useRef<number | undefined>(undefined);
  const [collapseVisualSalt, setCollapseVisualSalt] = useState<number>(1);
  const collapseVisualSaltRef = useRef<number>(1);
  const [collapseSessionKey, setCollapseSessionKey] = useState<number>(0);
  const [settleShiftByVisibleRow, setSettleShiftByVisibleRow] = useState<
    Record<number, number> | null
  >(null);
  const [settleDurationMs, setSettleDurationMs] = useState<number>(220);
  const settleTimerRef = useRef<number | null>(null);
  const reviveUsedRef = useRef<boolean>(false);
  const reviveTransactionIdRef = useRef<string | null>(null);
  const pendingRevivePieceTypeRef = useRef<TetrominoType | null>(null);
  const gameOverStartedAtRef = useRef<number | null>(null);
  const statsRef = useRef<GameStatsType>(INITIAL_STATS);
  statsRef.current = stats;

  const activePieceRef = useRef<ActivePiece | null>(null);
  activePieceRef.current = activePiece;

  const boardRef = useRef<BoardMatrix>(board);
  boardRef.current = board;

  const gameStatusRef = useRef<GameStatus>(gameStatus);
  gameStatusRef.current = gameStatus;

  const gameModeRef = useRef<GameMode>(gameMode);
  gameModeRef.current = gameMode;

  const currentUserRef = useRef<AuthUser | null>(currentUser);
  currentUserRef.current = currentUser;

  const userProfileRef = useRef<UserProfile>(userProfile);
  userProfileRef.current = userProfile;

  // Competitive Session, Seeded Replay & Offline Sync Refs (Sprint 3, 4 & PRS v1.2 SEC-005)
  const settingsVersionRef = useRef<number>(1);
  const activeSessionRef = useRef<ActiveCompetitiveSession | null>(null);
  const prefetchedSessionRef = useRef<ActiveCompetitiveSession | null>(null);
  const sessionStartInFlightRef = useRef<boolean>(false);
  const finalizeCurrentRunScoreRef = useRef<(overrideName?: string) => void>(() => {});
  const clearEventsRef = useRef<ClearEvent[]>([]);
  const placementsRef = useRef<PiecePlacement[]>([]);
  const usedHoldThisPieceRef = useRef<boolean>(false);
  const piecesSinceLastClearRef = useRef<number>(0);
  const runIdempotencyKeyRef = useRef<string>(generateIdempotencyKey('run'));
  const hasSubmittedRunRef = useRef<boolean>(false);
  const currentRunLocalScoreIdRef = useRef<string | null>(null);
  const migrationPromptShownRef = useRef<boolean>(false);
  const handleGameOverRef = useRef<
    (isVictory: boolean, blockedPieceType?: TetrominoType | null, reason?: 'top_out' | 'sprint_complete' | 'ultra_timeout') => void
  >(() => {});

  const shouldOfferGuestMigration = useCallback((needsPrompt: boolean): boolean => {
    if (!needsPrompt || migrationPromptShownRef.current) return false;
    const localScores = getLocalPlayerScoresOnly();
    const localProf = getUserProfile();
    const hasCustomProfile =
      localProf.name !== 'Player 1' ||
      localProf.avatar !== 'preset:ninja' ||
      (localProf.badges?.length || 0) > 0 ||
      (localProf.xp || 0) > 0;
    return localScores.length > 0 || hasCustomProfile;
  }, []);

  const economyRefreshInFlightRef = useRef<Promise<void> | null>(null);

  /**
   * FIX-005 / FIX-006 / AT-UI-004 / AT-LO-003:
   * Coalesced economy refresh that preserves the last confirmed wallet balance on failure
   * and avoids duplicate concurrent HTTP bursts on Game Over or focus transitions.
   */
  const refreshAccountEconomySnapshots = useCallback(async () => {
    if (economyRefreshInFlightRef.current) {
      return economyRefreshInFlightRef.current;
    }
    if (!currentUserRef.current) {
      setLiveOpsLoadState('unauthenticated');
      setLiveOpsLoadError(null);
      return;
    }
    if (!currentUserRef.current.emailVerified) {
      setLiveOpsLoadState('not_yet_eligible');
      setLiveOpsLoadError('Verify your account email address to access Daily Rewards and Gold Coins.');
      return;
    }

    const run = (async () => {
      const prevUnlockedIds = new Set(
        (progressionRef.current?.achievements ?? [])
          .filter((a) => a.unlocked)
          .map((a) => a.id)
      );
      setLiveOpsLoadState((prev) => (prev === 'loaded' || prev === 'already_claimed' ? prev : 'loading'));
      const [walletRes, prog, liveOpsRes] = await Promise.all([
        fetchCoinWalletWithStatus(),
        fetchProgression(),
        fetchLiveOpsSnapshotWithStatus(),
      ]);

      if (walletRes.ok && walletRes.wallet) {
        setWalletBalance(walletRes.wallet.balance);
        setWalletReviveCost(walletRes.wallet.reviveCostCoins);
        setWalletMilestones(walletRes.wallet.milestones || []);
        setPendingSettlementCount(walletRes.wallet.pendingSettlementCount ?? 0);
        setWalletStale(false);
      } else {
        setWalletStale(true);
      }

      if (prog) {
        setProgressionSnapshot(prog);
        if (prevUnlockedIds.size > 0) {
          const freshUnlocked = prog.achievements.filter(
            (a) => a.unlocked && !prevUnlockedIds.has(a.id)
          );
          if (freshUnlocked.length > 0) {
            setNewlyUnlockedAchievements(freshUnlocked);
          }
        }
      }

      setLiveOpsLoadState(liveOpsRes.state);
      if (liveOpsRes.ok && liveOpsRes.snapshot) {
        setLiveOpsSnapshot(liveOpsRes.snapshot);
        setLiveOpsLoadError(null);
      } else {
        setLiveOpsLoadError(liveOpsRes.error || null);
      }
    })();

    economyRefreshInFlightRef.current = run.finally(() => {
      economyRefreshInFlightRef.current = null;
    });
    return economyRefreshInFlightRef.current;
  }, []);

  /**
   * FIX-002 / FIX-005: Reconciles pending client outbox & backend settlement intents idempotently
   * using original idempotency keys without requiring gameplay replay.
   */
  const handleReconcilePendingRewards = useCallback(async () => {
    if (!currentUserRef.current?.emailVerified || reconcilingReward) return;
    setReconcilingReward(true);
    try {
      await syncQueue.syncNow();
      const targetSessionId = activeSessionRef.current?.sessionId;
      const targetIdemKey = runIdempotencyKeyRef.current;
      const res = await reconcileRewardSettlementApi(
        lastRewardSettlement?.status === 'pending' && targetSessionId
          ? { sessionId: targetSessionId, idempotencyKey: targetIdemKey }
          : undefined
      );
      if (res.ok) {
        if (res.settlement) {
          setLastRewardSettlement(res.settlement);
        } else if (Array.isArray(res.settlements) && res.settlements.length > 0 && targetSessionId) {
          const matched = res.settlements.find((s) => s.sessionId === targetSessionId);
          if (matched) setLastRewardSettlement(matched);
        }
        if (res.wallet) {
          setWalletBalance(res.wallet.balance);
          setWalletMilestones(res.wallet.milestones || []);
          setWalletStale(false);
        }
        if (typeof res.remainingPendingCount === 'number') {
          setPendingSettlementCount(res.remainingPendingCount);
        }
      }
      await refreshAccountEconomySnapshots();
    } finally {
      setReconcilingReward(false);
    }
  }, [lastRewardSettlement?.status, reconcilingReward, refreshAccountEconomySnapshots]);

  // Initialize IndexedDB legacy migration, durable sync outbox, cricket preferences, and Firebase Auth observer
  useEffect(() => {
    void migrateLegacyLocalStorageToIndexedDb().then(() =>
      hydrateCricketPreferencesFromIdb().then((prefs) => {
        setCricketPreferences(prefs);
      })
    );
    syncQueue.init();
    const unsubscribeSync = syncQueue.subscribe(setSyncStatus);
    const unsubscribeSettlement = syncQueue.subscribeSettlementUpdates(({ settlement, wallet }) => {
      if (
        !activeSessionRef.current?.sessionId ||
        settlement.sessionId === activeSessionRef.current.sessionId ||
        settlement.idempotencyKey === runIdempotencyKeyRef.current
      ) {
        setLastRewardSettlement(settlement);
      }
      if (wallet) {
        setWalletBalance(wallet.balance);
        setWalletMilestones(wallet.milestones || []);
        setWalletStale(false);
      } else if (typeof settlement.authoritativeBalance === 'number') {
        setWalletBalance(settlement.authoritativeBalance);
        setWalletStale(false);
      }
      // Refresh authoritative wallet, transaction history, Live Ops, and Official Global Leaderboard after committed settlement (FIX-005, FIX-006)
      setLeaderboardRefreshToken((n) => n + 1);
      void refreshAccountEconomySnapshots();
    });

    let hydratedFlag = false;
    let authHydrationFallbackTimer: number | null = null;
    let unsubscribeAuth = () => {};

    if (RELEASE_FEATURES.enforceGuestGameLimit) {
      // Reconcile guest quota monotonically across localStorage, IndexedDB, and signed server cookie
      void reconcileAllGuestQuotaStores(guestGamesCountRef.current)
        .then((reconciled) => {
          if (reconciled > guestGamesCountRef.current) {
            guestGamesCountRef.current = reconciled;
            setGuestGamesCount(reconciled);
          }
        })
        .catch(() => {});
    }

    if (RELEASE_FEATURES.externalLoginEnabled) {
      authHydrationFallbackTimer = window.setTimeout(() => {
        if (!hydratedFlag) {
          hydratedFlag = true;
          setAuthHydrated(true);
        }
      }, 1800);

      unsubscribeAuth = subscribeToAuthChanges(({ user, needsGuestMigrationPrompt }) => {
        hydratedFlag = true;
        if (authHydrationFallbackTimer !== null) {
          window.clearTimeout(authHydrationFallbackTimer);
        }
        setAuthHydrated(true);
        setCurrentUser(user);
        currentUserRef.current = user;
        const latestProfile = getUserProfile();
        setUserProfile(latestProfile);
        userProfileRef.current = latestProfile;

        if (user) {
          setIsAuthMandatory(false);
          activeGuestRunInProgressRef.current = false;
          setActiveGuestRunInProgress(false);
          if (user.emailVerified) {
            void syncQueue.flush();
            // Verify admin operator eligibility strictly on the server
            void fetchAdminMe()
              .then((res) => {
                setIsAdminUser(res.ok && res.isAdmin);
                setAdminEmail(res.ok && res.isAdmin ? res.email : null);
              })
              .catch(() => {
                setIsAdminUser(false);
                setAdminEmail(null);
              });
            // FIX-002 / AT-RWD-013 / AT-RWD-014: Reconcile any server-pending settlements on launch/sign-in
            void reconcileRewardSettlementApi()
              .then(() => refreshAccountEconomySnapshots())
              .catch(() => refreshAccountEconomySnapshots());
            void loadCricketPreferencesFromCloud()
              .then((cloudPrefs) => {
                if (cloudPrefs) {
                  const saved = saveCricketPreferences(cloudPrefs);
                  setCricketPreferences(saved);
                }
              })
              .catch(() => {});
          } else {
            setIsAdminUser(false);
            setAdminEmail(null);
          }
          if (shouldOfferGuestMigration(needsGuestMigrationPrompt)) {
            migrationPromptShownRef.current = true;
            setIsGuestMigrationOpen(true);
          }
        } else {
          migrationPromptShownRef.current = false;
          prefetchedSessionRef.current = null;
          setIsAdminUser(false);
          setAdminEmail(null);
          setIsAdminOpen(false);
          setWalletBalance(null);
          setWalletStale(false);
          setWalletMilestones([]);
          setLastRewardSettlement(null);
          setPendingSettlementCount(0);
          setProgressionSnapshot(null);
          setLiveOpsSnapshot(null);
          setLiveOpsLoadError(null);
          setNewlyUnlockedAchievements([]);
        }
      });
    } else {
      // Open Free-to-Play release: skip external auth hydration & keep play unlocked
      hydratedFlag = true;
      setAuthHydrated(true);
      setCurrentUser(null);
      currentUserRef.current = null;
    }

    void initNativeShell();
    return () => {
      if (authHydrationFallbackTimer !== null) {
        window.clearTimeout(authHydrationFallbackTimer);
      }
      unsubscribeSync();
      unsubscribeSettlement();
      unsubscribeAuth();
    };
  }, [refreshAccountEconomySnapshots, shouldOfferGuestMigration]);

  // Fetch competitive Admin Celebration Pushes strictly on Home Screen & Game Over (never during active play)
  const refreshActiveCelebrations = useCallback(async () => {
    const res = await fetchActiveCelebrations();
    if (res.ok) {
      setActiveCelebrations(res.celebrations);
    }
  }, []);

  useEffect(() => {
    const showCelebrationsHere =
      currentView === 'home' || gameStatus === 'gameover' || gameStatus === 'victory';
    if (!showCelebrationsHere) return;
    void refreshActiveCelebrations();
    const interval = window.setInterval(() => {
      void refreshActiveCelebrations();
    }, 60 * 1000);
    return () => {
      window.clearInterval(interval);
    };
  }, [currentView, gameStatus, refreshActiveCelebrations]);

  const handleDismissCelebration = useCallback((id: string) => {
    setDismissedCelebrationIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id].slice(-40);
      try {
        localStorage.setItem('blocato_dismissed_celebrations_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const visibleCelebration = React.useMemo(() => {
    const now = Date.now();
    return (
      activeCelebrations.find(
        (b) => b.active && b.expiresAtMs > now && !dismissedCelebrationIds.includes(b.id)
      ) || null
    );
  }, [activeCelebrations, dismissedCelebrationIds]);

  // Android hardware Back button: close active modal, pause active game, or return Home before minimizing
  useEffect(() => {
    return registerNativeBackButtonHandler(() => {
      if (isAdminOpen) {
        setIsAdminOpen(false);
        return true;
      }
      if (isFeedbackOpen) {
        setIsFeedbackOpen(false);
        return true;
      }
      if (selectedCricketMatch) {
        setSelectedCricketMatch(null);
        return true;
      }
      if (isGameDetailsOpen) {
        setIsGameDetailsOpen(false);
        return true;
      }
      if (isShareOpen) {
        setIsShareOpen(false);
        return true;
      }
      if (isTermsOpen) {
        setIsTermsOpen(false);
        return true;
      }
      if (isInstallOpen) {
        setIsInstallOpen(false);
        return true;
      }
      if (isProgressionOpen) {
        setIsProgressionOpen(false);
        return true;
      }
      if (isHelpOpen) {
        setIsHelpOpen(false);
        return true;
      }
      if (isSettingsOpen) {
        setIsSettingsOpen(false);
        return true;
      }
      if (isProfileOpen) {
        setIsProfileOpen(false);
        return true;
      }
      if (isLeaderboardOpen) {
        setIsLeaderboardOpen(false);
        return true;
      }
      if (isChallengeOpen) {
        setIsChallengeOpen(false);
        return true;
      }
      if (isGuestMigrationOpen) {
        setIsGuestMigrationOpen(false);
        return true;
      }
      if (isGuestHardLocked || isAuthMandatory) {
        // Non-dismissible mandatory Sign-In lock: Back/Escape cannot close or bypass
        return true;
      }
      if (isAuthOpen) {
        setIsAuthOpen(false);
        return true;
      }
      if (currentView === 'game') {
        if (gameStatusRef.current === 'playing') {
          pauseStartedAtRef.current = Date.now();
          setPauseReason('manual');
          setGameStatus('paused');
          gameStatusRef.current = 'paused';
          soundEngine.pauseMusic();
          return true;
        }
        activeGuestRunInProgressRef.current = false;
        setActiveGuestRunInProgress(false);
        setCurrentView('home');
        return true;
      }
      return false;
    });
  }, [
    isAdminOpen,
    isFeedbackOpen,
    isProgressionOpen,
    selectedCricketMatch,
    isGameDetailsOpen,
    isShareOpen,
    isTermsOpen,
    isInstallOpen,
    isHelpOpen,
    isSettingsOpen,
    isProfileOpen,
    isLeaderboardOpen,
    isChallengeOpen,
    isGuestMigrationOpen,
    isGuestHardLocked,
    isAuthMandatory,
    isAuthOpen,
    currentView,
  ]);

  // Prefetch a single-use server-seeded session while on Home Screen or Game Over/Victory for zero-latency seeded gameplay
  useEffect(() => {
    const canPrefetchHere =
      currentView === 'home' || gameStatus === 'gameover' || gameStatus === 'victory';
    if (!canPrefetchHere || !currentUser?.emailVerified || gameMode === 'zen') return;
    const existing = prefetchedSessionRef.current;
    if (existing && existing.mode === gameMode && existing.expiresAtMs > Date.now() + 60000) {
      return;
    }
    let cancelled = false;
    void startCompetitiveSession(gameMode).then((session) => {
      if (!cancelled && session) {
        prefetchedSessionRef.current = session;
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentView, gameStatus, currentUser, gameMode]);

  // Refresh Home Screen live cricket ticker (strictly on Home Screen only, never during active gameplay)
  useEffect(() => {
    if (currentView !== 'home') return;
    let cancelled = false;

    const refreshCricket = async () => {
      const feed = await fetchFeaturedCricketMatches(cricketPreferences);
      if (!cancelled) {
        setCricketFeed(feed);
      }
    };

    void refreshCricket();
    const interval = window.setInterval(() => {
      void refreshCricket();
    }, 60 * 1000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [currentView, cricketPreferences, syncStatus.online]);

  // v2.4 FE-037: Fetch & cache signed offline configuration package (+ pre-issued Lucky Draw entitlement if authenticated)
  useEffect(() => {
    void refreshSignedOfflineBootstrap();
  }, [currentUser?.id, syncStatus.online]);

  // Initialize & Synchronize Audio State
  useEffect(() => {
    soundEngine.setSoundVolume(settings.soundVolume);
    soundEngine.setMusicVolume(settings.musicVolume);
    soundEngine.setSoundEnabled(settings.soundEnabled);
    soundEngine.setAIVoiceEnabled(settings.aiVoiceEnabled);
    soundEngine.setMusicEnabled(settings.musicEnabled && settings.musicMode !== 'off');

    // Dynamic music behavior as requested:
    // When game is running (menu/idle/paused), play atmospheric ambient music.
    // When game is playing, stop background music so audio focuses on button sounds!
    if (gameStatus === 'playing') {
      if (settings.musicEnabled && settings.musicMode === 'always') {
        soundEngine.startMusic('classic_korobeiniki');
      } else {
        // 'menu_only' mode: stop music so while game is playing we use sound for buttons only!
        soundEngine.stopMusic();
      }
    } else if (gameStatus === 'idle' || gameStatus === 'paused') {
      if (settings.musicEnabled && settings.musicMode !== 'off') {
        soundEngine.startMusic('menu_ambient');
      } else {
        soundEngine.stopMusic();
      }
    } else {
      soundEngine.stopMusic();
    }
  }, [
    settings.soundVolume,
    settings.musicVolume,
    settings.soundEnabled,
    settings.musicEnabled,
    settings.musicMode,
    settings.aiVoiceEnabled,
    gameStatus,
  ]);

  // Save Settings (Local + IndexedDB + Cloud Sync Queue)
  const handleUpdateSettings = (partial: Partial<GameSettings>) => {
    if (typeof partial.highContrast === 'boolean') {
      setSrAnnouncement(
        partial.highContrast ? 'High-contrast mode enabled' : 'High-contrast mode disabled'
      );
    } else if (typeof partial.largeText === 'boolean') {
      setSrAnnouncement(
        partial.largeText ? 'Larger text mode enabled' : 'Standard text size restored'
      );
    } else if (partial.reducedMotion) {
      setSrAnnouncement(`Reduced motion set to ${partial.reducedMotion}`);
    }
    setSettings((prev) => {
      const next = { ...prev, ...partial };
      if (typeof window !== 'undefined') {
        localStorage.setItem('tetris_arcade_settings_v1', JSON.stringify(next));
      }
      void idbSetKv('settings', next);
      if (currentUserRef.current?.emailVerified) {
        settingsVersionRef.current += 1;
        void syncQueue.enqueueSettingsSync(next, settingsVersionRef.current);
      }
      return next;
    });
  };

  // One-tap toggle to hide/show on-screen physical touch buttons during gameplay
  const handleToggleOnScreenButtons = useCallback(() => {
    const currentlyShown = viewportFit.showTouchControls;
    const nextVisibility = currentlyShown ? 'hidden' : 'always';
    handleUpdateSettings({
      touchControlsVisibility: nextVisibility,
      ...(currentlyShown ? { gestureControls: true } : {}),
    });
    setSrAnnouncement(
      currentlyShown
        ? 'On-screen buttons hidden. Full-screen touch gestures enabled.'
        : 'On-screen touch buttons shown.'
    );
    if (currentlyShown && !hasShownTouchHintRef.current) {
      hasShownTouchHintRef.current = true;
      setTouchModeHintVisible(true);
      if (touchHintTimerRef.current) window.clearTimeout(touchHintTimerRef.current);
      touchHintTimerRef.current = window.setTimeout(() => {
        setTouchModeHintVisible(false);
      }, 2800);
    } else if (!currentlyShown) {
      setTouchModeHintVisible(false);
    }
  }, [viewportFit.showTouchControls]);

  useEffect(() => {
    return () => {
      if (touchHintTimerRef.current) {
        window.clearTimeout(touchHintTimerRef.current);
      }
    };
  }, []);

  // High score for HUD
  const topScore = React.useMemo(() => {
    const list = getScoresByMode(gameMode);
    return list.length > 0 ? list[0].score : 0;
  }, [gameMode, gameStatus]);

  // Floating banner trigger
  const triggerBanner = (text: string, subtext?: string, color = '#38bdf8') => {
    setFloatingText({ id: Math.random().toString(), text, subtext, color });
    window.setTimeout(() => {
      setFloatingText(null);
    }, 1200);
  };

  // Screen shake trigger (respects manual & OS Reduced Motion)
  const triggerScreenShake = () => {
    if (!settings.screenShake || isReducedMotion) return;
    setScreenShake(true);
    window.setTimeout(() => setScreenShake(false), 160);
  };

  // Refill next queue buffer
  const ensureNextQueue = useCallback(() => {
    while (nextQueueRef.current.length < 7) {
      nextQueueRef.current.push(bagRef.current.next());
    }
    setNextQueueDisplay([...nextQueueRef.current]);
  }, []);

  // Spawn next piece (or restore a suspended standard piece after a Rescue Brick locks)
  const spawnPiece = useCallback(
    (fromHold = false, overridePieceType?: TetrominoType) => {
      let type: TetrominoType;
      if (overridePieceType) {
        type = overridePieceType;
      } else {
        ensureNextQueue();
        type = nextQueueRef.current.shift()!;
        setNextQueueDisplay([...nextQueueRef.current]);
      }

      const pos = getSpawnPosition(type);
      const piece: ActivePiece = {
        type,
        rotation: 0,
        position: pos,
      };

      lastMoveWasRotateRef.current = false;
      usedHoldThisPieceRef.current = fromHold;
      lockResetsCountRef.current = 0;
      if (lockTimerRef.current) {
        window.clearTimeout(lockTimerRef.current);
        lockTimerRef.current = null;
      }

      // Check if spawn position is blocked -> GAME OVER (preserve exact piece type for deterministic revive)
      if (!isValidPosition(boardRef.current, piece.type, piece.rotation, piece.position)) {
        handleGameOverRef.current(false, piece.type, 'top_out');
        return;
      }

      setActivePiece(piece);
      activePieceRef.current = piece;
      setCanHold(!fromHold);
    },
    [ensureNextQueue]
  );

  // Hard-halt any active gameplay timers/audio and engage the non-dismissible Sign-In wall
  const haltGameplayForMandatoryAuth = useCallback(() => {
    if (dropTimerRef.current) {
      window.clearInterval(dropTimerRef.current);
      dropTimerRef.current = null;
    }
    if (gameClockRef.current) {
      window.clearInterval(gameClockRef.current);
      gameClockRef.current = null;
    }
    if (lockTimerRef.current) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
    if (lineClearTimerRef.current) {
      window.clearTimeout(lineClearTimerRef.current);
      lineClearTimerRef.current = null;
    }
    if (settleTimerRef.current) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    soundEngine.stopMusic();
    activeGuestRunInProgressRef.current = false;
    setActiveGuestRunInProgress(false);
    setClearingRows([]);
    setSettleShiftByVisibleRow(null);
    setPauseReason(null);
    setGameStatus('idle');
    gameStatusRef.current = 'idle';
    setIsGameDetailsOpen(false);
    setIsSettingsOpen(false);
    setIsHelpOpen(false);
    setIsTermsOpen(false);
    setIsProgressionOpen(false);
    setIsLeaderboardOpen(false);
    setIsProfileOpen(false);
    setIsAuthMandatory(true);
    setIsAuthOpen(true);
  }, []);

  // Automatically enforce the full-screen blocking Sign-In wall whenever guest quota is exhausted
  useEffect(() => {
    if (isGuestHardLocked) {
      haltGameplayForMandatoryAuth();
    }
  }, [isGuestHardLocked, haltGameplayForMandatoryAuth]);

  // Start / Reset Game (uses server-issued 7-bag seed when available without blocking offline play)
  const handleStartGame = useCallback(
    (modeOverride?: GameMode) => {
      const effectiveMode = modeOverride || gameModeRef.current;
      gameModeRef.current = effectiveMode;

      // Hard defense-in-depth guest gate (active only when guest limit feature flag is enabled)
      if (RELEASE_FEATURES.enforceGuestGameLimit && !currentUserRef.current) {
        const effectiveCount = reconcileMonotonicGuestCount(
          guestGamesCountRef.current,
          readSyncLocalGuestCount()
        );
        const decision = evaluateGuestGameStart({
          isAuthenticated: false,
          currentGuestGamesUsed: effectiveCount,
        });

        if (!decision.allowed) {
          guestGamesCountRef.current = decision.nextGuestGamesUsed;
          setGuestGamesCount(decision.nextGuestGamesUsed);
          setPendingModeStart(effectiveMode);
          setAuthMode('signin');
          haltGameplayForMandatoryAuth();
          soundEngine.playGameOver();
          return;
        }

        // Consume this guest run immediately on start (prevents Restart / Quit / Mode Switch / Zen / Refresh bypass)
        guestGamesCountRef.current = decision.nextGuestGamesUsed;
        setGuestGamesCount(decision.nextGuestGamesUsed);
        activeGuestRunInProgressRef.current = true;
        setActiveGuestRunInProgress(true);

        // Mirror synchronously to localStorage + asynchronously to IndexedDB & signed server cookie
        void persistGuestGameStartAcrossStores(decision.nextGuestGamesUsed).then((persisted) => {
          if (persisted.guestGamesUsed > guestGamesCountRef.current) {
            guestGamesCountRef.current = persisted.guestGamesUsed;
            setGuestGamesCount(persisted.guestGamesUsed);
          }
          // Server-authoritative anti-bypass: if signed HttpOnly cookie already recorded 2/2 runs,
          // abort this unauthorized run immediately and lock behind Sign-In.
          if (persisted.serverBlockedBeforeConsume && !currentUserRef.current) {
            setPendingModeStart(effectiveMode);
            setAuthMode('signin');
            haltGameplayForMandatoryAuth();
          }
        });
      } else {
        activeGuestRunInProgressRef.current = false;
        setActiveGuestRunInProgress(false);
      }

      const launchRun = (session: ActiveCompetitiveSession | null) => {
        soundEngine.init();
        setCurrentView('game');
        bagRef.current = new BagRandomizer(session?.seed);
        nextQueueRef.current = [];
        ensureNextQueue();

        // Clear any pending timers from a previous run
        if (dropTimerRef.current) {
          window.clearInterval(dropTimerRef.current);
          dropTimerRef.current = null;
        }
        if (gameClockRef.current) {
          window.clearInterval(gameClockRef.current);
          gameClockRef.current = null;
        }
        if (lockTimerRef.current) {
          window.clearTimeout(lockTimerRef.current);
          lockTimerRef.current = null;
        }
        if (lineClearTimerRef.current) {
          window.clearTimeout(lineClearTimerRef.current);
          lineClearTimerRef.current = null;
        }
        if (settleTimerRef.current) {
          window.clearTimeout(settleTimerRef.current);
          settleTimerRef.current = null;
        }

        const empty = createEmptyBoard();
        setBoard(empty);
        boardRef.current = empty;

        setHoldPiece(null);
        setCanHold(true);
        setClearingRows([]);
        setSettleShiftByVisibleRow(null);
        setCollapseSessionKey((k) => k + 1);
        setFloatingText(null);
        setPauseReason(null);
        setSlowMotionRemainingMs(0);
        slowMotionRemainingRef.current = 0;
        slowMotionFactorRef.current = 1;
        triggeredSlowMoMilestonesRef.current = [];
        slowMotionEventsRef.current = [];

        // Reset v2.7 mid-game boosts, deterministic Rescue Brick schedule & consecutive streak state
        const runSeed = session?.seed ?? Math.floor(Math.random() * 0x7fffffff);
        const initialBoosts = createInitialBoostSessionState(effectiveMode, runSeed);
        setBoostState(initialBoosts);
        boostStateRef.current = initialBoosts;
        streakStateRef.current = createInitialConsecutiveStreakState();
        rescueBrickEventsRef.current = [];
        standardPiecesLockedRef.current = 0;
        suspendedStandardPieceRef.current = null;
        activeRescueSourceRef.current = null;
        activeRescueMilestoneRef.current = undefined;

        // Reset revive & summary metadata for clean session
        reviveUsedRef.current = false;
        reviveTransactionIdRef.current = null;
        pendingRevivePieceTypeRef.current = null;
        gameOverStartedAtRef.current = null;
        pauseStartedAtRef.current = null;
        pausedDurationMsRef.current = 0;
        setReviveUsed(false);
        setReviveTransactionId(null);
        setReviveError(null);
        setReviveLoading(false);
        setLastCoinReward(null);
        setLastRewardSettlement(null);
        setLastGameOverReason(null);
        setSessionUnlockedBadges([]);
        setNewlyUnlockedAchievements([]);
        sendTelemetryEvent('game_started', { mode: effectiveMode });

        const modeScores = getScoresByMode(effectiveMode);
        setPreviousBestScore(modeScores.length > 0 ? modeScores[0].score : 0);

        // Reset anti-cheat telemetry, seeded placements & session nonce for this run
        clearEventsRef.current = [];
        placementsRef.current = [];
        usedHoldThisPieceRef.current = false;
        piecesSinceLastClearRef.current = 0;
        hasSubmittedRunRef.current = false;
        currentRunLocalScoreIdRef.current = null;
        runIdempotencyKeyRef.current = generateIdempotencyKey('run');
        activeSessionRef.current = session;

        const initialStats: GameStatsType = {
          ...INITIAL_STATS,
          timeElapsed: 0,
        };
        setStats(initialStats);
        statsRef.current = initialStats;

        gameStartTimeRef.current = Date.now();
        setGameStatus('playing');
        gameStatusRef.current = 'playing';

        // AI voice announcement
        soundEngine.playAIVoice('ready_go');

        if (settings.musicEnabled && settings.musicMode === 'always') {
          soundEngine.startMusic('classic_korobeiniki');
        } else {
          // In default 'menu_only' mode, background music is silenced while playing
          soundEngine.stopMusic();
        }

        spawnPiece(false);
      };

      // Consume prefetched seeded session immediately for 0ms start latency
      const prefetched = prefetchedSessionRef.current;
      if (
        prefetched &&
        prefetched.mode === effectiveMode &&
        prefetched.expiresAtMs > Date.now() + 30000
      ) {
        prefetchedSessionRef.current = null;
        launchRun(prefetched);
        return;
      }

      // If signed-in, verified, ranked mode, and online, await server-seeded session with a 2500ms budget
      // so serverless cold starts still receive a verified seed for Official Global Leaderboard eligibility.
      if (
        effectiveMode !== 'zen' &&
        currentUserRef.current?.emailVerified &&
        (typeof navigator === 'undefined' || navigator.onLine)
      ) {
        if (sessionStartInFlightRef.current) {
          return;
        }
        sessionStartInFlightRef.current = true;
        let settled = false;
        const fallbackTimer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            sessionStartInFlightRef.current = false;
            launchRun(null);
          }
        }, 2500);

        void startCompetitiveSession(effectiveMode)
          .then((session) => {
            window.clearTimeout(fallbackTimer);
            if (!settled) {
              settled = true;
              sessionStartInFlightRef.current = false;
              launchRun(session);
            } else if (session) {
              // Save for next run instead of discarding
              prefetchedSessionRef.current = session;
            }
          })
          .catch(() => {
            window.clearTimeout(fallbackTimer);
            if (!settled) {
              settled = true;
              sessionStartInFlightRef.current = false;
              launchRun(null);
            }
          });
        return;
      }

      launchRun(null);
    },
    [ensureNextQueue, haltGameplayForMandatoryAuth, settings.musicEnabled, settings.musicMode, spawnPiece]
  );

  // Guarded Start Game: Enforces mandatory Sign-In lock after 2 free guest games (counted on start)
  const requestStartGame = useCallback(
    (mode?: GameMode) => {
      // Ensure any completed unfinalized run (e.g. restarting from HUD/controls while on Game Over)
      // submits its verified score & coin settlement before wiping session/placement state.
      if (gameStatusRef.current === 'gameover' || gameStatusRef.current === 'victory') {
        finalizeCurrentRunScoreRef.current();
      }

      const targetMode = mode || gameMode;
      if (mode && mode !== gameMode) {
        setGameMode(targetMode);
        gameModeRef.current = targetMode;
      }

      // After 2 guest runs have been started, Sign-In is mandatory (only when guest limit flag is active)
      if (RELEASE_FEATURES.enforceGuestGameLimit && !currentUserRef.current) {
        const playedCount = reconcileMonotonicGuestCount(
          guestGamesCountRef.current,
          readSyncLocalGuestCount()
        );
        if (playedCount > guestGamesCountRef.current) {
          guestGamesCountRef.current = playedCount;
          setGuestGamesCount(playedCount);
        }

        if (playedCount >= MAX_FREE_GUEST_GAMES) {
          setPendingModeStart(targetMode);
          setAuthMode('signin');
          haltGameplayForMandatoryAuth();
          soundEngine.playGameOver();
          return;
        }
      }

      // Start game directly (handleStartGame also consumes & persists the guest quota atomically)
      handleStartGame(targetMode);
    },
    [gameMode, haltGameplayForMandatoryAuth, handleStartGame]
  );

  // Activate Mid-Game Tactical Boost / Magical Rescue Brick (v2.7: FE-040, FE-041)
  const handleActivateBoost = useCallback((boostType: BoostType) => {
    if (gameStatusRef.current !== 'playing') return;
    if (clearingRows.length > 0) return;

    const elapsedMs = Math.max(
      0,
      Date.now() - gameStartTimeRef.current - pausedDurationMsRef.current
    );
    const result = activateBoostInState({
      state: boostStateRef.current,
      boostType,
      elapsedMs,
      placementSeq: placementsRef.current.length,
      board: boardRef.current,
      isMilestoneSlowMoActive: slowMotionRemainingRef.current > 0,
      isRescueBrickCurrentlyActive: Boolean(activePieceRef.current?.isRescueBrick),
    });

    if (!result.allowed) {
      const reasonMessages: Record<string, string> = {
        ON_COOLDOWN: 'BOOST ON COOLDOWN',
        NO_USES_REMAINING: 'NO USES LEFT THIS RUN',
        GRAVITY_MODIFIER_ALREADY_ACTIVE: 'GRAVITY EFFECT ALREADY ACTIVE',
        STACK_NOT_IN_DANGER_ZONE: 'AVAILABLE IN DANGER ZONE ONLY',
        RESCUE_BRICK_ALREADY_ACTIVE: 'RESCUE BRICK ALREADY ACTIVE',
        RESCUE_BRICK_CAP_REACHED: 'MAX RESCUE BRICKS USED',
        ACTIVATION_WINDOW_NOT_OPEN: 'WAIT BEFORE ACTIVATING',
        BOOST_DISABLED: 'BOOST UNAVAILABLE',
      };
      triggerBanner(
        'BOOST READY CHECK',
        reasonMessages[result.reasonCode] || 'CANNOT ACTIVATE YET',
        '#94a3b8'
      );
      sendTelemetryEvent('boost_rejected', {
        mode: gameModeRef.current,
        code: result.reasonCode,
      });
      return;
    }

    setBoostState(result.nextState);
    boostStateRef.current = result.nextState;
    soundEngine.playLevelUp();

    if (!result.usedSeededRescueCharge) {
      setStats((prev) => ({
        ...prev,
        boostsUsed: (prev.boostsUsed ?? 0) + 1,
      }));
    }

    if (boostType === 'slow_gravity') {
      triggerBanner('SLOW GRAVITY!', '8s · 0.5x DROP SPEED', '#38bdf8');
      setSrAnnouncement('Slow Gravity boost activated for 8 seconds');
    } else if (boostType === 'time_freeze') {
      triggerBanner('TIME FREEZE!', '4s GRAVITY PAUSED', '#818cf8');
      setSrAnnouncement('Time Freeze boost activated for 4 seconds');
    } else if (boostType === 'stack_shield') {
      const recovery = applyStackShieldRecovery(
        boardRef.current,
        activePieceRef.current?.type
      );
      setBoard(recovery.board);
      boardRef.current = recovery.board;
      triggerBanner('STACK SHIELD!', 'TOP 3 ROWS CLEARED · 0 PTS', '#f59e0b');
      setSrAnnouncement('Stack Shield cleared the top 3 occupied rows');
    } else if (boostType === 'gap_repair') {
      const currentPiece = activePieceRef.current;
      if (currentPiece && !currentPiece.isRescueBrick) {
        suspendedStandardPieceRef.current = currentPiece.type;
      }
      activeRescueSourceRef.current = result.usedSeededRescueCharge
        ? 'seeded_milestone'
        : 'gap_repair_boost';
      activeRescueMilestoneRef.current = result.usedSeededRescueCharge
        ? result.nextState.seededRescueMilestones[result.nextState.seededRescueUsed - 1]
        : undefined;

      if (lockTimerRef.current) {
        window.clearTimeout(lockTimerRef.current);
        lockTimerRef.current = null;
      }
      const rescuePiece = createRescueActivePiece();
      if (!isValidRescueBrickPosition(boardRef.current, rescuePiece.position)) {
        // Fallback: if spawn cell is blocked, restore suspended piece instead of trapping
        const restoreType = suspendedStandardPieceRef.current;
        suspendedStandardPieceRef.current = null;
        if (restoreType) {
          spawnPiece(false, restoreType);
        }
        return;
      }
      setActivePiece(rescuePiece);
      activePieceRef.current = rescuePiece;
      lockResetsCountRef.current = 0;
      lastMoveWasRotateRef.current = false;
      triggerBanner('RESCUE BRICK!', '1x1 PRECISION REPAIR · 0 SPAWN PTS', '#34d399');
      setSrAnnouncement('Magical Rescue Brick spawned');
      sendTelemetryEvent('rescue_brick_spawned', { mode: gameModeRef.current });
    }

    sendTelemetryEvent('boost_activated', {
      mode: gameModeRef.current,
      code: boostType,
    });
  }, [clearingRows.length, spawnPiece]);

  // Lock Active Piece and Process Clears (FE-039 3D Collapse, FE-040 Rescue Brick, FE-042 Streak Bonus)
  const lockActivePiece = useCallback(() => {
    const piece = activePieceRef.current;
    if (!piece) return;

    if (lockTimerRef.current) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }

    const isRescue = Boolean(piece.isRescueBrick);
    const currentBoard = boardRef.current;
    const isTSpin = isRescue
      ? false
      : isTSpinMove(currentBoard, piece, lastMoveWasRotateRef.current);

    // Lock into board (1x1 cell for Rescue Brick, standard 4-cell piece otherwise)
    const newBoard = isRescue
      ? lockRescueBrickToMatrix(currentBoard, piece.position)
      : lockPieceToMatrix(currentBoard, piece);
    setActivePiece(null);
    activePieceRef.current = null;

    // Check completed lines
    const completedLines = findCompletedLines(newBoard);
    const linesCount = completedLines.length;

    // Record seeded piece-lock placement & clear events OUTSIDE setStats updater (safe under React 19 StrictMode)
    const lockElapsedMs = Math.max(
      0,
      Date.now() - gameStartTimeRef.current - pausedDurationMsRef.current
    );
    const placementSeq = placementsRef.current.length;
    placementsRef.current.push({
      seq: placementSeq,
      pieceType: isRescue ? 'O' : piece.type,
      rotation: isRescue ? 0 : piece.rotation,
      x: piece.position.x,
      y: piece.position.y,
      usedHold: isRescue ? false : usedHoldThisPieceRef.current,
      isTSpin,
      elapsedMs: lockElapsedMs,
      ...(isRescue ? { isRescueBrick: true } : {}),
    });
    usedHoldThisPieceRef.current = false;

    if (isRescue) {
      rescueBrickEventsRef.current.push({
        seq: rescueBrickEventsRef.current.length,
        placementSeq,
        source: activeRescueSourceRef.current ?? 'gap_repair_boost',
        ...(typeof activeRescueMilestoneRef.current === 'number'
          ? { milestoneStandardPieces: activeRescueMilestoneRef.current }
          : {}),
        x: piece.position.x,
        y: piece.position.y,
        elapsedMs: lockElapsedMs,
      });
      activeRescueSourceRef.current = null;
      activeRescueMilestoneRef.current = undefined;
      sendTelemetryEvent('rescue_brick_placed', { mode: gameModeRef.current });
    } else {
      standardPiecesLockedRef.current += 1;
      const synced = syncSeededRescueMilestones(
        boostStateRef.current,
        standardPiecesLockedRef.current
      );
      if (synced.newlyUnlockedCount > 0) {
        setBoostState(synced.nextState);
        boostStateRef.current = synced.nextState;
        triggerBanner(
          'RESCUE BRICK READY!',
          'PRESS [3] OR TAP RESCUE FOR 1x1 REPAIR',
          '#34d399'
        );
      }
    }

    // Evaluate FE-042 Additive Consecutive-Clear Scoring Bonus OUTSIDE StrictMode updater
    const streakEval = evaluateConsecutiveClearBonus(linesCount, streakStateRef.current);
    streakStateRef.current = streakEval.nextState;
    if (streakEval.bonusAwarded > 0) {
      sendTelemetryEvent('consecutive_streak_bonus', {
        mode: gameModeRef.current,
        code: `${streakEval.streakType}_x${streakEval.streakLength}`,
      });
    }

    piecesSinceLastClearRef.current += 1;
    if (linesCount >= 1 && linesCount <= 4) {
      clearEventsRef.current.push({
        seq: clearEventsRef.current.length,
        linesCleared: linesCount as 1 | 2 | 3 | 4,
        isTSpin,
        elapsedMs: lockElapsedMs,
        piecesSinceLastClear: piecesSinceLastClearRef.current,
      });
      piecesSinceLastClearRef.current = 0;

      // Evaluate FE-001 score-milestone slow-motion power-up OUTSIDE StrictMode updater
      // FE-041.4: unified non-stacking check against Slow Gravity and Time Freeze boosts
      const prevSnap = statsRef.current;
      const projectedCombo = prevSnap.combo + 1;
      const { points: projectedPoints } = calculateScore(
        linesCount,
        prevSnap.level,
        isTSpin,
        prevSnap.backToBack,
        projectedCombo
      );
      const projectedScore = prevSnap.score + projectedPoints + streakEval.bonusAwarded;
      const anyGravityModifierActive =
        slowMotionRemainingRef.current > 0 ||
        boostStateRef.current.slots.slow_gravity.activeRemainingMs > 0 ||
        boostStateRef.current.slots.time_freeze.activeRemainingMs > 0;
      const slowMoEval = evaluateSlowMotionMilestone({
        mode: gameModeRef.current,
        score: projectedScore,
        triggeredMilestones: triggeredSlowMoMilestonesRef.current,
        activationsCount: slowMotionEventsRef.current.length,
        isCurrentlyActive: anyGravityModifierActive,
      });
      triggeredSlowMoMilestonesRef.current = slowMoEval.nextTriggeredMilestones;
      if (slowMoEval.shouldActivate && slowMoEval.milestoneScore !== null) {
        slowMotionRemainingRef.current = slowMoEval.durationMs;
        slowMotionFactorRef.current = slowMoEval.gravitySpeedFactor;
        setSlowMotionRemainingMs(slowMoEval.durationMs);
        slowMotionEventsRef.current.push({
          milestoneScore: slowMoEval.milestoneScore,
          triggeredAtElapsedMs: lockElapsedMs,
          durationMs: slowMoEval.durationMs,
          gravitySpeedFactor: slowMoEval.gravitySpeedFactor,
        });
        triggerBanner(
          'SLOW MOTION!',
          `${(slowMoEval.durationMs / 1000).toFixed(0)}s GRAVITY SLOWDOWN`,
          '#22d3ee'
        );
      }
    }

    // Update stats (FE-042.1: existing calculateScore is untouched; streakEval.bonusAwarded is strictly additive)
    setStats((prev) => {
      const newLines = prev.lines + linesCount;
      const newLevel =
        gameMode === 'zen'
          ? 1
          : Math.floor(newLines / 10) + 1;

      const newCombo = linesCount > 0 ? prev.combo + 1 : -1;
      const { points, isB2B } = calculateScore(
        linesCount,
        prev.level,
        isTSpin,
        prev.backToBack,
        newCombo
      );

      const nextStats: GameStatsType = {
        ...prev,
        score: prev.score + points + streakEval.bonusAwarded,
        lines: newLines,
        level: newLevel,
        combo: newCombo,
        backToBack: linesCount > 0 ? isB2B : prev.backToBack,
        singles: prev.singles + (linesCount === 1 ? 1 : 0),
        doubles: prev.doubles + (linesCount === 2 ? 1 : 0),
        triples: prev.triples + (linesCount === 3 ? 1 : 0),
        tetrises: prev.tetrises + (linesCount === 4 ? 1 : 0),
        tSpins: prev.tSpins + (isTSpin ? 1 : 0),
        maxCombo: Math.max(prev.maxCombo, newCombo),
        piecesDropped: prev.piecesDropped + 1,
        consecutiveBonusTotal: streakEval.nextState.totalConsecutiveBonus,
        quadStreak: streakEval.nextState.quadStreak,
        tripleStreak: streakEval.nextState.tripleStreak,
        maxQuadStreak: streakEval.nextState.maxQuadStreak,
        maxTripleStreak: streakEval.nextState.maxTripleStreak,
        rescueBricksUsed: (prev.rescueBricksUsed ?? 0) + (isRescue ? 1 : 0),
      };

      // Sound & Banner Feedback for Line Wipes + Separate Additive Streak Bonus Callout (FE-042.11)
      if (linesCount > 0) {
        soundEngine.playClear(linesCount, linesCount === 4, isTSpin);
        if (streakEval.bonusAwarded > 0 && streakEval.label) {
          if (linesCount === 4) {
            triggerScreenShake();
            soundEngine.playAIVoice(prev.backToBack ? 'back_to_back' : 'tetris');
          }
          triggerBanner(
            `${streakEval.label}!`,
            `BASE +${points.toLocaleString()} · STREAK BONUS +${streakEval.bonusAwarded.toLocaleString()}`,
            streakEval.streakType === 'quad' ? '#fbbf24' : '#c084fc'
          );
        } else if (linesCount === 4) {
          triggerScreenShake();
          soundEngine.playAIVoice(prev.backToBack ? 'back_to_back' : 'tetris');
          triggerBanner(
            'QUAD BLOCATO (4x)!',
            prev.backToBack
              ? `4x WIPE · BACK-TO-BACK +50% (+${points.toLocaleString()} PTS)`
              : `4x LINE WIPE (+${points.toLocaleString()} PTS)`,
            '#eab308'
          );
        } else if (linesCount === 3) {
          triggerBanner(
            'TRIPLE WIPE (3x)!',
            `3x LINE WIPE (+${points.toLocaleString()} PTS)`,
            '#c084fc'
          );
        } else if (linesCount === 2) {
          triggerBanner(
            'DOUBLE WIPE (2x)!',
            `2x LINE WIPE (+${points.toLocaleString()} PTS)`,
            '#38bdf8'
          );
        } else if (linesCount === 1) {
          triggerBanner(
            'SINGLE WIPE (1x)!',
            `1x LINE WIPE (+${points.toLocaleString()} PTS)`,
            '#38bdf8'
          );
        } else if (isTSpin) {
          soundEngine.playAIVoice('tspin');
          triggerBanner(
            `T-SPIN WIPE!`,
            `+${points.toLocaleString()} PTS`,
            '#a855f7'
          );
        }

        if (streakEval.bonusAwarded === 0) {
          if (newCombo > 2) {
            soundEngine.playAIVoice('combo');
            triggerBanner(`COMBO x${newCombo}!`, `+${points.toLocaleString()} PTS`, '#38bdf8');
          } else if (newCombo > 1) {
            triggerBanner(`COMBO x${newCombo}!`, `+${points.toLocaleString()} PTS`, '#38bdf8');
          }
        }
      }

      if (newLevel > prev.level && gameMode !== 'zen') {
        soundEngine.playLevelUp();
        soundEngine.playAIVoice('level_up');
        triggerBanner(`LEVEL ${newLevel}!`, 'GRAVITY INCREASED', '#10b981');
      }

      // Check sprint completion (40 lines)
      if (gameMode === 'sprint' && newLines >= 40) {
        window.setTimeout(() => handleGameOverRef.current(true, null, 'sprint_complete'), 300);
      }

      // Record Daily Challenge Progress & Award Digital Badges
      const { challenge: updatedChallenge, justUnlockedBadge } = recordChallengeProgress(
        nextStats,
        gameMode,
        {
          linesCleared: linesCount,
          isTetris: linesCount === 4,
          isTSpin,
        }
      );
      setDailyChallenge(updatedChallenge);

      if (justUnlockedBadge) {
        soundEngine.playLevelUp();
        soundEngine.playAIVoice('new_record');
        triggerBanner(
          'CHALLENGE COMPLETED!',
          `BADGE: ${justUnlockedBadge.name.toUpperCase()}!`,
          '#f59e0b'
        );
        setSessionUnlockedBadges((curr) =>
          curr.some((b) => b.id === justUnlockedBadge.id) ? curr : [...curr, justUnlockedBadge]
        );
        setUserProfile(getUserProfile());
      }

      return nextStats;
    });

    const spawnAfterLock = () => {
      if (isRescue && suspendedStandardPieceRef.current) {
        const restoreType = suspendedStandardPieceRef.current;
        suspendedStandardPieceRef.current = null;
        spawnPiece(false, restoreType);
      } else {
        spawnPiece();
      }
    };

    if (linesCount > 0) {
      // FE-039: Presentation-only 3D Left-to-Right Row Collapse (row-only scope; bricks above stay intact until settle)
      const nextSalt = collapseVisualSaltRef.current + 1;
      collapseVisualSaltRef.current = nextSalt;
      setCollapseVisualSalt(nextSalt);
      const collapsePlan = buildRowCollapsePlan(newBoard, completedLines, {
        reducedMotion: isReducedMotion,
        visualSalt: nextSalt,
      });

      setBoard(newBoard);
      boardRef.current = newBoard;
      setClearingRows(completedLines);
      setSettleShiftByVisibleRow(null);
      sendTelemetryEvent('row_collapse_rendered', { mode: gameModeRef.current });

      if (lineClearTimerRef.current) {
        window.clearTimeout(lineClearTimerRef.current);
      }
      if (settleTimerRef.current) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }

      lineClearTimerRef.current = window.setTimeout(() => {
        lineClearTimerRef.current = null;
        const clearedBoard = clearLinesFromMatrix(newBoard, completedLines);

        // Compute per-visible-row post-collapse settle shift for surviving bricks above cleared rows
        const completedSet = new Set(completedLines);
        const shiftMap: Record<number, number> = {};
        for (let origR = 0; origR < BOARD_TOTAL_ROWS; origR++) {
          if (completedSet.has(origR)) continue;
          let clearedBelow = 0;
          for (const cr of completedLines) {
            if (cr > origR) clearedBelow += 1;
          }
          if (clearedBelow > 0) {
            const destR = origR + clearedBelow;
            const visibleRow = destR - BUFFER_ROWS;
            if (visibleRow >= 0 && destR < BOARD_TOTAL_ROWS) {
              shiftMap[visibleRow] = clearedBelow;
            }
          }
        }

        setBoard(clearedBoard);
        boardRef.current = clearedBoard;
        setClearingRows([]);

        if (collapsePlan.settlePhaseMs > 0 && Object.keys(shiftMap).length > 0) {
          setSettleDurationMs(collapsePlan.settlePhaseMs);
          setSettleShiftByVisibleRow(shiftMap);
          settleTimerRef.current = window.setTimeout(() => {
            settleTimerRef.current = null;
            setSettleShiftByVisibleRow(null);
          }, collapsePlan.settlePhaseMs);
        }

        if (gameStatusRef.current === 'playing') {
          spawnAfterLock();
        }
      }, collapsePlan.collapsePhaseMs);
    } else {
      setBoard(newBoard);
      boardRef.current = newBoard;
      spawnAfterLock();
    }
  }, [gameMode, isReducedMotion, spawnPiece]);

  // Enqueue server-verified score submission at most once per run (idempotent + offline-safe)
  const enqueueVerifiedScoreForRun = useCallback(
    (finalName: string, localScoreId: string, isVictory: boolean) => {
      const user = currentUserRef.current;
      if (!user || !user.emailVerified || hasSubmittedRunRef.current) return;
      hasSubmittedRunRef.current = true;

      const latestStats = statsRef.current;
      const activeWallMs = Math.max(
        0,
        Date.now() - gameStartTimeRef.current - pausedDurationMsRef.current
      );
      const elapsedMs = Math.max(latestStats.timeElapsed, activeWallMs);
      const session = activeSessionRef.current;
      const mode = gameModeRef.current;

      void syncQueue
        .enqueueScoreSubmission({
          localScoreId,
          idempotencyKey: runIdempotencyKeyRef.current,
          sessionId: session?.sessionId,
          nonce: session?.nonce,
          mode,
          claimedScore: latestStats.score,
          claimedLines: latestStats.lines,
          claimedLevel: latestStats.level,
          elapsedMs,
          piecesDropped: latestStats.piecesDropped,
          playerName: finalName,
          avatar: userProfileRef.current.avatar,
          date: new Date().toISOString().split('T')[0],
          events: [...clearEventsRef.current],
          placements: session?.seed ? [...placementsRef.current] : undefined,
          slowMotionEvents: [...slowMotionEventsRef.current],
          boostEvents: [...boostStateRef.current.events],
          rescueBrickEvents: [...rescueBrickEventsRef.current],
          claimedConsecutiveBonus: latestStats.consecutiveBonusTotal ?? 0,
          claimedMaxQuadStreak: latestStats.maxQuadStreak ?? 0,
          claimedMaxTripleStreak: latestStats.maxTripleStreak ?? 0,
          claimedRevived: reviveUsedRef.current,
          isVictory,
          offlineFallback: !session,
        })
        .then(() => {
          setLeaderboardRefreshToken((n) => n + 1);
          return refreshAccountEconomySnapshots();
        })
        .catch(() => {});
    },
    [refreshAccountEconomySnapshots]
  );

  // Finalize and persist local + server-verified score once (called immediately when revive is unavailable,
  // or when player exits/restarts without reviving so single-use server sessions are never consumed early).
  const finalizeCurrentRunScore = useCallback(
    (overrideName?: string) => {
      const user = currentUserRef.current;
      if (!user) return;
      if (statsRef.current.score <= 0 && statsRef.current.lines <= 0) return;

      const finalName =
        overrideName?.trim() || userProfileRef.current.name || user.displayName;
      const isVictory = gameStatusRef.current === 'victory';

      let scoreId = currentRunLocalScoreIdRef.current;
      if (!scoreId) {
        const saved = saveScoreEntry({
          playerName: finalName,
          score: statsRef.current.score,
          lines: statsRef.current.lines,
          level: statsRef.current.level,
          mode: gameModeRef.current,
          timeMs: statsRef.current.timeElapsed,
          date: new Date().toISOString().split('T')[0],
          avatar: userProfileRef.current.avatar,
          validationStatus: 'local_unverified',
          sessionId: activeSessionRef.current?.sessionId,
          revived: reviveUsedRef.current,
          reviveCount: reviveUsedRef.current ? 1 : 0,
          reviveTransactionId: reviveTransactionIdRef.current || undefined,
        });
        scoreId = saved.id;
        currentRunLocalScoreIdRef.current = scoreId;
        setLastSavedScoreId(scoreId);
      }

      enqueueVerifiedScoreForRun(finalName, scoreId, isVictory);
    },
    [enqueueVerifiedScoreForRun]
  );
  finalizeCurrentRunScoreRef.current = finalizeCurrentRunScore;

  // Handle Game Over / Victory
  const handleGameOver = useCallback(
    (
      isVictory: boolean,
      blockedPieceType?: TetrominoType | null,
      reason?: 'top_out' | 'sprint_complete' | 'ultra_timeout'
    ) => {
      if (gameStatusRef.current === 'gameover' || gameStatusRef.current === 'victory') {
        return;
      }

      const resolvedReason =
        reason ?? (isVictory ? 'sprint_complete' : 'top_out');
      setLastGameOverReason(resolvedReason);
      pendingRevivePieceTypeRef.current = blockedPieceType ?? null;
      gameOverStartedAtRef.current = Date.now();
      setReviveError(null);

      // Clear active gameplay timers & slow-motion
      if (dropTimerRef.current) {
        window.clearInterval(dropTimerRef.current);
        dropTimerRef.current = null;
      }
      if (gameClockRef.current) {
        window.clearInterval(gameClockRef.current);
        gameClockRef.current = null;
      }
      if (lockTimerRef.current) {
        window.clearTimeout(lockTimerRef.current);
        lockTimerRef.current = null;
      }
      if (lineClearTimerRef.current) {
        window.clearTimeout(lineClearTimerRef.current);
        lineClearTimerRef.current = null;
      }
      if (settleTimerRef.current) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      setSettleShiftByVisibleRow(null);
      slowMotionRemainingRef.current = 0;
      setSlowMotionRemainingMs(0);

      setGameStatus(isVictory ? 'victory' : 'gameover');
      gameStatusRef.current = isVictory ? 'victory' : 'gameover';
      soundEngine.stopMusic();

      const canOfferRevive =
        !isVictory &&
        resolvedReason === 'top_out' &&
        !reviveUsedRef.current &&
        gameModeRef.current !== 'zen' &&
        Boolean(currentUserRef.current?.emailVerified) &&
        Boolean(activeSessionRef.current?.sessionId);

      // Mark active guest run finished (reconciles quota only when guest limit is enabled)
      if (!currentUserRef.current) {
        activeGuestRunInProgressRef.current = false;
        setActiveGuestRunInProgress(false);
        if (RELEASE_FEATURES.enforceGuestGameLimit) {
          const reconciled = reconcileMonotonicGuestCount(
            guestGamesCountRef.current,
            readSyncLocalGuestCount()
          );
          if (reconciled > guestGamesCountRef.current) {
            guestGamesCountRef.current = reconciled;
            setGuestGamesCount(reconciled);
          }
        }
      } else {
        // Avoid concurrent /api/wallet/reward + /api/sessions/verify races on the wallet ledger:
        // - When revive is NOT offered, let `finalizeCurrentRunScore()` (`/api/sessions/verify`) be
        //   the single authoritative settlement for retention coins, milestone coins, wallet balance,
        //   and Official Global Leaderboard placement.
        // - When revive IS offered and the player currently cannot afford a revive, evaluate milestone
        //   coins early via `/api/wallet/reward` so newly unlocked milestone coins can fund a revive.
        if (!canOfferRevive) {
          finalizeCurrentRunScore();
        } else {
          const currentBalance = walletBalanceRef.current;
          const needsCoinsForRevive =
            currentBalance === null || currentBalance < walletReviveCostRef.current;
          const currentSession = activeSessionRef.current;
          const recordedPlacements = [...placementsRef.current];
          if (
            needsCoinsForRevive &&
            currentSession?.sessionId &&
            currentSession?.nonce &&
            recordedPlacements.length > 0
          ) {
            const rewardIdemKey = `${runIdempotencyKeyRef.current}_ms_first`;
            void claimGameCoinReward({
              sessionId: currentSession.sessionId,
              nonce: currentSession.nonce,
              idempotencyKey: rewardIdemKey,
              mode: gameModeRef.current,
              elapsedMs: statsRef.current.timeElapsed,
              placements: recordedPlacements,
              isVictory,
            }).then((rewardRes) => {
              if (rewardRes) {
                setLastCoinReward(rewardRes);
                if (rewardRes.ok) {
                  setWalletBalance(rewardRes.balance);
                  setWalletStale(false);
                  if (Array.isArray(rewardRes.milestones)) {
                    setWalletMilestones(rewardRes.milestones);
                  }
                }
              }
            });
          }
        }
      }

      // Persist local Personal-Best Ghost checkpoint timeline for eligible runs (FE-014, read-only)
      if (gameModeRef.current !== 'zen' && statsRef.current.timeElapsed > 0) {
        const ghostUpdated = saveLocalPersonalBestGhostIfBetter(gameModeRef.current, {
          mode: gameModeRef.current,
          sessionId: activeSessionRef.current?.sessionId || `local_${Date.now()}`,
          verified: false,
          finalScore: statsRef.current.score,
          finalLines: statsRef.current.lines,
          finalElapsedMs: statsRef.current.timeElapsed,
          recordedAtMs: Date.now(),
          checkpoints: buildGhostCheckpointsFromRun({
            placements: placementsRef.current,
            finalScore: statsRef.current.score,
            finalLines: statsRef.current.lines,
            finalElapsedMs: statsRef.current.timeElapsed,
          }),
        });
        if (ghostUpdated) {
          setLocalGhostVersion((v) => v + 1);
        }
      }
      sendTelemetryEvent('game_completed', { mode: gameModeRef.current });

      if (isVictory) {
        soundEngine.playLevelUp();
        soundEngine.playAIVoice('new_record');
      } else {
        soundEngine.playGameOver();
        soundEngine.playAIVoice('game_over');
      }
    },
    [finalizeCurrentRunScore]
  );
  handleGameOverRef.current = handleGameOver;

  // Soft Drop step (1 row down) - No points awarded on drop; points calculated after line wipes only
  const softDrop = useCallback(() => {
    const piece = activePieceRef.current;
    if (!piece || gameStatusRef.current !== 'playing') return false;

    const nextPos: Point = { x: piece.position.x, y: piece.position.y + 1 };
    const valid = piece.isRescueBrick
      ? isValidRescueBrickPosition(boardRef.current, nextPos)
      : isValidPosition(boardRef.current, piece.type, piece.rotation, nextPos);
    if (valid) {
      setActivePiece({ ...piece, position: nextPos });
      lastMoveWasRotateRef.current = false;
      soundEngine.playSoftDrop();
      return true;
    } else {
      // Piece hit bottom / obstacle: begin lock delay (500ms)
      if (!lockTimerRef.current) {
        lockTimerRef.current = window.setTimeout(() => {
          lockActivePiece();
        }, 500);
      }
      return false;
    }
  }, [lockActivePiece]);

  // Hard Drop Slam (instant drop to ghost position) - Points calculated after line wipes only
  const hardDrop = useCallback(() => {
    const piece = activePieceRef.current;
    if (!piece || gameStatusRef.current !== 'playing') return;

    const ghost = piece.isRescueBrick
      ? getRescueBrickGhostPosition(boardRef.current, piece.position)
      : getGhostPosition(boardRef.current, piece);

    setActivePiece({ ...piece, position: ghost });
    activePieceRef.current = { ...piece, position: ghost };

    soundEngine.playHardDrop();
    triggerScreenShake();
    lockActivePiece();
  }, [lockActivePiece]);

  // Move Horizontally
  const moveHorizontal = useCallback((dx: number) => {
    const piece = activePieceRef.current;
    if (!piece || gameStatusRef.current !== 'playing') return;

    const nextPos: Point = { x: piece.position.x + dx, y: piece.position.y };
    const valid = piece.isRescueBrick
      ? isValidRescueBrickPosition(boardRef.current, nextPos)
      : isValidPosition(boardRef.current, piece.type, piece.rotation, nextPos);
    if (valid) {
      setActivePiece({ ...piece, position: nextPos });
      lastMoveWasRotateRef.current = false;
      soundEngine.playMove();

      // Lock delay reset rule: if on floor, reset lock delay timer up to 15 times
      const isGrounded = piece.isRescueBrick
        ? !isValidRescueBrickPosition(boardRef.current, { x: nextPos.x, y: nextPos.y + 1 })
        : !isValidPosition(boardRef.current, piece.type, piece.rotation, {
            x: nextPos.x,
            y: nextPos.y + 1,
          });

      if (isGrounded && lockResetsCountRef.current < 15) {
        lockResetsCountRef.current++;
        if (lockTimerRef.current) {
          window.clearTimeout(lockTimerRef.current);
          lockTimerRef.current = window.setTimeout(() => {
            lockActivePiece();
          }, 500);
        }
      }
    }
  }, [lockActivePiece]);

  // Rotate Piece (FE-040.3: 1x1 Magical Rescue Brick does not rotate)
  const rotatePiece = useCallback((direction: 1 | -1) => {
    const piece = activePieceRef.current;
    if (!piece || gameStatusRef.current !== 'playing') return;
    if (piece.isRescueBrick) return;

    const rotated = tryRotate(boardRef.current, piece, direction);
    if (rotated) {
      setActivePiece({
        ...piece,
        rotation: rotated.newRotation,
        position: rotated.newPosition,
      });
      lastMoveWasRotateRef.current = true;
      soundEngine.playRotate();

      // Reset lock delay on rotation
      const isGrounded = !isValidPosition(
        boardRef.current,
        piece.type,
        rotated.newRotation,
        {
          x: rotated.newPosition.x,
          y: rotated.newPosition.y + 1,
        }
      );

      if (isGrounded && lockResetsCountRef.current < 15) {
        lockResetsCountRef.current++;
        if (lockTimerRef.current) {
          window.clearTimeout(lockTimerRef.current);
          lockTimerRef.current = window.setTimeout(() => {
            lockActivePiece();
          }, 500);
        }
      }
    }
  }, [lockActivePiece]);

  // Hold Piece (FE-004 hardened + FE-040.3/OPEN-001: Rescue Brick cannot be held)
  const holdCurrentPiece = useCallback(() => {
    const piece = activePieceRef.current;
    if (!piece || gameStatusRef.current !== 'playing') return;
    if (piece.isRescueBrick) {
      triggerBanner('RESCUE BRICK', 'CANNOT BE HELD · PLACE TO REPAIR', '#34d399');
      return;
    }
    if (!canHold) return;

    const result = executeHoldTransition({
      board: boardRef.current,
      activePiece: piece,
      holdPiece,
      canHold,
      nextQueue: nextQueueRef.current,
      pullNextPiece: () => bagRef.current.next(),
    });

    if (result.outcome === 'ignored') return;

    if (lockTimerRef.current) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }

    nextQueueRef.current = result.nextQueue;
    setNextQueueDisplay([...result.nextQueue]);
    setHoldPiece(result.newHoldPiece);

    if (result.outcome === 'top_out') {
      handleGameOverRef.current(false, result.blockedPieceType, 'top_out');
      return;
    }

    soundEngine.playHold();
    setCanHold(false);
    setActivePiece(result.newActivePiece);
    activePieceRef.current = result.newActivePiece;
    usedHoldThisPieceRef.current = true;
    lastMoveWasRotateRef.current = false;
    lockResetsCountRef.current = 0;
  }, [canHold, holdPiece]);

  // Explicit Pause / Resume Helpers with Frozen Active-Play Elapsed Timer (FE-007)
  const pauseGame = useCallback((reason: 'manual' | 'background' = 'manual') => {
    if (gameStatusRef.current !== 'playing') return;
    pauseStartedAtRef.current = Date.now();
    setPauseReason(reason);
    setGameStatus('paused');
    gameStatusRef.current = 'paused';
    soundEngine.pauseMusic();
    if (dropTimerRef.current) {
      window.clearInterval(dropTimerRef.current);
      dropTimerRef.current = null;
    }
    if (gameClockRef.current) {
      window.clearInterval(gameClockRef.current);
      gameClockRef.current = null;
    }
    if (lockTimerRef.current) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
  }, []);

  const resumeGame = useCallback(() => {
    if (gameStatusRef.current !== 'paused') return;
    if (pauseStartedAtRef.current !== null) {
      pausedDurationMsRef.current += Math.max(0, Date.now() - pauseStartedAtRef.current);
      pauseStartedAtRef.current = null;
    }
    setPauseReason(null);
    setGameStatus('playing');
    gameStatusRef.current = 'playing';
  }, []);

  // Pause / Resume Toggle
  const handleTogglePause = useCallback(() => {
    if (gameStatusRef.current === 'playing') {
      pauseGame('manual');
    } else if (gameStatusRef.current === 'paused') {
      resumeGame();
    }
  }, [pauseGame, resumeGame]);

  // Automatic Pause on Web Visibility Change, Pagehide, and Native Capacitor App Backgrounding (FE-007)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden && gameStatusRef.current === 'playing') {
        pauseGame('background');
      }
    };
    const handlePageHide = () => {
      if (gameStatusRef.current === 'playing') {
        pauseGame('background');
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    const unregisterNativeLifecycle = registerNativeAppLifecycleHandler(() => {
      if (gameStatusRef.current === 'playing') {
        pauseGame('background');
      }
    });

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      unregisterNativeLifecycle();
    };
  }, [pauseGame]);

  // Clean Main Menu Navigation without Browser Refresh (FE-003)
  const handleReturnToMainMenu = useCallback(() => {
    soundEngine.playButtonClick();
    if (gameStatusRef.current === 'gameover' || gameStatusRef.current === 'victory') {
      finalizeCurrentRunScore();
    }
    if (dropTimerRef.current) {
      window.clearInterval(dropTimerRef.current);
      dropTimerRef.current = null;
    }
    if (gameClockRef.current) {
      window.clearInterval(gameClockRef.current);
      gameClockRef.current = null;
    }
    if (lockTimerRef.current) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
    if (lineClearTimerRef.current) {
      window.clearTimeout(lineClearTimerRef.current);
      lineClearTimerRef.current = null;
    }
    if (settleTimerRef.current) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    setSettleShiftByVisibleRow(null);
    activeGuestRunInProgressRef.current = false;
    setActiveGuestRunInProgress(false);
    soundEngine.stopMusic();
    setPauseReason(null);
    setSlowMotionRemainingMs(0);
    slowMotionRemainingRef.current = 0;
    setActivePiece(null);
    activePieceRef.current = null;
    setGameStatus('idle');
    gameStatusRef.current = 'idle';
    setCurrentView('home');
  }, [finalizeCurrentRunScore]);

  // One-Revive-Per-Session Ranked Continue via Atomic Backend Coin Spend (Section 16 & FE-002)
  const handleContinueWithRevive = useCallback(async () => {
    if (reviveLoading || reviveUsedRef.current || gameStatusRef.current !== 'gameover') {
      return;
    }
    const session = activeSessionRef.current;
    if (!session || !currentUserRef.current?.emailVerified || gameModeRef.current === 'zen') {
      setReviveError('Revive requires a signed-in ranked competitive session.');
      return;
    }

    setReviveLoading(true);
    setReviveError(null);
    try {
      const response = await requestSessionRevive({
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: `${runIdempotencyKeyRef.current}_revive_1`,
        placementSeq: placementsRef.current.length,
      });

      if (!response.ok) {
        if (typeof response.balance === 'number') {
          setWalletBalance(response.balance);
        }
        setReviveError(response.error || 'Unable to complete revive. Coin balance unchanged.');
        return;
      }

      if (typeof response.balance === 'number') {
        setWalletBalance(response.balance);
      }

      reviveUsedRef.current = true;
      reviveTransactionIdRef.current = response.reviveTransactionId || null;
      setReviveUsed(true);
      setReviveTransactionId(response.reviveTransactionId || null);

      // Account for time spent on the Game Over dialog so active-play elapsed time does not jump
      if (gameOverStartedAtRef.current !== null) {
        pausedDurationMsRef.current += Math.max(0, Date.now() - gameOverStartedAtRef.current);
        gameOverStartedAtRef.current = null;
      }

      // Deterministic board recovery (Section 16): clears top N occupied visible rows, 0 score/line credit
      const targetPieceType =
        pendingRevivePieceTypeRef.current ||
        (() => {
          ensureNextQueue();
          const next = nextQueueRef.current.shift()!;
          setNextQueueDisplay([...nextQueueRef.current]);
          return next;
        })();
      pendingRevivePieceTypeRef.current = null;

      const recovery = applyDeterministicReviveRecovery(
        boardRef.current,
        targetPieceType,
        response.clearTopOccupiedRows ?? COIN_ECONOMY_CONFIG.reviveClearTopOccupiedRows
      );

      setBoard(recovery.board);
      boardRef.current = recovery.board;

      const spawnPos = getSpawnPosition(targetPieceType);
      const revivedPiece: ActivePiece = {
        type: targetPieceType,
        rotation: 0,
        position: spawnPos,
      };
      setActivePiece(revivedPiece);
      activePieceRef.current = revivedPiece;
      setCanHold(true);
      usedHoldThisPieceRef.current = false;
      lastMoveWasRotateRef.current = false;
      lockResetsCountRef.current = 0;

      setGameStatus('playing');
      gameStatusRef.current = 'playing';
      soundEngine.playLevelUp();
      triggerBanner(
        'REVIVED!',
        `TOP ${COIN_ECONOMY_CONFIG.reviveClearTopOccupiedRows} ROWS CLEARED · RANKED RUN CONTINUES`,
        '#f59e0b'
      );
    } finally {
      setReviveLoading(false);
    }
  }, [ensureNextQueue, reviveLoading]);

  // Mode Change
  const handleSelectMode = (mode: GameMode) => {
    setGameMode(mode);
    gameModeRef.current = mode;
    setGameStatus('idle');
    gameStatusRef.current = 'idle';
    setPauseReason(null);
    setSlowMotionRemainingMs(0);
    slowMotionRemainingRef.current = 0;
    soundEngine.stopMusic();
    setStats(INITIAL_STATS);
    setHoldPiece(null);
    setBoard(createEmptyBoard());
    setActivePiece(null);
    activeGuestRunInProgressRef.current = false;
    setActiveGuestRunInProgress(false);
  };

  // Save Score & Open Leaderboard (View Results)
  const handleSaveScoreAndOpenLeaderboard = (playerName?: string) => {
    const finalName = (playerName || userProfile.name).trim() || userProfile.name;
    let scoreId = currentRunLocalScoreIdRef.current;

    if (!scoreId && (stats.score > 0 || stats.lines > 0)) {
      const saved = saveScoreEntry({
        playerName: finalName,
        score: stats.score,
        lines: stats.lines,
        level: stats.level,
        mode: gameMode,
        timeMs: stats.timeElapsed,
        date: new Date().toISOString().split('T')[0],
        avatar: userProfile.avatar,
        validationStatus: 'local_unverified',
        sessionId: activeSessionRef.current?.sessionId,
        revived: reviveUsedRef.current,
        reviveCount: reviveUsedRef.current ? 1 : 0,
        reviveTransactionId: reviveTransactionIdRef.current || undefined,
      });
      scoreId = saved.id;
      currentRunLocalScoreIdRef.current = scoreId;
      setLastSavedScoreId(scoreId);
    }

    if (scoreId) {
      enqueueVerifiedScoreForRun(finalName, scoreId, gameStatus === 'victory');
    }
    setIsLeaderboardOpen(true);
  };

  // Open Interactive Score Share Card Modal
  const handleOpenShare = useCallback(
    (custom?: Partial<ShareScoreData>) => {
      soundEngine.playButtonClick();
      const effectiveScore =
        custom?.score !== undefined ? custom.score : stats.score > 0 ? stats.score : topScore;
      setShareData({
        playerName: custom?.playerName || currentUser?.displayName || userProfile.name,
        avatar: custom?.avatar || currentUser?.avatar || userProfile.avatar,
        score: effectiveScore,
        lines: custom?.lines !== undefined ? custom.lines : stats.lines,
        level: custom?.level !== undefined ? custom.level : stats.level,
        mode: custom?.mode || gameMode,
        timeMs: custom?.timeMs !== undefined ? custom.timeMs : stats.timeElapsed,
        date: custom?.date || new Date().toISOString().split('T')[0],
        tetrises: custom?.tetrises !== undefined ? custom.tetrises : stats.tetrises,
        tSpins: custom?.tSpins !== undefined ? custom.tSpins : stats.tSpins,
        maxCombo: custom?.maxCombo !== undefined ? custom.maxCombo : stats.maxCombo,
      });
      setIsShareOpen(true);
    },
    [stats, topScore, currentUser, userProfile, gameMode]
  );

  // Sign out handler (re-engages mandatory Sign-In lock immediately if 2/2 guest runs already used)
  const handleSignOut = useCallback(async () => {
    soundEngine.playButtonClick();
    await signOutUser().catch(() => {});
    setCurrentUser(null);
    currentUserRef.current = null;
    activeSessionRef.current = null;
    activeGuestRunInProgressRef.current = false;
    setActiveGuestRunInProgress(false);
    setWalletBalance(null);
    setProgressionSnapshot(null);
    setLiveOpsSnapshot(null);
    setNewlyUnlockedAchievements([]);
    if (RELEASE_FEATURES.enforceGuestGameLimit) {
      const reconciled = await reconcileAllGuestQuotaStores(guestGamesCountRef.current).catch(
        () => guestGamesCountRef.current
      );
      if (reconciled > guestGamesCountRef.current) {
        guestGamesCountRef.current = reconciled;
        setGuestGamesCount(reconciled);
      }
    }
  }, []);

  const openProgressionHub = useCallback((tab: ProgressionTab = 'lucky_draw') => {
    setProgressionInitialTab(tab);
    setIsProgressionOpen(true);
    setSrAnnouncement('Opened Rewards Hub full-screen page');
    if (typeof window !== 'undefined' && window.history?.pushState) {
      try {
        window.history.pushState({ blocatoView: 'rewards' }, '');
      } catch {
        // Ignore restricted iframe history state errors
      }
    }
  }, []);

  // Browser Back button returns cleanly from Rewards Hub to Home Screen
  useEffect(() => {
    if (!isProgressionOpen || typeof window === 'undefined') return;
    const handlePopState = () => {
      setIsProgressionOpen(false);
      setCurrentView('home');
      setSrAnnouncement('Returned to Home Screen');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isProgressionOpen]);

  const claimableProgressionCount = progressionSnapshot
    ? progressionSnapshot.achievements.filter((a) => a.unlocked && !a.claimed).length +
      progressionSnapshot.dailyMissions.filter((m) => m.completed && !m.claimed).length
    : 0;

  const homeLiveOpsSummary: HomeLiveOpsSummary | null = liveOpsSnapshot
    ? {
        canSpinLuckyDraw: liveOpsSnapshot.luckyDraw.canSpinToday,
        streakDay: liveOpsSnapshot.streak.currentStreakDay,
        qualifiedToday: liveOpsSnapshot.streak.qualifiedToday,
        claimableStreakCount: liveOpsSnapshot.streak.days.filter((d) => d.unlocked && !d.claimed).length,
        claimableTrailCount: liveOpsSnapshot.treasureTrail.nodes.filter((n) => n.claimable).length,
        claimableEventsCount: liveOpsSnapshot.seasonalEvents.filter(
          (e) => e.completed && !e.claimed && e.status === 'active'
        ).length,
        claimableTournamentCount: liveOpsSnapshot.tournaments.filter((t) => t.canClaimReward).length,
        playerLevel: liveOpsSnapshot.playerLevel.level,
        playerTitle: liveOpsSnapshot.playerLevel.title,
      }
    : null;

  const activePbGhost: PersonalBestGhostRecord | null = (() => {
    void localGhostVersion;
    if (gameMode === 'zen' || settings.enablePersonalBestGhost === false) return null;
    const serverGhost = progressionSnapshot?.personalBestGhosts?.[gameMode] ?? null;
    return serverGhost ?? getLocalPersonalBestGhost(gameMode);
  })();

  const liveGhostComparison =
    gameStatus === 'playing' && activePbGhost
      ? evaluateGhostPaceDelta({
          ghost: activePbGhost,
          currentElapsedMs: stats.timeElapsed,
          currentLines: stats.lines,
          currentScore: stats.score,
        })
      : null;

  // Keyboard Handler with Key Repeat Guard (FE-004: prevents accidental repeated Hold/HardDrop)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Block all gameplay shortcuts while mandatory Sign-In lock or AuthModal is active
      if (isGuestHardLocked || isAuthOpen) {
        return;
      }
      // Ignore typing inside inputs/textareas
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (e.repeat) return;
        if (gameStatusRef.current === 'idle') {
          requestStartGame();
          return;
        }
        if (gameStatusRef.current === 'playing') {
          hardDrop();
          return;
        }
      }

      if (e.code === 'KeyP' || e.code === 'Escape') {
        e.preventDefault();
        if (e.repeat) return;
        handleTogglePause();
        return;
      }

      if (e.code === 'KeyR') {
        e.preventDefault();
        if (e.repeat) return;
        if (gameStatusRef.current === 'gameover' || gameStatusRef.current === 'victory') {
          finalizeCurrentRunScore();
        }
        requestStartGame();
        return;
      }

      if (gameStatusRef.current !== 'playing') return;

      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        e.preventDefault();
        moveHorizontal(-1);
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        e.preventDefault();
        moveHorizontal(1);
      } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
        e.preventDefault();
        softDrop();
      } else if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'KeyX') {
        e.preventDefault();
        if (e.repeat) return;
        rotatePiece(1);
      } else if (e.code === 'KeyZ' || e.code === 'ControlLeft' || e.code === 'ControlRight') {
        e.preventDefault();
        if (e.repeat) return;
        rotatePiece(-1);
      } else if (e.code === 'KeyC' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        e.preventDefault();
        if (e.repeat) return;
        holdCurrentPiece();
      } else if (e.code === 'Digit1') {
        e.preventDefault();
        if (e.repeat) return;
        handleActivateBoost('slow_gravity');
      } else if (e.code === 'Digit2') {
        e.preventDefault();
        if (e.repeat) return;
        handleActivateBoost('stack_shield');
      } else if (e.code === 'Digit3') {
        e.preventDefault();
        if (e.repeat) return;
        handleActivateBoost('gap_repair');
      } else if (e.code === 'Digit4') {
        e.preventDefault();
        if (e.repeat) return;
        handleActivateBoost('time_freeze');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    hardDrop,
    handleTogglePause,
    finalizeCurrentRunScore,
    requestStartGame,
    moveHorizontal,
    softDrop,
    rotatePiece,
    holdCurrentPiece,
    handleActivateBoost,
    isGuestHardLocked,
    isAuthOpen,
  ]);

  // Full-Stage Touch Gesture Engine (active whenever gestureControls is on OR on-screen buttons are hidden)
  const stageGestureEnabled =
    !isGuestHardLocked &&
    !isAuthOpen &&
    currentView === 'game' &&
    gameStatus === 'playing' &&
    (settings.gestureControls || !viewportFit.showTouchControls);

  useEffect(() => {
    const stageEl = gameStageRef.current;
    if (!stageEl || !stageGestureEnabled) return;

    const recognizer = new TouchGestureRecognizer(viewportFit.cellSize);

    const pulseHaptic = (ms: number) => {
      if (settings.hapticFeedback && typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(ms);
      }
    };

    const dispatchActions = (actions: ReturnType<TouchGestureRecognizer['handleTouchEnd']>) => {
      for (const action of actions) {
        if (action.type === 'move') {
          const dir = action.steps > 0 ? 1 : -1;
          const count = Math.abs(action.steps);
          for (let i = 0; i < count; i++) {
            moveHorizontal(dir);
          }
          pulseHaptic(8);
        } else if (action.type === 'softDrop') {
          for (let i = 0; i < action.steps; i++) {
            softDrop();
          }
          pulseHaptic(6);
        } else if (action.type === 'hardDrop') {
          hardDrop();
          pulseHaptic(18);
        } else if (action.type === 'rotateCW') {
          rotatePiece(1);
          pulseHaptic(10);
        } else if (action.type === 'hold') {
          holdCurrentPiece();
          pulseHaptic(14);
        }
      }
    };

    let trackingTouch = false;

    const handleTouchStart = (e: TouchEvent) => {
      if (isInteractiveTouchTarget(e.target)) {
        trackingTouch = false;
        recognizer.reset();
        return;
      }
      trackingTouch = true;
      const points = Array.from(e.touches).map((t) => ({ x: t.clientX, y: t.clientY }));
      const actions = recognizer.handleTouchStart(points, Date.now());
      if (actions.length > 0) {
        e.preventDefault();
        dispatchActions(actions);
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!trackingTouch || e.touches.length !== 1) return;
      e.preventDefault();
      const t = e.touches[0];
      const actions = recognizer.handleTouchMove({ x: t.clientX, y: t.clientY }, Date.now());
      if (actions.length > 0) {
        dispatchActions(actions);
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (!trackingTouch || e.changedTouches.length === 0) return;
      const t = e.changedTouches[0];
      const actions = recognizer.handleTouchEnd({ x: t.clientX, y: t.clientY }, Date.now());
      trackingTouch = false;
      if (actions.length > 0) {
        e.preventDefault();
        dispatchActions(actions);
      }
    };

    const handleTouchCancel = () => {
      trackingTouch = false;
      recognizer.reset();
    };

    stageEl.addEventListener('touchstart', handleTouchStart, { passive: false });
    stageEl.addEventListener('touchmove', handleTouchMove, { passive: false });
    stageEl.addEventListener('touchend', handleTouchEnd, { passive: false });
    stageEl.addEventListener('touchcancel', handleTouchCancel, { passive: true });

    return () => {
      stageEl.removeEventListener('touchstart', handleTouchStart);
      stageEl.removeEventListener('touchmove', handleTouchMove);
      stageEl.removeEventListener('touchend', handleTouchEnd);
      stageEl.removeEventListener('touchcancel', handleTouchCancel);
    };
  }, [
    stageGestureEnabled,
    viewportFit.cellSize,
    settings.hapticFeedback,
    moveHorizontal,
    softDrop,
    hardDrop,
    rotatePiece,
    holdCurrentPiece,
  ]);

  // Unified Gravity Modifier (FE-001 milestone slow-mo + FE-041 Slow Gravity & Time Freeze — single non-stacking controller)
  const unifiedGravity = React.useMemo(
    () =>
      resolveUnifiedGravityModifier({
        baseDropIntervalMs: getDropInterval(stats.level, gameMode),
        milestoneSlowMoRemainingMs: slowMotionRemainingMs,
        milestoneSlowMoFactor: slowMotionFactorRef.current,
        boostState,
      }),
    [stats.level, gameMode, slowMotionRemainingMs, boostState]
  );

  // Gravity Drop Loop (real-time clocks remain decoupled below; Time Freeze pauses gravity only)
  useEffect(() => {
    if (gameStatus !== 'playing') return;
    if (unifiedGravity.effectiveDropIntervalMs === null) {
      return;
    }

    dropTimerRef.current = window.setInterval(() => {
      softDrop();
    }, unifiedGravity.effectiveDropIntervalMs);

    return () => {
      if (dropTimerRef.current) {
        window.clearInterval(dropTimerRef.current);
        dropTimerRef.current = null;
      }
    };
  }, [gameStatus, unifiedGravity.effectiveDropIntervalMs, softDrop]);

  // Real-Time Active-Play Clock, Slow-Motion & v2.7 Boost Countdown Loop (FE-001, FE-007, FE-041)
  useEffect(() => {
    if (gameStatus !== 'playing') return;

    gameClockRef.current = window.setInterval(() => {
      const dt = 100;

      // Advance milestone slow-motion countdown in real time; auto-expire cleanly without stacking
      if (slowMotionRemainingRef.current > 0) {
        const nextSlow = Math.max(0, slowMotionRemainingRef.current - dt);
        slowMotionRemainingRef.current = nextSlow;
        setSlowMotionRemainingMs(nextSlow);
        if (nextSlow === 0) {
          slowMotionFactorRef.current = 1;
          triggerBanner('SPEED NORMAL', 'SLOW MOTION ENDED', '#94a3b8');
        }
      }

      // Advance v2.7 mid-game boost active timers & cooldowns in real time
      const tickedBoosts = tickBoostSessionState(boostStateRef.current, dt);
      if (tickedBoosts.nextState !== boostStateRef.current) {
        boostStateRef.current = tickedBoosts.nextState;
        setBoostState(tickedBoosts.nextState);
        if (tickedBoosts.expiredBoosts.includes('time_freeze')) {
          triggerBanner('GRAVITY RESUMED', 'TIME FREEZE ENDED', '#94a3b8');
        } else if (tickedBoosts.expiredBoosts.includes('slow_gravity')) {
          triggerBanner('SPEED NORMAL', 'SLOW GRAVITY ENDED', '#94a3b8');
        }
      }

      setStats((prev) => {
        const nextTime = prev.timeElapsed + dt;

        // Ultra Mode exact 2-Minute (120,000ms) real-time timer expiration check (FE-006)
        if (gameMode === 'ultra' && nextTime >= 120000) {
          window.setTimeout(() => handleGameOverRef.current(true, null, 'ultra_timeout'), 0);
        }

        return {
          ...prev,
          timeElapsed: gameMode === 'ultra' ? Math.min(120000, nextTime) : nextTime,
        };
      });
    }, 100);

    return () => {
      if (gameClockRef.current) {
        window.clearInterval(gameClockRef.current);
        gameClockRef.current = null;
      }
    };
  }, [gameStatus, gameMode]);

  // Compute Ghost Piece Position (supports both standard pieces and 1x1 Magical Rescue Brick)
  const ghostPos = React.useMemo(() => {
    if (!settings.ghostPiece || !activePiece || gameStatus !== 'playing') {
      return null;
    }
    if (activePiece.isRescueBrick) {
      return getRescueBrickGhostPosition(board, activePiece.position);
    }
    return getGhostPosition(board, activePiece);
  }, [settings.ghostPiece, activePiece, board, gameStatus]);

  const stackInDangerZone = React.useMemo(() => hasStackDangerHeight(board), [board]);

  const currentThemeConfig = THEMES[settings.theme];
  const isGameboy = settings.theme === 'gameboy';

  return (
    <div
      className={`min-h-[100dvh] flex flex-col justify-between transition-colors overflow-x-hidden theme-${settings.theme}-effect ${
        isGameboy
          ? 'bg-[#8b956d] text-[#1e2816]'
          : 'bg-slate-950 text-slate-100'
      }`}
    >
      {/* WCAG Skip to Main Content Link */}
      <a href="#main-content" className="skip-to-content">
        Skip to main content
      </a>

      {/* Polite Screen-Reader Live Region for Accessibility & State Updates */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {srAnnouncement}
      </div>

      {/* Pagewise Visuals */}
      {currentView === 'home' ? (
        /* SCREEN 1: CLEAN ABOVE-THE-FOLD ARCADE HOME */
        <div className="flex-1 flex flex-col justify-between min-h-[100dvh]">
          <Header
            currentMode={gameMode}
            onSelectMode={handleSelectMode}
            gameStatus={gameStatus}
            onTogglePause={handleTogglePause}
            onRestart={() => requestStartGame(gameMode)}
            soundEnabled={settings.soundEnabled}
            onToggleSound={() =>
              handleUpdateSettings({ soundEnabled: !settings.soundEnabled })
            }
            musicEnabled={settings.musicEnabled}
            onToggleMusic={() =>
              handleUpdateSettings({ musicEnabled: !settings.musicEnabled })
            }
            onOpenLeaderboard={() => setIsLeaderboardOpen(true)}
            onOpenSettings={() => setIsSettingsOpen(true)}
            onOpenHelp={() => setIsHelpOpen(true)}
            onOpenInstall={() => setIsInstallOpen(true)}
            userProfile={userProfile}
            onOpenProfile={() => setIsProfileOpen(true)}
            currentUser={currentUser}
            authEnabled={RELEASE_FEATURES.externalLoginEnabled}
            onOpenAuth={() => {
              if (!RELEASE_FEATURES.externalLoginEnabled) return;
              setAuthMode('signin');
              setIsAuthMandatory(false);
              setIsAuthOpen(true);
            }}
            onSignOut={handleSignOut}
            onOpenShare={() => handleOpenShare()}
            onGoHome={() => {
              setIsProgressionOpen(false);
              setCurrentView('home');
            }}
            onOpenDailyChallenge={() => setIsChallengeOpen(true)}
            isDailyChallengeCompleted={dailyChallenge.completed}
            onOpenFeedback={() => setIsFeedbackOpen(true)}
            onOpenRewards={() => openProgressionHub('lucky_draw')}
            isAdmin={isAdminUser}
            onOpenAdmin={() => setIsAdminOpen(true)}
            isFullscreen={viewportFit.isFullscreen}
            canToggleFullscreen={viewportFit.canToggleFullscreen}
            onToggleFullscreen={() => void viewportFit.toggleFullscreen()}
            theme={settings.theme}
          />

          <HomeScreen
            onPlayMode={(mode) => requestStartGame(mode)}
            onOpenDailyChallenge={() => setIsChallengeOpen(true)}
            onOpenLeaderboard={() => setIsLeaderboardOpen(true)}
            onOpenProfile={() => setIsProfileOpen(true)}
            onOpenHowToPlay={() => setIsHelpOpen(true)}
            onOpenTerms={() => setIsTermsOpen(true)}
            onOpenFeedback={() => setIsFeedbackOpen(true)}
            authEnabled={RELEASE_FEATURES.externalLoginEnabled}
            onOpenAuth={() => {
              if (!RELEASE_FEATURES.externalLoginEnabled) return;
              setAuthMode('signup');
              setIsAuthMandatory(
                RELEASE_FEATURES.enforceGuestGameLimit && !currentUser && guestGamesCount >= 2
              );
              setIsAuthOpen(true);
            }}
            currentUser={currentUser}
            guestGamesPlayed={guestGamesCount}
            userProfile={userProfile}
            dailyChallenge={dailyChallenge}
            themeConfig={currentThemeConfig}
            topScore={topScore}
            walletBalance={walletBalance}
            walletMilestones={walletMilestones}
            cricketFeed={cricketFeed}
            onSelectCricketMatch={(match) => setSelectedCricketMatch(match)}
            onOpenProgression={openProgressionHub}
            claimableProgressionCount={claimableProgressionCount}
            liveOpsSummary={homeLiveOpsSummary}
            activeCelebration={visibleCelebration}
            onDismissCelebration={handleDismissCelebration}
            soundEnabled={settings.soundEnabled}
          />

          <footer
            className={`relative z-10 w-full text-center px-4 py-2.5 text-[11px] font-mono border-t safe-pb ${
              isGameboy
                ? 'text-[#1e2816] border-[#1e2816]/40 bg-[#9ba87b]'
                : 'text-slate-300 border-slate-800 bg-slate-950/95'
            }`}
          >
            BLOCATO<span className={isGameboy ? 'font-bold' : 'text-amber-400'}>®</span> ARCADE · Registered Trademark. © 2026. All Rights Reserved.
          </footer>
        </div>
      ) : (
        /* SCREEN 2: ADAPTIVE EDGE-TO-EDGE FULLSCREEN GAMEPLAY (Portrait Phone, Landscape Handheld, Tablet & Desktop) */
        <div
          className={`fixed inset-0 w-full h-[100dvh] max-h-[100dvh] overflow-hidden flex flex-col justify-between z-20 select-none ${
            isGameboy ? 'bg-[#8b956d] text-[#1e2816]' : 'bg-slate-950 text-slate-100'
          }`}
        >
          {/* Top Gameplay Bar: Safe-area padded, theme-aware high contrast, >= 44px touch targets */}
          <header
            className={`w-full shrink-0 px-2 sm:px-4 py-1.5 border-b flex items-center justify-between gap-2 shadow-md safe-pt safe-px ${
              isGameboy
                ? 'border-[#1e2816] bg-[#9ba87b] text-[#1e2816]'
                : 'border-slate-700/80 bg-slate-900/95 text-slate-100 backdrop-blur-md'
            }`}
          >
            {/* Left: Home / Exit back to Screen 1 */}
            <button
              type="button"
              onClick={handleReturnToMainMenu}
              aria-label="Return to Home Screen"
              className={`min-h-[44px] min-w-[44px] flex items-center justify-center gap-1.5 px-2.5 sm:px-3 rounded-xl border text-xs font-mono font-bold transition-all active:scale-95 cursor-pointer ${
                isGameboy
                  ? 'bg-[#1e2816] text-[#e4edd0] border-[#1e2816]'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
              }`}
              title="Return to Home Screen"
            >
              <Home className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden xs:inline">Home</span>
            </button>

            {/* Center: Live Score, Level, Lines & Mode Clocks */}
            <div className="flex items-center gap-2 sm:gap-4 font-mono min-w-0">
              <div className="flex flex-col items-center">
                <span
                  className={`text-[9px] uppercase tracking-wider font-bold leading-none ${
                    isGameboy ? 'text-[#1e2816]' : 'text-slate-300'
                  }`}
                >
                  Score
                </span>
                <span
                  className={`text-sm sm:text-base font-black tabular-nums leading-tight ${
                    isGameboy ? 'text-[#1e2816]' : 'text-amber-300'
                  }`}
                >
                  {stats.score.toLocaleString()}
                </span>
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 text-xs font-bold">
                <span
                  className={`px-2 py-0.5 rounded-md border ${
                    isGameboy
                      ? 'bg-[#8b956d] border-[#1e2816] text-[#1e2816]'
                      : 'bg-slate-800 border-slate-600 text-cyan-300'
                  }`}
                >
                  Lv {stats.level}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md border ${
                    isGameboy
                      ? 'bg-[#8b956d] border-[#1e2816] text-[#1e2816]'
                      : 'bg-slate-800 border-slate-600 text-slate-100'
                  }`}
                >
                  {gameMode === 'sprint' ? `${stats.lines}/40` : `${stats.lines}L`}
                </span>
                {gameMode === 'sprint' && (
                  <span
                    className={`px-2 py-0.5 rounded-md border tabular-nums ${
                      isGameboy
                        ? 'bg-[#1e2816] border-[#1e2816] text-[#e4edd0]'
                        : 'bg-slate-800 border-amber-400/60 text-amber-300'
                    }`}
                    title="Sprint 40L Real-Time Clock"
                  >
                    {`${Math.floor(stats.timeElapsed / 60000)}:${Math.floor((stats.timeElapsed % 60000) / 1000)
                      .toString()
                      .padStart(2, '0')}.${Math.floor((stats.timeElapsed % 1000) / 100)}`}
                  </span>
                )}
                {gameMode === 'ultra' && (() => {
                  const remMs = Math.max(0, 120_000 - stats.timeElapsed);
                  const remSecs = Math.ceil(remMs / 1000);
                  const m = Math.floor(remSecs / 60);
                  const s = remSecs % 60;
                  return (
                    <span
                      className={`px-2 py-0.5 rounded-md border tabular-nums ${
                        isGameboy
                          ? 'bg-[#1e2816] border-[#1e2816] text-[#e4edd0]'
                          : remMs <= 15_000
                          ? 'bg-slate-800 border-rose-400 text-rose-300 animate-pulse'
                          : 'bg-slate-800 border-pink-400/60 text-pink-300'
                      }`}
                      title="Ultra 2-Minute Real-Time Countdown"
                    >
                      {`${m}:${s.toString().padStart(2, '0')}`}
                    </span>
                  );
                })()}
              </div>
            </div>

            {/* Right: Pads Toggle, Pause, Restart, Fullscreen Toggle & Details */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playButtonClick();
                  handleToggleOnScreenButtons();
                }}
                aria-label={
                  viewportFit.showTouchControls
                    ? 'Hide on-screen buttons for full-screen touch play'
                    : 'Show on-screen touch buttons'
                }
                aria-pressed={!viewportFit.showTouchControls}
                className={`min-h-[44px] min-w-[44px] px-2 rounded-xl border flex items-center justify-center gap-1 text-xs font-mono font-bold transition-all active:scale-95 cursor-pointer ${
                  isGameboy
                    ? viewportFit.showTouchControls
                      ? 'bg-[#8b956d] hover:bg-[#7f8c60] border-[#1e2816] text-[#1e2816]'
                      : 'bg-[#1e2816] border-[#1e2816] text-[#e4edd0]'
                    : viewportFit.showTouchControls
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                    : 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400/60 text-emerald-200'
                }`}
                title={
                  viewportFit.showTouchControls
                    ? 'Hide On-Screen Buttons (Full-Screen Touch Mode)'
                    : 'Show On-Screen Buttons'
                }
              >
                <Gamepad2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="hidden md:inline">
                  {viewportFit.showTouchControls ? 'Pads' : 'Touch'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleTogglePause}
                aria-label={gameStatus === 'paused' ? 'Resume Game' : 'Pause Game'}
                className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center transition-all active:scale-95 cursor-pointer ${
                  isGameboy
                    ? 'bg-[#8b956d] hover:bg-[#7f8c60] border-[#1e2816] text-[#1e2816]'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                }`}
                title={gameStatus === 'paused' ? 'Resume Game (P)' : 'Pause Game (P)'}
              >
                {gameStatus === 'paused' ? (
                  <Play className="w-4 h-4 fill-current text-emerald-400" aria-hidden="true" />
                ) : (
                  <Pause className="w-4 h-4" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => requestStartGame(gameMode)}
                aria-label="Restart Game"
                className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center transition-all active:scale-95 cursor-pointer ${
                  isGameboy
                    ? 'bg-[#8b956d] hover:bg-[#7f8c60] border-[#1e2816] text-[#1e2816]'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                }`}
                title="Restart Game (R)"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
              </button>

              {viewportFit.canToggleFullscreen && (
                <button
                  type="button"
                  onClick={() => void viewportFit.toggleFullscreen()}
                  aria-label={viewportFit.isFullscreen ? 'Exit Full Screen' : 'Enter Full Screen'}
                  aria-pressed={viewportFit.isFullscreen}
                  className={`hidden sm:flex min-h-[44px] min-w-[44px] rounded-xl border items-center justify-center transition-all active:scale-95 cursor-pointer ${
                    isGameboy
                      ? 'bg-[#8b956d] hover:bg-[#7f8c60] border-[#1e2816] text-[#1e2816]'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                  }`}
                  title={viewportFit.isFullscreen ? 'Exit Full Screen' : 'Enter Full Screen'}
                >
                  {viewportFit.isFullscreen ? (
                    <Minimize2 className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  soundEngine.playButtonClick();
                  setIsGameDetailsOpen(true);
                }}
                aria-label="Open Game Details and Settings"
                className={`min-h-[44px] flex items-center justify-center gap-1 px-2.5 rounded-xl border text-xs font-mono font-bold transition-all active:scale-95 cursor-pointer ${
                  isGameboy
                    ? 'bg-[#1e2816] text-[#e4edd0] border-[#1e2816]'
                    : 'bg-cyan-500/20 hover:bg-cyan-500/30 border-cyan-400/60 text-cyan-200'
                }`}
                title="Open Game Details & Settings"
              >
                <SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Details</span>
              </button>
            </div>
          </header>

          {/* Optional Live Cricket Score Ticker strip ABOVE gameplay board */}
          <ActiveGameCricketTicker
            preferences={cricketPreferences}
            onUpdatePreferences={(updates) => {
              const updated = saveCricketPreferences(updates);
              setCricketPreferences(updated);
              if (currentUser?.emailVerified) {
                void syncQueue.enqueueCricketPreferencesSync(updated);
              }
            }}
          />

          {/* v2.7 Equal-Opportunity Mid-Game Boost & Rescue Brick Strip (FE-040, FE-041) */}
          <div
            className={`w-full shrink-0 py-1 px-2 border-b safe-px ${
              isGameboy
                ? 'border-[#1e2816]/40 bg-[#9ba87b]/90'
                : 'border-slate-800/80 bg-slate-950/90'
            }`}
          >
            <MidGameBoostBar
              boostState={boostState}
              isPlaying={gameStatus === 'playing'}
              isMilestoneSlowMoActive={slowMotionRemainingMs > 0}
              isRescueBrickActive={Boolean(activePiece?.isRescueBrick)}
              hasDangerHeight={stackInDangerZone}
              themeConfig={currentThemeConfig}
              compact={viewportFit.layoutMode !== 'desktop_full'}
              onActivateBoost={handleActivateBoost}
            />
          </div>

          {/* Measured Adaptive Playfield Stage */}
          <main
            id="main-content"
            ref={gameStageRef}
            tabIndex={-1}
            style={{ touchAction: stageGestureEnabled ? 'none' : undefined }}
            className={`relative flex-1 min-h-0 flex items-center justify-center p-1 sm:p-2 w-full overflow-hidden safe-px ${
              !viewportFit.showBottomTouchBar ? 'safe-pb' : ''
            }`}
          >
            {viewportFit.layoutMode === 'landscape_handheld' ? (
              /* LANDSCAPE PHONE / SHORT TABLET: 3-Column Handheld Ergonomic Layout */
              <div className="flex items-center justify-center gap-2 sm:gap-3 w-full h-full max-w-5xl">
                {/* Left Rail: Hold Queue + Left Thumb Movement Controls */}
                <div
                  className="flex flex-col items-center justify-between h-full py-1 shrink-0"
                  style={{ width: `${viewportFit.sideRailWidth}px` }}
                >
                  <HoldQueue
                    holdPiece={holdPiece}
                    canHold={canHold}
                    themeConfig={currentThemeConfig}
                    onHoldClick={holdCurrentPiece}
                    compact
                  />
                  <TouchControls
                    orientation="landscape_left"
                    onMoveLeft={() => moveHorizontal(-1)}
                    onMoveRight={() => moveHorizontal(1)}
                    onSoftDrop={softDrop}
                    onHardDrop={hardDrop}
                    onRotateCW={() => rotatePiece(1)}
                    onRotateCCW={() => rotatePiece(-1)}
                    onHold={holdCurrentPiece}
                    canHold={canHold}
                    themeConfig={currentThemeConfig}
                    hapticEnabled={settings.hapticFeedback}
                    layout={settings.touchLayout}
                    dasMs={settings.das}
                    arrMs={settings.arr}
                  />
                </div>

                {/* Center: Full-Height Measured 10x20 Matrix */}
                <div className="flex flex-col items-center justify-center shrink-0">
                  <TetrisBoard
                    board={board}
                    activePiece={activePiece}
                    ghostPos={ghostPos}
                    clearingRows={clearingRows}
                    screenShake={screenShake}
                    gameStatus={gameStatus}
                    gameMode={gameMode}
                    themeConfig={currentThemeConfig}
                    floatingText={floatingText}
                    onStartGame={() => requestStartGame(gameMode)}
                    onResumeGame={resumeGame}
                    onRestartGame={() => requestStartGame(gameMode)}
                    onReturnMainMenu={handleReturnToMainMenu}
                    pauseReason={pauseReason}
                    slowMotionRemainingMs={unifiedGravity.remainingMs}
                    activeGravityEffect={unifiedGravity.activeEffect}
                    blockSkin={progressionSnapshot?.equippedCosmetics.blockSkin ?? 'standard'}
                    boardEffect={progressionSnapshot?.equippedCosmetics.boardEffect ?? 'none'}
                    ghostComparison={liveGhostComparison}
                    comboCount={stats.combo}
                    isBackToBack={stats.backToBack}
                    quadStreak={stats.quadStreak ?? 0}
                    tripleStreak={stats.tripleStreak ?? 0}
                    collapseVisualSalt={collapseVisualSalt}
                    collapseSessionKey={collapseSessionKey}
                    settleShiftByVisibleRow={settleShiftByVisibleRow}
                    settleDurationMs={settleDurationMs}
                    onSwipeMove={(dx) => moveHorizontal(dx)}
                    onHardDrop={hardDrop}
                    onSoftDrop={softDrop}
                    onRotateCW={() => rotatePiece(1)}
                    onHold={holdCurrentPiece}
                    gestureEnabled={settings.gestureControls || !viewportFit.showTouchControls}
                    externalGestureStage={true}
                    onOpenShare={() => handleOpenShare()}
                    boardWidth={viewportFit.boardWidth}
                    boardHeight={viewportFit.boardHeight}
                    highContrast={Boolean(settings.highContrast)}
                    reducedMotion={isReducedMotion}
                    showGridLines={settings.gridLines}
                  />
                </div>

                {/* Right Rail: Next Queue + Right Thumb Rotate & Drop Controls */}
                <div
                  className="flex flex-col items-center justify-between h-full py-1 shrink-0"
                  style={{ width: `${viewportFit.sideRailWidth}px` }}
                >
                  <NextQueue
                    queue={nextQueueDisplay}
                    themeConfig={currentThemeConfig}
                    count={viewportFit.nextPreviewCount}
                    compact
                  />
                  <TouchControls
                    orientation="landscape_right"
                    onMoveLeft={() => moveHorizontal(-1)}
                    onMoveRight={() => moveHorizontal(1)}
                    onSoftDrop={softDrop}
                    onHardDrop={hardDrop}
                    onRotateCW={() => rotatePiece(1)}
                    onRotateCCW={() => rotatePiece(-1)}
                    onHold={holdCurrentPiece}
                    canHold={canHold}
                    themeConfig={currentThemeConfig}
                    hapticEnabled={settings.hapticFeedback}
                    layout={settings.touchLayout}
                    dasMs={settings.das}
                    arrMs={settings.arr}
                  />
                </div>
              </div>
            ) : (
              /* PORTRAIT PHONE / TABLET & FULLSCREEN DESKTOP */
              <div className="flex items-center justify-center gap-1.5 sm:gap-3 md:gap-6 w-full max-w-5xl">
                {/* Left: Hold Queue (+ Keyboard Hint on Desktop Full) */}
                <div className="flex flex-col items-center gap-3 shrink-0">
                  <HoldQueue
                    holdPiece={holdPiece}
                    canHold={canHold}
                    themeConfig={currentThemeConfig}
                    onHoldClick={holdCurrentPiece}
                    compact={viewportFit.compactSidePanels}
                  />
                  {viewportFit.layoutMode === 'desktop_full' && (
                    <div
                      className={`hidden lg:flex flex-col gap-1 p-2.5 rounded-xl border text-[10px] font-mono w-28 ${
                        isGameboy
                          ? 'bg-[#9ba87b] border-2 border-[#1e2816] text-[#1e2816]'
                          : 'bg-slate-900/85 border-slate-700 text-slate-300'
                      }`}
                    >
                      <span className="font-bold uppercase tracking-wider mb-0.5">Keys</span>
                      <span>← → Move</span>
                      <span>↑ / Z Rotate</span>
                      <span>↓ Soft Drop</span>
                      <span>Space Slam</span>
                      <span>C Hold · P Pause</span>
                      <span>1–4 Boosts</span>
                    </div>
                  )}
                </div>

                {/* Center: Crisp Measured Tetris Matrix */}
                <div className="flex flex-col items-center shrink-0">
                  <TetrisBoard
                    board={board}
                    activePiece={activePiece}
                    ghostPos={ghostPos}
                    clearingRows={clearingRows}
                    screenShake={screenShake}
                    gameStatus={gameStatus}
                    gameMode={gameMode}
                    themeConfig={currentThemeConfig}
                    floatingText={floatingText}
                    onStartGame={() => requestStartGame(gameMode)}
                    onResumeGame={resumeGame}
                    onRestartGame={() => requestStartGame(gameMode)}
                    onReturnMainMenu={handleReturnToMainMenu}
                    pauseReason={pauseReason}
                    slowMotionRemainingMs={unifiedGravity.remainingMs}
                    activeGravityEffect={unifiedGravity.activeEffect}
                    blockSkin={progressionSnapshot?.equippedCosmetics.blockSkin ?? 'standard'}
                    boardEffect={progressionSnapshot?.equippedCosmetics.boardEffect ?? 'none'}
                    ghostComparison={liveGhostComparison}
                    comboCount={stats.combo}
                    isBackToBack={stats.backToBack}
                    quadStreak={stats.quadStreak ?? 0}
                    tripleStreak={stats.tripleStreak ?? 0}
                    collapseVisualSalt={collapseVisualSalt}
                    collapseSessionKey={collapseSessionKey}
                    settleShiftByVisibleRow={settleShiftByVisibleRow}
                    settleDurationMs={settleDurationMs}
                    onSwipeMove={(dx) => moveHorizontal(dx)}
                    onHardDrop={hardDrop}
                    onSoftDrop={softDrop}
                    onRotateCW={() => rotatePiece(1)}
                    onHold={holdCurrentPiece}
                    gestureEnabled={settings.gestureControls || !viewportFit.showTouchControls}
                    externalGestureStage={true}
                    onOpenShare={() => handleOpenShare()}
                    boardWidth={viewportFit.boardWidth}
                    boardHeight={viewportFit.boardHeight}
                    highContrast={Boolean(settings.highContrast)}
                    reducedMotion={isReducedMotion}
                    showGridLines={settings.gridLines}
                  />
                </div>

                {/* Right: Next Queue */}
                <div className="flex flex-col items-center shrink-0">
                  <NextQueue
                    queue={nextQueueDisplay}
                    themeConfig={currentThemeConfig}
                    count={viewportFit.nextPreviewCount}
                    compact={viewportFit.compactSidePanels}
                  />
                </div>
              </div>
            )}

            {/* Non-blocking 2.8s hint shown once when entering Full-Screen Touch Mode */}
            {touchModeHintVisible && !viewportFit.showTouchControls && (
              <div
                role="status"
                aria-live="polite"
                className={`pointer-events-none fixed bottom-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1.5 rounded-xl border text-[11px] font-mono font-semibold shadow-xl whitespace-nowrap max-w-[94vw] truncate safe-pb ${
                  isGameboy
                    ? 'bg-[#1e2816] border-[#1e2816] text-[#e4edd0]'
                    : 'bg-slate-900/95 border-emerald-400/60 text-emerald-100'
                }`}
              >
                Touch Mode: Swipe ◀▶ Move · Tap Rotate · Flick ▼ Drop · Flick ▲ Hold
              </div>
            )}
          </main>

          {/* Bottom Virtual Touch Controls (Portrait Phones & Tablets, or Always On in Settings) */}
          {viewportFit.showBottomTouchBar && (
            <footer
              className={`w-full shrink-0 py-1 border-t flex flex-col items-center safe-pb safe-px ${
                isGameboy
                  ? 'border-[#1e2816] bg-[#9ba87b]'
                  : 'border-slate-800 bg-slate-950/90 backdrop-blur-md'
              }`}
            >
              <TouchControls
                orientation="bottom"
                onMoveLeft={() => moveHorizontal(-1)}
                onMoveRight={() => moveHorizontal(1)}
                onSoftDrop={softDrop}
                onHardDrop={hardDrop}
                onRotateCW={() => rotatePiece(1)}
                onRotateCCW={() => rotatePiece(-1)}
                onHold={holdCurrentPiece}
                canHold={canHold}
                themeConfig={currentThemeConfig}
                hapticEnabled={settings.hapticFeedback}
                layout={settings.touchLayout}
                dasMs={settings.das}
                arrMs={settings.arr}
              />
            </footer>
          )}
        </div>
      )}

      {/* Modals & Dialogs */}
      <AuthModal
        isOpen={RELEASE_FEATURES.externalLoginEnabled && (isAuthOpen || isGuestHardLocked)}
        onClose={() => {
          // Non-dismissible when guest 2-game limit is exhausted and user is not signed in
          if (
            RELEASE_FEATURES.enforceGuestGameLimit &&
            (isGuestHardLocked ||
              (!currentUserRef.current &&
                guestGamesCountRef.current >= MAX_FREE_GUEST_GAMES &&
                !activeGuestRunInProgressRef.current))
          ) {
            return;
          }
          setIsAuthOpen(false);
          setIsAuthMandatory(false);
        }}
        onAuthSuccess={(user, needsGuestMigrationPrompt) => {
          setCurrentUser(user);
          currentUserRef.current = user;
          const updatedProfile = getUserProfile();
          setUserProfile(updatedProfile);
          userProfileRef.current = updatedProfile;
          setHasAgreedToTerms(true);
          setIsAuthMandatory(false);
          setIsAuthOpen(false);
          activeGuestRunInProgressRef.current = false;
          setActiveGuestRunInProgress(false);

          if (user.emailVerified) {
            void syncQueue.flush();
          }

          if (shouldOfferGuestMigration(needsGuestMigrationPrompt)) {
            migrationPromptShownRef.current = true;
            setIsGuestMigrationOpen(true);
            return;
          }

          if (pendingModeStart) {
            const m = pendingModeStart;
            setPendingModeStart(null);
            handleStartGame(m);
          }
        }}
        themeConfig={currentThemeConfig}
        initialMode={authMode}
        isMandatory={RELEASE_FEATURES.enforceGuestGameLimit && (isAuthMandatory || isGuestHardLocked)}
      />

      <GuestMigrationModal
        isOpen={RELEASE_FEATURES.externalLoginEnabled && isGuestMigrationOpen}
        onClose={() => {
          setIsGuestMigrationOpen(false);
          if (pendingModeStart) {
            const m = pendingModeStart;
            setPendingModeStart(null);
            handleStartGame(m);
          }
        }}
        onMigrated={() => {
          setUserProfile(getUserProfile());
          void syncQueue.flush();
        }}
        localProfile={userProfile}
        localSettings={settings}
        localPlayerScores={getLocalPlayerScoresOnly()}
        themeConfig={currentThemeConfig}
      />

      <TermsModal
        isOpen={isTermsOpen}
        onAccept={() => {
          setHasAgreedToTerms(true);
          setIsTermsOpen(false);
          if (pendingModeStart) {
            const m = pendingModeStart;
            setPendingModeStart(null);
            requestStartGame(m);
          } else {
            requestStartGame(gameMode);
          }
        }}
        onDecline={() => {
          setIsTermsOpen(false);
          setPendingModeStart(null);
          setCurrentView('home');
        }}
        themeConfig={currentThemeConfig}
      />

      <GameDetailsModal
        isOpen={isGameDetailsOpen}
        onClose={() => setIsGameDetailsOpen(false)}
        stats={stats}
        highScore={topScore}
        gameMode={gameMode}
        onSelectMode={handleSelectMode}
        onRestart={() => requestStartGame(gameMode)}
        onOpenLeaderboard={() => setIsLeaderboardOpen(true)}
        onOpenShare={() => handleOpenShare()}
        onOpenHelp={() => setIsHelpOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        soundEnabled={settings.soundEnabled}
        onToggleSound={() =>
          handleUpdateSettings({ soundEnabled: !settings.soundEnabled })
        }
        musicEnabled={settings.musicEnabled}
        onToggleMusic={() =>
          handleUpdateSettings({ musicEnabled: !settings.musicEnabled })
        }
        showTouchButtons={viewportFit.showTouchControls}
        onToggleTouchButtons={handleToggleOnScreenButtons}
        gestureControls={settings.gestureControls}
        onToggleGestureControls={() =>
          handleUpdateSettings({ gestureControls: !settings.gestureControls })
        }
        themeConfig={currentThemeConfig}
        userProfile={userProfile}
      />

      <ScoreShareModal
        isOpen={isShareOpen}
        onClose={() => setIsShareOpen(false)}
        data={shareData}
        themeConfig={currentThemeConfig}
      />

      <ProfileModal
        isOpen={isProfileOpen}
        onClose={() => setIsProfileOpen(false)}
        userProfile={userProfile}
        onProfileUpdated={(updated) => {
          setUserProfile(updated);
          userProfileRef.current = updated;
        }}
        cricketPreferences={cricketPreferences}
        onCricketPreferencesUpdated={(updated) => {
          setCricketPreferences(updated);
        }}
        themeConfig={currentThemeConfig}
        currentUser={currentUser}
        syncStatus={syncStatus}
        liveOps={liveOpsSnapshot}
        progression={progressionSnapshot}
        onLiveOpsUpdated={(snap) => setLiveOpsSnapshot(snap)}
        onOpenDailyChallenge={() => setIsChallengeOpen(true)}
        authEnabled={RELEASE_FEATURES.externalLoginEnabled}
        onOpenAuth={() => {
          if (!RELEASE_FEATURES.externalLoginEnabled) return;
          setIsProfileOpen(false);
          setAuthMode('signup');
          setIsAuthMandatory(
            RELEASE_FEATURES.enforceGuestGameLimit && !currentUser && guestGamesCount >= 2
          );
          setIsAuthOpen(true);
        }}
        onAccountDeleted={() => {
          setCurrentUser(null);
          currentUserRef.current = null;
          activeGuestRunInProgressRef.current = false;
          setActiveGuestRunInProgress(false);
          setUserProfile(getUserProfile());
          setWalletBalance(null);
          setProgressionSnapshot(null);
          setLiveOpsSnapshot(null);
          setIsProfileOpen(false);
          setCurrentView('home');
          if (RELEASE_FEATURES.enforceGuestGameLimit) {
            void reconcileAllGuestQuotaStores(guestGamesCountRef.current)
              .then((reconciled) => {
                if (reconciled > guestGamesCountRef.current) {
                  guestGamesCountRef.current = reconciled;
                  setGuestGamesCount(reconciled);
                }
              })
              .catch(() => {});
          }
        }}
        onEmailVerifiedRefresh={async () => {
          const verified = await refreshEmailVerificationStatus();
          if (verified && currentUserRef.current) {
            const nextUser = {
              ...currentUserRef.current,
              emailVerified: true,
              isVerified: true,
            };
            setCurrentUser(nextUser);
            currentUserRef.current = nextUser;
            void syncQueue.flush();
            void refreshAccountEconomySnapshots();
          }
        }}
        onOpenShare={() =>
          handleOpenShare({
            playerName: userProfile.name,
            avatar: userProfile.avatar,
            score: topScore,
            mode: gameMode,
          })
        }
      />

      <DailyChallengeModal
        isOpen={isChallengeOpen}
        onClose={() => setIsChallengeOpen(false)}
        challenge={dailyChallenge}
        userProfile={userProfile}
        onStartChallenge={() => {
          setIsChallengeOpen(false);
          requestStartGame('marathon');
        }}
        onShareBadge={() => {
          setIsChallengeOpen(false);
          handleOpenShare({
            playerName: userProfile.name,
            avatar: userProfile.avatar,
            score: topScore,
            mode: gameMode,
          });
        }}
        themeConfig={currentThemeConfig}
      />

      {/* ROM Boot & Emergency Watchdog Loading Screen */}
      {isLoadingScreenOpen && (
        <LoadingScreen
          onLoaded={() => setIsLoadingScreenOpen(false)}
          onEmergencyReset={() => {
            setBoard(createEmptyBoard());
            boardRef.current = createEmptyBoard();
            setActivePiece(null);
            activePieceRef.current = null;
            setGameStatus('idle');
            gameStatusRef.current = 'idle';
            if (dropTimerRef.current) window.clearInterval(dropTimerRef.current);
            if (lockTimerRef.current) window.clearTimeout(lockTimerRef.current);
            setIsLoadingScreenOpen(false);
            setCurrentView('home');
          }}
        />
      )}

      <LeaderboardModal
        isOpen={isLeaderboardOpen}
        onClose={() => setIsLeaderboardOpen(false)}
        currentMode={gameMode}
        themeConfig={currentThemeConfig}
        highlightScoreId={lastSavedScoreId}
        refreshToken={leaderboardRefreshToken}
        onOpenProfile={() => {
          setIsLeaderboardOpen(false);
          setIsProfileOpen(true);
        }}
        onShareScore={(entry) =>
          handleOpenShare({
            playerName: entry.playerName,
            avatar: entry.avatar,
            score: entry.score,
            lines: entry.lines,
            level: entry.level,
            mode: entry.mode,
            timeMs: entry.timeMs,
            date: entry.date,
          })
        }
      />

      <GameOverModal
        isOpen={gameStatus === 'gameover' || gameStatus === 'victory'}
        isVictory={gameStatus === 'victory'}
        gameOverReason={lastGameOverReason}
        stats={stats}
        mode={gameMode}
        previousBestScore={previousBestScore}
        unlockedBadges={sessionUnlockedBadges}
        newlyUnlockedAchievements={newlyUnlockedAchievements}
        onOpenProgression={openProgressionHub}
        themeConfig={currentThemeConfig}
        onPlayAgain={() => {
          finalizeCurrentRunScore();
          requestStartGame(gameMode);
        }}
        onMainMenu={handleReturnToMainMenu}
        onSaveScoreAndOpenLeaderboard={handleSaveScoreAndOpenLeaderboard}
        isAuthenticated={Boolean(currentUser?.emailVerified)}
        walletBalance={walletBalance}
        walletStale={walletStale}
        walletMilestones={walletMilestones}
        reviveCostCoins={walletReviveCost}
        coinReward={lastCoinReward}
        rewardSettlement={lastRewardSettlement}
        pendingSettlementCount={pendingSettlementCount}
        reconcilingReward={reconcilingReward}
        onReconcileReward={() => void handleReconcilePendingRewards()}
        canRevive={
          gameStatus === 'gameover' &&
          lastGameOverReason === 'top_out' &&
          !reviveUsed &&
          gameMode !== 'zen' &&
          Boolean(currentUser?.emailVerified) &&
          Boolean(activeSessionRef.current?.sessionId) &&
          walletBalance !== null &&
          walletBalance >= walletReviveCost
        }
        reviveUsed={reviveUsed}
        reviveTransactionId={reviveTransactionId}
        reviveLoading={reviveLoading}
        reviveError={reviveError}
        onContinueRevive={() => void handleContinueWithRevive()}
        userProfile={userProfile}
        onOpenProfile={() => setIsProfileOpen(true)}
        isGuestLimitReached={
          RELEASE_FEATURES.enforceGuestGameLimit && !currentUser && guestGamesCount >= 2
        }
        onOpenAuth={() => {
          if (!RELEASE_FEATURES.externalLoginEnabled) return;
          setAuthMode('signup');
          setIsAuthMandatory(true);
          setIsAuthOpen(true);
        }}
        onOpenFeedback={() => setIsFeedbackOpen(true)}
        activeCelebration={visibleCelebration}
        onDismissCelebration={handleDismissCelebration}
        onPlayCelebrationMode={(targetMode) => {
          finalizeCurrentRunScore();
          requestStartGame(targetMode);
        }}
        soundEnabled={settings.soundEnabled}
        onOpenShare={() =>
          handleOpenShare({
            playerName: userProfile.name,
            avatar: userProfile.avatar,
            score: stats.score,
            lines: stats.lines,
            level: stats.level,
            mode: gameMode,
            timeMs: stats.timeElapsed,
            tetrises: stats.tetrises,
            tSpins: stats.tSpins,
            maxCombo: stats.maxCombo,
          })
        }
      />

      <ProgressionHubModal
        isOpen={isProgressionOpen}
        initialTab={progressionInitialTab}
        onClose={() => {
          setIsProgressionOpen(false);
          setCurrentView('home');
          setSrAnnouncement('Returned to Home Screen');
          window.requestAnimationFrame(() => {
            document.getElementById('home-rewards-trigger')?.focus();
          });
        }}
        isAuthenticated={Boolean(currentUser?.emailVerified)}
        authEnabled={RELEASE_FEATURES.externalLoginEnabled}
        onOpenAuth={() => {
          if (!RELEASE_FEATURES.externalLoginEnabled) return;
          setIsProgressionOpen(false);
          setAuthMode('signin');
          setIsAuthMandatory(false);
          setIsAuthOpen(true);
        }}
        coinBalance={walletBalance ?? 0}
        walletStale={walletStale}
        pendingSettlementCount={pendingSettlementCount}
        liveOpsError={liveOpsLoadError}
        liveOpsState={liveOpsLoadState}
        progression={progressionSnapshot}
        liveOps={liveOpsSnapshot}
        localScores={getScoresByMode()}
        onProgressionUpdated={(snapshot, newBalance) => {
          setProgressionSnapshot(snapshot);
          if (typeof newBalance === 'number') {
            setWalletBalance(newBalance);
            setWalletStale(false);
          }
          // FIX-005 / AT-LO-006: Refresh wallet + transaction history after progression claim
          void refreshAccountEconomySnapshots();
        }}
        onLiveOpsUpdated={(snapshot, newBalance) => {
          setLiveOpsSnapshot(snapshot);
          setLiveOpsLoadError(null);
          setLiveOpsLoadState(snapshot.luckyDraw.todayDraw ? 'already_claimed' : 'loaded');
          if (typeof newBalance === 'number') {
            setWalletBalance(newBalance);
            setWalletStale(false);
          }
          // FIX-005 / AT-LO-006: Refresh wallet + transaction history + snapshot after Live Ops claim
          void refreshAccountEconomySnapshots();
        }}
        onThemeEquipped={(themeId) => handleUpdateSettings({ theme: themeId })}
        onRefreshProgression={refreshAccountEconomySnapshots}
        onReconcileSettlements={handleReconcilePendingRewards}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        ownedCosmetics={progressionSnapshot?.ownedCosmetics ?? []}
        onOpenCosmeticShop={() => openProgressionHub('shop')}
      />

      <HowToPlayModal
        isOpen={isHelpOpen}
        onClose={() => setIsHelpOpen(false)}
        themeConfig={currentThemeConfig}
      />

      <InstallAppModal
        isOpen={isInstallOpen}
        onClose={() => setIsInstallOpen(false)}
        themeConfig={currentThemeConfig}
      />

      <CricketMatchSummaryModal
        match={selectedCricketMatch}
        initialFreshness={cricketFeed?.dataFreshness || 'unavailable'}
        onClose={() => setSelectedCricketMatch(null)}
        themeConfig={currentThemeConfig}
      />

      <FeedbackModal
        isOpen={isFeedbackOpen}
        onClose={() => setIsFeedbackOpen(false)}
        playerName={currentUser?.displayName || userProfile.name}
        currentMode={gameMode}
        lastScore={stats.score}
        themeConfig={currentThemeConfig}
      />

      {isAdminUser && (
        <AdminDashboardModal
          isOpen={isAdminOpen}
          onClose={() => setIsAdminOpen(false)}
          adminEmail={adminEmail}
          onCelebrationsChanged={() => void refreshActiveCelebrations()}
        />
      )}
    </div>
  );
}
