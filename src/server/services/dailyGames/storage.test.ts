import { describe, expect, it, vi } from 'vitest';
import type {
  SetOptions,
  TxClientLike,
  ZRangeOptions,
} from '@devvit/web/server';
import { buildCrossword } from '../../../shared/crossword';
import {
  DAILY_GAME_VERSION,
  dailyGameId,
  dailyGameKey,
  dailyGameMember,
  generationHorizon,
  generationKey,
  generationLockKey,
  parseDailyGame,
  retentionStart,
  utcDayStart,
  type DailyGame,
  type DailyGameTarget,
} from '../../../shared/dailyGame';
import {
  aiDayKey,
  aiFirstOpenKey,
  aiPlayersKey,
  aiResultKey,
} from '../../../shared/leaderboard';
import { GRID_SIZES } from '../../../shared/difficulty';
import {
  GENERATION_LOCK_SECONDS,
  RECOVERY_KEY,
  REGISTRY_KEY,
  UPCOMING_KEY,
  acquireGenerationLock,
  clearAllDailyGames,
  flagRecovery,
  gameSeed,
  isRetainedDate,
  markGenerating,
  publishDailyGame,
  publishedDailyGameTargets,
  recentlyUsedAnswers,
  releaseGenerationLock,
  type DailyGameRedis,
} from './storage';

const NOW = Date.parse('2026-11-28T23:59:59.000Z');
const TARGET: DailyGameTarget = { date: '2026-11-28', difficulty: 'easy' };

type StoredValue = { value: string; expiresAt?: number };
type ScoreMember = { member: string; score: number };
type Command = () => unknown;
type ExecConflictMode = 'null' | 'empty' | 'throw';

