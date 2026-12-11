import { describe, it, expect } from 'vitest';
import {
  computeResponsiveBoardMetrics,
  resolveShowTouchControls,
} from '../responsiveLayout';

describe('responsiveLayout board dimension solver', () => {
  it('fits narrow portrait phone (360x640) cleanly with bottom touch bar and zero overflow', () => {
    const m = computeResponsiveBoardMetrics({
      stageWidth: 360,
      stageHeight: 440,
      viewportWidth: 360,
      viewportHeight: 640,
      isTouchDevice: true,
      touchControlsVisibility: 'auto',
    });

    expect(m.layoutMode).toBe('portrait_mobile');
    expect(m.showTouchControls).toBe(true);
    expect(m.showBottomTouchBar).toBe(true);
    expect(m.compactSidePanels).toBe(true);
    expect(m.boardWidth + m.sideRailWidth * 2).toBeLessThanOrEqual(360);
    expect(m.boardHeight).toBeLessThanOrEqual(440);
  });

  it('switches short landscape phone (844x390) to 3-column handheld layout without bottom bar', () => {
    const m = computeResponsiveBoardMetrics({
      stageWidth: 844,
      stageHeight: 330,
      viewportWidth: 844,
      viewportHeight: 390,
      isTouchDevice: true,
      touchControlsVisibility: 'auto',
    });

    expect(m.layoutMode).toBe('landscape_handheld');
    expect(m.showTouchControls).toBe(true);
    expect(m.showBottomTouchBar).toBe(false);
    expect(m.boardWidth + m.sideRailWidth * 2).toBeLessThanOrEqual(844);
    expect(m.boardHeight).toBeLessThanOrEqual(330);
    expect(m.cellSize).toBeGreaterThanOrEqual(12);
  });

  it('expands desktop fullscreen playfield beyond legacy 530px cap with no touch bar', () => {
    const m = computeResponsiveBoardMetrics({
      stageWidth: 1440,
      stageHeight: 820,
      viewportWidth: 1440,
      viewportHeight: 900,
      isTouchDevice: false,
      touchControlsVisibility: 'auto',
    });

    expect(m.layoutMode).toBe('desktop_full');
    expect(m.showTouchControls).toBe(false);
    expect(m.showBottomTouchBar).toBe(false);
    expect(m.boardHeight).toBeGreaterThan(640);
    expect(m.boardHeight).toBeLessThanOrEqual(820);
    expect(m.nextPreviewCount).toBe(4);
  });

  it('respects explicit Always On and Hidden touch control overrides', () => {
    expect(resolveShowTouchControls(false, 'always', 1440)).toBe(true);
    expect(resolveShowTouchControls(true, 'hidden', 390)).toBe(false);
    expect(resolveShowTouchControls(false, 'auto', 1440)).toBe(false);
    expect(resolveShowTouchControls(true, 'auto', 1024)).toBe(true);
  });

  it('expands board height and cell size on mobile (390x844) and tablet (768x1024) when touch buttons are hidden', () => {
    const mobileWithPads = computeResponsiveBoardMetrics({
      stageWidth: 390,
      stageHeight: 560,
      viewportWidth: 390,
      viewportHeight: 844,
      isTouchDevice: true,
      touchControlsVisibility: 'auto',
    });
    const mobileHiddenPads = computeResponsiveBoardMetrics({
      stageWidth: 390,
      stageHeight: 720,
      viewportWidth: 390,
      viewportHeight: 844,
      isTouchDevice: true,
      touchControlsVisibility: 'hidden',
    });

    expect(mobileWithPads.showBottomTouchBar).toBe(true);
    expect(mobileHiddenPads.showBottomTouchBar).toBe(false);
    expect(mobileHiddenPads.cellSize).toBeGreaterThan(mobileWithPads.cellSize);
    expect(mobileHiddenPads.boardHeight).toBeGreaterThan(mobileWithPads.boardHeight);
    expect(mobileHiddenPads.boardWidth + mobileHiddenPads.sideRailWidth * 2).toBeLessThanOrEqual(390);
    expect(mobileHiddenPads.boardHeight).toBeLessThanOrEqual(720);

    const tabletWithPads = computeResponsiveBoardMetrics({
      stageWidth: 768,
      stageHeight: 720,
      viewportWidth: 768,
      viewportHeight: 1024,
      isTouchDevice: true,
      touchControlsVisibility: 'auto',
    });
    const tabletHiddenPads = computeResponsiveBoardMetrics({
      stageWidth: 768,
      stageHeight: 890,
      viewportWidth: 768,
      viewportHeight: 1024,
      isTouchDevice: true,
      touchControlsVisibility: 'hidden',
    });

    expect(tabletWithPads.showBottomTouchBar).toBe(true);
    expect(tabletHiddenPads.showBottomTouchBar).toBe(false);
    expect(tabletHiddenPads.cellSize).toBeGreaterThan(tabletWithPads.cellSize);
    expect(tabletHiddenPads.boardHeight).toBeGreaterThan(tabletWithPads.boardHeight);
    expect(tabletHiddenPads.boardHeight).toBeLessThanOrEqual(890);
  });
});
