import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  EndTurnResponse,
  GameResponse,
  MatchmakingResponse,
  RackTile,
  SaveLettersResponse,
  SubmitResponse,
} from '../../shared/api';
import {
  buildCrossword,
  emptyGrid,
  type CellPos,
  type Crossword,
} from '../../shared/crossword';
import {
  addUtcDate,
  dailyGameId,
  dailyGameKey,
  DAILY_GAME_VERSION,
  type DailyGame,
} from '../../shared/dailyGame';
import {
  DIFFICULTIES,
  GRID_SIZES,
  type Difficulty,
} from '../../shared/difficulty';
import type { GlobalLeaderboardResponse } from '../../shared/leaderboard';
import { isGlobalLeaderboardResponse } from '../../shared/leaderboard';
import type { StreakView } from '../../shared/streak';
import type { TournamentResponse } from '../../shared/tournament';
import { isTournamentResponse } from '../../shared/tournament';

const mock = vi.hoisted(() => {
  const strings = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const zsets = new Map<string, Map<string, number>>();
  const expires = new Map<string, number>();
  let execsUntilConflict = 0;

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
      .sort(
        (a, b) => a.score - b.score || a.member.localeCompare(b.member)
      );

  const fingerprint = (key: string): string => {
    const hash = hashes.get(key);
    const zset = zsets.get(key);
    return JSON.stringify([
      strings.get(key),
      hash ? [...hash.entries()] : null,
      zset ? [...zset.entries()] : null,
    ]);
  };

  const redis = {
    get: async (key: string): Promise<string | undefined> => strings.get(key),
    set: async (
      key: string,
      value: string,
      options?: { nx?: boolean; expiration?: Date }
    ): Promise<'OK' | null> => {
      if (options?.nx && strings.has(key)) return null;
      strings.set(key, value);
      if (options?.expiration !== undefined) {
        expires.set(key, options.expiration.getTime());
      }
      return 'OK';
    },
    watch: async (...keys: string[]) => {
      const watched = new Map(keys.map((key) => [key, fingerprint(key)]));
      let commands: (() => unknown)[] = [];
      let active = false;
      const queue = <T>(command: () => T, result: T): Promise<T> => {
        if (!active) throw new Error('Transaction was not started');
        commands.push(command);
        return Promise.resolve(result);
      };
      return {
        multi: async (): Promise<void> => {
          commands = [];
          active = true;
        },
        exec: async (): Promise<unknown[] | null> => {
          if (!active) throw new Error('Transaction was not started');
          const conflicted = [...watched].some(
            ([key, value]) => fingerprint(key) !== value
          );
          const pending = commands;
          commands = [];
          active = false;
          watched.clear();
          if (conflicted) return null;
          if (execsUntilConflict > 0) {
            execsUntilConflict -= 1;
            if (execsUntilConflict === 0) return null;
          }
          return pending.map((command) => command());
        },
        unwatch: async () => {
          watched.clear();
        },
        del: (...deleted: string[]): Promise<number> =>
          queue(() => {
            for (const key of deleted) {
              strings.delete(key);
              hashes.delete(key);
              zsets.delete(key);
            }
            return deleted.length;
          }, 0),
        hSet: (key: string, values: Record<string, string>): Promise<number> =>
          queue(() => {
            const hash = hashOf(key);
            for (const [field, value] of Object.entries(values)) {
              hash.set(field, value);
            }
            return Object.keys(values).length;
          }, 0),
        hDel: (key: string, fields: string[]): Promise<number> =>
          queue(() => {
            const hash = hashOf(key);
            let removed = 0;
            for (const field of fields) {
              if (hash.delete(field)) removed += 1;
            }
            return removed;
          }, 0),
        zRem: (key: string, members: string[]): Promise<number> =>
          queue(() => {
            const set = zsetOf(key);
            let removed = 0;
            for (const member of members) {
              if (set.delete(member)) removed += 1;
            }
            return removed;
          }, 0),
        zAdd: (
          key: string,
          ...members: { member: string; score: number }[]
        ): Promise<number> =>
          queue(() => {
            const set = zsetOf(key);
            for (const member of members) {
              set.set(member.member, member.score);
            }
            return members.length;
          }, 0),
        expire: (key: string, seconds: number): Promise<number> =>
          queue(() => {
            expires.set(key, Date.now() + seconds * 1000);
            return 1;
          }, 0),
        set: (
          key: string,
          value: string,
          options?: { expiration?: Date }
        ): Promise<string> =>
          queue(() => {
            strings.set(key, value);
            if (options?.expiration !== undefined) {
              expires.set(key, options.expiration.getTime());
            }
            return 'OK';
          }, 'OK'),
      };
    },
    hGetAll: async (key: string): Promise<Record<string, string>> =>
      Object.fromEntries(hashOf(key)),
    hGet: async (key: string, field: string): Promise<string | undefined> =>
      hashOf(key).get(field),
    hSetNX: async (
      key: string,
      field: string,
      value: string
    ): Promise<number> => {
      const hash = hashOf(key);
      if (hash.has(field)) return 0;
      hash.set(field, value);
      return 1;
    },
    expire: async (key: string, seconds: number): Promise<void> => {
      expires.set(key, Date.now() + seconds * 1000);
    },
    hKeys: async (key: string): Promise<string[]> => [...hashOf(key).keys()],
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
      for (const key of keys) {
        strings.delete(key);
        hashes.delete(key);
        zsets.delete(key);
      }
    },
    hMGet: async (key: string, fields: string[]): Promise<(string | null)[]> =>
      fields.map((field) => hashOf(key).get(field) ?? null),
    hDel: async (key: string, fields: string[]): Promise<number> => {
      const hash = hashOf(key);
      let removed = 0;
      for (const field of fields) {
        if (hash.delete(field)) removed += 1;
      }
      return removed;
    },
    zAdd: async (
      key: string,
      ...members: { member: string; score: number }[]
    ): Promise<number> => {
      const set = zsetOf(key);
      for (const { member, score } of members) set.set(member, score);
      return members.length;
    },
    zRem: async (key: string, members: string[]): Promise<number> => {
      const set = zsetOf(key);
      let removed = 0;
      for (const member of members) {
        if (set.delete(member)) removed += 1;
      }
      return removed;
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
      start: number | string,
      stop: number | string,
      options?: {
        by?: 'score' | 'lex' | 'rank';
        limit?: { offset: number; count: number };
        reverse?: boolean;
      }
    ): Promise<{ member: string; score: number }[]> => {
      let rows = sortedScores(key);
      if (options?.reverse === true) rows = [...rows].reverse();
      if (options?.by === 'lex') {
        const lower =
          typeof start === 'string' && start !== '-'
            ? start.replace(/^[[(]/, '')
            : null;
        const upper =
          typeof stop === 'string' && stop !== '+'
            ? stop.replace(/^[[(]/, '')
            : null;
        if (lower !== null) {
          rows = rows.filter((row) => row.member >= lower);
        }
        if (upper !== null) {
          rows = rows.filter((row) => row.member <= upper);
        }
        const limit = options.limit;
        if (limit !== undefined) {
          rows = rows.slice(limit.offset, limit.offset + limit.count);
        }
        return rows;
      }
      if (typeof start === 'number' && typeof stop === 'number') {
        const end = stop < 0 ? rows.length + stop : stop;
        return rows.slice(start, end + 1);
      }
      return rows;
    },
  };

  const context: {
    postId: string | undefined;
    postData: Record<string, unknown> | undefined;
    userId: string | undefined;
    username: string | undefined;
    loid: string | undefined;
  } = {
    postId: 't3_test',
    postData: { difficulty: 'easy' },
    userId: 'u1',
    username: 'alice',
    loid: undefined,
  };

  const reddit = {
    getCurrentUsername: async (): Promise<string | undefined> =>
      context.username,
  };

  return {
    redis,
    context,
    reddit,
    strings,
    hashes,
    zsets,
    expires,
    conflictNextExec: (count = 1) => {
      execsUntilConflict = count;
    },
    resetTransactions: () => {
      execsUntilConflict = 0;
    },
  };
});

vi.mock('@devvit/web/server', () => ({
  redis: mock.redis,
  context: mock.context,
  reddit: mock.reddit,
}));

import { api } from './api';

const TEST_DATE = '2026-11-14';
const TEST_NOW = new Date('2026-11-14T12:00:00Z');
// Keep Small Talk's entries while meeting daily density/connectivity checks.
const puzzle = buildCrossword({
  id: dailyGameId(TEST_DATE, 'easy'),
  title: 'Small Talk',
  author: 'WordRush',
  difficulty: 'easy',
  rows: ['CAT###', 'AREA##', 'TEA###', '##ASUN', '##EUSE', '##NNEW'],
  clues: {
    across: {
      1: 'Feline',
      4: 'Exist',
      5: 'Brewed drink',
      6: 'Sun',
      10: 'Put to work',
      11: 'Not old',
    },
    down: {
      1: 'Feline',
      2: 'Exist',
      3: 'Brewed drink',
      7: 'Star we orbit',
      8: 'Put to work',
      9: 'Not old',
    },
  },
});

const stateKey = (
  date: string,
  difficulty: Difficulty,
  suffix: string
): string => `games:state:${date}:${difficulty}:${suffix}`;
const easyStateKey = (suffix: string): string =>
  stateKey(TEST_DATE, 'easy', suffix);
const userStateKey = (
  date: string,
  difficulty: Difficulty,
  userId: string,
  suffix: string
): string => stateKey(date, difficulty, `user:${userId}:${suffix}`);
const easyUserKey = (userId: string, suffix: string): string =>
  userStateKey(TEST_DATE, 'easy', userId, suffix);
const AI_KEY = easyUserKey('u1', 'attempt:wordrush-ai');
const BOARD_KEY = easyUserKey('u1', 'board');
const LOCK_KEY = easyUserKey('u1', 'lock');

const openGridPuzzle = (difficulty: Exclude<Difficulty, 'easy'>): Crossword => {
  const size = GRID_SIZES[difficulty];
  const across: Record<number, string> = { 1: 'First row' };
  const down: Record<number, string> = {};
  for (let col = 0; col < size; col += 1) {
    down[col + 1] = `Column ${col + 1}`;
  }
  for (let row = 1; row < size; row += 1) {
    across[size + row] = `Row ${row + 1}`;
  }
  return buildCrossword({
    id: dailyGameId(TEST_DATE, difficulty),
    title: `${difficulty} test`,
    author: 'WordRush',
    difficulty,
    rows: Array.from({ length: size }, () => 'A'.repeat(size)),
    clues: { across, down },
  });
};

const puzzles: Record<Difficulty, Crossword> = {
  easy: puzzle,
  medium: openGridPuzzle('medium'),
  hard: openGridPuzzle('hard'),
};

const makeDailyGame = (
  date: string,
  difficulty: Difficulty,
  crossword: Crossword = puzzles[difficulty],
  aiBenchmark = 0
): DailyGame => ({
  id: dailyGameId(date, difficulty),
  date,
  difficulty,
  version: DAILY_GAME_VERSION,
  seed: `test-${date}-${difficulty}`,
  crossword,
  solution: [...crossword.solution],
  generatedAt: Date.parse(`${date}T00:00:00Z`),
  aiBenchmark,
});

const seedDailyGame = async (
  date: string,
  difficulty: Difficulty,
  crossword?: Crossword,
  aiBenchmark = 0
): Promise<void> => {
  const game = makeDailyGame(date, difficulty, crossword, aiBenchmark);
  await mock.redis.set(dailyGameKey(date, difficulty), JSON.stringify(game));
};

const datedPuzzle = (date: string, difficulty: Difficulty): Crossword => {
  const crossword = puzzles[difficulty];
  return {
    ...crossword,
    id: dailyGameId(date, difficulty),
    title: `${crossword.title} (${date})`,
  };
};

const getGame = async (): Promise<GameResponse> => {
  const response = await api.request('/game');
  expect(response.status).toBe(200);
  return await response.json();
};

const postJson = async <T>(
  path: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {}
): Promise<T> => {
  const response = await api.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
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

const makeTiles = (letters: string[], prefix = 'p'): RackTile[] =>
  letters.map((letter, index) => ({
    id: `${prefix}-${index}-${letter}`,
    letter,
  }));

/** Overwrites the server-side rack so a test can issue exact letters. */
const issueRack = (userId: string, rack: RackTile[]): RackTile[] => {
  const key = easyUserKey(userId, 'attempt');
  const hash = mock.hashes.get(key) ?? new Map<string, string>();
  hash.set('rack', JSON.stringify(rack));
  mock.hashes.set(key, hash);
  return rack;
};

/** Marks a player's committed board solved without another turn. */
const completeBoard = (userId: string): void => {
  const key = easyUserKey(userId, 'board');
  const hash = mock.hashes.get(key) ?? new Map<string, string>();
  hash.set('letters', JSON.stringify(puzzle.solution));
  mock.hashes.set(key, hash);
};

/** Fixes the AI's stored score so a test can decide the race outcome. */
const setAiScore = (score: number, userId = 'u1'): void => {
  const key = easyUserKey(userId, 'attempt:wordrush-ai');
  const hash = mock.hashes.get(key) ?? new Map<string, string>();
  hash.set('score', String(score));
  mock.hashes.set(key, hash);
};

/** Overwrites the rack of the AI that belongs to one player. */
const issueAiRack = (rack: RackTile[], userId = 'u1'): RackTile[] => {
  const key = easyUserKey(userId, 'attempt:wordrush-ai');
  const hash = mock.hashes.get(key) ?? new Map<string, string>();
  hash.set('rack', JSON.stringify(rack));
  mock.hashes.set(key, hash);
  return rack;
};

/** Ends a turn with one correct placement so it satisfies the move rule. */
const moveWith = (
  letters: string[],
  rack: RackTile[] = [],
  board: string[] = letters
): { letters: string[]; rack: RackTile[] } => {
  const cell = puzzle.cells.find(
    (cell) =>
      !cell.block &&
      board[cell.row]?.[cell.col] === '.' &&
      letters[cell.row]?.[cell.col] === '.'
  );
  if (!cell) throw new Error('no empty square for a move');
  const [tile] = makeTiles([answerAt(cell)], 'move');
  if (!tile) throw new Error('tile missing');
  issueRack('u1', [...rack, tile]);
  return { letters: setChar(letters, cell, tile.letter), rack: [...rack] };
};

/** Ends a turn using a tile the player already holds. */
const moveWithRack = (
  letters: string[],
  rack: RackTile[]
): { letters: string[]; rack: RackTile[] } => {
  const cell = puzzle.cells.find(
    (cell) => !cell.block && letters[cell.row]?.[cell.col] === '.'
  );
  const [tile] = rack;
  if (!cell || !tile) throw new Error('no move available');
  return {
    letters: setChar(letters, cell, tile.letter),
    rack: rack.slice(1),
  };
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(TEST_NOW);
  mock.strings.clear();
  mock.hashes.clear();
  mock.zsets.clear();
  mock.expires.clear();
  mock.resetTransactions();
  mock.context.postId = 't3_test';
  mock.context.postData = { difficulty: 'easy' };
  signIn('u1', 'alice');
  for (const difficulty of DIFFICULTIES) {
    await seedDailyGame(TEST_DATE, difficulty);
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('game API', () => {
  it("reads only today's daily game from Redis", async () => {
    const yesterday = addUtcDate(TEST_DATE, -1);
    const tomorrow = addUtcDate(TEST_DATE, 1);
    await seedDailyGame(yesterday, 'easy', datedPuzzle(yesterday, 'easy'));
    await seedDailyGame(tomorrow, 'easy', datedPuzzle(tomorrow, 'easy'));
    const get = vi.spyOn(mock.redis, 'get');

    const game = await getGame();

    expect(game.puzzle.id).toBe(dailyGameId(TEST_DATE, 'easy'));
    expect(get).toHaveBeenCalledWith(dailyGameKey(TEST_DATE, 'easy'));
  });

  it('does not fall back to the registry or adjacent daily games', async () => {
    const yesterday = addUtcDate(TEST_DATE, -1);
    const tomorrow = addUtcDate(TEST_DATE, 1);
    for (const date of [yesterday, tomorrow]) {
      await seedDailyGame(date, 'easy', datedPuzzle(date, 'easy'));
    }
    await mock.redis.zAdd(
      'games:registry',
      ...[yesterday, TEST_DATE, tomorrow].map((date) => ({
        member: `${date}:easy`,
        score: Date.parse(`${date}T00:00:00Z`),
      }))
    );
    await mock.redis.del(dailyGameKey(TEST_DATE, 'easy'));
    const get = vi.spyOn(mock.redis, 'get');

    const response = await api.request('/game');

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      type: 'error',
      message:
        "Today's game is temporarily unavailable. Please check back soon.",
    });
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(dailyGameKey(TEST_DATE, 'easy'));
    expect(mock.zsets.get('games:recovery')?.get(`${TEST_DATE}:easy`)).toBe(
      Date.now()
    );
  });

  it('does not generate a daily game on a player GET', async () => {
    await mock.redis.del(dailyGameKey(TEST_DATE, 'easy'));
    const set = vi.spyOn(mock.redis, 'set');
    const zAdd = vi.spyOn(mock.redis, 'zAdd');

    const response = await api.request('/game');

    expect(response.status).toBe(503);
    expect(set).not.toHaveBeenCalled();
    expect(zAdd).toHaveBeenCalledTimes(1);
    expect(zAdd).toHaveBeenCalledWith('games:recovery', {
      member: `${TEST_DATE}:easy`,
      score: Date.now(),
    });
    expect(mock.strings.has(`games:generation:${TEST_DATE}:easy`)).toBe(false);
    expect(mock.zsets.has('games:registry')).toBe(false);
    expect(mock.zsets.has('games:upcoming')).toBe(false);
  });

  it('selects the new daily game when the UTC date changes', async () => {
    const tomorrow = addUtcDate(TEST_DATE, 1);
    await seedDailyGame(tomorrow, 'easy', datedPuzzle(tomorrow, 'easy'));
    vi.setSystemTime(new Date('2026-11-14T23:59:59Z'));

    const today = await getGame();
    expect(today.puzzle.id).toBe(dailyGameId(TEST_DATE, 'easy'));

    vi.setSystemTime(new Date(`${tomorrow}T00:00:00Z`));
    const next = await getGame();

    expect(next.puzzle.id).toBe(dailyGameId(tomorrow, 'easy'));
    expect(next.startedAt).toBe(Date.now());
    expect(mock.hashes.has(easyUserKey('u1', 'attempt'))).toBe(true);
    expect(
      mock.hashes.has(userStateKey(tomorrow, 'easy', 'u1', 'attempt'))
    ).toBe(true);
  });

  it('keeps daily fixtures and game state separate by difficulty', async () => {
    const easy = await getGame();
    const medium = await postJson<GameResponse>('/game/difficulty', {
      difficulty: 'medium',
    });
    const hard = await postJson<GameResponse>('/game/difficulty', {
      difficulty: 'hard',
    });

    expect([easy.puzzle.id, medium.puzzle.id, hard.puzzle.id]).toEqual([
      dailyGameId(TEST_DATE, 'easy'),
      dailyGameId(TEST_DATE, 'medium'),
      dailyGameId(TEST_DATE, 'hard'),
    ]);
    expect([easy.puzzle.size, medium.puzzle.size, hard.puzzle.size]).toEqual([
      6, 7, 9,
    ]);
    for (const difficulty of DIFFICULTIES) {
      expect(
        mock.hashes.has(userStateKey(TEST_DATE, difficulty, 'u1', 'board'))
      ).toBe(true);
      expect(
        mock.hashes.has(userStateKey(TEST_DATE, difficulty, 'u1', 'attempt'))
      ).toBe(true);
    }
  });

  it('returns unavailable for mutations without a daily game', async () => {
    const game = await getGame();
    const [swapTile] = game.rack;
    if (!swapTile) throw new Error('rack empty');
    const placement = { letters: game.letters, rack: game.rack };
    const mutations = [
      { path: '/game/restart', body: {} },
      { path: '/game/letters', body: placement },
      { path: '/game/turn', body: placement },
      {
        path: '/game/swap',
        body: { ...placement, swapIds: [swapTile.id] },
      },
      { path: '/game/submit', body: { letters: puzzle.solution } },
    ];
    await mock.redis.del(dailyGameKey(TEST_DATE, 'easy'));

    for (const mutation of mutations) {
      const response = await api.request(mutation.path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mutation.body),
      });
      expect(response.status, mutation.path).toBe(503);
      expect(await response.json()).toEqual({
        type: 'error',
        message:
          "Today's game is temporarily unavailable. Please check back soon.",
      });
    }
    expect(mock.zsets.get('games:recovery')?.get(`${TEST_DATE}:easy`)).toBe(
      Date.now()
    );
  });

  it('serves the grid size stored in each daily game', async () => {
    const tiers = ['medium', 'hard'] as const;
    for (const difficulty of tiers) {
      const size = difficulty === 'medium' ? 7 : 9;
      mock.context.postData = { difficulty: difficulty };
      const game = await getGame();
      expect(game.difficulty).toBe(difficulty);
      expect(game.puzzle.difficulty).toBe(difficulty);
      expect(game.puzzle.size).toBe(size);
      expect(game.letters).toHaveLength(size);
    }
  });

  it('ignores a difficulty sent by the client', async () => {
    const response = await api.request('/game?difficulty=hard');
    expect(response.status).toBe(200);
    const game: GameResponse = await response.json();
    expect(game.difficulty).toBe('easy');
  });

  it('loads a selected difficulty and keeps the post default', async () => {
    for (const difficulty of ['medium', 'hard'] as const) {
      const game = await postJson<GameResponse>('/game/difficulty', {
        difficulty,
      });
      expect(game.difficulty).toBe(difficulty);
      expect(game.puzzle.difficulty).toBe(difficulty);
      expect(game.puzzle.size).toBe(difficulty === 'medium' ? 7 : 9);
    }
    expect((await getGame()).difficulty).toBe('easy');
  });

  it('rejects an invalid difficulty selection', async () => {
    const response = await api.request('/game/difficulty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ difficulty: 'expert' }),
    });
    expect(response.status).toBe(400);
  });

  it('keeps saved progress separate for each difficulty', async () => {
    const medium = await postJson<GameResponse>('/game/difficulty', {
      difficulty: 'medium',
    });
    const cell = medium.puzzle.cells.find((item) => !item.block);
    const tile = medium.rack[0];
    if (!cell || !tile) throw new Error('Medium game is not ready');
    const letters = setChar(medium.letters, cell, tile.letter);
    const rack = medium.rack.slice(1);
    await postJson('/game/letters', {
      difficulty: 'medium',
      letters,
      rack,
    });

    const reloaded = await postJson<GameResponse>('/game/difficulty', {
      difficulty: 'medium',
    });
    expect(reloaded.letters).toEqual(letters);
    expect(reloaded.rack).toEqual(rack);
    expect((await getGame()).letters).not.toEqual(letters);
  });

  it('rejects a turn that places more letters than a rack holds', async () => {
    await getGame();
    const response = await api.request('/game/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ letters: puzzle.solution, rack: [] }),
    });
    expect(response.status).toBe(400);
    expect((await getGame()).letters.join('')).not.toContain(
      puzzle.solution.join('')
    );
  });

  it('rejects a turn with no placement and no swap', async () => {
    const game = await getGame();
    const response = await api.request('/game/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ letters: game.letters, rack: game.rack }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      type: 'error',
      message: 'Place a letter or swap a tile to end your turn',
    });
    expect((await getGame()).turn).toBe(1);
  });

  it('allows a swap-only turn with no placement', async () => {
    const game = await getGame();
    const [tile] = makeTiles(['X'], 'swap-only');
    if (!tile) throw new Error('tile missing');
    issueRack('u1', [tile]);

    const ended = await postJson<EndTurnResponse>('/game/swap', {
      letters: game.letters,
      rack: [tile],
      swapIds: [tile.id],
    });

    expect(ended.turn).toBe(2);
    expect(ended.rack.map((item) => item.letter)).not.toContain('X');
  });

  it('rejects a letter the player was never issued', async () => {
    const game = await getGame();
    const white = puzzle.cells.find((cell) => !cell.block);
    if (!white) throw new Error('puzzle too small');
    issueRack('u1', makeTiles(['B'], 'issued'));
    const planted = setChar(game.letters, white, 'C');

    const response = await api.request('/game/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ letters: planted, rack: [] }),
    });
    expect(response.status).toBe(400);
  });

  it('rejects rack tiles that were never issued', async () => {
    await getGame();
    const response = await api.request('/game/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        letters: puzzle.solution.map((row) => row.replace(/[A-Z]/g, '.')),
        rack: [{ id: 'forged', letter: 'B' }],
      }),
    });
    expect(response.status).toBe(400);
  });

  it('rejects a forged letter on an issued tile', async () => {
    await getGame();
    const issued = mock.hashes.get(easyUserKey('u1', 'attempt'));
    if (!issued) throw new Error('attempt missing');
    const rack = JSON.parse(issued.get('rack') ?? '[]') as RackTile[];
    const first = rack[0];
    if (!first) throw new Error('rack empty');
    const forged = { id: first.id, letter: first.letter === 'Z' ? 'Y' : 'Z' };

    const response = await api.request('/game/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        letters: puzzle.solution.map((row) => row.replace(/[A-Z]/g, '.')),
        rack: [forged, ...rack.slice(1)],
      }),
    });
    expect(response.status).toBe(400);
  });

  it('returns the original tile when a placed letter is wrong', async () => {
    const game = await getGame();
    const white = puzzle.cells.find((cell) => !cell.block);
    if (!white) throw new Error('puzzle too small');
    const [wrongTile] = makeTiles(['Z'], 'issued-wrong');
    if (!wrongTile) throw new Error('tile missing');
    issueRack('u1', [wrongTile]);

    const judged = await postJson<EndTurnResponse>('/game/turn', {
      letters: setChar(game.letters, white, 'Z'),
      rack: [],
    });
    expect(judged.returned).toBe(1);
    expect(judged.rack.map((tile) => tile.id)).toContain(wrongTile.id);
  });

  it('reports judged cells and words for both sides', async () => {
    const game = await getGame();
    const white = puzzle.cells.filter((cell) => !cell.block);
    const first = white[0];
    const second = white[1];
    if (!first || !second) throw new Error('puzzle too small');
    const wrongTile = makeTiles(['Z'], 'judged-wrong')[0];
    const rightTile = makeTiles([answerAt(second)], 'judged-right')[0];
    if (!wrongTile || !rightTile) throw new Error('tiles missing');
    issueRack('u1', [wrongTile, rightTile]);

    const judged = await postJson<EndTurnResponse>('/game/turn', {
      letters: setChar(
        setChar(game.letters, first, 'Z'),
        second,
        answerAt(second)
      ),
      rack: [],
    });

    expect(judged.judgement.wrong).toEqual([
      {
        pos: { row: first.row, col: first.col },
        id: wrongTile.id,
        letter: 'Z',
      },
    ]);
    expect(judged.judgement.correct).toEqual([
      { row: second.row, col: second.col },
    ]);
    const wordPoints = judged.judgement.words.reduce(
      (sum, word) => sum + word.points,
      0
    );
    expect(judged.delta).toBe(
      judged.judgement.correct.length -
        judged.judgement.wrong.length +
        wordPoints
    );
    expect(judged.opponentJudgement.wrong).toEqual([]);
    expect(judged.opponentJudgement.correct).toHaveLength(
      judged.opponent.lastMove?.placed ?? 0
    );
  });

  it('keeps tile identity through a saved pending placement', async () => {
    const game = await getGame();
    const white = puzzle.cells.find((cell) => !cell.block);
    if (!white) throw new Error('puzzle too small');
    const answer = answerAt(white);
    const [answerTile] = makeTiles([answer], 'issued-answer');
    if (!answerTile) throw new Error('tile missing');
    issueRack('u1', [answerTile]);

    const placed = setChar(game.letters, white, answer);
    await postJson<SaveLettersResponse>('/game/letters', {
      letters: placed,
      rack: [],
    });
    const reloaded = await getGame();
    expect(reloaded.letters[white.row]?.[white.col]).toBe(answer);

    const judged = await postJson<EndTurnResponse>('/game/turn', {
      letters: reloaded.letters,
      rack: reloaded.rack,
    });
    expect(judged).toMatchObject({ score: 1, returned: 0 });
  });

  it('requires the committed board before scoring pending letters', async () => {
    const game = await getGame();
    const white = puzzle.cells.filter((cell) => !cell.block);
    const last = white[white.length - 1];
    if (!last) throw new Error('puzzle too small');
    const almost = [...game.letters];
    for (const cell of white.slice(0, -1)) {
      almost[cell.row] =
        setChar(almost, cell, answerAt(cell))[cell.row] ?? '';
    }
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('letters', JSON.stringify(almost));
    const [tile] = makeTiles([answerAt(last)], 'pending');
    if (!tile) throw new Error('tile missing');
    issueRack('u1', [tile]);
    const placed = setChar(almost, last, answerAt(last));
    await postJson<SaveLettersResponse>('/game/letters', {
      letters: placed,
      rack: [],
    });

    const reloaded = await getGame();
    const key = `${last.row}:${last.col}`;
    expect(reloaded.pending).toEqual({ [key]: tile.id });
    const rejected = await postJson<SubmitResponse>('/game/submit', {
      letters: reloaded.letters,
    });
    expect(rejected).toMatchObject({ type: 'incorrect' });
    expect((await getGame()).completion).toBeNull();

    const judged = await postJson<EndTurnResponse>('/game/turn', {
      letters: reloaded.letters,
      rack: reloaded.rack,
    });
    expect(judged.letters).toEqual(puzzle.solution);
    const solved = await postJson<SubmitResponse>('/game/submit', {
      letters: judged.letters,
    });
    expect(solved).toMatchObject({ type: 'solved' });
  });

  it('rejects concurrent turns on the player board', async () => {
    const game = await getGame();
    const lockKey = LOCK_KEY;
    await mock.redis.set(lockKey, 'other');

    const conflict = await api.request('/game/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ letters: game.letters, rack: game.rack }),
    });
    expect(conflict.status).toBe(409);

    await mock.redis.del(lockKey);
    const turn = await postJson<EndTurnResponse>(
      '/game/turn',
      moveWith(game.letters)
    );
    expect(turn.type).toBe('turn');
    expect(mock.strings.has(lockKey)).toBe(false);
  });

  it('serializes concurrent initial loads onto one rack', async () => {
    const pending = Promise.all([getGame(), getGame()]);
    await vi.advanceTimersByTimeAsync(100);
    const [first, second] = await pending;
    const stored = JSON.parse(
      mock.hashes.get(easyUserKey('u1', 'attempt'))?.get('rack') ?? '[]'
    ) as RackTile[];
    const ids = (rack: RackTile[]): string[] =>
      rack.map((tile) => tile.id).sort();

    expect(ids(first.rack)).toEqual(ids(stored));
    expect(ids(second.rack)).toEqual(ids(stored));
  });

  it('starts an attempt without leaking answers', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));

    const game = await getGame();

    expect(game.type).toBe('game');
    expect(game.puzzle.id).toBe(dailyGameId(TEST_DATE, 'easy'));
    expect(game.puzzle.entries).toHaveLength(12);
    expect(JSON.stringify(game)).not.toContain(puzzle.solution.join(''));
    expect(game.letters).toHaveLength(6);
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
    let letters = game.letters;
    for (const cell of puzzle.cells.filter((cell) => !cell.block).slice(0, 5)) {
      letters = setChar(letters, cell, 'A');
    }
    issueRack('u1', makeTiles(Array<string>(5).fill('A'), 'save'));

    const saved = await postJson<SaveLettersResponse>('/game/letters', {
      letters,
      rack: [],
    });
    expect(saved.type).toBe('saved');

    const reloaded = await getGame();
    expect(reloaded.letters).toEqual(letters);
    expect(reloaded.rack).toEqual([]);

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
    const targets = puzzle.cells.filter((cell) => !cell.block).slice(0, 3);
    const answerTiles = makeTiles(targets.map((cell) => answerAt(cell)));
    issueRack('u1', [...answerTiles, ...kept]);
    let letters = game.letters;
    for (const cell of targets)
      letters = setChar(letters, cell, answerAt(cell));

    const ended = await postJson<EndTurnResponse>('/game/turn', {
      letters,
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

  it('reports when the shared pile runs out', async () => {
    const game = await getGame();
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('inventory', JSON.stringify([]));

    const empty = await getGame();
    expect(empty.pileCount).toBe(0);
    expect(empty.rack).toEqual(game.rack);
  });

  it('swaps selected rack letters from the shared inventory', async () => {
    const game = await getGame();
    const full = makeTiles(['X', 'Y', 'Z', 'Q', 'R'], 'swap');
    issueRack('u1', full);
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('inventory', JSON.stringify(['A', 'B', 'C', 'D', 'E', 'F', 'G']));
    mock.hashes.set(
      AI_KEY,
      new Map([
        ['rack', JSON.stringify(makeTiles(['V', 'V', 'V', 'V', 'V'], 'ai'))],
      ])
    );

    const ended = await postJson<EndTurnResponse>('/game/swap', {
      letters: game.letters,
      rack: full,
      swapIds: [full[0]?.id, full[1]?.id],
    });

    expect(ended.turn).toBe(2);
    expect(ended.rack.map((tile) => tile.letter)).toEqual([
      'Z',
      'Q',
      'R',
      'A',
      'B',
    ]);
    expect(ended.rack.slice(0, 3).map((tile) => tile.id)).toEqual(
      full.slice(2).map((tile) => tile.id)
    );
    expect(ended.pileCount).toBe(7);
    expect(JSON.parse(board.get('inventory') ?? '[]')).toEqual([
      'C',
      'D',
      'E',
      'F',
      'G',
      'X',
      'Y',
    ]);
  });

  it('rejects swap tiles that were not issued', async () => {
    const game = await getGame();
    const response = await api.request('/game/swap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        letters: game.letters,
        rack: game.rack,
        swapIds: ['forged'],
      }),
    });
    expect(response.status).toBe(400);
  });

  it('rejects a swap when the shared pile is empty', async () => {
    const game = await getGame();
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('inventory', JSON.stringify([]));
    const response = await api.request('/game/swap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        letters: game.letters,
        rack: game.rack,
        swapIds: [game.rack[0]?.id],
      }),
    });
    expect(response.status).toBe(400);
  });

  it('judges each turn and keeps a running score', async () => {
    const game = await getGame();
    const whites = puzzle.cells.filter((cell) => !cell.block);
    const [first, second] = whites;
    if (!first || !second) throw new Error('puzzle too small');

    // Two correct letters, autosaved before the turn ends.
    const placed = setChar(
      setChar(game.letters, first, answerAt(first)),
      second,
      answerAt(second)
    );
    const unused = makeTiles(['X', 'Y', 'Z'], 'unused');
    issueRack('u1', [
      ...makeTiles([answerAt(first), answerAt(second)], 'first'),
      ...unused,
    ]);
    await postJson<SaveLettersResponse>('/game/letters', {
      letters: placed,
      rack: unused,
    });

    const judged = await postJson<EndTurnResponse>('/game/turn', {
      letters: placed,
      rack: unused,
    });
    expect(judged).toMatchObject({ turn: 2, score: 2, delta: 2, returned: 0 });
    expect(judged.letters[first.row]?.[first.col]).toBe(answerAt(first));
    expect(judged.letters[second.row]?.[second.col]).toBe(answerAt(second));

    // One wrong letter on the next turn goes back into the rack.
    const empty = puzzle.cells.find(
      (cell) => !cell.block && judged.letters[cell.row]?.[cell.col] === '.'
    );
    if (!empty) throw new Error('no empty square left');
    const wrongLetter = 'Z';
    const wrong = setChar(judged.letters, empty, wrongLetter);
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('inventory', JSON.stringify(Array(10).fill('A')));
    issueRack('u1', makeTiles([wrongLetter], 'wrong'));
    const scored = await postJson<EndTurnResponse>('/game/turn', {
      letters: wrong,
      rack: [],
    });
    expect(scored).toMatchObject({ turn: 3, score: 1, delta: -1, returned: 1 });
    expect(scored.letters.join('')).not.toContain(wrongLetter);
    expect(scored.rack.map((tile) => tile.letter)).toContain(wrongLetter);
    expect(scored.rack).toHaveLength(5);
    expect(new Set(scored.rack.map((tile) => tile.id)).size).toBe(5);

    // A turn with no new move is rejected.
    const again = await api.request('/game/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ letters: scored.letters, rack: scored.rack }),
    });
    expect(again.status).toBe(400);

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
    // Keep the AI away from CAT so the human completes it.
    const ai = mock.hashes.get(AI_KEY) ?? new Map<string, string>();
    ai.set(
      'rack',
      JSON.stringify(
        'MONEY'.split('').map((letter, index) => ({
          id: `ai-${index}`,
          letter,
        }))
      )
    );
    mock.hashes.set(AI_KEY, ai);

    let letters = game.letters;
    const firstTwo = across.cells.slice(0, 2);
    for (const cell of firstTwo) {
      letters = setChar(letters, cell, answerAt(cell));
    }
    const spare = makeTiles(['X', 'Y', 'Z'], 'spare');
    issueRack('u1', [
      ...makeTiles(
        firstTwo.map((cell) => answerAt(cell)),
        'partial'
      ),
      ...spare,
    ]);
    const partial = await postJson<EndTurnResponse>('/game/turn', {
      letters,
      rack: spare,
    });
    expect(partial).toMatchObject({ score: 2, delta: 2 });

    const last = across.cells[2];
    if (!last) throw new Error('entry too short');
    letters = setChar(partial.letters, last, answerAt(last));
    issueRack('u1', makeTiles([answerAt(last)], 'last'));
    const complete = await postJson<EndTurnResponse>('/game/turn', {
      letters,
      rack: [],
    });
    // Three letters (+3) plus the completed CAT entry (+3).
    expect(complete).toMatchObject({ score: 6, delta: 4, returned: 0 });
    expect(complete.letters[last.row]?.[last.col]).toBe(answerAt(last));

    const again = await api.request('/game/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ letters: complete.letters, rack: complete.rack }),
    });
    expect(again.status).toBe(400);
    expect((await getGame()).score).toBe(6);
  });

  it('does not let a player replace a letter already on the grid', async () => {
    const game = await getGame();
    const white = puzzle.cells.find((cell) => !cell.block);
    if (!white) throw new Error('puzzle too small');
    const placed = setChar(game.letters, white, answerAt(white));
    issueRack('u1', makeTiles([answerAt(white)], 'lock'));

    const first = await postJson<EndTurnResponse>('/game/turn', {
      letters: placed,
      rack: [],
    });

    const wrongLetter = answerAt(white) === 'Z' ? 'Y' : 'Z';
    const overwritten = setChar(placed, white, wrongLetter);
    const ended = await postJson<EndTurnResponse>(
      '/game/turn',
      moveWith(overwritten, [], first.letters)
    );

    expect(ended.letters[white.row]?.[white.col]).toBe(answerAt(white));
    expect(ended).toMatchObject({ returned: 0 });
    expect(ended.score).toBeGreaterThan(first.score);
  });

  it("lets the AI move on the player's board after a turn", async () => {
    const game = await getGame();

    const ended = await postJson<EndTurnResponse>(
      '/game/turn',
      moveWith(game.letters)
    );

    expect(ended.opponent).toMatchObject({
      username: 'WordRush AI',
      turn: 2,
    });
    const move = ended.opponent.lastMove;
    if (!move) throw new Error('AI did not move');
    expect(move.placed).toBeGreaterThanOrEqual(1);
    expect(move.placed).toBeLessThanOrEqual(5);
    expect(ended.opponent.score).toBeGreaterThan(0);
    expect(
      ended.letters.join('').replace(/[^A-Z]/g, '').length
    ).toBeGreaterThan(0);
    expect((await getGame()).opponent).toEqual(ended.opponent);
  });

  it('draws into an empty AI rack before its turn', async () => {
    const game = await getGame();
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('inventory', JSON.stringify(['A', 'B', 'C', 'D', 'E', 'F', 'G']));
    issueRack('u1', []);
    issueAiRack([]);

    const ended = await postJson<EndTurnResponse>(
      '/game/turn',
      moveWith(game.letters)
    );

    const move = ended.opponent.lastMove;
    if (!move) throw new Error('AI did not move');
    expect(move.placed).toBeGreaterThan(0);
  });

  it('keeps AI and player scores independent on the board', async () => {
    const game = await getGame();
    const white = puzzle.cells.find((cell) => !cell.block);
    if (!white) throw new Error('puzzle too small');
    const placed = setChar(game.letters, white, answerAt(white));
    issueRack('u1', makeTiles([answerAt(white)], 'independent'));

    const ended = await postJson<EndTurnResponse>('/game/turn', {
      letters: placed,
      rack: [],
    });

    expect(ended.score).toBe(1);
    expect(ended.letters[white.row]?.[white.col]).toBe(answerAt(white));
    expect(
      ended.letters.join('').replace(/[^A-Z]/g, '').length
    ).toBeGreaterThan(1);
    expect((await getGame()).score).toBe(1);
  });

  it("restarts the player's board and AI", async () => {
    const game = await getGame();
    await postJson<EndTurnResponse>('/game/turn', moveWith(game.letters));
    expect((await getGame()).opponent.lastMove).not.toBeNull();

    const restarted = await postJson<GameResponse>('/game/restart', {});

    expect(restarted.letters).toEqual(game.letters);
    expect(restarted.opponent).toMatchObject({
      score: 0,
      turn: 1,
      lastMove: null,
    });
  });

  it('restarts only the calling player', async () => {
    const game = await getGame();
    const white = puzzle.cells.find((cell) => !cell.block);
    if (!white) throw new Error('puzzle too small');
    const placed = setChar(game.letters, white, answerAt(white));
    issueRack('u1', makeTiles([answerAt(white)], 'reset'));
    await postJson<EndTurnResponse>('/game/turn', {
      letters: placed,
      rack: [],
    });
    expect((await getGame()).score).toBe(1);

    signIn('u2', 'bob');
    await getGame();
    const bobReset = await postJson<GameResponse>('/game/restart', {});
    expect(bobReset.score).toBe(0);
    expect(bobReset.letters[white.row]?.[white.col]).toBe('.');

    signIn('u1', 'alice');
    const kept = await getGame();
    expect(kept.score).toBe(1);
    expect(kept.turn).toBe(2);
    expect(kept.letters[white.row]?.[white.col]).toBe(answerAt(white));
  });

  it('gives every player their own board and AI', async () => {
    const alice = await getGame();
    const white = puzzle.cells.find((cell) => !cell.block);
    if (!white) throw new Error('puzzle too small');
    const placed = setChar(alice.letters, white, answerAt(white));
    issueRack('u1', makeTiles([answerAt(white)], 'private'));
    const ended = await postJson<EndTurnResponse>('/game/turn', {
      letters: placed,
      rack: [],
    });
    expect(ended.opponent.turn).toBe(2);

    signIn('u2', 'bob');
    const bob = await getGame();
    expect(bob.letters[white.row]?.[white.col]).toBe('.');
    expect(bob.score).toBe(0);
    expect(bob.opponent).toMatchObject({
      score: 0,
      turn: 1,
      lastMove: null,
    });
    expect(mock.hashes.has(easyUserKey('u2', 'board'))).toBe(true);
    expect(mock.hashes.has(easyUserKey('u2', 'attempt'))).toBe(true);
  });

  it('charges one point for each wrong letter', async () => {
    const game = await getGame();
    const whites = puzzle.cells.filter((cell) => !cell.block);
    const [first, second] = whites;
    if (!first || !second) throw new Error('puzzle too small');
    const played = setChar(setChar(game.letters, first, 'Z'), second, 'Z');
    issueRack('u1', makeTiles(['Z', 'Z'], 'miss'));

    const ended = await postJson<EndTurnResponse>('/game/turn', {
      letters: played,
      rack: [],
    });

    expect(ended).toMatchObject({ score: -2, delta: -2, returned: 2 });
    expect((await getGame()).score).toBe(-2);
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

    issueRack('u1', makeTiles(['Z', 'Z', answerAt(third)], 'mixed'));
    const judged = await postJson<EndTurnResponse>('/game/turn', {
      letters: played,
      rack: [],
    });

    expect(judged).toMatchObject({ returned: 2, delta: -1, score: -1 });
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

    // A wrong letter that was already committed to the board.
    const saved = setChar(game.letters, white, 'Z');
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('letters', JSON.stringify(saved));
    const partial = game.rack.slice(0, 3);
    issueRack('u1', partial);

    const judged = await postJson<EndTurnResponse>(
      '/game/turn',
      moveWith(saved, partial)
    );

    expect(judged).toMatchObject({ returned: 1 });
    expect(judged.score).toBeGreaterThanOrEqual(0);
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
    const spare = makeTiles(['X', 'Y', 'Z'], 'step');
    issueRack('u1', [
      ...makeTiles([answerAt(first), answerAt(second)], 'step-answer'),
      ...spare,
    ]);
    const ended = await postJson<EndTurnResponse>('/game/turn', {
      letters: placed,
      rack: spare,
    });
    expect(ended.score).toBe(2);

    // A stale stored total must not win over the letters on the board.
    const attempt = mock.hashes.get(easyUserKey('u1', 'attempt'));
    if (!attempt) throw new Error('attempt missing');
    attempt.set('score', '0');

    expect((await getGame()).score).toBe(2);
  });

  it('deals the last letter to the next player', async () => {
    await getGame();
    const almost = [...puzzle.solution];
    almost[0] = 'CA.###';
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('letters', JSON.stringify(almost));
    board.set('inventory', JSON.stringify(['T']));
    issueRack('u1', []);

    const ended = await postJson<EndTurnResponse>(
      '/game/turn',
      moveWith(almost)
    );

    expect(ended.rack.map((tile) => tile.letter)).toEqual(['T']);
    expect(JSON.parse(board.get('inventory') ?? '[]')).toEqual([]);
  });

  it('shares one letter inventory between player and AI', async () => {
    const game = await getGame();
    const total = puzzle.cells.filter((cell) => !cell.block).length;
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');

    const ended = await postJson<EndTurnResponse>(
      '/game/turn',
      moveWithRack(game.letters, game.rack)
    );
    const aiHash = mock.hashes.get(AI_KEY);
    if (!aiHash) throw new Error('AI attempt missing');

    const inventory = JSON.parse(board.get('inventory') ?? '[]') as string[];
    const aiRack = JSON.parse(aiHash.get('rack') ?? '[]') as RackTile[];
    const placed = ended.letters.join('').replace(/[^A-Z]/g, '').length;

    expect(inventory.length + ended.rack.length + aiRack.length + placed).toBe(
      total
    );
  });

  it('splits a small pile evenly between both players', async () => {
    await getGame();
    const almost = [...puzzle.solution];
    almost[0] = 'C..###';
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('letters', JSON.stringify(almost));
    board.set('inventory', JSON.stringify(['A', 'Z']));
    issueRack('u1', []);

    const ended = await postJson<EndTurnResponse>(
      '/game/turn',
      moveWith(almost)
    );

    expect(ended.rack.map((tile) => tile.letter)).toEqual(['A']);
    const aiHash = mock.hashes.get(AI_KEY);
    if (!aiHash) throw new Error('AI attempt missing');
    expect(JSON.parse(aiHash.get('rack') ?? '[]')).toHaveLength(1);
    expect(JSON.parse(board.get('inventory') ?? '[]')).toEqual([]);
  });

  it('leaves an odd letter in the pile when racks are equal', async () => {
    const game = await getGame();
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('inventory', JSON.stringify(Array(9).fill('Z')));
    issueRack('u1', []);

    const ended = await postJson<EndTurnResponse>(
      '/game/turn',
      moveWith(game.letters)
    );

    expect(ended.rack).toHaveLength(4);
    const aiHash = mock.hashes.get(AI_KEY);
    if (!aiHash) throw new Error('AI attempt missing');
    expect(JSON.parse(aiHash.get('rack') ?? '[]')).toHaveLength(4);
    expect(JSON.parse(board.get('inventory') ?? '[]')).toHaveLength(1);
  });

  it('gives the odd letter to the player with fewer letters', async () => {
    const game = await getGame();
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('inventory', JSON.stringify(Array(7).fill('Z')));
    issueAiRack(makeTiles(['V', 'V', 'V', 'V', 'V'], 'ai'));
    issueRack('u1', []);

    const ended = await postJson<EndTurnResponse>(
      '/game/turn',
      moveWith(game.letters)
    );

    expect(ended.rack).toHaveLength(4);
    const aiHash = mock.hashes.get(AI_KEY);
    if (!aiHash) throw new Error('AI attempt missing');
    expect(JSON.parse(aiHash.get('rack') ?? '[]')).toHaveLength(5);
    expect(JSON.parse(board.get('inventory') ?? '[]')).toHaveLength(3);
  });

  it('splits six and four letters into equal shares', async () => {
    for (const size of [6, 4]) {
      const game = await getGame();
      const board = mock.hashes.get(BOARD_KEY);
      if (!board) throw new Error('board missing');
      board.set('inventory', JSON.stringify(Array(size).fill('Z')));
      issueRack('u1', []);
      issueAiRack([]);

      const ended = await postJson<EndTurnResponse>(
        '/game/turn',
        moveWith(game.letters)
      );

      expect(ended.rack).toHaveLength(size / 2);
      const aiHash = mock.hashes.get(AI_KEY);
      if (!aiHash) throw new Error('AI attempt missing');
      expect(JSON.parse(aiHash.get('rack') ?? '[]')).toHaveLength(size / 2);
      expect(JSON.parse(board.get('inventory') ?? '[]')).toEqual([]);
    }
  });

  it('deals five each when the pile has ten letters', async () => {
    const game = await getGame();
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('inventory', JSON.stringify(Array(10).fill('Z')));
    issueRack('u1', []);

    const ended = await postJson<EndTurnResponse>(
      '/game/turn',
      moveWith(game.letters)
    );

    expect(ended.rack).toHaveLength(5);
    const aiHash = mock.hashes.get(AI_KEY);
    if (!aiHash) throw new Error('AI attempt missing');
    expect(JSON.parse(aiHash.get('rack') ?? '[]')).toHaveLength(5);
    expect(JSON.parse(board.get('inventory') ?? '[]')).toEqual([]);
  });

  it('restarts an attempt without clearing leaderboard scores', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));

    const started = await getGame();
    vi.advanceTimersByTime(5000);
    completeBoard('u1');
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
    expect(restarted.startedAt).toBe(started.startedAt + 6000);
    expect(restarted.leaderboard.map((row) => row.username)).toContain('alice');
  });

  it('restarts the clock for an unfinished attempt', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));

    const started = await getGame();
    vi.advanceTimersByTime(5000);
    const restarted = await postJson<GameResponse>('/game/restart', {});

    expect(restarted.startedAt).toBe(started.startedAt + 5000);
    expect((await getGame()).startedAt).toBe(restarted.startedAt);

    vi.advanceTimersByTime(2000);
    completeBoard('u1');
    setAiScore(0);
    const solved = await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });

    expect(solved).toMatchObject({
      type: 'solved',
      elapsedMs: 2000,
    });
  });

  it('keeps the official time after a restart and re-solve', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));
    const game = await getGame();
    vi.advanceTimersByTime(5000);
    const cell = puzzle.cells.find((item) => !item.block);
    if (!cell) throw new Error('puzzle too small');
    const [tile] = makeTiles([answerAt(cell)], 'official');
    if (!tile) throw new Error('tile missing');
    issueRack('u1', [tile]);
    await postJson<EndTurnResponse>('/game/turn', {
      letters: setChar(game.letters, cell, tile.letter),
      rack: [],
    });
    setAiScore(0);
    completeBoard('u1');
    const first = await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });
    expect(first).toMatchObject({
      type: 'solved',
      elapsedMs: 5000,
      score: 1,
      outcome: 'win',
    });

    const restarted = await postJson<GameResponse>('/game/restart', {});
    vi.advanceTimersByTime(2000);
    const [secondTile] = makeTiles([answerAt(cell)], 'official-two');
    if (!secondTile) throw new Error('tile missing');
    issueRack('u1', [secondTile]);
    await postJson<EndTurnResponse>('/game/turn', {
      letters: setChar(restarted.letters, cell, secondTile.letter),
      rack: [],
    });
    setAiScore(0);
    completeBoard('u1');
    const second = await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });

    expect(second).toMatchObject({
      type: 'solved',
      elapsedMs: 5000,
      score: 1,
      outcome: 'win',
    });
    expect((await getGame()).completion).toMatchObject({ elapsedMs: 5000 });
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

  it('gives the AI its final turn when the board is completed', async () => {
    await getGame();
    const almost = [...puzzle.solution];
    almost[0] = 'CA.###';
    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    board.set('letters', JSON.stringify(almost));
    issueRack('u1', makeTiles(['T'], 'final'));

    const ended = await postJson<EndTurnResponse>('/game/turn', {
      letters: puzzle.solution,
      rack: [],
    });
    expect(ended.type).toBe('turn');
    expect(ended.letters).toEqual(puzzle.solution);
    expect(ended.opponent.turn).toBe(2);

    const ai = mock.hashes.get(AI_KEY);
    if (!ai) throw new Error('AI attempt missing');
    expect(Number(ai.get('turn'))).toBe(2);
  });

  it('does not publish the solution on submit', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));

    await getGame();
    await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });

    const board = mock.hashes.get(BOARD_KEY);
    if (!board) throw new Error('board missing');
    const white = puzzle.cells.find((cell) => !cell.block);
    if (!white) throw new Error('puzzle too small');
    const committed = JSON.parse(board.get('letters') ?? '[]') as string[];
    expect(committed[white.row]?.[white.col]).toBe('.');

    signIn('u2', 'bob');
    const late = await getGame();
    expect(late.letters[white.row]?.[white.col]).toBe('.');
    expect(late.completion).toBeNull();
  });

  it('keeps other players scores when someone solves', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));

    const game = await getGame();
    const white = puzzle.cells.find((cell) => !cell.block);
    if (!white) throw new Error('puzzle too small');
    const placed = setChar(game.letters, white, answerAt(white));
    issueRack('u1', makeTiles([answerAt(white)], 'solver'));
    await postJson<EndTurnResponse>('/game/turn', {
      letters: placed,
      rack: [],
    });
    expect((await getGame()).score).toBe(1);

    signIn('u2', 'bob');
    await getGame();
    completeBoard('u2');
    await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });

    signIn('u1', 'alice');
    expect((await getGame()).score).toBe(1);
  });

  it('times solves and ranks the leaderboard', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));

    const aliceGame = await getGame();
    vi.advanceTimersByTime(5000);
    const aliceCell = puzzle.cells.find((cell) => !cell.block);
    if (!aliceCell) throw new Error('puzzle too small');
    const aliceTile = makeTiles([answerAt(aliceCell)], 'alice')[0];
    if (!aliceTile) throw new Error('tile missing');
    issueRack('u1', [aliceTile]);
    await postJson<EndTurnResponse>('/game/turn', {
      letters: setChar(aliceGame.letters, aliceCell, aliceTile.letter),
      rack: [],
    });
    setAiScore(0);
    completeBoard('u1');

    const alice = await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });    expect(alice).toMatchObject({
      type: 'solved',
      elapsedMs: 5000,
      rank: 1,
    });

    // Faster second solver overtakes her.
    signIn('u2', 'bob');
    const bobGame = await getGame();
    vi.advanceTimersByTime(3000);
    const bobCell = puzzle.cells.find(
      (cell) =>
        !cell.block &&
        bobGame.letters[cell.row]?.[cell.col] === '.'
    );
    if (!bobCell) throw new Error('no empty square for bob');
    const bobTile = makeTiles([answerAt(bobCell)], 'bob')[0];
    if (!bobTile) throw new Error('tile missing');
    issueRack('u2', [bobTile]);
    await postJson<EndTurnResponse>('/game/turn', {
      letters: setChar(bobGame.letters, bobCell, bobTile.letter),
      rack: [],
    });
    setAiScore(0, 'u2');
    completeBoard('u2');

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
    expect(aliceView.completion).toMatchObject({ elapsedMs: 5000, rank: 2 });
    signIn('u2', 'bob');
    const bobView = await getGame();
    expect(bobView.completion).toMatchObject({ elapsedMs: 3000, rank: 1 });
  });

  it('serves the global daily leaderboard and rejects locked filters', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));

    const game = await getGame();
    vi.advanceTimersByTime(4000);
    const moved = moveWith(game.letters);
    await postJson<EndTurnResponse>('/game/turn', moved);
    setAiScore(0);
    completeBoard('u1');
    await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });

    const response = await api.request(
      '/leaderboard?category=ai&period=daily&difficulty=easy'
    );
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    if (!isGlobalLeaderboardResponse(body)) {
      throw new Error('Invalid leaderboard response');
    }
    const leaderboard: GlobalLeaderboardResponse = body;
    expect(leaderboard).toMatchObject({
      category: 'ai',
      period: 'daily',
      difficulty: 'easy',
      enabled: true,
    });
    expect(leaderboard.rows).toHaveLength(1);
    expect(leaderboard.rows[0]).toMatchObject({
      rank: 1,
      username: 'alice',
      isCurrentUser: true,
    });
    expect(leaderboard.rows[0]?.stats.bestTimeMs).toBe(4000);
    expect(leaderboard.viewerResult).toMatchObject({
      outcome: 'win',
      elapsedMs: 4000,
      rank: 1,
    });

    expect((await api.request('/leaderboard?category=human')).status).toBe(400);
    expect((await api.request('/leaderboard?period=weekly')).status).toBe(400);
    expect(
      [...mock.strings.keys()].some((key) =>
        key.startsWith('lb:h2h:match:')
      )
    ).toBe(false);
  });

  it('qualifies a race win even below a higher stored benchmark', async () => {
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));
    await seedDailyGame(TEST_DATE, 'easy', puzzle, 1_000);

    const game = await getGame();
    vi.advanceTimersByTime(4000);
    const cell = puzzle.cells.find((item) => !item.block);
    if (!cell) throw new Error('puzzle too small');
    const [tile] = makeTiles([answerAt(cell)], 'race');
    if (!tile) throw new Error('tile missing');
    issueRack('u1', [tile]);
    await postJson<EndTurnResponse>('/game/turn', {
      letters: setChar(game.letters, cell, tile.letter),
      rack: [],
    });
    setAiScore(0);
    completeBoard('u1');

    const submitted = await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });
    expect(submitted).toMatchObject({
      type: 'solved',
      outcome: 'win',
      score: 1,
      opponentScore: 0,
      rank: 1,
    });

    const response = await api.request(
      '/leaderboard?category=ai&period=daily&difficulty=easy'
    );
    const body: unknown = await response.json();
    if (!isGlobalLeaderboardResponse(body)) {
      throw new Error('Invalid leaderboard response');
    }
    expect(body.rows).toHaveLength(1);
    expect(body.viewerResult).toMatchObject({
      outcome: 'win',
      score: 1,
      opponentScore: 0,
      rank: 1,
    });
  });

  it('records a race loss when the live AI finishes ahead', async () => {
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));

    const game = await getGame();
    vi.advanceTimersByTime(4000);
    const cell = puzzle.cells.find((item) => !item.block);
    if (!cell) throw new Error('puzzle too small');
    const [tile] = makeTiles([answerAt(cell)], 'race-loss');
    if (!tile) throw new Error('tile missing');
    issueRack('u1', [tile]);
    await postJson<EndTurnResponse>('/game/turn', {
      letters: setChar(game.letters, cell, tile.letter),
      rack: [],
    });
    setAiScore(3);
    completeBoard('u1');

    const submitted = await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });
    expect(submitted).toMatchObject({
      type: 'solved',
      outcome: 'loss',
      score: 1,
      opponentScore: 3,
      rank: null,
    });

    const response = await api.request(
      '/leaderboard?category=ai&period=daily&difficulty=easy'
    );
    const body: unknown = await response.json();
    if (!isGlobalLeaderboardResponse(body)) {
      throw new Error('Invalid leaderboard response');
    }
    expect(body.rows).toEqual([]);
    expect(body.viewerResult).toMatchObject({
      outcome: 'loss',
      score: 1,
      opponentScore: 3,
      rank: null,
    });
  });

  it('serves the current tournament and validates the week', async () => {
    const response = await api.request('/tournament?difficulty=easy');
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    if (!isTournamentResponse(body)) {
      throw new Error('Invalid tournament response');
    }
    const tournament: TournamentResponse = body;
    expect(tournament.tournament.weekStart).toBe('2026-11-09');
    expect(tournament.tournament.difficulty).toBe('easy');
    expect(tournament.tournament.phase).toBe('active');
    expect(tournament.rows).toEqual([]);
    expect(tournament.viewer).toBeNull();
    expect(tournament.history).toEqual([]);

    expect((await api.request('/tournament?difficulty=nope')).status).toBe(
      400
    );
    expect((await api.request('/tournament?week=2026-11-10')).status).toBe(
      400
    );
    expect((await api.request('/tournament?week=2026-11-02')).status).toBe(
      404
    );
  });

  it('carries a solo turn across UTC midnight', async () => {
    const game = await getGame();
    const white = puzzle.cells.find((cell) => !cell.block);
    if (!white) throw new Error('puzzle too small');
    const [tile] = makeTiles([answerAt(white)], 'carry');
    if (!tile) throw new Error('tile missing');
    issueRack('u1', [tile]);
    const tomorrow = addUtcDate(TEST_DATE, 1);
    await seedDailyGame(tomorrow, 'easy', datedPuzzle(tomorrow, 'easy'));
    vi.setSystemTime(new Date(`${tomorrow}T00:01:00Z`));

    const ended = await postJson<EndTurnResponse>('/game/turn', {
      letters: setChar(game.letters, white, tile.letter),
      rack: [],
      date: TEST_DATE,
    });

    expect(ended.type).toBe('turn');
    expect(ended.score).toBe(1);
  });

  it('records a solve on its puzzle date after midnight', async () => {
    vi.setSystemTime(new Date('2026-11-14T23:59:00Z'));
    await getGame();
    completeBoard('u1');
    vi.advanceTimersByTime(5000);
    const tomorrow = addUtcDate(TEST_DATE, 1);
    await seedDailyGame(tomorrow, 'easy', datedPuzzle(tomorrow, 'easy'));
    vi.setSystemTime(new Date(`${tomorrow}T00:01:00Z`));

    const solved = await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
      date: TEST_DATE,
    });

    expect(solved).toMatchObject({ type: 'solved' });
    expect(
      mock.hashes.get(easyUserKey('u1', 'attempt'))?.get('elapsedMs')
    ).toBeDefined();
    expect(
      mock.hashes.has(userStateKey(tomorrow, 'easy', 'u1', 'attempt'))
    ).toBe(false);
  });

  it('ignores a solo date without an attempt', async () => {
    const game = await getGame();
    const old = addUtcDate(TEST_DATE, -3);
    await seedDailyGame(old, 'easy', datedPuzzle(old, 'easy'));

    const ended = await postJson<EndTurnResponse>('/game/turn', {
      ...moveWith(game.letters),
      date: old,
    });

    expect(ended.type).toBe('turn');
    expect(ended.score).toBe(1);
  });

  it('resets a stale solo attempt after a puzzle replacement', async () => {
    await getGame();
    const replaced = buildCrossword({
      id: dailyGameId(TEST_DATE, 'easy'),
      title: 'Replaced puzzle',
      author: 'Tests',
      difficulty: 'easy',
      rows: ['DOG###', 'BEEF##', 'PIE###', '##GOLD', '##IRIS', '##OPEN'],
      clues: {
        across: { 1: 'A', 4: 'B', 5: 'C', 6: 'D', 10: 'E', 11: 'F' },
        down: { 1: 'G', 2: 'H', 3: 'I', 7: 'J', 8: 'K', 9: 'L' },
      },
    });
    await seedDailyGame(TEST_DATE, 'easy', replaced);

    const reloaded = await getGame();

    expect(reloaded.letters).toEqual(emptyGrid(replaced));
    expect(reloaded.rack).toHaveLength(5);
    expect(reloaded.score).toBe(0);
    expect(reloaded.turn).toBe(1);
  });
});

