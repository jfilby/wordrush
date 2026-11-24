// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { buildCrossword, emptyGrid } from '../shared/crossword';
import { testPuzzleSpec } from './testPuzzle';

const puzzle = buildCrossword(testPuzzleSpec);
const noop = () => {};

vi.mock('./hooks/useGame', () => ({
  useGame: () => ({
    status: 'ready',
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
  }),
}));

describe('App', () => {
  it('renders the ready screen', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    document.body.innerHTML = '<div id="root"></div>';
    await act(async () => {
      await import('./game');
    });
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
});
