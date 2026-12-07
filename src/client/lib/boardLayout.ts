/** Board geometry shared by the drag board and its responsive fit. */
export const CELL = 64;
export const GAP = 4;
export const BOARD_X = 12;
export const BOARD_Y = 8;
export const RACK_TILE = 54;
export const RACK_GAP = 10;

/** Breathing room below a board that was fitted to the viewport. */
const FIT_INSET = 8;

/** Widest the board grows on a roomy screen. */
export const BOARD_MAX_WIDTH = 420;
/** Smallest fitted board; past this the board scrolls instead of vanishing. */
export const BOARD_MIN_WIDTH = 160;
/** Gap used when the column gap cannot be read from the DOM. */
export const DEFAULT_COLUMN_GAP = 12;

export type BoardCanvas = {
  readonly width: number;
  readonly height: number;
};

export type BoardChrome = {
  readonly viewportHeight: number;
  /** Clue bar plus the gap under it. */
  readonly clueHeight: number;
  /** End-turn or swap row plus the gap above it. */
  readonly actionHeight: number;
  /** Card padding and border above and below the board. */
  readonly cardPadding: number;
};

/** Artboard holding the grid and the rack beneath it. */
export const boardCanvas = (size: number): BoardCanvas => {
  const grid = CELL * size + GAP * (size - 1);
  return {
    width: BOARD_X * 2 + grid,
    // 34px of rack label sits between the grid and the tiles.
    height: BOARD_Y + grid + 34 + RACK_TILE + 12,
  };
};

/** Width per unit of height, used to fit the board by available height. */
export const boardAspect = (size: number): number => {
  const { width, height } = boardCanvas(size);
  return width / height;
};

/** Vertical space the board cannot use. */
export const chromeHeight = (chrome: BoardChrome): number =>
  chrome.clueHeight + chrome.actionHeight + chrome.cardPadding + FIT_INSET;

/**
 * Largest board width whose clue, board and end-turn row still fit one
 * viewport. Never exceeds `maxWidth` or drops below `BOARD_MIN_WIDTH`.
 */
export const fitBoardWidth = (
  chrome: BoardChrome,
  aspect: number,
  maxWidth: number = BOARD_MAX_WIDTH
): number => {
  const available = chrome.viewportHeight - chromeHeight(chrome);
  const fitted = Math.floor(Math.max(0, available) * aspect);
  return Math.min(maxWidth, Math.max(BOARD_MIN_WIDTH, fitted));
};
