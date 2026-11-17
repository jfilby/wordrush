import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  EndTurnResponse,
  GameResponse,
  SaveLettersResponse,
  SubmitResponse,
} from '../../shared/api';
import {
  EMPTY,
  buildCrossword,
  type CellPos,
} from '../../shared/crossword';
import { PUZZLES } from '../data/puzzles';

const mock = vi.hoisted(() => {
  const hashes = new Map<string, Map<string, string>>();
  const zsets = new Map<string, Map<string, number>>();

  const hashOf = (key: string): Map<string, string> => {
    let hash = hashes.get(key);
    if (!hash) {
      hash = new Map();
      hashes.set(key, hash);
    }
    return hash;
  };

  const zsetOf = (key: string): Map<string, number> => {
    let set = zsets.get(key);
    if (!set) {
      set = new Map();
      zsets.set(key, set);
    }
    return set;
  };

  const sortedScores = (key: string): { member: string; score: number }[] =>
    [...zsetOf(key).entries()]
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => a.score - b.score);

  const redis = {
    hGetAll: async (key: string): Promise<Record<string, string>> =>
      Object.fromEntries(hashOf(key)),
    hGet: async (key: string, field: string): Promise<string | undefined> =>
      hashOf(key).get(field),
    hSet: async (
      key: string,
      values: Record<string, string>
    ): Promise<number> => {
      const hash = hashOf(key);
      for (const [field, value] of Object.entries(values)) {
        hash.set(field, value);
      }
      return Object.keys(values).length;
    },
    del: async (...keys: string[]): Promise<void> => {
      for (const key of keys) hashes.delete(key);
    },
    hMGet: async (key: string, fields: string[]): Promise<(string | null)[]> =>
      fields.map((field) => hashOf(key).get(field) ?? null),
    zAdd: async (
      key: string,
      ...members: { member: string; score: number }[]
    ): Promise<number> => {
      const set = zsetOf(key);
      for (const { member, score } of members) set.set(member, score);
      return members.length;
    },
    zScore: async (key: string, member: string): Promise<number | undefined> =>
      zsetOf(key).get(member),
    zRank: async (key: string, member: string): Promise<number | undefined> => {
      const index = sortedScores(key).findIndex(
        (entry) => entry.member === member
      );
      return index < 0 ? undefined : index;
    },
    zRange: async (
      key: string,
      start: number,
      stop: number
    ): Promise<{ member: string; score: number }[]> =>
      sortedScores(key).slice(start, stop + 1),
  };

  const context: {
    postId: string | undefined;
    postData: Record<string, unknown> | undefined;
    userId: string | undefined;
    username: string | undefined;
    loid: string | undefined;
  } = {
    postId: 't3_test',
    postData: { puzzleId: 'small-talk', difficulty: 'easy' },
    userId: 'u1',
    username: 'alice',
    loid: undefined,
  };

  const reddit = {
    getCurrentUsername: async (): Promise<string | undefined> =>
      context.username,
  };

  return { redis, context, reddit, hashes, zsets };
});

vi.mock('@devvit/web/server', () => ({
  redis: mock.redis,
  context: mock.context,
  reddit: mock.reddit,
}));

import { api } from './api';

const firstSpec = PUZZLES[0];
if (!firstSpec) throw new Error('Seed puzzles are missing');
const puzzle = buildCrossword(firstSpec);

const getGame = async (difficulty = 'easy'): Promise<GameResponse> => {
  const response = await api.request(`/game?difficulty=${difficulty}`);
  expect(response.status).toBe(200);
  return await response.json();
};

const postJson = async <T>(
  path: string,
  body: Record<string, unknown>
): Promise<T> => {
  const response = await api.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ difficulty: 'easy', ...body }),
  });
  expect(response.status).toBe(200);
  return await response.json();
};

const signIn = (userId: string, username: string) => {
  mock.context.userId = userId;
  mock.context.username = username;
};

