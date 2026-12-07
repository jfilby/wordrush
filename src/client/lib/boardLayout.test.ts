import { describe, expect, it } from 'vitest';
import { GRID_SIZES } from '../../shared/difficulty';
import {
  BOARD_MAX_WIDTH,
  BOARD_MIN_WIDTH,
  boardCanvas,
  chromeHeight,
  fitBoardWidth,
  type BoardChrome,
} from './boardLayout';

/** Pixels a block occupies once the board is scaled to `width`. */
const scaledHeight = (size: number, width: number): number => {
  const canvas = boardCanvas(size);
  return (width * canvas.height) / canvas.width;
};

/** Clue, card padding, board and the end-turn row stacked in one column. */
const columnHeight = (
  chrome: BoardChrome,
  size: number,
  width: number
): number =>
  chrome.clueHeight +
  chrome.cardPadding +
  scaledHeight(size, width) +
  chrome.actionHeight;

/** 76px clue plus 12px gap; 40px action row plus 12px gap. */
const phone: BoardChrome = {
  viewportHeight: 568,
  clueHeight: 88,
  actionHeight: 52,
  cardPadding: 24,
};

/** The Devvit game modal's tall height. */
const modal: BoardChrome = { ...phone, viewportHeight: 512 };

const fitFor = (chrome: BoardChrome, size: number): number =>
  fitBoardWidth(chrome, boardCanvas(size).width / boardCanvas(size).height);

describe('fitBoardWidth', () => {
  it('keeps a full board on a roomy viewport', () => {
    expect(fitBoardWidth({ ...phone, viewportHeight: 1200 }, 0.86)).toBe(
      BOARD_MAX_WIDTH
    );
  });

  it.each(['easy', 'medium', 'hard'] as const)(
    'keeps the %s clue, board and end turn in one viewport',
    (difficulty) => {
      const size = GRID_SIZES[difficulty];
      const narrow = fitFor(phone, size);
      const shortest = fitFor(modal, size);

      for (const [chrome, width] of [
        [phone, narrow],
        [modal, shortest],
      ] as const) {
        expect(width).toBeGreaterThanOrEqual(BOARD_MIN_WIDTH);
        expect(width).toBeLessThanOrEqual(BOARD_MAX_WIDTH);
        expect(columnHeight(chrome, size, width)).toBeLessThanOrEqual(
          chrome.viewportHeight
        );
      }
    }
  );

  it('shrinks the board only as far as the viewport needs', () => {
    const size = GRID_SIZES.hard;
    const roomy = fitFor({ ...phone, viewportHeight: 900 }, size);
    const cramped = fitFor({ ...phone, viewportHeight: 460 }, size);

    expect(roomy).toBe(BOARD_MAX_WIDTH);
    expect(cramped).toBeLessThan(roomy);
    expect(chromeHeight(phone)).toBe(172);
  });

  it('never shrinks a board below the readable minimum', () => {
    expect(fitFor({ ...phone, viewportHeight: 300 }, GRID_SIZES.hard)).toBe(
      BOARD_MIN_WIDTH
    );
  });

  it('leaves only the inset spare instead of fitting loosely', () => {
    const cramped = { ...phone, viewportHeight: 420 };

    for (const size of Object.values(GRID_SIZES)) {
      const spare = cramped.viewportHeight - columnHeight(cramped, size, fitFor(cramped, size));
      expect(spare).toBeGreaterThanOrEqual(0);
      expect(spare).toBeLessThan(10);
    }
  });
});

describe('boardCanvas', () => {
  it('adds the grid, rack and labels to the artboard', () => {
    const grid = 64 * 6 + 4 * 5;

    expect(boardCanvas(6)).toEqual({
      width: 24 + grid,
      height: 8 + grid + 34 + 54 + 12,
    });
  });
});