/** Small synchronous Redis core with versioned WATCH and queued EXEC. */
const createMemoryRedis = (
  initialNow: number,
  options: { execConflict?: ExecConflictMode } = {}
) => {
  const values = new Map<string, StoredValue>();
  const hashes = new Map<string, Map<string, string>>();
  const zsets = new Map<string, Map<string, number>>();
  const versions = new Map<string, number>();
  const execConflict = options.execConflict ?? 'null';
  let currentTime = initialNow;
  let beforeExec: (() => void | Promise<void>) | undefined;

  const bump = (key: string): void => {
    versions.set(key, (versions.get(key) ?? 0) + 1);
  };

  const purge = (key: string): void => {
    const stored = values.get(key);
    if (stored?.expiresAt !== undefined && stored.expiresAt <= currentTime) {
      values.delete(key);
      bump(key);
    }
  };

  const read = (key: string): string | undefined => {
    purge(key);
    return values.get(key)?.value;
  };

  const write = (
    key: string,
    value: string,
    options?: SetOptions
  ): 'OK' | null => {
    purge(key);
    if (options?.nx === true && values.has(key)) return null;
    values.set(key, {
      value,
      ...(options?.expiration === undefined
        ? {}
        : { expiresAt: options.expiration.getTime() }),
    });
    bump(key);
    return 'OK';
  };

  const remove = (key: string): void => {
    purge(key);
    const existed =
      values.delete(key) || hashes.delete(key) || zsets.delete(key);
    if (existed) bump(key);
  };

  const hSet = (key: string, field: string, value: string): void => {
    const hash = hashes.get(key) ?? new Map<string, string>();
    if (hash.get(field) !== value) {
      hash.set(field, value);
      hashes.set(key, hash);
      bump(key);
    }
  };

  const zAdd = (key: string, ...members: ScoreMember[]): number => {
    const set = zsets.get(key) ?? new Map<string, number>();
    let added = 0;
    let changed = false;
    for (const { member, score } of members) {
      if (!set.has(member)) added += 1;
      if (set.get(member) !== score) {
        set.set(member, score);
        changed = true;
      }
    }
    if (changed) {
      zsets.set(key, set);
      bump(key);
    }
    return added;
  };

  const zRem = (key: string, members: string[]): number => {
    const set = zsets.get(key);
    if (set === undefined) return 0;
    let removed = 0;
    for (const member of members) {
      if (set.delete(member)) removed += 1;
    }
    if (removed > 0) {
      bump(key);
      if (set.size === 0) zsets.delete(key);
    }
    return removed;
  };

  const sortedRows = (key: string): ScoreMember[] =>
    [...(zsets.get(key) ?? new Map<string, number>())]
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => a.score - b.score || a.member.localeCompare(b.member));

  const zRange = (
    key: string,
    start: number | string,
    stop: number | string,
    options?: ZRangeOptions
  ): ScoreMember[] => {
    let rows = sortedRows(key);
    if (options?.by === 'score') {
      const minimum = start === '-inf' ? -Infinity : Number(start);
      const maximum = stop === '+inf' ? Infinity : Number(stop);
      rows = rows.filter((row) => row.score >= minimum && row.score <= maximum);
    } else if (options?.by === 'rank' || options === undefined) {
      if (options?.reverse === true) rows.reverse();
      const rawFirst = Number(start);
      const rawLast = Number(stop);
      const first = rawFirst < 0 ? rows.length + rawFirst : rawFirst;
      const last = rawLast < 0 ? rows.length + rawLast : rawLast;
      rows = rows.slice(first, last + 1);
    } else {
      throw new Error('Lexical ranges are not used by daily game storage');
    }
    const limit = options?.limit;
    if (limit !== undefined) {
      rows = rows.slice(
        limit.offset,
        limit.count === 0 ? undefined : limit.offset + limit.count
      );
    }
    return rows;
  };

  const watch = async (...keys: string[]): Promise<TxClientLike> => {
    const watched = new Map<string, number>();
    for (const key of keys) {
      purge(key);
      watched.set(key, versions.get(key) ?? 0);
    }
    let queued: Command[] = [];
    let inMulti = false;

    const tx: TxClientLike = Object.assign(Object.create(null), {
      watch: async (...next: string[]) => {
        for (const key of next) {
          purge(key);
          watched.set(key, versions.get(key) ?? 0);
        }
        return tx;
      },
      unwatch: async () => {
        watched.clear();
        return tx;
      },
      multi: async () => {
        inMulti = true;
      },
      discard: async () => {
        queued = [];
        inMulti = false;
        watched.clear();
      },
      exec: async () => {
        if (beforeExec !== undefined) await beforeExec();
        for (const key of watched.keys()) purge(key);
        const conflict = [...watched].some(
          ([key, version]) => (versions.get(key) ?? 0) !== version
        );
        const commands = queued;
        queued = [];
        inMulti = false;
        watched.clear();
        if (conflict) {
          if (execConflict === 'empty') return [];
          if (execConflict === 'throw') {
            throw new Error('Transaction aborted');
          }
          return null;
        }
        return commands.map((command) => command());
      },
      set: async (key: string, value: string, options?: SetOptions) => {
        const command = () => write(key, value, options);
        if (inMulti) queued.push(command);
        else command();
        return tx;
      },
      del: async (...keys: string[]) => {
        const command = () => {
          for (const key of keys) remove(key);
        };
        if (inMulti) queued.push(command);
        else command();
        return tx;
      },
      zAdd: async (key: string, ...members: ScoreMember[]) => {
        const command = () => zAdd(key, ...members);
        if (inMulti) queued.push(command);
        else command();
        return tx;
      },
      zRem: async (key: string, members: string[]) => {
        const command = () => zRem(key, members);
        if (inMulti) queued.push(command);
        else command();
        return tx;
      },
    });
    return tx;
  };

  const store: DailyGameRedis = {
    get: async (key) => read(key),
    set: async (key, value, options) => write(key, value, options) ?? '',
    del: async (...keys) => {
      for (const key of keys) remove(key);
    },
    mGet: async (keys) => keys.map((key) => read(key) ?? null),
    hKeys: async (key) => [...(hashes.get(key)?.keys() ?? [])],
    watch,
    zAdd: async (key, ...members) => zAdd(key, ...members),
    zRem: async (key, members) => zRem(key, members),
    zRange: async (key, start, stop, options) =>
      zRange(key, start, stop, options),
  };

  return {
    store,
    values,
    hashes,
    zsets,
    read,
    write,
    hSet,
    zAdd,
    zRem,
    zRange,
    advanceTo: (time: number) => {
      currentTime = time;
      for (const key of values.keys()) purge(key);
    },
    setBeforeExec: (hook: () => void | Promise<void>) => {
      beforeExec = hook;
    },
    clearBeforeExec: () => {
      beforeExec = undefined;
    },
  };
};