const matchStatus = async (): Promise<MatchmakingResponse> => {
  const response = await api.request('/match');
  expect(response.status).toBe(200);
  return await response.json();
};

const joinMatch = async (): Promise<MatchmakingResponse> =>
  await postJson<MatchmakingResponse>('/match/join', { difficulty: 'easy' });

const pairedGames = async (): Promise<{
  first: GameResponse;
  second: GameResponse;
  matchId: string;
}> => {
  signIn('u1', 'alice');
  const waiting = await joinMatch();
  expect(waiting.type).toBe('waiting');
  expect(
    await mock.redis.hGet(`matches:queue:t3_test:${TEST_DATE}:easy`, 'u1')
  ).not.toBeUndefined();
  expect(
    await mock.redis.zRange(
      `matches:queue-order:t3_test:${TEST_DATE}:easy`,
      0,
      49
    )
  ).toHaveLength(1);
  signIn('u2', 'bob');
  const joined = await joinMatch();
  expect(joined.type).toBe('game');
  if (joined.type !== 'game') throw new Error('players did not pair');
  signIn('u1', 'alice');
  const first = await matchStatus();
  expect(first.type).toBe('game');
  if (first.type !== 'game') throw new Error('first player did not pair');
  const matchId = joined.game.match?.id;
  if (!matchId) throw new Error('match id missing');
  return { first: first.game, second: joined.game, matchId };
};

