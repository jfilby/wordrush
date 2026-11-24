// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCrossword, emptyGrid } from '../shared/crossword';
import { testPuzzleSpec } from './testPuzzle';

const puzzle = buildCrossword(testPuzzleSpec);
const noop = () => {};
let root: Root | null = null;
const gameState = {
  status: 'ready' as const,
  error: null,
  puzzle,
  letters: emptyGrid(puzzle),
  rack: [{ id: 'r1', letter: 'A' }],
  placements: {},
  turn: 1,
  score: 0,
  lastTurn: null,
  cursor: null,
  startedAt: 0,
  username: 'tester',
  completion: null,
  leaderboard: [],
  opponent: {
    username: 'WordRush AI',
    score: 0,
    turn: 1,
    lastMove: null,
  },
  notice: null,
  judging: null,
  switchingDifficulty: false,
  canSwitchDifficulty: true,
  selectDifficulty: noop,
  submitting: false,
  endingTurn: false,
  restarting: false,
  currentEntry: puzzle.entries[0] ?? null,
  elapsedMs: 5000,
  canEndTurn: true,
  canSwap: true,
  pileCount: 5,
  swapTurn: async () => true,
  canRestart: true,
  selectCell: noop,
  selectEntry: noop,
  nextEntry: noop,
  toggleDirection: noop,
  placeTile: noop,
  moveTile: noop,
  returnTile: noop,
  endTurn: noop,
  restart: noop,
};

vi.mock('./hooks/useGame', () => ({
  useGame: () => gameState,
}));

const getSwapButton = (): HTMLButtonElement | undefined =>
  [...document.querySelectorAll('button')].find(
    (button) => button.textContent === 'Swap'
  );

const mountApp = async (): Promise<void> => {
  document.body.innerHTML = '<div id="root"></div>';
  if (!root) root = createRoot(document.getElementById('root')!);
  await act(async () => {
    await import('./game');
  });
};

describe('App', () => {
  afterEach(() => {
    if (root) {
      act(() => root?.unmount());
      root = null;
    }
    document.body.innerHTML = '';
    gameState.canSwap = true;
    gameState.pileCount = 5;
  });

  it('renders the ready screen', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await mountApp();
    expect(document.body.textContent).toContain(puzzle.title);
    expect(document.body.textContent).toContain('Easy solves');
    expect(document.querySelector('[aria-label="Race status"]')).not.toBeNull();
    expect(
      document.querySelectorAll('[aria-label="Difficulty"] button')
    ).toHaveLength(3);
    expect(document.body.textContent).not.toContain('Crossword grid');
    expect(document.querySelector('[aria-label="Grid progress"]')).toBeNull();
    expect(
      document.querySelector('[aria-label="Restart puzzle"]')
    ).toHaveProperty('disabled', false);

    const swapButton = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Swap'
    );
    await act(async () => swapButton?.click());
    expect(document.body.textContent).toContain('0 selected');
    const rackTile = document.querySelector('[aria-label^="Swap letter"]');
    await act(async () => {
      rackTile?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(document.body.textContent).toContain('1 selected');
    expect(document.body.textContent).toContain('Swap 1 & end turn');
  });

  it('disables swap with an empty-pile hint', async () => {
    vi.resetModules();
    gameState.canSwap = false;
    gameState.pileCount = 0;
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await mountApp();

    expect(document.body.textContent).toContain('No letters left in the pile');
    expect(getSwapButton()?.getAttribute('aria-describedby')).toBe(
      'swap-unavailable-hint'
    );
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      'No letters left in the pile to swap.'
    );

    await act(async () => getSwapButton()?.click());
    expect(document.body.textContent).not.toContain('0 selected');
  });
});