const makeGame = (
  target: DailyGameTarget,
  options: { seed?: string; generatedAt?: number; letter?: string } = {}
): DailyGame => {
  const size = GRID_SIZES[target.difficulty];
  const letter = options.letter ?? 'A';
  const rows = Array.from({ length: size }, () => letter.repeat(size));
  const across: Record<number, string> = {};
  const down: Record<number, string> = {};
  const blocked = (row: number, col: number): boolean =>
    row < 0 || col < 0 || row >= size || col >= size;
  let number = 0;
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const startsAcross = blocked(row, col - 1) && !blocked(row, col + 1);
      const startsDown = blocked(row - 1, col) && !blocked(row + 1, col);
      if (!startsAcross && !startsDown) continue;
      number += 1;
      if (startsAcross) across[number] = `Across ${number}`;
      if (startsDown) down[number] = `Down ${number}`;
    }
  }
  const crossword = buildCrossword({
    id: dailyGameId(target.date, target.difficulty),
    title: 'Daily fixture',
    author: 'Tests',
    difficulty: target.difficulty,
    rows,
    clues: { across, down },
  });
  return {
    id: dailyGameId(target.date, target.difficulty),
    date: target.date,
    difficulty: target.difficulty,
    version: DAILY_GAME_VERSION,
    seed: options.seed ?? gameSeed(target),
    crossword,
    solution: [...rows],
    generatedAt: options.generatedAt ?? NOW,
    aiBenchmark: 0,
  };
};

const statePrefix = (target: DailyGameTarget): string =>
  `games:state:${target.date}:${target.difficulty}`;

const prepareGenerating = async (
  redis: ReturnType<typeof createMemoryRedis>,
  now: number
): Promise<string> => {
  const token = await acquireGenerationLock(redis.store, TARGET, now);
  if (token === null) throw new Error('Expected to acquire generation lock');
  const state = await markGenerating(redis.store, TARGET, token, now);
  if (state === null) throw new Error('Expected to mark generation active');
  return token;
};

describe('daily game dates', () => {
  it('keeps published games readable across algorithm versions', async () => {
    const redis = createMemoryRedis(NOW);
    const game = { ...makeGame(TARGET), version: DAILY_GAME_VERSION + 1 };
    await redis.store.set(
      dailyGameKey(TARGET.date, TARGET.difficulty),
      JSON.stringify(game)
    );
    const raw = await redis.store.get(
      dailyGameKey(TARGET.date, TARGET.difficulty)
    );
    expect(parseDailyGame(raw)).toEqual(game);
  });

  it('lists published targets in date and difficulty order', async () => {
    const redis = createMemoryRedis(NOW);
    redis.zAdd(UPCOMING_KEY, { member: '2026-11-28:medium', score: NOW });
    redis.zAdd(UPCOMING_KEY, { member: '2026-11-27:hard', score: NOW - 1 });
    redis.zAdd(UPCOMING_KEY, { member: '2026-11-28:easy', score: NOW });
    redis.zAdd(UPCOMING_KEY, { member: 'malformed', score: NOW });

    expect(await publishedDailyGameTargets(redis.store)).toEqual([
      { date: '2026-11-27', difficulty: 'hard' },
      { date: '2026-11-28', difficulty: 'easy' },
      { date: '2026-11-28', difficulty: 'medium' },
    ]);
  });

  it('uses four inclusive UTC horizon dates', () => {
    expect(generationHorizon(new Date(NOW))).toEqual([
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
    ]);
  });

  it('retains today and the previous thirteen UTC dates', () => {
    const now = new Date(NOW);
    expect(retentionStart(now)).toBe('2026-11-15');
    expect(isRetainedDate('2026-11-15', now)).toBe(true);
    expect(isRetainedDate('2026-11-28', now)).toBe(true);
    expect(isRetainedDate('2026-12-01', now)).toBe(true);
    expect(isRetainedDate('2026-11-14', now)).toBe(false);
    expect(isRetainedDate('2026-12-02', now)).toBe(false);
    expect(isRetainedDate('2026-02-30', now)).toBe(false);
  });
});

