import { describe, expect, it } from 'vitest';
import {
  TouchGestureRecognizer,
  computeGestureThresholds,
} from '../touchGestures';

describe('Full-Stage Touch Gesture Recognizer', () => {
  it('scales horizontal and vertical thresholds proportionally to board cell size', () => {
    const small = computeGestureThresholds(18);
    const large = computeGestureThresholds(36);
    expect(small.hStepPx).toBeGreaterThanOrEqual(18);
    expect(large.hStepPx).toBeGreaterThan(small.hStepPx);
    expect(large.hardDropDistPx).toBeGreaterThan(small.hardDropDistPx);
  });

  it('recognizes a quick tap as rotateCW', () => {
    const rec = new TouchGestureRecognizer(26);
    expect(rec.handleTouchStart([{ x: 150, y: 200 }], 1000)).toEqual([]);
    expect(rec.handleTouchMove({ x: 154, y: 203 }, 1040)).toEqual([]);
    expect(rec.handleTouchEnd({ x: 154, y: 203 }, 1120)).toEqual([{ type: 'rotateCW' }]);
  });

  it('locks horizontal swipe so diagonal drift never triggers accidental soft drops', () => {
    const rec = new TouchGestureRecognizer(24);
    rec.handleTouchStart([{ x: 100, y: 200 }], 1000);

    // Drag right 60px with slight downward drift (25px) over 220ms
    const step1 = rec.handleTouchMove({ x: 124, y: 206 }, 1080);
    const step2 = rec.handleTouchMove({ x: 150, y: 225 }, 1180);
    const end = rec.handleTouchEnd({ x: 156, y: 230 }, 1220);

    const all = [...step1, ...step2, ...end];
    expect(all.some((a) => a.type === 'move' && a.steps > 0)).toBe(true);
    expect(all.some((a) => a.type === 'softDrop')).toBe(false);
    expect(all.some((a) => a.type === 'hardDrop')).toBe(false);
    expect(all.some((a) => a.type === 'rotateCW')).toBe(false);
  });

  it('triggers hardDrop on a fast downward flick without accidental rotate', () => {
    const rec = new TouchGestureRecognizer(24);
    rec.handleTouchStart([{ x: 180, y: 150 }], 2000);
    rec.handleTouchMove({ x: 182, y: 215 }, 2070);
    const end = rec.handleTouchEnd({ x: 184, y: 235 }, 2140);
    expect(end).toEqual([{ type: 'hardDrop' }]);
  });

  it('throttles slow downward drag into controlled row-by-row soft drops without hard dropping on release', () => {
    const rec = new TouchGestureRecognizer(24);
    rec.handleTouchStart([{ x: 180, y: 150 }], 3000);
    // Lock vertical
    expect(rec.handleTouchMove({ x: 181, y: 168 }, 3050)).toEqual([]);
    // Continue slow drag past softDropDelayMs (130ms)
    const drop1 = rec.handleTouchMove({ x: 181, y: 192 }, 3200);
    const drop2 = rec.handleTouchMove({ x: 181, y: 215 }, 3350);
    const end = rec.handleTouchEnd({ x: 181, y: 220 }, 3420);

    expect(drop1.some((a) => a.type === 'softDrop')).toBe(true);
    expect(drop2.some((a) => a.type === 'softDrop')).toBe(true);
    expect(end).toEqual([]);
  });

  it('triggers hold on upward flick and on two-finger tap without double-firing on lift', () => {
    const rec = new TouchGestureRecognizer(24);
    rec.handleTouchStart([{ x: 160, y: 300 }], 4000);
    rec.handleTouchMove({ x: 162, y: 230 }, 4100);
    expect(rec.handleTouchEnd({ x: 162, y: 220 }, 4150)).toEqual([{ type: 'hold' }]);

    const twoFingerStart = rec.handleTouchStart(
      [
        { x: 120, y: 250 },
        { x: 220, y: 250 },
      ],
      5000
    );
    expect(twoFingerStart).toEqual([{ type: 'hold' }]);
    expect(rec.handleTouchEnd({ x: 120, y: 250 }, 5080)).toEqual([]);
  });
});