const placeOne = (
  game: GameResponse
): {
  letters: string[];
  rack: RackTile[];
} => {
  const tile = game.rack[0];
  if (!tile) throw new Error('rack empty');
  const cell = puzzle.cells.find(
    (item) =>
      !item.block &&
      game.letters[item.row]?.[item.col] === '.' &&
      answerAt(item) === tile.letter
  );
  if (!cell) throw new Error('no matching cell');
  return {
    letters: setChar(game.letters, cell, tile.letter),
    rack: game.rack.filter((item) => item.id !== tile.id),
  };
};

describe('human matchmaking', () => {
  it('keeps a repeated join on the same ticket', async () => {
    const first = await joinMatch();
    const second = await joinMatch();

    expect(first.type).toBe('waiting');
    expect(second).toEqual(first);
  });

  it('reads match status without taking the pairing lock', async () => {
    await mock.redis.set('matches:lock:t3_test', 'other-worker');

    expect(await matchStatus()).toEqual({ type: 'idle' });

    await mock.redis.del('matches:lock:t3_test');
  });

  it('keeps guests out of human matches', async () => {
    mock.context.userId = undefined;
    mock.context.username = undefined;
    mock.context.loid = 'guest-loid';

    expect(await matchStatus()).toEqual({ type: 'idle' });
    const joined = await api.request('/match/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ difficulty: 'easy' }),
    });
    expect(joined.status).toBe(401);
  });

  it('pairs users once and alternates turns without an AI', async () => {
    const { first, second, matchId } = await pairedGames();
    expect(first.match).toMatchObject({ status: 'active', yourTurn: true });
    expect(second.match).toMatchObject({ status: 'active', yourTurn: false });
    expect(first.opponent.username).toBe('bob');
    expect(second.opponent.username).toBe('alice');
    expect(first.leaderboard).toEqual([]);
    expect(second.leaderboard).toEqual([]);

    signIn('u2', 'bob');
    const early = await api.request('/game/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        letters: second.letters,
        rack: second.rack,
        difficulty: 'easy',
        matchId,
      }),
    });
    expect(early.status).toBe(409);

    signIn('u1', 'alice');
    const move = placeOne(first);
    const ended = await postJson<EndTurnResponse>('/game/turn', {
      ...move,
      difficulty: 'easy',
      matchId,
    });
    expect(ended.match).toMatchObject({
      status: 'active',
      revision: 2,
      yourTurn: false,
    });
    expect(ended.opponentJudgement).toEqual({
      correct: [],
      wrong: [],
      words: [],
    });
    expect(mock.hashes.has(`games:match:${matchId}:attempt:wordrush-ai`)).toBe(
      false
    );

    signIn('u2', 'bob');
    const refreshed = await matchStatus();
    expect(refreshed.type).toBe('game');
    if (refreshed.type !== 'game') return;
    expect(refreshed.game.letters).toEqual(ended.letters);
    expect(refreshed.game.match).toMatchObject({
      revision: 2,
      yourTurn: true,
    });
    expect(refreshed.game.opponent.score).toBe(ended.score);
    expect(await joinMatch()).toEqual(refreshed);

    signIn('u1', 'alice');
    expect((await matchStatus()).type).toBe('game');
    expect(mock.hashes.has(BOARD_KEY)).toBe(false);
  });

  it('creates only one match for concurrent join requests', async () => {
    signIn('u1', 'alice');
    expect((await joinMatch()).type).toBe('waiting');
    signIn('u2', 'bob');
    const request = () =>
      api.request('/match/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ difficulty: 'easy' }),
      });
    const responses = await Promise.all([request(), request()]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);

    const retried = await joinMatch();
    expect(retried.type).toBe('game');
    if (retried.type !== 'game') return;
    signIn('u1', 'alice');
    const first = await matchStatus();
    expect(first.type).toBe('game');
    if (first.type !== 'game') return;
    expect(first.game.match?.id).toBe(retried.game.match?.id);
  });

  it('expires waiting queue pointers', async () => {
    const waiting = await joinMatch();
    expect(waiting.type).toBe('waiting');
    const keys = [
      'matches:active:t3_test:u1',
      `matches:queue:t3_test:${TEST_DATE}:easy`,
      `matches:queue-order:t3_test:${TEST_DATE}:easy`,
    ];
    for (const key of keys) {
      expect(mock.expires.get(key), key).toBeGreaterThan(Date.now());
    }
  });

  it('expires match data and both player pointers', async () => {
    const { matchId } = await pairedGames();
    const keys = [
      `matches:game:${matchId}`,
      `games:match:${matchId}:board`,
      `games:match:${matchId}:attempt:u1`,
      `games:match:${matchId}:attempt:u2`,
      'matches:active:t3_test:u1',
      'matches:active:t3_test:u2',
    ];
    for (const key of keys) {
      expect(mock.expires.get(key), key).toBeGreaterThan(Date.now());
    }
  });

  it('clears a match pointer once its date leaves retention', async () => {
    const { matchId } = await pairedGames();
    const key = `matches:game:${matchId}`;
    const raw = mock.strings.get(key);
    if (!raw) throw new Error('match missing');
    const match = JSON.parse(raw) as { date: string };
    match.date = addUtcDate(TEST_DATE, -20);
    mock.strings.set(key, JSON.stringify(match));

    signIn('u1', 'alice');
    expect(await matchStatus()).toEqual({ type: 'idle' });
    expect(mock.strings.has('matches:active:t3_test:u1')).toBe(false);

    signIn('u2', 'bob');
    expect(await matchStatus()).toEqual({ type: 'idle' });
    expect(mock.strings.has('matches:active:t3_test:u2')).toBe(false);
  });

  it('voids a match when its puzzle is replaced', async () => {
    await pairedGames();
    const key = dailyGameKey(TEST_DATE, 'easy');
    const raw = mock.strings.get(key);
    if (!raw) throw new Error('game missing');
    const game = JSON.parse(raw) as { seed: string };
    game.seed = 'replacement-seed';
    mock.strings.set(key, JSON.stringify(game));

    signIn('u1', 'alice');
    expect(await matchStatus()).toEqual({ type: 'idle' });
    expect(mock.strings.has('matches:active:t3_test:u1')).toBe(false);
  });

  it('keeps waiting queues separate by post and difficulty', async () => {
    expect((await joinMatch()).type).toBe('waiting');
    signIn('u2', 'bob');
    const medium = await postJson<MatchmakingResponse>('/match/join', {
      difficulty: 'medium',
    });
    expect(medium.type).toBe('waiting');

    mock.context.postId = 't3_other';
    const otherPost = await joinMatch();
    expect(otherPost.type).toBe('waiting');

    signIn('u1', 'alice');
    mock.context.postId = 't3_test';
    const first = await matchStatus();
    expect(first.type).toBe('waiting');
  });

  it('aborts the whole human turn when its transaction conflicts', async () => {
    const { first, matchId } = await pairedGames();
    const move = placeOne(first);
    mock.conflictNextExec(3);

    const response = await api.request('/game/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...move,
        difficulty: 'easy',
        matchId,
      }),
    });
    expect(response.status).toBe(409);

    const unchanged = await matchStatus();
    expect(unchanged.type).toBe('game');
    if (unchanged.type !== 'game') return;
    expect(unchanged.game.match).toMatchObject({ revision: 1, yourTurn: true });
    expect(unchanged.game.letters).toEqual(first.letters);
    expect(unchanged.game.rack).toEqual(first.rack);
    expect(unchanged.game.score).toBe(first.score);
  });

  it('keeps a match on its original date after midnight', async () => {
    const { first, matchId } = await pairedGames();
    const move = placeOne(first);
    const tomorrow = addUtcDate(TEST_DATE, 1);
    await seedDailyGame(tomorrow, 'easy', datedPuzzle(tomorrow, 'easy'));
    vi.setSystemTime(new Date(`${tomorrow}T00:01:00Z`));

    const ended = await postJson<EndTurnResponse>('/game/turn', {
      ...move,
      difficulty: 'easy',
      matchId,
    });
    expect(ended.match).toMatchObject({ revision: 2, yourTurn: false });
    expect(mock.hashes.has(BOARD_KEY)).toBe(false);
  });

  it('rejects a non-member from reading or changing a match', async () => {
    const { second, matchId } = await pairedGames();
    signIn('u3', 'carol');
    expect(await matchStatus()).toEqual({ type: 'idle' });

    const response = await api.request('/game/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        letters: second.letters,
        rack: second.rack,
        difficulty: 'easy',
        matchId,
      }),
    });
    expect(response.status).toBe(403);
  });

  it('cancels waiting tickets and expires stale ones', async () => {
    const waiting = await joinMatch();
    await postJson<MatchmakingResponse>('/match/cancel', {});
    expect(await matchStatus()).toEqual({ type: 'idle' });

    expect((await joinMatch()).type).toBe('waiting');
    vi.advanceTimersByTime(11 * 60 * 1000);
    expect(await matchStatus()).toEqual({ type: 'idle' });
    expect(waiting.type).toBe('waiting');
  });

  it('tells the remaining player when their opponent leaves', async () => {
    const { matchId } = await pairedGames();
    signIn('u1', 'alice');
    await postJson<MatchmakingResponse>('/match/cancel', {});
    expect(await matchStatus()).toEqual({ type: 'idle' });

    signIn('u2', 'bob');
    const remaining = await matchStatus();
    expect(remaining.type).toBe('game');
    if (remaining.type !== 'game') return;
    expect(remaining.game.match).toMatchObject({
      id: matchId,
      status: 'abandoned',
      yourTurn: false,
    });
  });

  it('completes a human match without writing to the leaderboard', async () => {
    const { first, matchId } = await pairedGames();
    const almost = [...puzzle.solution];
    almost[0] = 'CA.###';
    const boardKeyForMatch = `games:match:${matchId}:board`;
    const board = mock.hashes.get(boardKeyForMatch);
    if (!board) throw new Error('match board missing');
    board.set('letters', JSON.stringify(almost));
    board.set('inventory', '[]');
    const attempt = mock.hashes.get(`games:match:${matchId}:attempt:u1`);
    if (!attempt) throw new Error('first attempt missing');
    attempt.set('letters', JSON.stringify(almost));
    attempt.set('rack', JSON.stringify(makeTiles(['T'], 'match-final')));
    attempt.set('pending', '{}');

    const ended = await postJson<EndTurnResponse>('/game/turn', {
      letters: puzzle.solution,
      rack: [],
      difficulty: 'easy',
      matchId,
    });
    expect(ended.letters).toEqual(puzzle.solution);
    expect(ended.match).toMatchObject({ status: 'completed', yourTurn: false });
    expect(ended.completion).toMatchObject({ rank: null });

    signIn('u2', 'bob');
    const finished = await matchStatus();
    expect(finished.type).toBe('game');
    if (finished.type !== 'game') return;
    expect(finished.game.completion).not.toBeNull();
    expect(finished.game.match).toMatchObject({ status: 'completed' });
    expect(finished.game.leaderboard).toEqual([]);

    const submitted = await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
      difficulty: 'easy',
      matchId,
    });
    expect(submitted).toMatchObject({ type: 'solved', rank: null });
    expect(mock.zsets.has(easyStateKey('scores'))).toBe(false);
    expect(first.score).toBe(0);
    for (const userId of ['u1', 'u2']) {
      expect(
        mock.hashes.get(`streak:player:${userId}`)?.get('currentStreak')
      ).toBe('1');
      expect(
        mock.hashes.get(`streak:player:${userId}`)?.get('bestStreak')
      ).toBe('1');
    }

    const tournamentId = 'wt-2026-11-09-easy';
    expect(mock.strings.has(`lb:h2h:match:${matchId}`)).toBe(true);
    const tournamentRows = mock.hashes.get(
      `tour:game:${tournamentId}:2026-11-14`
    );
    expect(tournamentRows?.has('u1')).toBe(true);
    expect(tournamentRows?.has('u2')).toBe(true);
    expect(mock.hashes.get(`tour:entries:${tournamentId}`)?.size).toBe(2);
    expect(
      [...(mock.zsets.get('lb:h2h:completed')?.keys() ?? [])]
    ).toContain(matchId);

    const tournamentResponse = await api.request(
      '/tournament?difficulty=easy'
    );
    expect(tournamentResponse.status).toBe(200);
    const tournamentBody: unknown = await tournamentResponse.json();
    if (!isTournamentResponse(tournamentBody)) {
      throw new Error('Invalid tournament response');
    }
    expect(tournamentBody.rows.map((row) => row.username)).toEqual([
      'alice',
      'bob',
    ]);
    expect(tournamentBody.viewer).toMatchObject({
      rank: 2,
      username: 'bob',
      totalPoints: 80,
      gamesCompleted: 1,
    });
  });
});

