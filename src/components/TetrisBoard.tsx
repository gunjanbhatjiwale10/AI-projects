/**
 * Blocato Arcade - Matrix Rendering Component
 * Visible 10x20 grid with ghost piece projection, line clear flash animations,
 * screen shake, and floating combo notifications.
 */

import React, { useRef, useEffect, useLayoutEffect, useMemo, useState, useCallback } from 'react';
import {
  ActivePiece,
  BoardMatrix,
  GameMode,
  GameStatus,
  Point,
  TetrominoType,
} from '../types/tetris';
import { BOARD_COLS, BUFFER_ROWS, TETROMINO_SHAPES } from '../utils/tetrisLogic';
import { ThemeConfig } from '../utils/themes';
import type { CosmeticBlockSkinId, CosmeticBoardEffectId } from '../config/engagementConfig';
import type { GhostPaceComparison } from '../utils/leaderboardCycles';
import {
  buildRowCollapsePlan,
  compute3DCubeFaceColors,
  type RowCollapseBrickSpec,
} from '../utils/v27Gameplay';
import { V27_ROW_COLLAPSE_VISUAL_CONFIG } from '../config/v27RulesetConfig';
import {
  Falling3DBricksPortal,
  type Falling3DCubeInstance,
  type Falling3DWave,
} from './Falling3DBricksPortal';
import {
  Flame,
  Home,
  Minus,
  Play,
  RotateCcw,
  Share2,
  Snowflake,
  Sparkles,
  Timer,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';

interface TetrisBoardProps {
  board: BoardMatrix;
  activePiece: ActivePiece | null;
  ghostPos: Point | null;
  clearingRows: number[];
  screenShake: boolean;
  gameStatus: GameStatus;
  gameMode: GameMode;
  themeConfig: ThemeConfig;
  floatingText: { id: string; text: string; subtext?: string; color: string } | null;
  onStartGame: () => void;
  onResumeGame: () => void;
  onRestartGame?: () => void;
  onReturnMainMenu?: () => void;
  pauseReason?: 'manual' | 'background' | null;
  slowMotionRemainingMs?: number;
  /** v2.7 FE-041: Unified active gravity modifier label (Time Freeze / Slow Gravity / Milestone Slow-Mo) */
  activeGravityEffect?: 'normal' | 'milestone_slow_mo' | 'slow_gravity' | 'time_freeze';
  /** v2.7 FE-039: Presentation-only visual salt, session reset nonce & post-collapse stack settle shift map */
  collapseVisualSalt?: number;
  collapseSessionKey?: number;
  settleShiftByVisibleRow?: Record<number, number> | null;
  settleDurationMs?: number;
  // v2.0 Engagement & Personalization (FE-011, FE-013, FE-014 — visual only)
  blockSkin?: CosmeticBlockSkinId;
  boardEffect?: CosmeticBoardEffectId;
  ghostComparison?: GhostPaceComparison | null;
  comboCount?: number;
  isBackToBack?: boolean;
  /** v2.7 FE-042: Active consecutive high-value streak display */
  quadStreak?: number;
  tripleStreak?: number;
  // Touch gestures handlers
  onSwipeMove?: (dx: number) => void;
  onHardDrop?: () => void;
  onSoftDrop?: () => void;
  onRotateCW?: () => void;
  onHold?: () => void;
  gestureEnabled: boolean;
  externalGestureStage?: boolean;
  onOpenShare?: () => void;
  boardWidth?: number;
  boardHeight?: number;
  highContrast?: boolean;
  reducedMotion?: boolean;
  showGridLines?: boolean;
}

export const TetrisBoard: React.FC<TetrisBoardProps> = ({
  board,
  activePiece,
  ghostPos,
  clearingRows,
  screenShake,
  gameStatus,
  gameMode,
  themeConfig,
  floatingText,
  onStartGame,
  onResumeGame,
  onRestartGame,
  onReturnMainMenu,
  pauseReason,
  slowMotionRemainingMs = 0,
  activeGravityEffect = 'normal',
  collapseVisualSalt = 17,
  collapseSessionKey = 0,
  settleShiftByVisibleRow = null,
  settleDurationMs = 220,
  blockSkin = 'standard',
  boardEffect = 'none',
  ghostComparison = null,
  comboCount = 0,
  isBackToBack = false,
  quadStreak = 0,
  tripleStreak = 0,
  onSwipeMove,
  onHardDrop,
  onSoftDrop,
  onRotateCW,
  onHold,
  gestureEnabled,
  externalGestureStage = false,
  onOpenShare,
  boardWidth,
  boardHeight,
  highContrast = false,
  reducedMotion = false,
  showGridLines = true,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const matrixRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const touchLastMoveRef = useRef<number>(0);

  // FE-039: Active off-screen 6-sided 3D falling brick waves (presentation-only)
  const [active3DWaves, setActive3DWaves] = useState<Falling3DWave[]>([]);
  const lastSpawnedWaveSaltRef = useRef<number>(-1);

  const handleWaveComplete = useCallback((waveId: string) => {
    setActive3DWaves((prev) => prev.filter((w) => w.id !== waveId));
  }, []);

  // Flush any mid-air falling 3D cubes on session restart, mode switch, idle state, or reducedMotion toggle
  useEffect(() => {
    setActive3DWaves([]);
    lastSpawnedWaveSaltRef.current = -1;
  }, [collapseSessionKey, gameMode, reducedMotion]);

  useEffect(() => {
    if (gameStatus === 'idle') {
      setActive3DWaves([]);
      lastSpawnedWaveSaltRef.current = -1;
    }
  }, [gameStatus]);

  // FE-039 / TECH-001: Pure presentation-only 3D Left-to-Right Row Collapse plan (zero board mutation)
  const collapsePlan = useMemo(() => {
    if (clearingRows.length === 0) return null;
    return buildRowCollapsePlan(board, clearingRows, {
      reducedMotion,
      visualSalt: collapseVisualSalt,
    });
  }, [board, clearingRows, reducedMotion, collapseVisualSalt]);

  const collapseBrickMap = useMemo(() => {
    const map = new Map<string, RowCollapseBrickSpec>();
    if (collapsePlan) {
      for (const b of collapsePlan.bricks) {
        map.set(`${b.visibleRow}-${b.col}`, b);
      }
    }
    return map;
  }, [collapsePlan]);

  // Measure live board cell coordinates right before paint and launch an unclipped 6-sided 3D cube wave
  useLayoutEffect(() => {
    if (
      reducedMotion ||
      clearingRows.length === 0 ||
      !collapsePlan ||
      !collapsePlan.offScreen3DEnabled ||
      collapsePlan.bricks.length === 0
    ) {
      return;
    }

    if (lastSpawnedWaveSaltRef.current === collapseVisualSalt) {
      return;
    }

    const matrixEl = matrixRef.current;
    if (!matrixEl) return;

    lastSpawnedWaveSaltRef.current = collapseVisualSalt;
    const matrixRect = matrixEl.getBoundingClientRect();
    const borderLeft = matrixEl.clientLeft || 2;
    const borderTop = matrixEl.clientTop || 2;
    const innerWidth = matrixEl.clientWidth || Math.max(100, matrixRect.width - borderLeft * 2);
    const innerHeight = matrixEl.clientHeight || Math.max(200, matrixRect.height - borderTop * 2);
    const fallbackCellW = (innerWidth - (BOARD_COLS - 1)) / BOARD_COLS;
    const fallbackCellH = (innerHeight - 19) / 20;

    const waveId = `wave-${collapseSessionKey}-${collapseVisualSalt}`;
    const bricks: Falling3DCubeInstance[] = [];

    for (const spec of collapsePlan.bricks) {
      const cellKey = `${spec.visibleRow}-${spec.col}`;
      const cellEl = matrixEl.querySelector<HTMLElement>(`[data-cell-key="${cellKey}"]`);
      const cellRect = cellEl?.getBoundingClientRect();

      const originX =
        cellRect && cellRect.width > 0
          ? cellRect.left
          : matrixRect.left + borderLeft + spec.col * (fallbackCellW + 1);
      const originY =
        cellRect && cellRect.height > 0
          ? cellRect.top
          : matrixRect.top + borderTop + spec.visibleRow * (fallbackCellH + 1);
      const width = cellRect && cellRect.width > 0 ? cellRect.width : fallbackCellW;
      const height = cellRect && cellRect.height > 0 ? cellRect.height : fallbackCellH;
      const depth = Math.max(12, Math.round(Math.min(width, height)));

      const pieceColor = themeConfig.colors[spec.pieceType]?.primary ?? '#38bdf8';
      const faceColors = compute3DCubeFaceColors(pieceColor);

      bricks.push({
        key: `${waveId}-${spec.id}`,
        originX,
        originY,
        width,
        height,
        depth,
        faceColors,
        highContrast,
        spec,
      });
    }

    if (bricks.length === 0) return;

    const newWave: Falling3DWave = {
      id: waveId,
      perspectiveOriginX: matrixRect.left + matrixRect.width / 2,
      perspectiveOriginY: matrixRect.top + matrixRect.height * 0.48,
      bricks,
    };

    setActive3DWaves((prev) => {
      const combined = [...prev, newWave];
      const maxCubes = V27_ROW_COLLAPSE_VISUAL_CONFIG.maxConcurrent3DCubes;
      let total = combined.reduce((sum, w) => sum + w.bricks.length, 0);
      while (combined.length > 1 && total > maxCubes) {
        const dropped = combined.shift();
        if (dropped) total -= dropped.bricks.length;
      }
      return combined;
    });
  }, [
    clearingRows.length,
    collapsePlan,
    collapseSessionKey,
    collapseVisualSalt,
    highContrast,
    reducedMotion,
    themeConfig,
  ]);

  // Compute composite visible grid (20 rows x 10 cols)
  // Rows 4 to 23 of total 24 rows
  const visibleRowsCount = 20;
  const startRow = BUFFER_ROWS; // 4

  // Prepare 20x10 cell display data
  const renderCells: {
    type: TetrominoType | null;
    isGhost: boolean;
    isActive: boolean;
    isClearing: boolean;
    isRescue: boolean;
  }[][] = Array.from({ length: visibleRowsCount }, () =>
    Array.from({ length: BOARD_COLS }, () => ({
      type: null,
      isGhost: false,
      isActive: false,
      isClearing: false,
      isRescue: false,
    }))
  );

  // 1. Populate locked cells from board
  for (let r = 0; r < visibleRowsCount; r++) {
    const boardY = startRow + r;
    const isRowClearing = clearingRows.includes(boardY);

    for (let c = 0; c < BOARD_COLS; c++) {
      const cellVal = board[boardY][c];
      if (cellVal !== null) {
        renderCells[r][c] = {
          type: cellVal,
          isGhost: false,
          isActive: false,
          isClearing: isRowClearing,
          isRescue: false,
        };
      }
    }
  }

  // 2. Overlay ghost piece (supports both standard tetrominoes and 1x1 Magical Rescue Brick)
  if (ghostPos && activePiece && gameStatus === 'playing') {
    if (activePiece.isRescueBrick) {
      const targetY = ghostPos.y - startRow;
      const targetX = ghostPos.x;
      if (
        targetY >= 0 &&
        targetY < visibleRowsCount &&
        targetX >= 0 &&
        targetX < BOARD_COLS &&
        !renderCells[targetY][targetX].type
      ) {
        renderCells[targetY][targetX] = {
          type: activePiece.type,
          isGhost: true,
          isActive: false,
          isClearing: false,
          isRescue: true,
        };
      }
    } else {
      const shape = TETROMINO_SHAPES[activePiece.type][activePiece.rotation];
      const size = shape.length;
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (shape[r][c]) {
            const targetY = ghostPos.y + r - startRow;
            const targetX = ghostPos.x + c;
            if (targetY >= 0 && targetY < visibleRowsCount && targetX >= 0 && targetX < BOARD_COLS) {
              // Only draw ghost on empty cells
              if (!renderCells[targetY][targetX].type) {
                renderCells[targetY][targetX] = {
                  type: activePiece.type,
                  isGhost: true,
                  isActive: false,
                  isClearing: false,
                  isRescue: false,
                };
              }
            }
          }
        }
      }
    }
  }

  // 3. Overlay active piece (supports both standard tetrominoes and 1x1 Magical Rescue Brick)
  if (activePiece && (gameStatus === 'playing' || gameStatus === 'paused')) {
    if (activePiece.isRescueBrick) {
      const targetY = activePiece.position.y - startRow;
      const targetX = activePiece.position.x;
      if (targetY >= 0 && targetY < visibleRowsCount && targetX >= 0 && targetX < BOARD_COLS) {
        renderCells[targetY][targetX] = {
          type: activePiece.type,
          isGhost: false,
          isActive: true,
          isClearing: false,
          isRescue: true,
        };
      }
    } else {
      const shape = TETROMINO_SHAPES[activePiece.type][activePiece.rotation];
      const size = shape.length;
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (shape[r][c]) {
            const targetY = activePiece.position.y + r - startRow;
            const targetX = activePiece.position.x + c;
            if (targetY >= 0 && targetY < visibleRowsCount && targetX >= 0 && targetX < BOARD_COLS) {
              renderCells[targetY][targetX] = {
                type: activePiece.type,
                isGhost: false,
                isActive: true,
                isClearing: false,
                isRescue: false,
              };
            }
          }
        }
      }
    }
  }

  // Handle touch gesture listeners on the board container (skipped when App attaches full-stage recognizer)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !gestureEnabled || externalGestureStage) return;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        touchStartRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          time: Date.now(),
        };
        touchLastMoveRef.current = e.touches[0].clientX;
      } else if (e.touches.length === 2) {
        // Two finger tap -> Hold piece
        onHold?.();
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!touchStartRef.current || e.touches.length !== 1) return;
      e.preventDefault(); // Prevent pull-to-refresh / scrolling

      const currentX = e.touches[0].clientX;
      const currentY = e.touches[0].clientY;
      const diffX = currentX - touchLastMoveRef.current;
      const cellThreshold = 26; // px per column move

      if (Math.abs(diffX) >= cellThreshold) {
        const steps = Math.trunc(diffX / cellThreshold);
        onSwipeMove?.(steps);
        touchLastMoveRef.current = currentX;
      }

      // Check for continuous soft drop drag downwards
      const totalDiffY = currentY - touchStartRef.current.y;
      if (totalDiffY > 36) {
        onSoftDrop?.();
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (!touchStartRef.current) return;
      const endX = e.changedTouches[0].clientX;
      const endY = e.changedTouches[0].clientY;
      const dt = Date.now() - touchStartRef.current.time;
      const dx = endX - touchStartRef.current.x;
      const dy = endY - touchStartRef.current.y;
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);

      // Fast flick downwards -> Hard drop
      if (dy > 60 && dt < 250 && absDy > absDx * 1.5) {
        onHardDrop?.();
      } else if (dy < -50 && dt < 300 && absDy > absDx * 1.5) {
        // Swipe up -> Hold
        onHold?.();
      } else if (absDx < 14 && absDy < 14 && dt < 220) {
        // Tap -> Rotate Clockwise
        onRotateCW?.();
      }

      touchStartRef.current = null;
    };

    el.addEventListener('touchstart', handleTouchStart, { passive: false });
    el.addEventListener('touchmove', handleTouchMove, { passive: false });
    el.addEventListener('touchend', handleTouchEnd, { passive: false });

    return () => {
      el.removeEventListener('touchstart', handleTouchStart);
      el.removeEventListener('touchmove', handleTouchMove);
      el.removeEventListener('touchend', handleTouchEnd);
    };
  }, [gestureEnabled, externalGestureStage, onSwipeMove, onHardDrop, onSoftDrop, onRotateCW, onHold]);

  const isGameboy = themeConfig.id === 'gameboy';
  const hasAmbientGlow = boardEffect === 'ambient_glow' && !isGameboy;
  const hasScanlines = boardEffect === 'scanlines' && !isGameboy;

  const cellPx = boardHeight ? Math.max(12, Math.round(boardHeight / visibleRowsCount)) : 24;

  const renderBlockCell = (
    key: string,
    primary: string,
    glow: string | undefined,
    isActiveCell: boolean,
    extraStyle?: React.CSSProperties,
    extraClassName?: string
  ) => {
    if (blockSkin === 'wireframe' && !isGameboy) {
      return (
        <div
          key={key}
          className={`w-full h-full relative rounded-xs ${isActiveCell ? 'transition-transform' : ''} ${extraClassName ?? ''}`}
          style={{
            backgroundColor: 'rgba(2, 6, 23, 0.85)',
            border: `2px solid ${primary}`,
            boxShadow: isActiveCell && glow ? `inset 0 0 6px ${glow}, 0 0 8px ${glow}` : `inset 0 0 4px ${primary}66`,
            ...extraStyle,
          }}
        >
          <div
            className="absolute inset-[28%] rounded-[1px] pointer-events-none"
            style={{ backgroundColor: primary, opacity: isActiveCell ? 0.9 : 0.65 }}
          />
        </div>
      );
    }

    const skinOverlay =
      blockSkin === 'crystal' && !isGameboy
        ? 'linear-gradient(135deg, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.08) 48%, rgba(0,0,0,0.35) 100%)'
        : blockSkin === 'holo' && !isGameboy
        ? 'linear-gradient(125deg, rgba(244,114,182,0.38) 0%, rgba(56,189,248,0.28) 50%, rgba(250,204,21,0.38) 100%)'
        : undefined;

    return (
      <div
        key={key}
        className={`w-full h-full relative rounded-xs ${isActiveCell ? 'transition-transform' : ''} ${extraClassName ?? ''}`}
        style={{
          backgroundColor: primary,
          backgroundImage: skinOverlay,
          boxShadow: isActiveCell && glow ? `0 0 8px ${glow}` : undefined,
          ...extraStyle,
        }}
      >
        <div
          className={`absolute inset-0 border-t border-l ${
            isActiveCell ? 'border-white/40' : 'border-white/30'
          } pointer-events-none rounded-xs`}
        />
        <div
          className={`absolute inset-0 border-b border-r ${
            isActiveCell ? 'border-black/40' : 'border-black/50'
          } pointer-events-none rounded-xs`}
        />
      </div>
    );
  };

  /** FE-040.3: Visually distinguishable 1x1 Magical Rescue Brick */
  const renderRescueBrickCell = (key: string, isGhostCell: boolean) => {
    if (isGhostCell) {
      return (
        <div
          key={key}
          aria-label="Rescue Brick target cell"
          className="w-full h-full relative rounded-xs flex items-center justify-center"
          style={{
            border: `2px dashed ${isGameboy ? '#1e2816' : '#34d399'}`,
            backgroundColor: isGameboy ? 'rgba(30, 40, 22, 0.22)' : 'rgba(16, 185, 129, 0.16)',
          }}
        >
          <div
            className="w-1.5 h-1.5 rotate-45"
            style={{ backgroundColor: isGameboy ? '#1e2816' : '#6ee7b7' }}
          />
        </div>
      );
    }
    return (
      <div
        key={key}
        data-rescue-brick="true"
        className="w-full h-full relative rounded-xs flex items-center justify-center"
        style={{
          background: isGameboy
            ? '#1e2816'
            : 'linear-gradient(135deg, #34d399 0%, #fbbf24 100%)',
          border: `1.5px solid ${isGameboy ? '#e4edd0' : '#fef3c7'}`,
        }}
      >
        <div
          className="w-[44%] h-[44%] rotate-45 rounded-[1px]"
          style={{ backgroundColor: isGameboy ? '#e4edd0' : '#064e3b' }}
        />
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      className={`relative select-none flex flex-col items-center justify-center p-2 rounded-xl transition-all ${
        screenShake ? 'animate-screen-shake' : ''
      } ${
        isGameboy
          ? 'bg-[#8b956d] border-4 border-[#2b3820] shadow-inner'
          : hasAmbientGlow
          ? 'bg-slate-900/95 border border-cyan-400/50 shadow-[0_0_28px_rgba(56,189,248,0.28)]'
          : 'bg-slate-900/90 border border-slate-800 shadow-2xl shadow-cyan-950/20'
      }`}
      style={{ touchAction: 'none' }}
    >
      {/* Unobtrusive Top Status Row (FE-011 Live Streak, FE-042 Quad/Triple Streak, FE-014 PB Ghost Pace) */}
      {gameStatus === 'playing' &&
        (Boolean(ghostComparison?.hasGhost) ||
          comboCount >= 2 ||
          isBackToBack ||
          quadStreak >= 1 ||
          tripleStreak >= 1) && (
          <div className="w-full mb-1.5 px-1 flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono">
            {ghostComparison?.hasGhost ? (
              <div
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-1 font-semibold tabular-nums ${
                  ghostComparison.status === 'ahead'
                    ? 'text-emerald-300'
                    : ghostComparison.status === 'behind'
                    ? 'text-amber-300'
                    : 'text-cyan-300'
                }`}
              >
                {ghostComparison.status === 'ahead' ? (
                  <TrendingUp className="w-3 h-3 shrink-0" aria-hidden="true" />
                ) : ghostComparison.status === 'behind' ? (
                  <TrendingDown className="w-3 h-3 shrink-0" aria-hidden="true" />
                ) : (
                  <Minus className="w-3 h-3 shrink-0" aria-hidden="true" />
                )}
                <span>{ghostComparison.summaryLabel}</span>
              </div>
            ) : (
              <span />
            )}

            {(comboCount >= 2 || isBackToBack || quadStreak >= 1 || tripleStreak >= 1) && (
              <div
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1 text-amber-300 font-bold tabular-nums"
              >
                <Flame className="w-3 h-3 text-orange-400 shrink-0" aria-hidden="true" />
                <span>
                  {[
                    quadStreak >= 1 ? `Quad x${quadStreak}` : null,
                    tripleStreak >= 1 ? `Triple x${tripleStreak}` : null,
                    comboCount >= 2 ? `Combo x${comboCount}` : null,
                    isBackToBack ? 'B2B' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            )}
          </div>
        )}

      {/* 10 x 20 Matrix Grid */}
      <div
        ref={matrixRef}
        role="img"
        aria-label={`Blocato game board in ${gameMode} mode, status ${gameStatus}`}
        className="grid grid-cols-10 gap-[1px] relative rounded overflow-hidden touch-none"
        style={{
          backgroundColor: highContrast ? '#000000' : themeConfig.boardBg,
          width: boardWidth
            ? `${boardWidth}px`
            : 'min(calc(min(calc(100dvh - 190px), 760px) * 0.5), 78vw)',
          height: boardHeight
            ? `${boardHeight}px`
            : 'calc(min(calc(min(calc(100dvh - 190px), 760px) * 0.5), 78vw) * 2)',
          border: `2px solid ${
            highContrast
              ? '#ffffff'
              : isGameboy
              ? '#2b3820'
              : 'rgba(56, 189, 248, 0.35)'
          }`,
        }}
      >
        {/* Optional Cosmetic CRT Scanlines Overlay (FE-013, purely visual) */}
        {hasScanlines && !highContrast && !reducedMotion && (
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none z-10 opacity-25"
            style={{
              backgroundImage:
                'repeating-linear-gradient(0deg, rgba(0,0,0,0.45) 0px, rgba(0,0,0,0.45) 1px, transparent 1px, transparent 4px)',
            }}
          />
        )}

        {renderCells.map((row, rIdx) =>
          row.map((cell, cIdx) => {
            const cellKey = `${rIdx}-${cIdx}`;
            const pieceColor = cell.type ? themeConfig.colors[cell.type] : null;

            // FE-039: 3D Left-to-Right Row Collapse handoff (row-only scope, ZERO glow/particles/flash)
            // Standard mode: 2D cell stays solid until delayMs, then hands off instantaneously to the
            // 6-sided 3D cube popping forward and tumbling off the bottom of the screen in Falling3DBricksPortal.
            // Reduced motion: shortened 160ms in-place clean fade with zero 3D off-screen motion.
            if (cell.isClearing && pieceColor) {
              const brickSpec = collapseBrickMap.get(cellKey);
              const collapseStyle = brickSpec
                ? ({
                    backgroundColor: pieceColor.primary,
                    boxShadow: 'none',
                    '--delay': `${brickSpec.delayMs}ms`,
                    '--dur': `${brickSpec.durationMs}ms`,
                    animationPlayState: gameStatus === 'paused' ? 'paused' : 'running',
                  } as React.CSSProperties)
                : { backgroundColor: pieceColor.primary, boxShadow: 'none' };

              return (
                <div
                  key={cellKey}
                  data-cell-key={cellKey}
                  className="w-full h-full relative rounded-xs"
                  style={{
                    backgroundColor: highContrast ? '#09090b' : themeConfig.emptyCellBg,
                    border: showGridLines
                      ? `0.5px solid ${
                          highContrast ? 'rgba(255, 255, 255, 0.22)' : themeConfig.gridLineColor
                        }`
                      : 'none',
                  }}
                >
                  <div
                    data-row-collapse="true"
                    data-collapse-col={cIdx}
                    className={`w-full h-full relative rounded-xs ${
                      reducedMotion ? 'animate-row-collapse-reduced' : 'animate-row-detach-handoff'
                    }`}
                    style={collapseStyle}
                  >
                    <div className="absolute inset-0 border-t border-l border-white/35 pointer-events-none rounded-xs" />
                    <div className="absolute inset-0 border-b border-r border-black/50 pointer-events-none rounded-xs" />
                  </div>
                </div>
              );
            }

            if (cell.isRescue && (cell.isActive || cell.isGhost)) {
              return renderRescueBrickCell(cellKey, cell.isGhost);
            }

            if (cell.isActive && pieceColor) {
              return renderBlockCell(cellKey, pieceColor.primary, pieceColor.glow, true);
            }

            if (cell.isGhost && pieceColor) {
              return (
                <div
                  key={cellKey}
                  className="w-full h-full relative rounded-xs"
                  style={{
                    border: `1.5px dashed ${pieceColor.primary}`,
                    backgroundColor: isGameboy ? 'rgba(43, 56, 32, 0.2)' : 'rgba(255, 255, 255, 0.05)',
                  }}
                />
              );
            }

            if (cell.type && pieceColor) {
              // FE-039.4 / AT-039-005: Smooth downward settle ONLY after the collapse phase finishes
              const settleRows = !reducedMotion ? settleShiftByVisibleRow?.[rIdx] ?? 0 : 0;
              const settleStyle =
                settleRows > 0
                  ? ({
                      '--settle-from': `${-settleRows * cellPx}px`,
                      '--settle-dur': `${settleDurationMs}ms`,
                    } as React.CSSProperties)
                  : undefined;

              return renderBlockCell(
                cellKey,
                pieceColor.primary,
                pieceColor.glow,
                false,
                settleStyle,
                settleRows > 0 ? 'animate-stack-settle' : undefined
              );
            }

            // Empty background cell
            return (
              <div
                key={cellKey}
                className="w-full h-full rounded-xs"
                style={{
                  backgroundColor: highContrast ? '#09090b' : themeConfig.emptyCellBg,
                  border: showGridLines
                    ? `0.5px solid ${
                        highContrast ? 'rgba(255, 255, 255, 0.22)' : themeConfig.gridLineColor
                      }`
                    : 'none',
                }}
              />
            );
          })
        )}

        {/* Active Rescue Brick Precision Notice (FE-040.3) */}
        {activePiece?.isRescueBrick && gameStatus === 'playing' && (
          <div
            role="status"
            aria-live="polite"
            className="absolute top-2 inset-x-2 flex items-center justify-between px-2.5 py-1 rounded-lg bg-slate-950/90 border border-emerald-400/70 text-emerald-200 text-[11px] font-mono font-bold z-20 pointer-events-none"
          >
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              RESCUE BRICK (1x1)
            </span>
            <span className="text-[10px] text-amber-200">DROP TO PATCH GAP</span>
          </div>
        )}

        {/* Unified Gravity Modifier Indicator (FE-001 Slow-Motion + FE-041 Slow Gravity / Time Freeze) */}
        {slowMotionRemainingMs > 0 && !activePiece?.isRescueBrick && gameStatus === 'playing' && (
          <div
            role="status"
            aria-live="polite"
            className={`absolute top-2 inset-x-2 flex items-center justify-between px-2.5 py-1 rounded-lg bg-slate-950/90 border text-[11px] font-mono font-bold z-20 pointer-events-none shadow-lg ${
              activeGravityEffect === 'time_freeze'
                ? 'border-sky-300/80 text-sky-100 shadow-sky-500/20'
                : 'border-cyan-400/70 text-cyan-200 shadow-cyan-500/20'
            }`}
          >
            <span className="inline-flex items-center gap-1 text-cyan-300">
              {activeGravityEffect === 'time_freeze' ? (
                <Snowflake className="w-3.5 h-3.5 text-sky-300" aria-hidden="true" />
              ) : (
                <Timer className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {activeGravityEffect === 'time_freeze' ? 'TIME FREEZE' : 'SLOW GRAVITY'}
            </span>
            <span className="tabular-nums text-white">
              {(slowMotionRemainingMs / 1000).toFixed(1)}s
            </span>
          </div>
        )}

        {/* Floating Combo / Clear Banner */}
        {floatingText && (
          <div className="absolute inset-x-0 top-1/3 flex flex-col items-center justify-center pointer-events-none z-30 animate-drop-impact">
            <div
              className="px-3 py-1.5 rounded-lg text-sm sm:text-base font-extrabold font-arcade tracking-wider shadow-lg text-center"
              style={{
                backgroundColor: 'rgba(15, 23, 42, 0.92)',
                color: floatingText.color || '#38bdf8',
                border: `2px solid ${floatingText.color || '#38bdf8'}`,
                boxShadow: `0 0 20px ${floatingText.color || '#38bdf8'}80`,
              }}
            >
              <div>{floatingText.text}</div>
              {floatingText.subtext && (
                <div className="text-[10px] font-sans font-semibold tracking-normal text-slate-300 mt-0.5">
                  {floatingText.subtext}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Idle Start Overlay */}
        {gameStatus === 'idle' && (
          <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-xs flex flex-col items-center justify-center p-4 text-center z-20">
            <div className="mb-3">
              <span className="font-arcade text-lg sm:text-xl text-cyan-400 block tracking-widest animate-pulse">
                READY
              </span>
              <span className="text-xs text-slate-400 mt-1 block">
                Mode: <strong className="text-slate-200 capitalize">{gameMode}</strong>
              </span>
            </div>

            <button
              onClick={onStartGame}
              className={`px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-lg transition-transform active:scale-95 ${
                isGameboy
                  ? 'bg-[#2b3820] text-[#9ba87b] hover:bg-[#1e2816]'
                  : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-cyan-500/30'
              }`}
            >
              <Play className="w-4 h-4 fill-current" />
              <span>START GAME</span>
            </button>

            <div className="mt-4 text-[11px] text-slate-400 hidden sm:block max-w-[220px]">
              Use <kbd className="px-1 py-0.5 bg-slate-800 rounded text-cyan-300">Space</kbd> to drop,{' '}
              <kbd className="px-1 py-0.5 bg-slate-800 rounded text-cyan-300">↑</kbd> to rotate,{' '}
              <kbd className="px-1 py-0.5 bg-slate-800 rounded text-cyan-300">C</kbd> to hold
            </div>
          </div>
        )}

        {/* Blocking Paused Overlay (FE-007: Continue exact state or Restart clean session) */}
        {gameStatus === 'paused' && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Game Paused"
            className="absolute inset-0 bg-slate-950/90 backdrop-blur-xs flex flex-col items-center justify-center p-4 text-center z-20"
          >
            <span className="font-arcade text-base sm:text-lg text-amber-400 tracking-wider">
              PAUSED
            </span>
            <p className="text-[11px] font-mono text-slate-300 mt-1 mb-4 max-w-[200px]">
              {pauseReason === 'background'
                ? 'Paused automatically while app/tab was inactive. Timers frozen.'
                : 'Simulation & timers frozen.'}
            </p>
            <div className="flex flex-col gap-2 w-full max-w-[190px]">
              <button
                type="button"
                onClick={onResumeGame}
                className={`w-full min-h-[44px] py-2 px-4 rounded-xl font-bold flex items-center justify-center gap-2 text-sm shadow-md transition-transform active:scale-95 ${
                  isGameboy
                    ? 'bg-[#2b3820] text-[#9ba87b]'
                    : 'bg-amber-500 text-slate-950 hover:bg-amber-400 shadow-amber-500/20'
                }`}
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Continue</span>
              </button>

              {onRestartGame && (
                <button
                  type="button"
                  onClick={onRestartGame}
                  className="w-full min-h-[40px] py-2 px-3 rounded-xl font-semibold flex items-center justify-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition-transform active:scale-95"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Restart</span>
                </button>
              )}

              {onReturnMainMenu && (
                <button
                  type="button"
                  onClick={onReturnMainMenu}
                  className="w-full min-h-[40px] py-2 px-3 rounded-xl font-medium flex items-center justify-center gap-1.5 text-xs bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700/80 transition-transform active:scale-95"
                >
                  <Home className="w-3.5 h-3.5 text-slate-400" />
                  <span>Main Menu</span>
                </button>
              )}

              {onOpenShare && (
                <button
                  type="button"
                  onClick={onOpenShare}
                  className="w-full py-1.5 px-3 rounded-xl font-medium flex items-center justify-center gap-1.5 text-xs bg-slate-800/80 hover:bg-slate-700 text-pink-300 border border-pink-500/30 transition-transform active:scale-95"
                >
                  <Share2 className="w-3.5 h-3.5 text-pink-400" />
                  <span>Share Run</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Viewport-Level Unclipped 6-Sided 3D Falling Bricks Overlay (FE-039) */}
      <Falling3DBricksPortal
        waves={active3DWaves}
        isPaused={gameStatus === 'paused'}
        onWaveComplete={handleWaveComplete}
      />
    </div>
  );
};
