// @vitest-environment jsdom
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  emptyJudgement,
  type GameResponse,
  moveRequiredMessage,
  type Judgement,
  type MatchmakingResponse,
  type RackTile,
} from '../../shared/api';
import type { CellPos, PuzzleView } from '../../shared/crossword';
import type { Difficulty } from '../../shared/difficulty';
import {
  buildCrossword,
  toPuzzleView,
  type PuzzleSpec,
} from '../../shared/crossword';
import { useGame } from './useGame';

const board = (...rows: string[]): string[] =>
  [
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
  mode: 'ai' | 'waiting' | 'human';
  match: GameResponse['match'];
  notice: string | null;
  waitingSince: number;
  matching: boolean;
  judging: ReturnType<typeof useGame>['judging'];
  canChangeMode: boolean;
  findMatch: () => Promise<void>;
  cancelMatch: () => Promise<void>;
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
  sessionId: number;
  completion: GameResponse['completion'];
  submitFailed: boolean;
  submit: () => Promise<void>;
  restart: () => Promise<void>;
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
  let matchmaking: MatchmakingResponse;
  let loaded: GameResponse;
  let turnJudgement: Judgement;
  let pollGate: Promise<void> | null;
  let releasePoll: (() => void) | null;
  let turnGate: Promise<void> | null;
  let releaseTurn: (() => void) | null;
  let saveGate: Promise<void> | null;
  let releaseSave: (() => void) | null;
  let turnError: string | null;
  let failNextSave: boolean;
  let failNextJoin: boolean;
  let failNextSubmit: boolean;
  let failAiLoad: boolean;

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
    matchmaking = { type: 'idle' };
    turnJudgement = emptyJudgement;
    pollGate = null;
    releasePoll = null;
    turnGate = null;
    releaseTurn = null;
    saveGate = null;
    releaseSave = null;
    turnError = null;
    failNextSave = false;
    failNextJoin = false;
    failNextSubmit = false;
    failAiLoad = false;

    loaded = {
      type: 'game',
      difficulty: 'easy',
      date: '2026-11-14',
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
          if (failAiLoad) return new Response(null, { status: 503 });
          return json(loaded);
        }
        if (url === '/api/match') {
          loads.push(url);
          if (pollGate) await pollGate;
          return json(matchmaking);
        }
        if (url === '/api/match/join') {
          if (failNextJoin) {
            failNextJoin = false;
            return new Response(null, { status: 500 });
          }
          return json(matchmaking);
        }
        if (url === '/api/match/cancel') return json({ type: 'idle' });
        if (url === '/api/game/restart') return json({ ...loaded });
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
          if (failNextSave) {
            failNextSave = false;
            return new Response(null, { status: 500 });
          }
          return json({ type: 'saved' });
        }
        if (url.endsWith('/api/game/submit')) {
          if (failNextSubmit) {
            failNextSubmit = false;
            return new Response(
              JSON.stringify({ type: 'error', message: 'Server unavailable' }),
              {
                status: 500,
                headers: { 'Content-Type': 'application/json' },
              }
            );
          }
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
          if (turnError !== null) {
            return json({ type: 'error', message: turnError });
          }
          const body = JSON.parse(String(init?.body)) as {
            letters: string[];
            rack: RackTile[];
            matchId?: string;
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
            judgement: turnJudgement,
            opponentJudgement: emptyJudgement,
            opponent: {
              username: 'WordRush AI',
              score: turn * 2,
              turn,
              lastMove: { placed: 2, completed: 0, delta: 2 },
            },
            match: body.matchId
              ? {
                  id: body.matchId,
                  status: 'active',
                  revision: 2,
                  yourTurn: false,
                  startedAt: loaded.startedAt,
                }
              : null,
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

  it('gives a restarted game a new sound session', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    const before = game?.sessionId ?? 0;

    await act(async () => {
      await game?.restart();
    });

    expect(game?.sessionId).toBe(before + 1);
  });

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
      expect(await game?.swapTurn(['tile-0', 'tile-1', 'tile-2'])).toBe(false);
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

  it('does not submit restored pending placements before judging', async () => {
    const full = board('CAT', 'ARE', 'TEA', '###ON#', '####IN', '##UP##');
    loaded = {
      ...loaded,
      letters: full,
      rack: [],
      pending: { '2:0': 'tile-2' },
    };
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    expect(game?.placements).toEqual({ '2:0': 'tile-2' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(submits).toHaveLength(0);

    await act(async () => {
      await game?.endTurn();
    });
    expect(turns).toHaveLength(1);
    expect(submits).toEqual([full]);
  });

  it('offers a manual retry after a failed final submit', async () => {
    const full = board('CAT', 'ARE', 'TEA', '###ON#', '####IN', '##UP##');
    loaded = { ...loaded, letters: full };
    failNextSubmit = true;
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    for (let step = 0; step < 10 && game?.submitFailed !== true; step += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }

    expect(submits).toHaveLength(0);
    expect(game?.submitFailed).toBe(true);

    await act(async () => {
      await game?.submit();
    });
    const submitCall = vi.mocked(fetch).mock.calls.find(([input]) =>
      String(input).endsWith('/api/game/submit')
    );
    expect(String(submitCall?.[1]?.body)).toContain('"date":"2026-11-14"');
    expect(submits).toHaveLength(1);
    expect(game?.completion).not.toBeNull();
    expect(game?.submitFailed).toBe(false);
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
    expect(loads).toEqual(['/api/match', '/api/game']);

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

  it('tags solo mutations with the puzzle date', async () => {
    vi.useFakeTimers();
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    const calls = vi.mocked(fetch).mock.calls;
    const save = calls.find(([input]) =>
      String(input).endsWith('/api/game/letters')
    );
    expect(String(save?.[1]?.body)).toContain('"date":"2026-11-14"');

    await act(async () => {
      await game?.endTurn();
    });
    const turn = vi.mocked(fetch).mock.calls.find(([input]) =>
      String(input).endsWith('/api/game/turn')
    );
    expect(String(turn?.[1]?.body)).toContain('"date":"2026-11-14"');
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
      .mock.calls.filter(([input]) => String(input).endsWith('/api/game/turn'));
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

  it('allows a later turn after a mode switch aborts one', async () => {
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

    const aborted = game?.endTurn();
    const switching = game?.findMatch();
    releaseSave?.();
    await act(async () => {
      await aborted;
      await switching;
    });
    const turnCalls = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([input]) =>
          String(input).endsWith('/api/game/turn')
        );
    expect(turnCalls()).toHaveLength(0);

    await act(async () => {
      await game?.endTurn();
    });
    expect(turnCalls()).toHaveLength(1);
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
      .mock.calls.filter(([input]) => String(input).endsWith('/api/game/turn'));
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

  it('scrolls up when a turn needs a placement or swap', async () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    turnError = moveRequiredMessage;
    await act(async () => {
      await game?.endTurn();
    });

    expect(game?.notice).toBe(moveRequiredMessage);
    expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('reconnects to an active human match on load', async () => {
    failAiLoad = true;
    matchmaking = {
      type: 'game',
      game: {
        ...loaded,
        mode: 'human',
        opponent: { ...loaded.opponent, username: 'bob' },
        match: {
          id: 'match-1',
          status: 'active',
          revision: 1,
          yourTurn: false,
          startedAt: loaded.startedAt,
        },
      },
    };
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();

    expect(game?.mode).toBe('human');
    expect(game?.match?.id).toBe('match-1');
    expect(game?.canEndTurn).toBe(false);
    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    expect(game?.letters[0]?.[0]).toBe('.');
  });

  it('waits, polls a pairing, and returns to the saved AI game', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    vi.useFakeTimers();
    matchmaking = {
      type: 'waiting',
      ticketId: 'ticket-1',
      joinedAt: Date.now(),
      difficulty: 'easy',
    };

    await act(async () => {
      await game?.findMatch();
    });
    expect(game?.mode).toBe('waiting');
    expect(game?.matching).toBe(false);

    matchmaking = {
      type: 'game',
      game: {
        ...loaded,
        mode: 'human',
        opponent: { ...loaded.opponent, username: 'bob' },
        match: {
          id: 'match-1',
          status: 'active',
          revision: 1,
          yourTurn: false,
          startedAt: loaded.startedAt,
        },
      },
    };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(game?.mode).toBe('human');
    expect(game?.canEndTurn).toBe(false);

    matchmaking = {
      type: 'game',
      game: {
        ...loaded,
        mode: 'human',
        score: 3,
        opponent: { ...loaded.opponent, username: 'bob', score: 2 },
        match: {
          id: 'match-1',
          status: 'active',
          revision: 2,
          yourTurn: true,
          startedAt: loaded.startedAt,
        },
      },
    };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(game?.match?.revision).toBe(2);
    expect(game?.canEndTurn).toBe(true);

    await act(async () => {
      await game?.cancelMatch();
    });
    expect(game?.mode).toBe('ai');
    expect(game?.match).toBeNull();
    expect(game?.puzzle?.difficulty).toBe('easy');
  });

  it('tags human turns and waits for the opponent', async () => {
    matchmaking = {
      type: 'game',
      game: {
        ...loaded,
        mode: 'human',
        match: {
          id: 'match-1',
          status: 'active',
          revision: 1,
          yourTurn: true,
          startedAt: loaded.startedAt,
        },
      },
    };
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    await act(async () => {
      await game?.endTurn();
    });

    const request = vi
      .mocked(fetch)
      .mock.calls.find(([input]) => String(input).endsWith('/api/game/turn'));
    expect(String(request?.[1]?.body)).toContain('"matchId":"match-1"');
    expect(game?.match).toMatchObject({ revision: 2, yourTurn: false });
    expect(game?.canEndTurn).toBe(false);
  });

  it('returns to the selected AI difficulty after matchmaking', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    await act(async () => {
      await game?.selectDifficulty('medium');
    });
    matchmaking = {
      type: 'waiting',
      ticketId: 'ticket-1',
      joinedAt: Date.now(),
      difficulty: 'medium',
    };
    await act(async () => {
      await game?.findMatch();
    });
    await act(async () => {
      await game?.cancelMatch();
    });

    const requests = vi
      .mocked(fetch)
      .mock.calls.filter(([input]) =>
        String(input).endsWith('/api/game/difficulty')
      );
    expect(String(requests.at(-1)?.[1]?.body)).toContain(
      '"difficulty":"medium"'
    );
    expect(game?.puzzle?.difficulty).toBe('medium');
  });

  it('reconciles a join whose response was lost', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    matchmaking = {
      type: 'game',
      game: {
        ...loaded,
        mode: 'human',
        match: {
          id: 'match-1',
          status: 'active',
          revision: 1,
          yourTurn: true,
          startedAt: loaded.startedAt,
        },
      },
    };
    failNextJoin = true;

    await act(async () => {
      await game?.findMatch();
    });
    expect(game?.mode).toBe('human');
    expect(game?.match?.id).toBe('match-1');
  });

  it('retries unsaved AI progress before entering matchmaking', async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    vi.useFakeTimers();
    failNextSave = true;
    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    matchmaking = {
      type: 'waiting',
      ticketId: 'ticket-1',
      joinedAt: Date.now(),
      difficulty: 'easy',
    };
    await act(async () => {
      await game?.findMatch();
    });

    const saves = vi
      .mocked(fetch)
      .mock.calls.filter(([input]) =>
        String(input).endsWith('/api/game/letters')
      );
    expect(saves).toHaveLength(2);
    expect(String(saves[1]?.[1]?.body)).toContain('C');
    expect(game?.mode).toBe('waiting');
  });

  it('retries a failed save while the board is idle', async () => {
    vi.useFakeTimers();
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    failNextSave = true;
    act(() => game?.placeTile('tile-0', { row: 0, col: 0 }));
    const saveCalls = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([input]) =>
          String(input).endsWith('/api/game/letters')
        );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(saveCalls()).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(saveCalls()).toHaveLength(2);
  });

  it('ignores a stale poll that arrives during a newer turn', async () => {
    matchmaking = {
      type: 'game',
      game: {
        ...loaded,
        mode: 'human',
        match: {
          id: 'match-1',
          status: 'active',
          revision: 1,
          yourTurn: true,
          startedAt: loaded.startedAt,
        },
      },
    };
    await act(async () => {
      root.render(createElement(Probe));
    });
    await settle();
    vi.useFakeTimers();
    pollGate = new Promise<void>((resolve) => {
      releasePoll = resolve;
    });
    turnJudgement = {
      correct: [{ row: 0, col: 0 }],
      wrong: [],
      words: [],
    };

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await act(async () => {
      await game?.endTurn();
    });
    expect(game?.match?.revision).toBe(2);
    expect(game?.judging).not.toBeNull();

    releasePoll?.();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(game?.match?.revision).toBe(2);
    expect(game?.judging).not.toBeNull();
    pollGate = null;
  });
});
