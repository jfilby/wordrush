// @vitest-environment jsdom
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameResponse, RackTile } from '../../shared/api';
import type { CellPos } from '../../shared/crossword';
import {
  buildCrossword,
  toPuzzleView,
  type PuzzleSpec,
} from '../../shared/crossword';
import { isDifficulty } from '../../shared/difficulty';
import { useGame } from './useGame';

const spec: PuzzleSpec = {
  id: 'test',
  title: 'Test',
  author: 'Test',
  difficulty: 'easy',
  rows: ['CAT', 'ARE', 'TEA'],
  clues: {
    across: { 1: 'Feline', 4: 'Exist', 5: 'Brewed drink' },
    down: { 1: 'Feline', 2: 'Exist', 3: 'Brewed drink' },
  },
};
const crossword = buildCrossword(spec);

const makeRack = (): RackTile[] =>
  ['C', 'A', 'T', 'R', 'E'].map((letter, index) => ({
    id: `tile-${index}`,
    letter,
  }));

const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

/** The parts of the hook this test drives. */
type GameView = {
  status: 'loading' | 'ready' | 'error';
  difficulty: string;
  letters: string[];
  score: number;
  placeTile: (tileId: string, pos: CellPos) => void;
  moveTile: (tileId: string, pos: CellPos) => void;
  returnTile: (tileId: string) => void;
  rack: RackTile[];
  selectDifficulty: (difficulty: 'easy' | 'medium' | 'hard') => void;
  endTurn: () => Promise<void>;
};

let game: GameView | null = null;

const Probe = () => {
  const current = useGame();
  useEffect(() => {
    game = current;
  });
  return null;
};

describe('useGame', () => {
  let container: HTMLDivElement;
  let root: Root;
  let turns: { difficulty: string; letters: string[]; rack: RackTile[] }[];
  let loads: string[];

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    turns = [];
    loads = [];

    const loaded: GameResponse = {
      type: 'game',
      difficulty: 'easy',
      puzzle: toPuzzleView(crossword),
      letters: ['...', '...', '...'],
      rack: makeRack(),
      turn: 1,
      score: 0,
      startedAt: Date.now(),
      username: 'tester',
      completion: null,
      leaderboard: [],
      opponent: {
        username: 'Reddword AI',
        score: 0,
        turn: 1,
        lastMove: null,
      },
    };

    let turn = 1;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('/api/game?')) {
          loads.push(url);
          const requested = new URL(url, 'http://localhost').searchParams.get(
            'difficulty'
          );
          const difficulty = isDifficulty(requested) ? requested : 'easy';
          return json({ ...loaded, difficulty });
        }
        if (url.endsWith('/api/game/letters')) return json({ type: 'saved' });
        if (url.endsWith('/api/game/turn')) {
          const body = JSON.parse(String(init?.body)) as {
            difficulty: string;
            letters: string[];
            rack: RackTile[];
          };
          turns.push(body);
          turn += 1;
          return json({
            type: 'turn',
            letters: body.letters,
            rack: body.rack,
            turn,
            score: turn - 1,
            delta: 1,
            returned: 0,
            opponent: {
              username: 'Reddword AI',
              score: turn * 2,
              turn,
              lastMove: { placed: 2, completed: 0, delta: 2 },
            },
          });
        }
        throw new Error(`Unexpected request: ${url}`);
      })
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    game = null;
  });

  /** Drains the load promises without waiting on the clock. */
  const settle = async (): Promise<void> => {
    for (let step = 0; step < 10; step += 1) {
      if (game?.status === 'ready') return;
      await act(async () => {
        await Promise.resolve();
      });
    }
  };

  it('adds every turn to the score shown to the player', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    expect(game?.status).toBe('ready');

    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    await act(async () => {
      await game?.endTurn();
    });
    expect(game?.score).toBe(1);
    expect(game?.letters[0]?.[0]).toBe('C');

    act(() => game?.placeTile('tile-1', { row: 0, col: 1 }));
    await act(async () => {
      await game?.endTurn();
    });
    expect(game?.score).toBe(2);
    expect(turns[1]?.letters).toEqual(['CA.', '...', '...']);
  });

  it('returns a tile placed this turn back to the rack', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    expect(game?.rack.some((tile) => tile.id === 'tile-0')).toBe(false);

    act(() => game?.returnTile('tile-0'));
    expect(game?.letters[0]?.[0]).toBe('.');
    expect(game?.rack.map((tile) => tile.id)).toContain('tile-0');
  });

  it('moves a tile placed this turn to another empty tile', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    act(() => game?.moveTile('tile-0', { row: 0, col: 1 }));

    expect(game?.letters[0]?.[0]).toBe('.');
    expect(game?.letters[0]?.[1]).toBe('C');
    expect(game?.rack.some((tile) => tile.id === 'tile-0')).toBe(false);
    expect(turns).toHaveLength(0);
  });

  it('loads the chosen difficulty on every game request', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    expect(loads[0]).toContain('difficulty=easy');

    await act(async () => {
      game?.selectDifficulty('hard');
    });
    await settle();
    expect(game?.difficulty).toBe('hard');
    expect(loads[1]).toContain('difficulty=hard');

    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    await act(async () => {
      await game?.endTurn();
    });
    expect(turns.at(-1)?.difficulty).toBe('hard');
  });
});