describe('generation locks', () => {
  it('allows one concurrent NX winner and expires it for a retry', async () => {
    const redis = createMemoryRedis(NOW);
    const tokens = await Promise.all(
      Array.from({ length: 8 }, () =>
        acquireGenerationLock(redis.store, TARGET, NOW)
      )
    );
    const winners = tokens.filter((token) => token !== null);
    expect(winners).toHaveLength(1);
    const token = winners[0];
    if (token === undefined) throw new Error('Expected one lock owner');

    const lockKey = generationLockKey(TARGET.date, TARGET.difficulty);
    expect(redis.read(lockKey)).toBe(token);
    expect(redis.values.get(lockKey)?.expiresAt).toBe(
      NOW + GENERATION_LOCK_SECONDS * 1000
    );

    redis.advanceTo(NOW + GENERATION_LOCK_SECONDS * 1000);
    const retry = await acquireGenerationLock(
      redis.store,
      TARGET,
      NOW + 120_000
    );
    expect(retry).not.toBeNull();
    expect(retry).not.toBe(token);
  });

  it('never releases a replacement lock installed before EXEC', async () => {
    const redis = createMemoryRedis(NOW);
    const token = await acquireGenerationLock(redis.store, TARGET, NOW);
    if (token === null) throw new Error('Expected to acquire generation lock');
    const lockKey = generationLockKey(TARGET.date, TARGET.difficulty);

    redis.setBeforeExec(async () => {
      await redis.store.del(lockKey);
      await redis.store.set(lockKey, 'replacement-owner');
    });
    await releaseGenerationLock(redis.store, TARGET, token);

    expect(redis.read(lockKey)).toBe('replacement-owner');
    redis.clearBeforeExec();
    await releaseGenerationLock(redis.store, TARGET, 'stale-owner');
    expect(redis.read(lockKey)).toBe('replacement-owner');
  });

  it('marks generating even when another target updates the registry', async () => {
    const redis = createMemoryRedis(NOW);
    const token = await acquireGenerationLock(redis.store, TARGET, NOW);
    if (token === null) throw new Error('Expected to acquire generation lock');
    redis.setBeforeExec(async () => {
      redis.clearBeforeExec();
      await redis.store.zAdd(REGISTRY_KEY, {
        member: '2026-11-29:hard',
        score: NOW,
      });
    });

    const state = await markGenerating(redis.store, TARGET, token, NOW);

    expect(state).not.toBeNull();
    expect(redis.read(generationKey(TARGET.date, TARGET.difficulty))).toContain(
      '"status":"generating"'
    );
  });
});

