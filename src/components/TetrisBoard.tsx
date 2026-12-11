/**
 * Tetris Arcade - Matrix Rendering Component
 * Visible 10x20 grid with ghost piece projection, line clear flash animations,
 * screen shake, and floating combo notifications.
 */

import React, { useRef, useEffect } from 'react';
import {
  ActivePiece,
  BoardMatrix,
  GameMode,
  GameStatus,
  Point,
  TetrominoType,
} from '../types/tetris';
import { BOARD_COLS, BOARD_TOTAL_ROWS, BUFFER_ROWS, TETROMINO_SHAPES } from '../utils/tetrisLogic';
import { THEMES, ThemeConfig } from '../utils/themes';
import type { CosmeticBlockSkinId, CosmeticBoardEffectId } from '../config/engagementConfig';
import type { GhostPaceComparison } from '../utils/leaderboardCycles';
import {
  Flame,
  Home,
  Minus,
  Play,
  RotateCcw,
  Share2,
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
  // v2.0 Engagement & Personalization (FE-011, FE-013, FE-014 — visual only)
  blockSkin?: CosmeticBlockSkinId;
  boardEffect?: CosmeticBoardEffectId;
  ghostComparison?: GhostPaceComparison | null;
  comboCount?: number;
  isBackToBack?: boolean;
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
  blockSkin = 'standard',
  boardEffect = 'none',
  ghostComparison = null,
  comboCount = 0,
  isBackToBack = false,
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
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const touchLastMoveRef = useRef<number>(0);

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
  }[][] = Array.from({ length: visibleRowsCount }, () =>
    Array.from({ length: BOARD_COLS }, () => ({
      type: null,
      isGhost: false,
      isActive: false,
      isClearing: false,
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
        };
      }
    }
  }

  // 2. Overlay ghost piece
  if (ghostPos && activePiece && gameStatus === 'playing') {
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
              };
            }
          }
        }
      }
    }
  }

  // 3. Overlay active piece
  if (activePiece && (gameStatus === 'playing' || gameStatus === 'paused')) {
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
            };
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

  const renderBlockCell = (
    key: string,
    primary: string,
    glow: string | undefined,
    isActiveCell: boolean
  ) => {
    if (blockSkin === 'wireframe' && !isGameboy) {
      return (
        <div
          key={key}
          className={`w-full h-full relative rounded-xs ${isActiveCell ? 'transition-transform' : ''}`}
          style={{
            backgroundColor: 'rgba(2, 6, 23, 0.85)',
            border: `2px solid ${primary}`,
            boxShadow: isActiveCell && glow ? `inset 0 0 6px ${glow}, 0 0 8px ${glow}` : `inset 0 0 4px ${primary}66`,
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
        className={`w-full h-full relative rounded-xs ${isActiveCell ? 'transition-transform' : ''}`}
        style={{
          backgroundColor: primary,
          backgroundImage: skinOverlay,
          boxShadow: isActiveCell && glow ? `0 0 8px ${glow}` : undefined,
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
      {/* Unobtrusive Top Status Row (FE-011 Live Streak + FE-014 PB Ghost Pace — never overlaps falling pieces) */}
      {gameStatus === 'playing' &&
        (Boolean(ghostComparison?.hasGhost) || comboCount >= 2 || isBackToBack) && (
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

            {(comboCount >= 2 || isBackToBack) && (
              <div
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1 text-amber-300 font-bold tabular-nums"
              >
                <Flame className="w-3 h-3 text-orange-400 shrink-0" aria-hidden="true" />
                <span>
                  {[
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
            const pieceColor = cell.type ? themeConfig.colors[cell.type] : null;

            if (cell.isClearing) {
              return (
                <div
                  key={`${rIdx}-${cIdx}`}
                  className="w-full h-full animate-flash-line rounded-xs"
                  style={{ backgroundColor: '#ffffff' }}
                />
              );
            }

            if (cell.isActive && pieceColor) {
              return renderBlockCell(`${rIdx}-${cIdx}`, pieceColor.primary, pieceColor.glow, true);
            }

            if (cell.isGhost && pieceColor) {
              return (
                <div
                  key={`${rIdx}-${cIdx}`}
                  className="w-full h-full relative rounded-xs"
                  style={{
                    border: `1.5px dashed ${pieceColor.primary}`,
                    backgroundColor: isGameboy ? 'rgba(43, 56, 32, 0.2)' : 'rgba(255, 255, 255, 0.05)',
                  }}
                />
              );
            }

            if (cell.type && pieceColor) {
              return renderBlockCell(`${rIdx}-${cIdx}`, pieceColor.primary, pieceColor.glow, false);
            }

            // Empty background cell
            return (
              <div
                key={`${rIdx}-${cIdx}`}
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

        {/* Active Slow-Motion Gravity Indicator (FE-001: Gravity Only, Clocks Unaffected) */}
        {slowMotionRemainingMs > 0 && gameStatus === 'playing' && (
          <div
            role="status"
            aria-live="polite"
            className="absolute top-2 inset-x-2 flex items-center justify-between px-2.5 py-1 rounded-lg bg-slate-950/90 border border-cyan-400/70 text-cyan-200 text-[11px] font-mono font-bold z-20 pointer-events-none shadow-lg shadow-cyan-500/20"
          >
            <span className="inline-flex items-center gap-1 text-cyan-300">
              <Timer className="w-3.5 h-3.5" aria-hidden="true" />
              SLOW GRAVITY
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
    </div>
  );
};
