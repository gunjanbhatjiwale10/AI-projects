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
  loadCricketPreferencesFromCloud,
  startCompetitiveSession,
  type ActiveCompetitiveSession,
} from './services/cloudService';
import type { ClearEvent, PiecePlacement } from './server/antiCheat';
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
import { HomeScreen } from './components/HomeScreen';
import { LoadingScreen } from './components/LoadingScreen';
import { DailyChallengeModal } from './components/DailyChallengeModal';
import { TermsModal } from './components/TermsModal';
import { GameDetailsModal } from './components/GameDetailsModal';
import { CricketMatchSummaryModal } from './components/CricketMatchSummaryModal';
import { Home, SlidersHorizontal, Pause, Play, RotateCcw } from 'lucide-react';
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
  gridLines: true,
  screenShake: true,
  hapticFeedback: true,
  theme: 'neon',
  das: 150,
  arr: 40,
  touchLayout: 'split',
  gestureControls: true,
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
  const [isLoadingScreenOpen, setIsLoadingScreenOpen] = useState(true);
  const [dailyChallenge, setDailyChallenge] = useState<DailyChallenge>(() => getDailyChallenge());
  const [isChallengeOpen, setIsChallengeOpen] = useState(false);
  const [isLeaderboardOpen, setIsLeaderboardOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isInstallOpen, setIsInstallOpen] = useState(false);
  const [isGameDetailsOpen, setIsGameDetailsOpen] = useState(false);
  const [lastSavedScoreId, setLastSavedScoreId] = useState<string | undefined>();

  // Terms & Conditions Agreement State
  const [hasAgreedToTerms, setHasAgreedToTerms] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('blocato_terms_agreed_v1') === 'true';
    }
    return false;
  });
  const [isTermsOpen, setIsTermsOpen] = useState(false);
  const [pendingModeStart, setPendingModeStart] = useState<GameMode | null>(null);

  // Guest games limit tracker (after 2 games, sign up / sign in is mandatory!)
  const [guestGamesCount, setGuestGamesCount] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('blocato_guest_games_count_v1');
      return stored ? parseInt(stored, 10) : 0;
    }
    return 0;
  });
  const [isAuthMandatory, setIsAuthMandatory] = useState(false);

  // Refs for loop, physics & competitive session anti-cheat
  const bagRef = useRef<BagRandomizer>(new BagRandomizer());
  const nextQueueRef = useRef<TetrominoType[]>([]);
  const [nextQueueDisplay, setNextQueueDisplay] = useState<TetrominoType[]>([]);
  const lockTimerRef = useRef<number | null>(null);
  const lockResetsCountRef = useRef(0);
  const lastMoveWasRotateRef = useRef(false);
  const dropTimerRef = useRef<number | null>(null);
  const gameClockRef = useRef<number | null>(null);
  const gameStartTimeRef = useRef<number>(0);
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
  const clearEventsRef = useRef<ClearEvent[]>([]);
  const placementsRef = useRef<PiecePlacement[]>([]);
  const usedHoldThisPieceRef = useRef<boolean>(false);
  const piecesSinceLastClearRef = useRef<number>(0);
  const runIdempotencyKeyRef = useRef<string>(generateIdempotencyKey('run'));
  const hasSubmittedRunRef = useRef<boolean>(false);
  const currentRunLocalScoreIdRef = useRef<string | null>(null);
  const migrationPromptShownRef = useRef<boolean>(false);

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

  // Initialize IndexedDB legacy migration, durable sync outbox, cricket preferences, and Firebase Auth observer
  useEffect(() => {
    void migrateLegacyLocalStorageToIndexedDb().then(() =>
      hydrateCricketPreferencesFromIdb().then((prefs) => {
        setCricketPreferences(prefs);
      })
    );
    syncQueue.init();
    const unsubscribeSync = syncQueue.subscribe(setSyncStatus);

    const unsubscribeAuth = subscribeToAuthChanges(({ user, needsGuestMigrationPrompt }) => {
      setCurrentUser(user);
      currentUserRef.current = user;
      const latestProfile = getUserProfile();
      setUserProfile(latestProfile);
      userProfileRef.current = latestProfile;

      if (user) {
        setIsAuthMandatory(false);
        if (user.emailVerified) {
          void syncQueue.flush();
          void loadCricketPreferencesFromCloud()
            .then((cloudPrefs) => {
              if (cloudPrefs) {
                const saved = saveCricketPreferences(cloudPrefs);
                setCricketPreferences(saved);
              }
            })
            .catch(() => {});
        }
        if (shouldOfferGuestMigration(needsGuestMigrationPrompt)) {
          migrationPromptShownRef.current = true;
          setIsGuestMigrationOpen(true);
        }
      } else {
        migrationPromptShownRef.current = false;
        prefetchedSessionRef.current = null;
      }
    });

    void initNativeShell();

    return () => {
      unsubscribeSync();
      unsubscribeAuth();
    };
  }, [shouldOfferGuestMigration]);

  // Android hardware Back button: close active modal, pause active game, or return Home before minimizing
  useEffect(() => {
    return registerNativeBackButtonHandler(() => {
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
      if (isAuthOpen) {
        setIsAuthOpen(false);
        return true;
      }
      if (currentView === 'game') {
        if (gameStatusRef.current === 'playing') {
          setGameStatus('paused');
          soundEngine.pauseMusic();
          return true;
        }
        setCurrentView('home');
        return true;
      }
      return false;
    });
  }, [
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
    isAuthOpen,
    currentView,
  ]);

  // Prefetch a single-use server-seeded session while on Home Screen for zero-latency seeded gameplay
  useEffect(() => {
    if (currentView !== 'home' || !currentUser?.emailVerified) return;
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
  }, [currentView, currentUser, gameMode]);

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

  // Screen shake trigger
  const triggerScreenShake = () => {
    if (!settings.screenShake) return;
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

  // Spawn next piece
  const spawnPiece = useCallback(
    (fromHold = false) => {
      ensureNextQueue();
      const type = nextQueueRef.current.shift()!;
      setNextQueueDisplay([...nextQueueRef.current]);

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

      // Check if spawn position is blocked -> GAME OVER
      if (!isValidPosition(boardRef.current, piece.type, piece.rotation, piece.position)) {
        handleGameOver(false);
        return;
      }

      setActivePiece(piece);
      setCanHold(!fromHold);
    },
    [ensureNextQueue]
  );

  // Start / Reset Game (uses server-issued 7-bag seed when available without blocking offline play)
  const handleStartGame = useCallback(
    (modeOverride?: GameMode) => {
      const effectiveMode = modeOverride || gameModeRef.current;
      gameModeRef.current = effectiveMode;

      const launchRun = (session: ActiveCompetitiveSession | null) => {
        soundEngine.init();
        setCurrentView('game');
        bagRef.current = new BagRandomizer(session?.seed);
        nextQueueRef.current = [];
        ensureNextQueue();

        const empty = createEmptyBoard();
        setBoard(empty);
        boardRef.current = empty;

        setHoldPiece(null);
        setCanHold(true);
        setClearingRows([]);
        setFloatingText(null);

        // Reset anti-cheat telemetry, seeded placements & session nonce for this run
        clearEventsRef.current = [];
        placementsRef.current = [];
        usedHoldThisPieceRef.current = false;
        piecesSinceLastClearRef.current = 0;
        hasSubmittedRunRef.current = false;
        currentRunLocalScoreIdRef.current = null;
        runIdempotencyKeyRef.current = generateIdempotencyKey('run');
        activeSessionRef.current = session;

        // If online & verified without a session yet (e.g. slow network race), request one asynchronously
        if (!session && currentUserRef.current?.emailVerified) {
          const expectedKey = runIdempotencyKeyRef.current;
          void startCompetitiveSession(effectiveMode).then((lateSession) => {
            if (lateSession && runIdempotencyKeyRef.current === expectedKey) {
              // Late session lacks matching initial seed; keep seed undefined so replay isn't mismatched
              activeSessionRef.current = { ...lateSession, seed: undefined };
            }
          });
        }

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

      // If signed-in, verified, and online, race session start with a tight 350ms cap so gameplay never stalls
      if (
        currentUserRef.current?.emailVerified &&
        (typeof navigator === 'undefined' || navigator.onLine)
      ) {
        let settled = false;
        const fallbackTimer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            launchRun(null);
          }
        }, 350);

        void startCompetitiveSession(effectiveMode).then((session) => {
          window.clearTimeout(fallbackTimer);
          if (!settled) {
            settled = true;
            launchRun(session);
          } else if (session) {
            // Save for next run instead of discarding
            prefetchedSessionRef.current = session;
          }
        });
        return;
      }

      launchRun(null);
    },
    [ensureNextQueue, settings.musicEnabled, settings.musicMode, spawnPiece]
  );

  // Guarded Start Game: Checks 2-game guest limitation (terms are accepted during sign in, not before)
  const requestStartGame = useCallback(
    (mode?: GameMode) => {
      const targetMode = mode || gameMode;
      if (mode && mode !== gameMode) {
        setGameMode(targetMode);
        gameModeRef.current = targetMode;
      }

      // After 2 games sign up is mandatory, only signed-in candidate is available to play game
      if (!currentUser) {
        const playedCount = parseInt(
          (typeof window !== 'undefined' &&
            localStorage.getItem('blocato_guest_games_count_v1')) ||
            String(guestGamesCount),
          10
        );

        if (playedCount >= 2) {
          setPendingModeStart(targetMode);
          setAuthMode('signup');
          setIsAuthMandatory(true);
          setIsAuthOpen(true);
          soundEngine.playGameOver();
          return;
        }
      }

      // Start game directly
      handleStartGame(targetMode);
    },
    [gameMode, currentUser, guestGamesCount, handleStartGame]
  );

  // Lock Active Piece and Process Clears
  const lockActivePiece = useCallback(() => {
    const piece = activePieceRef.current;
    if (!piece) return;

    if (lockTimerRef.current) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }

    const currentBoard = boardRef.current;
    const isTSpin = isTSpinMove(
      currentBoard,
      piece,
      lastMoveWasRotateRef.current
    );

    // Lock into board
    const newBoard = lockPieceToMatrix(currentBoard, piece);
    setActivePiece(null);
    activePieceRef.current = null;

    // Check completed lines
    const completedLines = findCompletedLines(newBoard);
    const linesCount = completedLines.length;

    // Record seeded piece-lock placement & clear events OUTSIDE setStats updater (safe under React 19 StrictMode)
    const lockElapsedMs = Math.max(0, Date.now() - gameStartTimeRef.current);
    placementsRef.current.push({
      seq: placementsRef.current.length,
      pieceType: piece.type,
      rotation: piece.rotation,
      x: piece.position.x,
      y: piece.position.y,
      usedHold: usedHoldThisPieceRef.current,
      isTSpin,
      elapsedMs: lockElapsedMs,
    });
    usedHoldThisPieceRef.current = false;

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
    }

    // Update stats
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
        score: prev.score + points,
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
      };

      // Sound & Banner Feedback for Line Wipes (1x, 2x, 3x, 4x Multipliers)
      if (linesCount > 0) {
        soundEngine.playClear(linesCount, linesCount === 4, isTSpin);
        if (linesCount === 4) {
          triggerScreenShake();
          soundEngine.playAIVoice(prev.backToBack ? 'back_to_back' : 'tetris');
          triggerBanner(
            'QUAD BLOCATO (4x)!',
            prev.backToBack ? `4x WIPE · BACK-TO-BACK +50% (+${points.toLocaleString()} PTS)` : `4x LINE WIPE (+${points.toLocaleString()} PTS)`,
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

        if (newCombo > 2) {
          soundEngine.playAIVoice('combo');
          triggerBanner(`COMBO x${newCombo}!`, `+${points.toLocaleString()} PTS`, '#38bdf8');
        } else if (newCombo > 1) {
          triggerBanner(`COMBO x${newCombo}!`, `+${points.toLocaleString()} PTS`, '#38bdf8');
        }
      }

      if (newLevel > prev.level && gameMode !== 'zen') {
        soundEngine.playLevelUp();
        soundEngine.playAIVoice('level_up');
        triggerBanner(`LEVEL ${newLevel}!`, 'GRAVITY INCREASED', '#10b981');
      }

      // Check sprint completion (40 lines)
      if (gameMode === 'sprint' && newLines >= 40) {
        window.setTimeout(() => handleGameOver(true), 300);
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
        setUserProfile(getUserProfile());
      }

      return nextStats;
    });

    if (linesCount > 0) {
      // Trigger flash animation
      setClearingRows(completedLines);
      window.setTimeout(() => {
        const clearedBoard = clearLinesFromMatrix(newBoard, completedLines);
        setBoard(clearedBoard);
        boardRef.current = clearedBoard;
        setClearingRows([]);
        spawnPiece();
      }, 180);
    } else {
      setBoard(newBoard);
      boardRef.current = newBoard;
      spawnPiece();
    }
  }, [gameMode, spawnPiece]);

  // Enqueue server-verified score submission at most once per run (idempotent + offline-safe)
  const enqueueVerifiedScoreForRun = useCallback(
    (finalName: string, localScoreId: string, isVictory: boolean) => {
      const user = currentUserRef.current;
      if (!user || !user.emailVerified || hasSubmittedRunRef.current) return;
      hasSubmittedRunRef.current = true;

      const latestStats = statsRef.current;
      const elapsedMs = Math.max(
        latestStats.timeElapsed,
        Date.now() - gameStartTimeRef.current
      );
      const session = activeSessionRef.current;
      const mode = gameModeRef.current;

      void syncQueue.enqueueScoreSubmission({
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
        isVictory,
        offlineFallback: !session,
      });
    },
    []
  );

  // Handle Game Over / Victory
  const handleGameOver = useCallback(
    (isVictory: boolean) => {
      if (gameStatusRef.current === 'gameover' || gameStatusRef.current === 'victory') {
        return;
      }
      setGameStatus(isVictory ? 'victory' : 'gameover');
      gameStatusRef.current = isVictory ? 'victory' : 'gameover';
      soundEngine.stopMusic();

      // Increment guest game count if player is not authenticated
      if (!currentUserRef.current) {
        setGuestGamesCount((prev) => {
          const next = prev + 1;
          try {
            localStorage.setItem('blocato_guest_games_count_v1', String(next));
          } catch {
            // ignore
          }
          return next;
        });
      } else if (statsRef.current.score > 0 && !currentRunLocalScoreIdRef.current) {
        // Auto-save & enqueue server verification for authenticated players
        const finalName = userProfileRef.current.name || currentUserRef.current.displayName;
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
        });
        currentRunLocalScoreIdRef.current = saved.id;
        setLastSavedScoreId(saved.id);
        enqueueVerifiedScoreForRun(finalName, saved.id, isVictory);
      }

      if (isVictory) {
        soundEngine.playLevelUp();
        soundEngine.playAIVoice('new_record');
      } else {
        soundEngine.playGameOver();
        soundEngine.playAIVoice('game_over');
      }

      if (dropTimerRef.current) {
        window.clearInterval(dropTimerRef.current);
        dropTimerRef.current = null;
      }
      if (lockTimerRef.current) {
        window.clearTimeout(lockTimerRef.current);
        lockTimerRef.current = null;
      }
    },
    [enqueueVerifiedScoreForRun]
  );

  // Soft Drop step (1 row down) - No points awarded on drop; points calculated after line wipes only
  const softDrop = useCallback(() => {
    const piece = activePieceRef.current;
    if (!piece || gameStatusRef.current !== 'playing') return false;

    const nextPos: Point = { x: piece.position.x, y: piece.position.y + 1 };
    if (isValidPosition(boardRef.current, piece.type, piece.rotation, nextPos)) {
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

    const ghost = getGhostPosition(boardRef.current, piece);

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
    if (isValidPosition(boardRef.current, piece.type, piece.rotation, nextPos)) {
      setActivePiece({ ...piece, position: nextPos });
      lastMoveWasRotateRef.current = false;
      soundEngine.playMove();

      // Lock delay reset rule: if on floor, reset lock delay timer up to 15 times
      const isGrounded = !isValidPosition(boardRef.current, piece.type, piece.rotation, {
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

  // Rotate Piece
  const rotatePiece = useCallback((direction: 1 | -1) => {
    const piece = activePieceRef.current;
    if (!piece || gameStatusRef.current !== 'playing') return;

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

  // Hold Piece
  const holdCurrentPiece = useCallback(() => {
    const piece = activePieceRef.current;
    if (!piece || !canHold || gameStatusRef.current !== 'playing') return;

    soundEngine.playHold();
    setCanHold(false);

    if (lockTimerRef.current) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }

    if (holdPiece === null) {
      setHoldPiece(piece.type);
      spawnPiece(true);
    } else {
      const swappedType = holdPiece;
      setHoldPiece(piece.type);
      const pos = getSpawnPosition(swappedType);
      setActivePiece({
        type: swappedType,
        rotation: 0,
        position: pos,
      });
      usedHoldThisPieceRef.current = true;
      lastMoveWasRotateRef.current = false;
      lockResetsCountRef.current = 0;
    }
  }, [canHold, holdPiece, spawnPiece]);

  // Pause / Resume Toggle
  const handleTogglePause = useCallback(() => {
    if (gameStatus === 'playing') {
      setGameStatus('paused');
      gameStatusRef.current = 'paused';
      soundEngine.pauseMusic();
      if (dropTimerRef.current) {
        window.clearInterval(dropTimerRef.current);
        dropTimerRef.current = null;
      }
    } else if (gameStatus === 'paused') {
      setGameStatus('playing');
      gameStatusRef.current = 'playing';
      if (settings.musicEnabled) {
        soundEngine.startMusic();
      }
    }
  }, [gameStatus, settings.musicEnabled]);

  // Mode Change
  const handleSelectMode = (mode: GameMode) => {
    setGameMode(mode);
    setGameStatus('idle');
    gameStatusRef.current = 'idle';
    soundEngine.stopMusic();
    setStats(INITIAL_STATS);
    setHoldPiece(null);
    setBoard(createEmptyBoard());
    setActivePiece(null);
  };

  // Save Score & Open Leaderboard
  const handleSaveScoreAndOpenLeaderboard = (playerName: string) => {
    const finalName = playerName.trim() || userProfile.name;
    let scoreId = currentRunLocalScoreIdRef.current;

    if (!scoreId) {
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
      });
      scoreId = saved.id;
      currentRunLocalScoreIdRef.current = scoreId;
    }

    setLastSavedScoreId(scoreId);
    enqueueVerifiedScoreForRun(finalName, scoreId, gameStatus === 'victory');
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

  // Sign out handler
  const handleSignOut = useCallback(async () => {
    soundEngine.playButtonClick();
    await signOutUser().catch(() => {});
    setCurrentUser(null);
    currentUserRef.current = null;
    activeSessionRef.current = null;
  }, []);

  // Keyboard Handler with Key Repeat Guard
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore typing inside inputs/textareas
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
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
        handleTogglePause();
        return;
      }

      if (e.code === 'KeyR') {
        e.preventDefault();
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
        rotatePiece(1);
      } else if (e.code === 'KeyZ' || e.code === 'ControlLeft' || e.code === 'ControlRight') {
        e.preventDefault();
        rotatePiece(-1);
      } else if (e.code === 'KeyC' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        e.preventDefault();
        holdCurrentPiece();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    hardDrop,
    handleTogglePause,
    requestStartGame,
    moveHorizontal,
    softDrop,
    rotatePiece,
    holdCurrentPiece,
  ]);

  // Main Drop & Game Timer Loop
  useEffect(() => {
    if (gameStatus !== 'playing') return;

    const interval = getDropInterval(stats.level, gameMode);

    dropTimerRef.current = window.setInterval(() => {
      softDrop();
    }, interval);

    // High resolution clock tracker for ms elapsed
    gameClockRef.current = window.setInterval(() => {
      const now = Date.now();
      const dt = 100;
      setStats((prev) => {
        const nextTime = prev.timeElapsed + dt;

        // Ultra Mode 2-Minute (120s) timer expiration check
        if (gameMode === 'ultra' && nextTime >= 120000) {
          handleGameOver(false);
        }

        return {
          ...prev,
          timeElapsed: nextTime,
        };
      });
    }, 100);

    return () => {
      if (dropTimerRef.current) {
        window.clearInterval(dropTimerRef.current);
        dropTimerRef.current = null;
      }
      if (gameClockRef.current) {
        window.clearInterval(gameClockRef.current);
        gameClockRef.current = null;
      }
    };
  }, [gameStatus, stats.level, gameMode, softDrop, handleGameOver]);

  // Compute Ghost Piece Position
  const ghostPos = React.useMemo(() => {
    if (!settings.ghostPiece || !activePiece || gameStatus !== 'playing') {
      return null;
    }
    return getGhostPosition(board, activePiece);
  }, [settings.ghostPiece, activePiece, board, gameStatus]);

  const currentThemeConfig = THEMES[settings.theme];
  const isGameboy = settings.theme === 'gameboy';

  return (
    <div
      className={`min-h-screen flex flex-col justify-between transition-colors overflow-x-hidden theme-${settings.theme}-effect ${
        isGameboy
          ? 'bg-[#8b956d] text-[#1e2816]'
          : 'bg-slate-950 text-slate-100'
      }`}
    >
      {/* Pagewise Visuals */}
      {currentView === 'home' ? (
        /* SCREEN 1: ALL ABOUT THE GAME (Arcade Hub, Features, Rules, Scoring, Modes, Challenges) */
        <div className="flex-1 flex flex-col justify-between min-h-screen">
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
            onOpenAuth={() => {
              setAuthMode('signin');
              setIsAuthMandatory(false);
              setIsAuthOpen(true);
            }}
            onSignOut={handleSignOut}
            onOpenShare={() => handleOpenShare()}
            onGoHome={() => setCurrentView('home')}
            onOpenDailyChallenge={() => setIsChallengeOpen(true)}
            isDailyChallengeCompleted={dailyChallenge.completed}
            theme={settings.theme}
          />

          <HomeScreen
            onPlayMode={(mode) => requestStartGame(mode)}
            onOpenDailyChallenge={() => setIsChallengeOpen(true)}
            onOpenLeaderboard={() => setIsLeaderboardOpen(true)}
            onOpenProfile={() => setIsProfileOpen(true)}
            onOpenHowToPlay={() => setIsHelpOpen(true)}
            onOpenTerms={() => setIsTermsOpen(true)}
            onOpenAuth={() => {
              setAuthMode('signup');
              setIsAuthMandatory(!currentUser && guestGamesCount >= 2);
              setIsAuthOpen(true);
            }}
            currentUser={currentUser}
            guestGamesPlayed={guestGamesCount}
            userProfile={userProfile}
            dailyChallenge={dailyChallenge}
            themeConfig={currentThemeConfig}
            topScore={topScore}
            cricketFeed={cricketFeed}
            onSelectCricketMatch={(match) => setSelectedCricketMatch(match)}
          />

          <footer className="w-full text-center px-4 py-3 text-[10px] font-mono text-slate-500 border-t border-slate-800/40 bg-slate-950/90">
            BLOCATO<span className="text-amber-500/80">®</span> ARCADE · Registered Trademark. © 2026. All Rights Reserved. Line wipe multipliers: 1L 1x · 2L 2x · 3L 3x · 4L 4x
            {!syncStatus.online
              ? ` · Offline${syncStatus.pendingCount > 0 ? ` (${syncStatus.pendingCount} queued)` : ''}`
              : syncStatus.syncing
              ? ' · Syncing'
              : syncStatus.pendingCount > 0
              ? ` · ${syncStatus.pendingCount} pending sync`
              : ''}
          </footer>
        </div>
      ) : (
        /* SCREEN 2: DEDICATED FULLSCREEN GAMEPLAY (HUD with Scores, Responsive Board, Touch Controls, Hidden Bit Details behind Menu) */
        <div
          className={`fixed inset-0 w-full h-[100dvh] max-h-[100dvh] overflow-hidden flex flex-col justify-between z-20 select-none ${
            isGameboy ? 'bg-[#8b956d] text-[#1e2816]' : 'bg-slate-950 text-slate-100'
          }`}
        >
          {/* Top Gameplay Bar: Home, Score, Level, Lines, Pause, Menu / Details Button */}
          <header className="w-full shrink-0 px-2 sm:px-4 py-1.5 border-b border-slate-800/60 bg-slate-900/80 backdrop-blur-md flex items-center justify-between gap-2 shadow-md">
            {/* Left: Home / Exit back to Screen 1 */}
            <button
              onClick={() => {
                soundEngine.playButtonClick();
                setCurrentView('home');
              }}
              className="flex items-center gap-1.5 px-2 sm:px-3 py-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-700/90 border border-slate-700 text-xs font-mono font-bold text-slate-200 transition-all active:scale-95 shadow-sm"
              title="Return to Game Overview / Home Screen"
            >
              <Home className="w-3.5 h-3.5" />
              <span className="hidden xs:inline">Home</span>
            </button>

            {/* Center: Live Score & Level & Lines HUD */}
            <div className="flex items-center gap-2 sm:gap-4 font-mono">
              <div className="flex flex-col items-center">
                <span className="text-[9px] uppercase tracking-wider text-slate-400 font-semibold leading-none">
                  Score
                </span>
                <span className="text-sm sm:text-base font-black text-amber-400 tabular-nums leading-tight">
                  {stats.score.toLocaleString()}
                </span>
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 text-xs font-bold">
                <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-cyan-300">
                  Lv {stats.level}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-slate-300">
                  {gameMode === 'sprint' ? `${stats.lines}/40` : `${stats.lines}L`}
                </span>
              </div>
            </div>

            {/* Right: Controls & Details / Menu button */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={handleTogglePause}
                className="p-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-slate-200 transition-all active:scale-95"
                title={gameStatus === 'paused' ? 'Resume Game' : 'Pause Game'}
              >
                {gameStatus === 'paused' ? (
                  <Play className="w-3.5 h-3.5 fill-current text-emerald-400" />
                ) : (
                  <Pause className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                onClick={() => requestStartGame(gameMode)}
                className="p-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-slate-200 transition-all active:scale-95"
                title="Restart Game"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              {/* Menu / Details button: displays the hidden bit statistics and options */}
              <button
                onClick={() => {
                  soundEngine.playButtonClick();
                  setIsGameDetailsOpen(true);
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-xs font-mono font-bold text-cyan-300 transition-all active:scale-95 shadow-sm shadow-cyan-500/10"
                title="Open Game Details, Multipliers & Settings Menu"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden xs:inline">Details</span>
              </button>
            </div>
          </header>

          {/* Center Playfield: Responsive Hold, Matrix Grid, Next Queue */}
          <main className="flex-1 flex items-center justify-center p-1 sm:p-2 w-full overflow-hidden">
            <div className="flex items-center justify-center gap-1.5 sm:gap-3 md:gap-6 w-full max-w-4xl">
              {/* Left: Hold Queue */}
              <div className="flex flex-col items-center shrink-0">
                <HoldQueue
                  holdPiece={holdPiece}
                  canHold={canHold}
                  themeConfig={currentThemeConfig}
                  onHoldClick={holdCurrentPiece}
                />
              </div>

              {/* Center: Tetris Matrix */}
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
                  onResumeGame={handleTogglePause}
                  onSwipeMove={(dx) => moveHorizontal(dx)}
                  onHardDrop={hardDrop}
                  onSoftDrop={softDrop}
                  onRotateCW={() => rotatePiece(1)}
                  onHold={holdCurrentPiece}
                  gestureEnabled={settings.gestureControls}
                  onOpenShare={() => handleOpenShare()}
                />
              </div>

              {/* Right: Next Queue */}
              <div className="flex flex-col items-center shrink-0">
                <NextQueue
                  queue={nextQueueDisplay}
                  themeConfig={currentThemeConfig}
                  count={3}
                />
              </div>
            </div>
          </main>

          {/* Bottom Ergonomic Virtual Touch Controls */}
          <footer className="w-full shrink-0 py-1 border-t border-slate-800/40 bg-slate-950/80 backdrop-blur-md flex flex-col items-center">
            <TouchControls
              onMoveLeft={() => moveHorizontal(-1)}
              onMoveRight={() => moveHorizontal(1)}
              onSoftDrop={softDrop}
              onHardDrop={hardDrop}
              onRotateCW={() => rotatePiece(1)}
              onRotateCCW={() => rotatePiece(-1)}
              onHold={holdCurrentPiece}
              themeConfig={currentThemeConfig}
              hapticEnabled={settings.hapticFeedback}
              layout={settings.touchLayout}
              dasMs={settings.das}
              arrMs={settings.arr}
            />
          </footer>
        </div>
      )}

      {/* Modals & Dialogs */}
      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => {
          setIsAuthOpen(false);
          setIsAuthMandatory(false);
          if (!currentUser && guestGamesCount >= 2) {
            setCurrentView('home');
          }
        }}
        onAuthSuccess={(user, needsGuestMigrationPrompt) => {
          setCurrentUser(user);
          currentUserRef.current = user;
          const updatedProfile = getUserProfile();
          setUserProfile(updatedProfile);
          userProfileRef.current = updatedProfile;
          setHasAgreedToTerms(true);
          setIsAuthMandatory(false);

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
        isMandatory={isAuthMandatory}
      />

      <GuestMigrationModal
        isOpen={isGuestMigrationOpen}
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
        onOpenDailyChallenge={() => setIsChallengeOpen(true)}
        onOpenAuth={() => {
          setIsProfileOpen(false);
          setAuthMode('signup');
          setIsAuthMandatory(!currentUser && guestGamesCount >= 2);
          setIsAuthOpen(true);
        }}
        onAccountDeleted={() => {
          setCurrentUser(null);
          currentUserRef.current = null;
          setUserProfile(getUserProfile());
          setIsProfileOpen(false);
          setCurrentView('home');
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
        stats={stats}
        mode={gameMode}
        themeConfig={currentThemeConfig}
        onPlayAgain={() => requestStartGame(gameMode)}
        onSaveScoreAndOpenLeaderboard={handleSaveScoreAndOpenLeaderboard}
        userProfile={userProfile}
        onOpenProfile={() => setIsProfileOpen(true)}
        isGuestLimitReached={!currentUser && guestGamesCount >= 2}
        onOpenAuth={() => {
          setAuthMode('signup');
          setIsAuthMandatory(true);
          setIsAuthOpen(true);
        }}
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

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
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
    </div>
  );
}