describe('daily game publication', () => {
  it('publishes all generating-to-ready writes atomically', async () => {
    const redis = createMemoryRedis(NOW);
    const token = await prepareGenerating(redis, NOW);
    const game = makeGame(TARGET);
    const prefix = statePrefix(TARGET);
    const playersKey = `${prefix}:players`;
    const resetKeys = [
      playersKey,
      `${prefix}:scores`,
      `${prefix}:names`,
      ...['alice', 'bob'].flatMap((player) => [
        `${prefix}:user:${player}:board`,
        `${prefix}:user:${player}:attempt`,
        `${prefix}:user:${player}:attempt:wordrush-ai`,
        `${prefix}:user:${player}:lock`,
      ]),
      `${prefix}:board`,
      `${prefix}:lock`,
      `${prefix}:attempt:wordrush-ai`,
      `${prefix}:attempt:alice`,
      `${prefix}:attempt:bob`,
    ];
    redis.hSet(playersKey, 'alice', 'Alice');
    redis.hSet(playersKey, 'bob', 'Bob');
    for (const key of resetKeys) {
      if (key !== playersKey) redis.write(key, 'old-state');
    }
    const member = dailyGameMember(TARGET.date, TARGET.difficulty);
    redis.zAdd(RECOVERY_KEY, { member, score: NOW });
    redis.zAdd(UPCOMING_KEY, { member: 'other:easy', score: NOW - 1 });
    const lbDay = aiDayKey(TARGET.date, TARGET.difficulty);
    const lbPlayers = aiPlayersKey(TARGET.date, TARGET.difficulty);
    const lbResult = aiResultKey(TARGET.date, TARGET.difficulty, 'cara');
    const lbFirst = aiFirstOpenKey(TARGET.date, TARGET.difficulty, 'cara');
    redis.zAdd(lbDay, { member: 'old-winner', score: 0 });
    redis.zAdd(lbPlayers, { member: 'cara', score: 0 });
    redis.write(lbResult, '{"old":true}');
    redis.write(lbFirst, '1000');

    const gameKey = dailyGameKey(TARGET.date, TARGET.difficulty);
    const statusKey = generationKey(TARGET.date, TARGET.difficulty);
    redis.setBeforeExec(() => {
      expect(redis.read(gameKey)).toBeUndefined();
      expect(redis.read(statusKey)).toContain('"status":"generating"');
      expect(redis.read(`${prefix}:board`)).toBe('old-state');
    });

    const result = await publishDailyGame(redis.store, game, token, NOW + 500);
    redis.clearBeforeExec();

    expect(result).toBe('published');
    expect(parseDailyGame(redis.read(gameKey))).toEqual(game);
    expect(JSON.parse(redis.read(statusKey) ?? '{}')).toEqual({
      status: 'ready',
      date: TARGET.date,
      difficulty: TARGET.difficulty,
      version: DAILY_GAME_VERSION,
      seed: game.seed,
      attempts: 1,
      startedAt: NOW,
      finishedAt: NOW + 500,
      error: null,
    });
    const score = utcDayStart(TARGET.date);
    expect(redis.zRange(UPCOMING_KEY, 0, -1, { by: 'rank' })).toContainEqual({
      member,
      score,
    });
    expect(redis.zRange(REGISTRY_KEY, 0, -1, { by: 'rank' })).toContainEqual({
      member,
      score,
    });
    expect(redis.zRange(RECOVERY_KEY, 0, -1, { by: 'rank' })).toEqual([]);
    for (const key of resetKeys) expect(redis.read(key)).toBeUndefined();
    expect(redis.zRange(lbDay, 0, -1, { by: 'rank' })).toEqual([]);
    expect(redis.zRange(lbPlayers, 0, -1, { by: 'rank' })).toEqual([]);
    expect(redis.read(lbResult)).toBeUndefined();
    expect(redis.read(lbFirst)).toBeUndefined();
    expect(await redis.store.hKeys(playersKey)).toEqual([]);
    expect(
      redis.read(generationLockKey(TARGET.date, TARGET.difficulty))
    ).toBeUndefined();
  });

  it.each(['null', 'empty', 'throw'] as const)(
    'publishes nothing when EXEC reports the conflict as %s',
    async (execConflict) => {
      const redis = createMemoryRedis(NOW, { execConflict });
      const token = await prepareGenerating(redis, NOW);
      const game = makeGame(TARGET);
      const prefix = statePrefix(TARGET);
      const boardKey = `${prefix}:board`;
      const statusKey = generationKey(TARGET.date, TARGET.difficulty);
      const gameKey = dailyGameKey(TARGET.date, TARGET.difficulty);
      const lockKey = generationLockKey(TARGET.date, TARGET.difficulty);
      const member = dailyGameMember(TARGET.date, TARGET.difficulty);
      const concurrent = 'concurrent-writer';
      redis.write(boardKey, 'pending-board');
      redis.zAdd(RECOVERY_KEY, { member, score: NOW });
      const statusBefore = redis.read(statusKey);
      const errorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);

      redis.setBeforeExec(async () => {
        await redis.store.set(gameKey, concurrent);
      });
      const result = await publishDailyGame(
        redis.store,
        game,
        token,
        NOW + 500
      );
      redis.clearBeforeExec();
      errorSpy.mockRestore();

      expect(result).toBe('conflict');
      expect(redis.read(gameKey)).toBe(concurrent);
      expect(redis.read(statusKey)).toBe(statusBefore);
      expect(redis.read(boardKey)).toBe('pending-board');
      expect(redis.read(lockKey)).toBe(token);
      expect(redis.zRange(RECOVERY_KEY, 0, -1, { by: 'rank' })).toEqual([
        { member, score: NOW },
      ]);
      expect(redis.zRange(UPCOMING_KEY, 0, -1, { by: 'rank' })).toEqual([]);
    }
  );

  it('ignores concurrent writes to the global indexes', async () => {
    const redis = createMemoryRedis(NOW);
    const token = await prepareGenerating(redis, NOW);
    const game = makeGame(TARGET);
    const gameKey = dailyGameKey(TARGET.date, TARGET.difficulty);
    const member = dailyGameMember(TARGET.date, TARGET.difficulty);
    redis.setBeforeExec(async () => {
      redis.clearBeforeExec();
      await redis.store.zAdd(UPCOMING_KEY, {
        member: 'concurrent:easy',
        score: NOW,
      });
      await redis.store.zAdd(REGISTRY_KEY, {
        member: 'concurrent:easy',
        score: NOW,
      });
    });

    const result = await publishDailyGame(redis.store, game, token, NOW + 500);
    redis.clearBeforeExec();

    expect(result).toBe('published');
    expect(parseDailyGame(redis.read(gameKey))).toEqual(game);
    expect(redis.zRange(UPCOMING_KEY, 0, -1, { by: 'rank' })).toEqual(
      expect.arrayContaining([
        { member: 'concurrent:easy', score: NOW },
        { member, score: utcDayStart(TARGET.date) },
      ])
    );
  });
});

