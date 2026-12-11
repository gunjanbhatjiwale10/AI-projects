/**
 * Responsive Full-Screen Layout & Board Dimension Solver
 *
 * Computes crisp integer cell dimensions and layout modes across
 * portrait phones (including notched/Dynamic Island), landscape phones,
 * tablets, and desktop/fullscreen monitors with zero clipping.
 */

export type GameplayLayoutMode =
  | 'portrait_mobile'
  | 'landscape_handheld'
  | 'desktop_full';

export type TouchControlsVisibility = 'auto' | 'always' | 'hidden';

export interface ResponsiveBoardInput {
  stageWidth: number;
  stageHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  isTouchDevice: boolean;
  touchControlsVisibility?: TouchControlsVisibility;
  hasStatusStrip?: boolean;
}

export interface ResponsiveBoardMetrics {
  layoutMode: GameplayLayoutMode;
  showTouchControls: boolean;
  showBottomTouchBar: boolean;
  cellSize: number;
  boardWidth: number;
  boardHeight: number;
  sideRailWidth: number;
  nextPreviewCount: number;
  compactSidePanels: boolean;
}

const BOARD_COLS = 10;
const BOARD_ROWS = 20;
const GRID_GAP_PX = 1;
const BOARD_BORDER_TOTAL_PX = 4; // 2px border on each side
const BOARD_CHROME_W = (BOARD_COLS - 1) * GRID_GAP_PX + BOARD_BORDER_TOTAL_PX; // 13px
const BOARD_CHROME_H = (BOARD_ROWS - 1) * GRID_GAP_PX + BOARD_BORDER_TOTAL_PX; // 23px

export function resolveShowTouchControls(
  isTouchDevice: boolean,
  visibility: TouchControlsVisibility = 'auto',
  viewportWidth: number
): boolean {
  if (visibility === 'always') return true;
  if (visibility === 'hidden') return false;
  // Auto: show on coarse/touch pointers or compact mobile widths
  return isTouchDevice || viewportWidth < 768;
}

export function computeResponsiveBoardMetrics(
  input: ResponsiveBoardInput
): ResponsiveBoardMetrics {
  const {
    stageWidth,
    stageHeight,
    viewportWidth,
    viewportHeight,
    isTouchDevice,
    touchControlsVisibility = 'auto',
    hasStatusStrip = true,
  } = input;

  const safeStageW = Math.max(240, Math.floor(stageWidth));
  const safeStageH = Math.max(260, Math.floor(stageHeight));
  const safeVpW = Math.max(240, Math.floor(viewportWidth));
  const safeVpH = Math.max(260, Math.floor(viewportHeight));

  const showTouchControls = resolveShowTouchControls(
    isTouchDevice,
    touchControlsVisibility,
    safeVpW
  );

  // Short landscape viewports with touch controls switch to 3-column handheld layout
  // so touch buttons flank the board instead of crushing board height.
  const isLandscapeHandheld =
    showTouchControls && safeVpW > safeVpH && safeVpH <= 580 && safeVpW >= 540;

  const layoutMode: GameplayLayoutMode = isLandscapeHandheld
    ? 'landscape_handheld'
    : !showTouchControls && safeVpW >= 768
    ? 'desktop_full'
    : 'portrait_mobile';

  const showBottomTouchBar = showTouchControls && layoutMode !== 'landscape_handheld';

  let sideRailWidth: number;
  let horizontalGapTotal: number;
  let compactSidePanels: boolean;
  let nextPreviewCount: number;

  if (layoutMode === 'landscape_handheld') {
    sideRailWidth = Math.min(176, Math.max(116, Math.floor(safeStageW * 0.27)));
    horizontalGapTotal = 20;
    compactSidePanels = true;
    nextPreviewCount = safeStageH >= 360 ? 3 : 2;
  } else if (layoutMode === 'desktop_full') {
    sideRailWidth = safeStageW >= 1024 ? 148 : 116;
    horizontalGapTotal = safeStageW >= 1024 ? 48 : 32;
    compactSidePanels = false;
    nextPreviewCount = 4;
  } else {
    // Portrait phone or tablet
    if (safeStageW < 365) {
      sideRailWidth = 54;
      horizontalGapTotal = 12;
      compactSidePanels = true;
      nextPreviewCount = 3;
    } else if (safeStageW < 520) {
      sideRailWidth = showTouchControls ? 64 : 56;
      horizontalGapTotal = showTouchControls ? 16 : 12;
      compactSidePanels = true;
      nextPreviewCount = 3;
    } else if (safeStageW < 768) {
      sideRailWidth = 84;
      horizontalGapTotal = 24;
      compactSidePanels = false;
      nextPreviewCount = 3;
    } else {
      sideRailWidth = 104;
      horizontalGapTotal = 32;
      compactSidePanels = false;
      nextPreviewCount = 4;
    }
  }

  const statusStripReserve = hasStatusStrip ? 22 : 4;
  const verticalPadding = layoutMode === 'landscape_handheld' ? 8 : 12;
  const horizontalPadding = layoutMode === 'landscape_handheld' ? 12 : 8;

  const availW = Math.max(
    130,
    safeStageW - sideRailWidth * 2 - horizontalGapTotal - horizontalPadding
  );
  const availH = Math.max(
    240,
    safeStageH - statusStripReserve - verticalPadding
  );

  // Compute largest crisp integer cell size fitting strictly inside (availW, availH)
  const rawCellW = Math.floor((availW - BOARD_CHROME_W) / BOARD_COLS);
  const rawCellH = Math.floor((availH - BOARD_CHROME_H) / BOARD_ROWS);
  let cellSize = Math.min(48, Math.max(11, Math.min(rawCellW, rawCellH)));

  while (
    cellSize > 11 &&
    (cellSize * BOARD_COLS + BOARD_CHROME_W > availW ||
      cellSize * BOARD_ROWS + BOARD_CHROME_H > availH)
  ) {
    cellSize -= 1;
  }

  const boardWidth = cellSize * BOARD_COLS + BOARD_CHROME_W;
  const boardHeight = cellSize * BOARD_ROWS + BOARD_CHROME_H;

  return {
    layoutMode,
    showTouchControls,
    showBottomTouchBar,
    cellSize,
    boardWidth,
    boardHeight,
    sideRailWidth,
    nextPreviewCount,
    compactSidePanels,
  };
}
