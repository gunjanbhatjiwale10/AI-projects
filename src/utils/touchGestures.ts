/**
 * Blocato® Arcade - Full-Stage Touch Gesture Engine
 *
 * Pure, cell-scaled touch gesture recognizer for full-screen mobile & tablet play:
 * - Horizontal drag (axis-locked): Move piece left/right proportionally to board cell size
 * - Quick tap: Rotate piece clockwise
 * - Controlled downward drag: Soft drop row-by-row (throttled per cell)
 * - Fast downward flick: Hard drop
 * - Upward flick or two-finger tap: Hold / swap piece
 */

export interface TouchPoint {
  x: number;
  y: number;
}

export type TouchGestureAction =
  | { type: 'move'; steps: number }
  | { type: 'softDrop'; steps: number }
  | { type: 'hardDrop' }
  | { type: 'rotateCW' }
  | { type: 'hold' };

export interface TouchGestureThresholds {
  hStepPx: number;
  vStepPx: number;
  lockThresholdPx: number;
  hardDropDistPx: number;
  holdDistPx: number;
  maxFlickDurationMs: number;
  maxHoldDurationMs: number;
  softDropDelayMs: number;
  maxTapMovePx: number;
  maxTapDurationMs: number;
}

export function computeGestureThresholds(cellSize: number): TouchGestureThresholds {
  const safeCell = Math.max(14, Math.min(48, Math.round(cellSize || 24)));
  return {
    hStepPx: Math.max(18, Math.round(safeCell * 0.9)),
    vStepPx: Math.max(20, Math.round(safeCell * 0.85)),
    lockThresholdPx: 12,
    hardDropDistPx: Math.max(48, Math.round(safeCell * 1.8)),
    holdDistPx: Math.max(44, Math.round(safeCell * 1.6)),
    maxFlickDurationMs: 260,
    maxHoldDurationMs: 300,
    softDropDelayMs: 130,
    maxTapMovePx: 14,
    maxTapDurationMs: 240,
  };
}

/**
 * Prevents stage-wide gestures from hijacking taps on buttons, links, dialogs,
 * Hold slot, Cricket Ticker, or explicit `[data-no-gesture="true"]` regions.
 */
export function isInteractiveTouchTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') {
    return false;
  }
  const el = target as Element;
  return Boolean(
    el.closest(
      'button, a, input, select, textarea, [role="button"], [role="dialog"], [data-no-gesture="true"]'
    )
  );
}

type AxisLock = 'none' | 'horizontal' | 'vertical';

interface ActiveTouchState {
  startX: number;
  startY: number;
  startTime: number;
  lastHorizontalX: number;
  lastVerticalY: number;
  axisLock: AxisLock;
  hasEmittedMove: boolean;
  hasEmittedSoftDrop: boolean;
  maxDistance: number;
  twoFingerHandled: boolean;
}

export class TouchGestureRecognizer {
  private state: ActiveTouchState | null = null;
  private thresholds: TouchGestureThresholds;

  constructor(cellSize = 24) {
    this.thresholds = computeGestureThresholds(cellSize);
  }

  public setCellSize(cellSize: number): void {
    this.thresholds = computeGestureThresholds(cellSize);
  }

  public reset(): void {
    this.state = null;
  }

  public handleTouchStart(touches: TouchPoint[], nowMs: number): TouchGestureAction[] {
    if (touches.length >= 2) {
      const alreadyHandled = this.state?.twoFingerHandled ?? false;
      this.state = {
        startX: touches[0].x,
        startY: touches[0].y,
        startTime: nowMs,
        lastHorizontalX: touches[0].x,
        lastVerticalY: touches[0].y,
        axisLock: 'none',
        hasEmittedMove: false,
        hasEmittedSoftDrop: false,
        maxDistance: 0,
        twoFingerHandled: true,
      };
      return alreadyHandled ? [] : [{ type: 'hold' }];
    }

    if (touches.length === 1) {
      const p = touches[0];
      this.state = {
        startX: p.x,
        startY: p.y,
        startTime: nowMs,
        lastHorizontalX: p.x,
        lastVerticalY: p.y,
        axisLock: 'none',
        hasEmittedMove: false,
        hasEmittedSoftDrop: false,
        maxDistance: 0,
        twoFingerHandled: false,
      };
    }

    return [];
  }

