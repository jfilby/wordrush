// @vitest-environment jsdom
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameResponse, RackTile } from '../../shared/api';
import type { CellPos, PuzzleView } from '../../shared/crossword';
import type { Difficulty } from '../../shared/difficulty';
import {
  buildCrossword,
  toPuzzleView,
  type PuzzleSpec,
} from '../../shared/crossword';
import { useGame } from './useGame';

const board = (...rows: string[]): string[] => [
  ...rows.map((row) => row.padEnd(6, '#')),
  '###..#',
  '####..',
  '##..##',
].slice(0, 6);

const spec: PuzzleSpec = {
  id: 'test',
  title: 'Test',
  author: 'Test',
  difficulty: 'easy',
  rows: ['CAT###', 'ARE###', 'TEA###', '###ON#', '####IN', '##UP##'],
  clues: {
    across: {
      1: 'Feline',
      4: 'Exist',
      5: 'Brewed drink',
      6: 'Pair',
      8: 'At home',
      9: 'Up',
    },
    down: { 1: 'Feline', 2: 'Exist', 3: 'Brewed drink', 7: 'Before' },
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
  puzzle: PuzzleView | null;
  letters: string[];
  placements: Record<string, string>;
  score: number;
  turn: number;
  lastTurn: { delta: number; returned: number; swapped: number } | null;
  placeTile: (tileId: string, pos: CellPos) => void;
  moveTile: (tileId: string, pos: CellPos) => void;
  returnTile: (tileId: string) => void;
  rack: RackTile[];
  pileCount: number;
  endTurn: () => Promise<void>;
  endingTurn: boolean;
  restarting: boolean;
  switchingDifficulty: boolean;
  canSwitchDifficulty: boolean;
  selectDifficulty: (difficulty: Difficulty) => Promise<void>;
  swapTurn: (swapIds: readonly string[]) => Promise<boolean>;
  canSwap: boolean;
  canEndTurn: boolean;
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
  let turns: { letters: string[]; rack: RackTile[] }[];
  let loads: string[];
  let submits: string[][];
  let selections: Difficulty[];
  let swaps: string[][];
  let loaded: GameResponse;
  let turnGate: Promise<void> | null;
  let releaseTurn: (() => void) | null;
  let saveGate: Promise<void> | null;
  let releaseSave: (() => void) | null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    turns = [];
    loads = [];
    submits = [];
    selections = [];
    swaps = [];
    turnGate = null;
    releaseTurn = null;
    saveGate = null;
    releaseSave = null;

    loaded = {
      type: 'game',
      difficulty: 'easy',
      puzzle: toPuzzleView(crossword),
      letters: board('...', '...', '...'),
      rack: makeRack(),
      pileCount: 3,
      turn: 1,
      score: 0,
      startedAt: Date.now(),
      username: 'tester',
      completion: null,
      leaderboard: [],
      opponent: {
        username: 'WordRush AI',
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
        if (url === '/api/game') {
          loads.push(url);
          return json(loaded);
        }
        if (url === '/api/game/difficulty') {
          const body: { difficulty: Difficulty } = JSON.parse(
            String(init?.body)
          );
          selections.push(body.difficulty);
          return json({
            ...loaded,
            difficulty: body.difficulty,
            puzzle: { ...loaded.puzzle, difficulty: body.difficulty },
            score: 99,
            turn: 4,
          });
        }
        if (url === '/api/game/swap') {
          const body: {
            letters: string[];
            rack: RackTile[];
            swapIds: string[];
          } = JSON.parse(String(init?.body));
          swaps.push(body.swapIds);
          const selected = new Set(body.swapIds);
          return json({
            type: 'turn',
            letters: body.letters,
            rack: [
              ...body.rack.filter((tile) => !selected.has(tile.id)),
              { id: 'new-1', letter: 'N' },
              { id: 'new-2', letter: 'W' },
            ],
            pileCount: loaded.pileCount - body.swapIds.length,
            turn: 2,
            score: 0,
            delta: 0,
            returned: 0,
            opponent: {
              username: 'WordRush AI',
              score: 2,
              turn: 2,
              lastMove: { placed: 1, completed: 0, delta: 2 },
            },
          });
        }
        if (url.endsWith('/api/game/letters')) {
          if (saveGate) await saveGate;
          return json({ type: 'saved' });
        }
        if (url.endsWith('/api/game/submit')) {
          const body = JSON.parse(String(init?.body)) as { letters: string[] };
          submits.push(body.letters);
          return json({
            type: 'solved',
            elapsedMs: 1000,
            rank: 1,
            leaderboard: [],
          });
        }
        if (url.endsWith('/api/game/turn')) {
          if (turnGate) await turnGate;
          const body = JSON.parse(String(init?.body)) as {
            letters: string[];
            rack: RackTile[];
          };
          turns.push(body);
          turn += 1;
          return json({
            type: 'turn',
            letters: body.letters,
            rack: body.rack,
            pileCount: loaded.pileCount,
            turn,
            score: turn - 1,
            delta: 1,
            returned: 0,
            opponent: {
              username: 'WordRush AI',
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
    vi.useRealTimers();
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

  it('switches difficulty after saving pending progress', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));

    await act(async () => {
      await game?.selectDifficulty('medium');
    });

    expect(selections).toEqual(['medium']);
    expect(game?.puzzle?.difficulty).toBe('medium');
    expect(game?.score).toBe(99);
    expect(game?.placements).toEqual({});
    const save = vi
      .mocked(fetch)
      .mock.calls.find(([input]) =>
        String(input).endsWith('/api/game/letters')
      );
    expect(String(save?.[1]?.body)).toContain('"difficulty":"easy"');
  });

  it('disables swapping when the pile is empty', async () => {
    loaded.pileCount = 0;
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    expect(game?.pileCount).toBe(0);
    expect(game?.canSwap).toBe(false);
    await act(async () => {
      expect(await game?.swapTurn(['tile-0'])).toBe(false);
    });
    expect(swaps).toEqual([]);
  });

  it('rejects a swap larger than the remaining pile', async () => {
    loaded.pileCount = 2;
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    await act(async () => {
      expect(
        await game?.swapTurn(['tile-0', 'tile-1', 'tile-2'])
      ).toBe(false);
    });
    expect(swaps).toEqual([]);
  });

  it('swaps selected rack letters and ends the turn', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    await act(async () => {
      expect(await game?.swapTurn(['tile-0', 'tile-2'])).toBe(true);
    });

    expect(swaps).toEqual([['tile-0', 'tile-2']]);
    expect(game?.turn).toBe(2);
    expect(game?.endingTurn).toBe(false);
    expect(game?.rack.map((tile) => tile.id)).not.toContain('tile-0');
    expect(game?.rack.map((tile) => tile.id)).not.toContain('tile-2');
    expect(game?.rack.map((tile) => tile.id)).toContain('new-1');
    expect(game?.lastTurn).toEqual({
      delta: 0,
      returned: 0,
      swapped: 2,
    });
  });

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
    expect(turns[1]?.letters).toEqual(board('CA.', '...', '...'));
  });

  it('submits only after the last turn is judged', async () => {
    loaded.rack = Array.from({ length: 15 }, (_, index) => ({
      id: `tile-${index}`,
      letter: 'A',
    }));
    const fullBoard = [
      'AAA###',
      'AAA###',
      'AAA###',
      '###AA#',
      '####AA',
      '##AA##',
    ];
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    const cells: CellPos[] = [];
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) cells.push({ row, col });
    }
    cells.push(
      { row: 3, col: 3 },
      { row: 3, col: 4 },
      { row: 4, col: 4 },
      { row: 4, col: 5 },
      { row: 5, col: 2 },
      { row: 5, col: 3 }
    );
    cells.forEach((pos, index) => {
      act(() => game?.placeTile(`tile-${index}`, pos));
    });
    expect(game?.letters).toEqual(fullBoard);
    expect(submits).toHaveLength(0);

    await act(async () => {
      await game?.endTurn();
    });
    expect(submits).toEqual([fullBoard]);
  });

  it('locks letters that were judged at the end of a turn', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    expect(game?.placements['0:0']).toBe('tile-0');

    await act(async () => {
      await game?.endTurn();
    });
    expect(game?.placements).toEqual({});
    expect(game?.letters[0]?.[0]).toBe('C');

    const before = game;
    if (!before) throw new Error('game not ready');
    const rackSize = before.rack.length;
    act(() => before.returnTile('tile-0'));
    expect(game?.rack).toHaveLength(rackSize);
    expect(game?.letters[0]?.[0]).toBe('C');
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

  it('loads the default and tags turn requests with difficulty', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    expect(loads).toEqual(['/api/game']);

    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    await act(async () => {
      await game?.endTurn();
    });

    const paths = vi.mocked(fetch).mock.calls.map((call) => String(call[0]));
    expect(paths).not.toContainEqual(expect.stringContaining('difficulty='));
    const turn = vi
      .mocked(fetch)
      .mock.calls.find(([input]) => String(input).endsWith('/api/game/turn'));
    expect(String(turn?.[1]?.body)).toContain('"difficulty":"easy"');
    expect(turns.at(-1)?.letters).toEqual(board('C..', '...', '...'));
  });

  it('waits for an in-flight save before ending the turn', async () => {
    vi.useFakeTimers();
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    const pending = game?.endTurn();
    await act(async () => {
      await Promise.resolve();
    });
    const calls = vi
      .mocked(fetch)
      .mock.calls.filter(([input]) =>
        String(input).endsWith('/api/game/turn')
      );
    expect(calls).toHaveLength(0);

    releaseSave?.();
    await act(async () => {
      await pending;
    });
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([input]) =>
          String(input).endsWith('/api/game/turn')
        )
    ).toHaveLength(1);
  });

  it('blocks two end-turn clicks in the same tick', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    turnGate = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });
    const first = game?.endTurn();
    const second = game?.endTurn();
    await act(async () => {
      await Promise.resolve();
    });

    const calls = vi
      .mocked(fetch)
      .mock.calls.filter(([input]) =>
        String(input).endsWith('/api/game/turn')
      );
    expect(calls).toHaveLength(1);

    releaseTurn?.();
    await act(async () => {
      await first;
      await second;
    });
    turnGate = null;
  });

  it('blocks further turns while one is in flight', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    turnGate = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });
    const pending = game?.endTurn();
    await act(async () => {
      await Promise.resolve();
    });
    expect(game?.endingTurn).toBe(true);
    expect(game?.canEndTurn).toBe(false);

    const before = vi.mocked(fetch).mock.calls.length;
    await game?.endTurn();
    expect(vi.mocked(fetch).mock.calls.length).toBe(before);

    releaseTurn?.();
    await act(async () => {
      await pending;
    });
    turnGate = null;
    expect(game?.endingTurn).toBe(false);
    expect(game?.canEndTurn).toBe(true);
  });
});