describe('entry reuse', () => {
  it('collects answers from other games in the 10-day window', async () => {
    const redis = createMemoryRedis(NOW);
    const near: DailyGameTarget = { date: '2026-11-27', difficulty: 'hard' };
    const boundary: DailyGameTarget = {
      date: '2026-11-18',
      difficulty: 'medium',
    };
    const outside: DailyGameTarget = {
      date: '2026-11-17',
      difficulty: 'easy',
    };
    const write = (target: DailyGameTarget, letter: string): void => {
      redis.write(
        dailyGameKey(target.date, target.difficulty),
        JSON.stringify(makeGame(target, { letter }))
      );
    };
    write(TARGET, 'A');
    write(near, 'B');
    write(boundary, 'C');
    write(outside, 'D');

    const used = await recentlyUsedAnswers(redis.store, TARGET);

    expect(used.has('B'.repeat(GRID_SIZES.hard))).toBe(true);
    expect(used.has('C'.repeat(GRID_SIZES.medium))).toBe(true);
    expect(used.has('D'.repeat(GRID_SIZES.easy))).toBe(false);
    expect(used.has('A'.repeat(GRID_SIZES.easy))).toBe(false);
  });

  it('rejects a candidate that repeats a nearby answer', async () => {
    const redis = createMemoryRedis(NOW);
    const token = await prepareGenerating(redis, NOW);
    const near: DailyGameTarget = { date: '2026-11-27', difficulty: 'easy' };
    redis.write(
      dailyGameKey(near.date, near.difficulty),
      JSON.stringify(makeGame(near, { letter: 'A' }))
    );

    const result = await publishDailyGame(
      redis.store,
      makeGame(TARGET, { letter: 'A' }),
      token,
      NOW + 500
    );

    expect(result).toBe('conflict');
    expect(redis.read(dailyGameKey(TARGET.date, TARGET.difficulty))).toBe(
      undefined
    );
    expect(redis.read(generationLockKey(TARGET.date, TARGET.difficulty))).toBe(
      token
    );
  });

  it('rejects an answer when a nearby game appears before EXEC', async () => {
    const redis = createMemoryRedis(NOW, { execConflict: 'empty' });
    const token = await prepareGenerating(redis, NOW);
    const near: DailyGameTarget = { date: '2026-11-27', difficulty: 'easy' };
    const nearKey = dailyGameKey(near.date, near.difficulty);
    redis.setBeforeExec(async () => {
      redis.clearBeforeExec();
      redis.write(nearKey, JSON.stringify(makeGame(near, { letter: 'A' })));
    });

    const result = await publishDailyGame(
      redis.store,
      makeGame(TARGET, { letter: 'A' }),
      token,
      NOW + 500
    );
    redis.clearBeforeExec();

    expect(result).toBe('conflict');
    expect(redis.read(dailyGameKey(TARGET.date, TARGET.difficulty))).toBe(
      undefined
    );
    expect(redis.read(nearKey)).toBe(
      JSON.stringify(makeGame(near, { letter: 'A' }))
    );
  });

  it('lets a replacement reuse answers from the game it replaces', async () => {
    const redis = createMemoryRedis(NOW);
    const token = await prepareGenerating(redis, NOW);
    redis.write(
      dailyGameKey(TARGET.date, TARGET.difficulty),
      JSON.stringify(makeGame(TARGET, { letter: 'A' }))
    );

    const result = await publishDailyGame(
      redis.store,
      makeGame(TARGET, { letter: 'A' }),
      token,
      NOW + 500
    );

    expect(result).toBe('published');
  });
});