describe('daily streaks', () => {
  it('returns an empty streak for a new player', async () => {
    const response = await api.request('/streak', {
      headers: { 'x-timezone': 'Asia/Tokyo' },
    });

    expect(response.status).toBe(200);
    const streak: StreakView = await response.json();
    expect(streak).toMatchObject({
      currentStreak: 0,
      bestStreak: 0,
      lastPlayedDate: null,
      today: '2026-11-14',
      playedToday: false,
      timeZone: 'Asia/Tokyo',
    });
    expect(streak.days).toHaveLength(7);
  });

  it('records a solved game once in the player timezone', async () => {
    await getGame();
    completeBoard('u1');
    const first = await postJson<SubmitResponse>(
      '/game/submit',
      { letters: puzzle.solution },
      { 'x-timezone': 'Pacific/Kiritimati' }
    );
    expect(first).toMatchObject({ type: 'solved' });

    const response = await api.request('/streak');
    expect(response.status).toBe(200);
    const streak: StreakView = await response.json();
    expect(streak).toMatchObject({
      currentStreak: 1,
      bestStreak: 1,
      lastPlayedDate: '2026-11-15',
      today: '2026-11-15',
      playedToday: true,
      timeZone: 'Pacific/Kiritimati',
    });
    expect(streak.days.at(-1)?.played).toBe(true);

    await postJson<SubmitResponse>(
      '/game/submit',
      { letters: puzzle.solution },
      { 'x-timezone': 'Pacific/Kiritimati' }
    );
    const again = await api.request('/streak');
    const after: StreakView = await again.json();
    expect(after.currentStreak).toBe(1);
    expect(after.bestStreak).toBe(1);
  });

  it('counts a completed loss toward the streak', async () => {
    const game = await getGame();
    const cell = puzzle.cells.find((item) => !item.block);
    if (!cell) throw new Error('puzzle too small');
    const [tile] = makeTiles([answerAt(cell)], 'loss');
    if (!tile) throw new Error('tile missing');
    issueRack('u1', [tile]);
    await postJson<EndTurnResponse>('/game/turn', {
      letters: setChar(game.letters, cell, tile.letter),
      rack: [],
    });
    setAiScore(9999);
    completeBoard('u1');

    const solved = await postJson<SubmitResponse>('/game/submit', {
      letters: puzzle.solution,
    });
    expect(solved).toMatchObject({ type: 'solved', outcome: 'loss' });

    const response = await api.request('/streak');
    const streak: StreakView = await response.json();
    expect(streak.currentStreak).toBe(1);
    expect(streak.bestStreak).toBe(1);
  });
});