const setChar = (letters: string[], pos: CellPos, char: string): string[] =>
  letters.map((row, index) =>
    index === pos.row
      ? row.slice(0, pos.col) + char + row.slice(pos.col + 1)
      : row
  );

const answerAt = (pos: CellPos): string =>
  puzzle.solution[pos.row]?.[pos.col] ?? 'A';

beforeEach(() => {
  mock.hashes.clear();
  mock.zsets.clear();
  mock.context.postId = 't3_test';
  mock.context.postData = { puzzleId: 'small-talk' };
  signIn('u1', 'alice');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('game API', () => {
  it('serves the grid size for the requested difficulty', async () => {
    const tiers: readonly string[] = ['medium', 'hard'];
    for (const difficulty of tiers) {
      const size = difficulty === 'medium' ? 7 : 9;
      const game = await getGame(difficulty);
      expect(game.puzzle.difficulty).toBe(difficulty);
      expect(game.puzzle.size).toBe(size);
      expect(game.letters).toHaveLength(size);
    }
  });

  it('starts an attempt without leaking answers', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));

    const game = await getGame();

    expect(game.type).toBe('game');
    expect(game.puzzle.id).toBe('small-talk');
    expect(game.puzzle.entries).toHaveLength(10);
    expect(JSON.stringify(game)).not.toContain(puzzle.solution.join(''));
    expect(game.letters).toHaveLength(5);
    expect(game.rack).toHaveLength(5);
    expect(game.turn).toBe(1);
    expect(new Set(game.rack.map((tile) => tile.id)).size).toBe(5);
    for (const tile of game.rack) {
      expect(tile.letter).toMatch(/^[A-Z]$/);
    }
    expect(game.startedAt).toBe(Date.now());
    expect(game.leaderboard).toEqual([]);
    expect(game.completion).toBeNull();
  });

  it('persists progress and rejects an empty grid', async () => {
    const game = await getGame();
    const letters = game.letters.map((row) => row.replaceAll('.', 'A'));

    const saved = await postJson<SaveLettersResponse>('/game/letters', {
      letters,
      rack: game.rack,
    });
    expect(saved.type).toBe('saved');

    const reloaded = await getGame();
    expect(reloaded.letters).toEqual(letters);
    expect(reloaded.rack).toEqual(game.rack);

    const invalid = await api.request('/game/letters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ letters: ['A'] }),
    });
    expect(invalid.status).toBe(400);
  });

  it('refills the rack when a turn ends', async () => {
    const game = await getGame();
    const kept = game.rack.slice(0, 2);
    const ended = await postJson<EndTurnResponse>('/game/turn', {
      letters: game.letters,
      rack: kept,
    });

    expect(ended.type).toBe('turn');
    expect(ended.turn).toBe(2);
    expect(ended.rack).toHaveLength(5);
    expect(ended.rack.slice(0, 2)).toEqual(kept);
    expect(
      ended.rack
        .slice(2)
        .every((tile) => game.rack.every((old) => old.id !== tile.id))
    ).toBe(true);

    const reloaded = await getGame();
    expect(reloaded.turn).toBe(2);
    expect(reloaded.rack).toEqual(ended.rack);
  });

  it('judges each turn and keeps a running score', async () => {
    const game = await getGame();
    const whites = puzzle.cells.filter((cell) => !cell.block);
    const [first, second, third] = whites;
    if (!first || !second || !third) throw new Error('puzzle too small');

    // Two correct letters, autosaved before the turn ends.
    const placed = setChar(
      setChar(game.letters, first, answerAt(first)),
      second,
      answerAt(second)
    );
    await postJson<SaveLettersResponse>('/game/letters', {
      letters: placed,
      rack: game.rack,
    });

    const judged = await postJson<EndTurnResponse>('/game/turn', {
      letters: placed,
      rack: game.rack,
    });
    expect(judged).toMatchObject({
      letters: placed,
      turn: 2,
      score: 2,
      delta: 2,
      returned: 0,
    });

    // One wrong letter on the next turn goes back into the rack.
    const answer = answerAt(third);
    const wrongLetter = answer === 'Z' ? 'Y' : 'Z';
    const wrong = setChar(placed, third, wrongLetter);
    const scored = await postJson<EndTurnResponse>('/game/turn', {
      letters: wrong,
      rack: [],
    });
    expect(scored).toMatchObject({ turn: 3, score: 1, delta: -1, returned: 1 });
    expect(scored.letters[third.row]?.[third.col]).toBe(EMPTY);
    expect(scored.rack.map((tile) => tile.letter)).toContain(wrongLetter);
    expect(scored.rack).toHaveLength(5);
    expect(new Set(scored.rack.map((tile) => tile.id)).size).toBe(5);

    // Re-ending a turn without new letters earns nothing.
    const again = await postJson<EndTurnResponse>('/game/turn', {
      letters: scored.letters,
      rack: scored.rack,
    });
    expect(again).toMatchObject({ turn: 4, score: 1, delta: 0, returned: 0 });

    const reloaded = await getGame();
    expect(reloaded.score).toBe(1);
    expect(reloaded.letters).toEqual(scored.letters);

    const restarted = await postJson<GameResponse>('/game/restart', {});
    expect(restarted.score).toBe(0);
  });

  it('adds the word length when a turn completes an entry', async () => {
    const game = await getGame();
    const across = puzzle.entries.find((entry) => entry.key === 'across-1');
    if (!across) throw new Error('entry missing');

    let letters = game.letters;
    for (const cell of across.cells.slice(0, 2)) {
      letters = setChar(letters, cell, answerAt(cell));
    }
    const partial = await postJson<EndTurnResponse>('/game/turn', {
      letters,
      rack: game.rack,
    });
    expect(partial).toMatchObject({ score: 2, delta: 2 });

    const last = across.cells[2];
    if (!last) throw new Error('entry too short');
    letters = setChar(letters, last, answerAt(last));
    const complete = await postJson<EndTurnResponse>('/game/turn', {
      letters,
      rack: partial.rack,
    });
    // Three letters (+3) plus the completed BAD entry (+3).
    expect(complete).toMatchObject({ score: 6, delta: 4, returned: 0 });
    expect(complete.letters).toEqual(letters);

    const again = await postJson<EndTurnResponse>('/game/turn', {
      letters: complete.letters,
      rack: complete.rack,
    });
    expect(again).toMatchObject({ score: 6, delta: 0 });
    expect((await getGame()).score).toBe(6);
  });

  it('takes wrong letters off the board and back into the rack', async () => {
    const game = await getGame();
    const whites = puzzle.cells.filter((cell) => !cell.block);
    const [first, second, third] = whites;
    if (!first || !second || !third) throw new Error('puzzle too small');

    // Two wrong letters and one correct letter in the same turn.
    const played = setChar(
      setChar(setChar(game.letters, first, 'Z'), second, 'Z'),
      third,
      answerAt(third)
    );

    const judged = await postJson<EndTurnResponse>('/game/turn', {
      letters: played,
      rack: [],
    });

    expect(judged).toMatchObject({ returned: 2, delta: -1, score: -1 });
    expect(judged.letters[first.row]?.[first.col]).toBe(EMPTY);
    expect(judged.letters[second.row]?.[second.col]).toBe(EMPTY);
    expect(judged.letters[third.row]?.[third.col]).toBe(answerAt(third));
    expect(judged.rack.filter((tile) => tile.letter === 'Z')).toHaveLength(2);
    expect(judged.rack).toHaveLength(5);
    expect(new Set(judged.rack.map((tile) => tile.id)).size).toBe(5);

    const reloaded = await getGame();
    expect(reloaded.letters).toEqual(judged.letters);
    expect(reloaded.rack).toEqual(judged.rack);
    expect(reloaded.score).toBe(-1);
  });

  it('clears wrong letters that were saved on the board earlier', async () => {
    const game = await getGame();
    const white = puzzle.cells.find((cell) => !cell.block);
    if (!white) throw new Error('puzzle too small');

    // A wrong letter that was already saved on the board.
    const saved = setChar(game.letters, white, 'Z');
    const attempt = mock.hashes.get('reddword:t3_test:easy:attempt:u1');
    if (!attempt) throw new Error('attempt missing');
    attempt.set('letters', JSON.stringify(saved));

    const judged = await postJson<EndTurnResponse>('/game/turn', {
      letters: saved,
      rack: [],
    });

    expect(judged).toMatchObject({ delta: -1, returned: 1, score: -1 });
    expect(judged.letters[white.row]?.[white.col]).toBe(EMPTY);
    expect(judged.rack.map((tile) => tile.letter)).toContain('Z');
  });

  it('keeps the score in step with the board, not stored totals', async () => {
    const game = await getGame();
    const whites = puzzle.cells.filter((cell) => !cell.block);
    const [first, second] = whites;
    if (!first || !second) throw new Error('puzzle too small');

    const placed = setChar(
      setChar(game.letters, first, answerAt(first)),
      second,
      answerAt(second)
    );
    const ended = await postJson<EndTurnResponse>('/game/turn', {
      letters: placed,
      rack: game.rack,
    });
    expect(ended.score).toBe(2);

    // A stale stored total must not win over the letters on the board.
    const attempt = mock.hashes.get('reddword:t3_test:easy:attempt:u1');
    if (!attempt) throw new Error('attempt missing');
    attempt.set('score', '0');

    expect((await getGame()).score).toBe(2);
  });

  it('draws the next rack from letters still needed', async () => {
    const almost = [...puzzle.solution];
    almost[0] = '#.AD#';

    const ended = await postJson<EndTurnResponse>('/game/turn', {
      letters: almost,
      rack: [],
    });

    expect(ended.rack.map((tile) => tile.letter)).toEqual(['B']);
  });

  it('restarts an attempt without clearing leaderboard scores', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));

    const started = await getGame();
    vi.advanceTimersByTime(5000);
    await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });
    expect((await getGame()).completion).not.toBeNull();

    vi.advanceTimersByTime(1000);
    const restarted = await postJson<GameResponse>('/game/restart', {});

    expect(restarted.letters).toEqual(started.letters);
    expect(restarted.rack).toHaveLength(5);
    expect(restarted.turn).toBe(1);
    expect(restarted.completion).toBeNull();
    expect(restarted.startedAt).toBe(Date.now());
    expect(restarted.leaderboard.map((row) => row.username)).toContain('alice');
  });

  it('checks answers on the server', async () => {
    const game = await getGame();
    const wrong = game.letters.map((row) => row.replaceAll('.', 'A'));

    const rejected = await postJson<SubmitResponse>('/game/submit', {
      letters: wrong,
    });
    expect(rejected).toMatchObject({ type: 'incorrect' });
    const after = await getGame();
    expect(after).toMatchObject({ completion: null });
  });

  it('times solves and ranks the leaderboard', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));

    await getGame();
    vi.advanceTimersByTime(5000);

    const alice = await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });
    expect(alice).toMatchObject({
      type: 'solved',
      elapsedMs: 5000,
      rank: 1,
    });

    // Faster second solver overtakes her.
    signIn('u2', 'bob');
    await getGame();
    vi.advanceTimersByTime(3000);

    const bob = await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });
    expect(bob).toMatchObject({ type: 'solved', elapsedMs: 3000, rank: 1 });
    if (bob.type !== 'solved') return;
    expect(bob.leaderboard.map((row) => [row.username, row.elapsedMs])).toEqual(
      [
        ['bob', 3000],
        ['alice', 5000],
      ]
    );

    signIn('u1', 'alice');
    const aliceView = await getGame();
    expect(aliceView.completion).toEqual({ elapsedMs: 5000, rank: 2 });
    signIn('u2', 'bob');
    const bobView = await getGame();
    expect(bobView.completion).toEqual({ elapsedMs: 3000, rank: 1 });
  });
});