describe('clearAllDailyGames', () => {
  it('removes retained and upcoming games with their state', async () => {
    const redis = createMemoryRedis(NOW);
    const targets: DailyGameTarget[] = [
      { date: '2026-11-28', difficulty: 'easy' },
      { date: '2026-11-15', difficulty: 'hard' },
      { date: '2026-12-01', difficulty: 'medium' },
    ];
    for (const target of targets) {
      redis.write(
        dailyGameKey(target.date, target.difficulty),
        JSON.stringify(makeGame(target))
      );
      redis.write(statePrefix(target) + ':board', 'old-state');
      const member = dailyGameMember(target.date, target.difficulty);
      redis.zAdd(UPCOMING_KEY, { member, score: utcDayStart(target.date) });
      redis.zAdd(REGISTRY_KEY, { member, score: utcDayStart(target.date) });
    }

    const result = await clearAllDailyGames(redis.store, new Date(NOW));

    expect(result).toEqual({ targets: 51, cleared: 51 });
    for (const target of targets) {
      expect(
        redis.read(dailyGameKey(target.date, target.difficulty))
      ).toBeUndefined();
      expect(redis.read(statePrefix(target) + ':board')).toBeUndefined();
      const member = dailyGameMember(target.date, target.difficulty);
      expect(
        redis.zRange(UPCOMING_KEY, 0, -1, { by: 'rank' })
      ).not.toContainEqual(expect.objectContaining({ member }));
      expect(
        redis.zRange(REGISTRY_KEY, 0, -1, { by: 'rank' })
      ).not.toContainEqual(expect.objectContaining({ member }));
    }
  });
});

describe('recovery flags', () => {
  it('only records recovery and never creates generation state', async () => {
    const redis = createMemoryRedis(NOW);
    await flagRecovery(redis.store, TARGET, NOW);

    const member = dailyGameMember(TARGET.date, TARGET.difficulty);
    expect(redis.zRange(RECOVERY_KEY, 0, -1, { by: 'rank' })).toEqual([
      { member, score: NOW },
    ]);
    expect(
      redis.read(dailyGameKey(TARGET.date, TARGET.difficulty))
    ).toBeUndefined();
    expect(
      redis.read(generationKey(TARGET.date, TARGET.difficulty))
    ).toBeUndefined();
    expect(
      redis.read(generationLockKey(TARGET.date, TARGET.difficulty))
    ).toBeUndefined();
    expect(redis.zsets.get(REGISTRY_KEY)?.size ?? 0).toBe(0);
    expect(redis.zsets.get(UPCOMING_KEY)?.size ?? 0).toBe(0);
  });
});