  public handleTouchMove(point: TouchPoint, nowMs: number): TouchGestureAction[] {
    const s = this.state;
    if (!s || s.twoFingerHandled) return [];

    const t = this.thresholds;
    const totalDx = point.x - s.startX;
    const totalDy = point.y - s.startY;
    const absDx = Math.abs(totalDx);
    const absDy = Math.abs(totalDy);
    const dist = Math.hypot(totalDx, totalDy);
    if (dist > s.maxDistance) {
      s.maxDistance = dist;
    }

    // Lock primary drag axis once finger leaves the deadzone so sideways slides never soft-drop
    if (s.axisLock === 'none' && (absDx >= t.lockThresholdPx || absDy >= t.lockThresholdPx)) {
      if (absDx > absDy * 1.15) {
        s.axisLock = 'horizontal';
      } else if (absDy > absDx * 1.15) {
        s.axisLock = 'vertical';
      }
    }

    const actions: TouchGestureAction[] = [];

    // Horizontal movement (allowed when unlocked or locked horizontally)
    if (s.axisLock === 'horizontal' || s.axisLock === 'none') {
      const deltaX = point.x - s.lastHorizontalX;
      if (Math.abs(deltaX) >= t.hStepPx) {
        const steps = Math.trunc(deltaX / t.hStepPx);
        if (steps !== 0) {
          s.axisLock = 'horizontal';
          s.hasEmittedMove = true;
          s.lastHorizontalX += steps * t.hStepPx;
          actions.push({ type: 'move', steps });
        }
      }
    }

    // Controlled vertical soft drop (only when locked vertically downward and held past quick-flick grace window)
    if (s.axisLock === 'vertical' && totalDy > 0) {
      const elapsed = nowMs - s.startTime;
      if (elapsed >= t.softDropDelayMs) {
        const deltaY = point.y - s.lastVerticalY;
        if (deltaY >= t.vStepPx) {
          const steps = Math.min(4, Math.trunc(deltaY / t.vStepPx));
          if (steps > 0) {
            s.hasEmittedSoftDrop = true;
            s.lastVerticalY += steps * t.vStepPx;
            actions.push({ type: 'softDrop', steps });
          }
        }
      }
    }

    return actions;
  }

  public handleTouchEnd(point: TouchPoint, nowMs: number): TouchGestureAction[] {
    const s = this.state;
    this.state = null;
    if (!s || s.twoFingerHandled) return [];

    const t = this.thresholds;
    const dt = Math.max(0, nowMs - s.startTime);
    const dx = point.x - s.startX;
    const dy = point.y - s.startY;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    // 1. Fast downward flick -> Hard Drop
    if (
      !s.hasEmittedMove &&
      dy >= t.hardDropDistPx &&
      dt <= t.maxFlickDurationMs &&
      absDy > absDx * 1.35
    ) {
      return [{ type: 'hardDrop' }];
    }

    // 2. Fast upward flick -> Hold
    if (
      !s.hasEmittedMove &&
      !s.hasEmittedSoftDrop &&
      dy <= -t.holdDistPx &&
      dt <= t.maxHoldDurationMs &&
      absDy > absDx * 1.35
    ) {
      return [{ type: 'hold' }];
    }

    // 3. Clean quick tap -> Rotate Clockwise
    if (
      !s.hasEmittedMove &&
      !s.hasEmittedSoftDrop &&
      s.maxDistance < t.maxTapMovePx &&
      absDx < t.maxTapMovePx &&
      absDy < t.maxTapMovePx &&
      dt <= t.maxTapDurationMs
    ) {
      return [{ type: 'rotateCW' }];
    }

    return [];
  }
}
