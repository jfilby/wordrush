import { useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';
import {
  BOARD_MAX_WIDTH,
  DEFAULT_COLUMN_GAP,
  boardAspect,
  fitBoardWidth,
  type BoardChrome,
} from '../lib/boardLayout';

export type BoardFitRefs = {
  readonly clueBar: RefObject<HTMLElement | null>;
  readonly card: RefObject<HTMLElement | null>;
  readonly controls: RefObject<HTMLElement | null>;
};

/** Pixel value of a computed length, or 0 when the browser gives none. */
const px = (value: string): number => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Reads the space around the board that shares its viewport. Only heights
 * that do not depend on the board width are measured, so fitting does not
 * feed back into its own input.
 */
export const measureBoardChrome = (
  refs: BoardFitRefs,
  viewportHeight: number
): BoardChrome | null => {
  const { clueBar, card, controls } = refs;
  if (!clueBar.current || !card.current || !controls.current) return null;
  const clue = clueBar.current;
  const column = clue.parentElement;
  const gap =
    (column === null ? 0 : px(getComputedStyle(column).rowGap)) ||
    DEFAULT_COLUMN_GAP;
  const row = controls.current.firstElementChild;
  const style = getComputedStyle(card.current);
  return {
    viewportHeight,
    clueHeight: clue.offsetHeight + gap,
    // Only the action row must stay visible; status text may follow.
    actionHeight:
      (row instanceof HTMLElement ? row.offsetHeight : 0) + gap,
    cardPadding:
      px(style.paddingTop) +
      px(style.paddingBottom) +
      px(style.borderTopWidth) +
      px(style.borderBottomWidth),
  };
};

/**
 * Caps the board width so the clue above it and the end-turn row below it
 * share one viewport with it. `active` is false while no board is mounted.
 */
export const useBoardFit = (
  size: number,
  refs: BoardFitRefs,
  active: boolean
): number => {
  const [maxWidth, setMaxWidth] = useState(BOARD_MAX_WIDTH);

  useLayoutEffect(() => {
    if (!active) return;
    const aspect = boardAspect(size);
    const update = (): void => {
      const chrome = measureBoardChrome(refs, window.innerHeight);
      if (chrome !== null) setMaxWidth(fitBoardWidth(chrome, aspect));
    };
    update();
    window.addEventListener('resize', update);
    // A longer clue or the swap panel changes the room without a resize.
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(update);
    if (refs.clueBar.current) observer?.observe(refs.clueBar.current);
    if (refs.controls.current) observer?.observe(refs.controls.current);
    return () => {
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [size, refs, active]);

  return maxWidth;
};
