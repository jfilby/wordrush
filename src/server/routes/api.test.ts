import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  EndTurnResponse,
  GameResponse,
  SaveLettersResponse,
  SubmitResponse,
} from '../../shared/api';
import { buildCrossword } from '../../shared/crossword';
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
    postData: { puzzleId: 'small-talk' },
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

const getGame = async (): Promise<GameResponse> => {
  const response = await api.request('/game');
  expect(response.status).toBe(200);
  return await response.json();
};

const postJson = async <T>(path: string, body: unknown): Promise<T> => {
  const response = await api.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
  return await response.json();
};

const signIn = (userId: string, username: string) => {
  mock.context.userId = userId;
  mock.context.username = username;
};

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
    expect(await getGame()).toMatchObject({ completion: null });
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
