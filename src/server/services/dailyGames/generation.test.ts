import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  generationLockKey,
  parseDailyGame,
  utcDayStart,
  type DailyGame,
  type DailyGameTarget,
} from '../../../shared/dailyGame';
import { GRID_SIZES } from '../../../shared/difficulty';
import { generateDailyGame } from './generation';
import {
  GENERATION_LOCK_SECONDS,
  RECOVERY_KEY,
  REGISTRY_KEY,
  UPCOMING_KEY,
  flagRecovery,
  gameSeed,
  loadDailyGame,
  loadGenerationState,
  type DailyGameRedis,
} from './storage';

const NOW = Date.parse('2026-11-28T12:00:00.000Z');
const TARGET: DailyGameTarget = { date: '2026-11-28', difficulty: 'easy' };

type StoredValue = { value: string; expiresAt?: number };
type ScoreMember = { member: string; score: number };
type Command = () => unknown;

/** In-memory Redis with atomic NX, expirations, WATCH, and MULTI/EXEC. */
const createMemoryRedis = (initialNow: number) => {
  const values = new Map<string, StoredValue>();
  const hashes = new Map<string, Map<string, string>>();
  const zsets = new Map<string, Map<string, number>>();
  const versions = new Map<string, number>();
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
        if (conflict) return null;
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

const deferred = <T = void>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const validGame = makeGame(TARGET);
const otherDate = { ...TARGET, date: '2026-11-29' };
const mediumCrossword = makeGame({ ...TARGET, difficulty: 'medium' });
const invalidCandidates: { name: string; candidate: DailyGame }[] = [
  {
    name: 'a different date',
    candidate: makeGame(otherDate, { seed: validGame.seed }),
  },
  {
    name: 'a different difficulty',
    candidate: { ...validGame, difficulty: 'medium' },
  },
  { name: 'a different id', candidate: { ...validGame, id: 'wrong-id' } },
  {
    name: 'a different version',
    candidate: { ...validGame, version: DAILY_GAME_VERSION + 1 },
  },
  { name: 'a different seed', candidate: { ...validGame, seed: 'wrong-seed' } },
  {
    name: 'corrupt crossword cells',
    candidate: {
      ...validGame,
      crossword: { ...validGame.crossword, cells: [] },
    },
  },
  {
    name: 'a crossword with a different id',
    candidate: {
      ...validGame,
      crossword: { ...validGame.crossword, id: 'another-puzzle' },
    },
  },
  {
    name: 'a crossword with a different difficulty',
    candidate: {
      ...validGame,
      crossword: mediumCrossword.crossword,
      solution: [...mediumCrossword.solution],
    },
  },
];

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('generateDailyGame', () => {
  it('rechecks existence after locking and skips the generator', async () => {
    const redis = createMemoryRedis(NOW);
    const existing = makeGame(TARGET, { letter: 'B' });
    const gameKey = dailyGameKey(TARGET.date, TARGET.difficulty);
    redis.write(gameKey, JSON.stringify(existing));
    const generate = vi.fn(async () => validGame);

    const outcome = await generateDailyGame({
      store: redis.store,
      target: TARGET,
      now: () => NOW,
      generate,
    });

    expect(outcome).toEqual({ status: 'exists', game: existing });
    expect(generate).not.toHaveBeenCalled();
    expect(await loadGenerationState(redis.store, TARGET)).toBeNull();
    expect(
      redis.read(generationLockKey(TARGET.date, TARGET.difficulty))
    ).toBeUndefined();
    expect(parseDailyGame(redis.read(gameKey))).toEqual(existing);
  });

  it('publishes a valid generated game and ready state', async () => {
    const redis = createMemoryRedis(NOW);
    await flagRecovery(redis.store, TARGET, NOW);
    const generate = vi.fn(async () => validGame);

    const outcome = await generateDailyGame({
      store: redis.store,
      target: TARGET,
      now: () => NOW,
      generate,
    });

    expect(outcome).toEqual({ status: 'generated', game: validGame });
    expect(generate).toHaveBeenCalledWith(TARGET.date, gameSeed(TARGET));
    expect(
      await loadDailyGame(redis.store, TARGET.date, TARGET.difficulty)
    ).toEqual(validGame);
    expect(await loadGenerationState(redis.store, TARGET)).toMatchObject({
      status: 'ready',
      attempts: 1,
      startedAt: NOW,
      finishedAt: NOW,
      error: null,
    });
    const member = dailyGameMember(TARGET.date, TARGET.difficulty);
    expect(redis.zRange(RECOVERY_KEY, 0, -1, { by: 'rank' })).toEqual([]);
    expect(redis.zRange(UPCOMING_KEY, 0, -1, { by: 'rank' })).toContainEqual({
      member,
      score: utcDayStart(TARGET.date),
    });
  });

  it('allows only one concurrent generator to run', async () => {
    const redis = createMemoryRedis(NOW);
    const started = deferred();
    const pending = deferred<DailyGame>();
    const firstGenerate = vi.fn(async () => {
      started.resolve();
      return pending.promise;
    });
    const secondGenerate = vi.fn(async () => validGame);
    const options = { store: redis.store, target: TARGET, now: () => NOW };

    const firstRun = generateDailyGame({ ...options, generate: firstGenerate });
    await started.promise;
    const secondOutcome = await generateDailyGame({
      ...options,
      generate: secondGenerate,
    });
    pending.resolve(validGame);
    const firstOutcome = await firstRun;

    expect(secondOutcome).toEqual({ status: 'locked' });
    expect(secondGenerate).not.toHaveBeenCalled();
    expect(firstOutcome).toEqual({ status: 'generated', game: validGame });
    expect(firstGenerate).toHaveBeenCalledTimes(1);
    expect(
      await loadDailyGame(redis.store, TARGET.date, TARGET.difficulty)
    ).toEqual(validGame);
  });

  it('records failure without a playable index', async () => {
    const redis = createMemoryRedis(NOW);
    const outcome = await generateDailyGame({
      store: redis.store,
      target: TARGET,
      now: () => NOW,
      generate: async () => {
        throw new Error('offline generator failure');
      },
    });

    expect(outcome).toEqual({
      status: 'failed',
      error: 'offline generator failure',
    });
    expect(await loadGenerationState(redis.store, TARGET)).toMatchObject({
      status: 'failed',
      attempts: 1,
      startedAt: NOW,
      finishedAt: NOW,
      error: 'offline generator failure',
    });
    expect(
      await loadDailyGame(redis.store, TARGET.date, TARGET.difficulty)
    ).toBeNull();
    expect(redis.zRange(UPCOMING_KEY, 0, -1, { by: 'rank' })).toEqual([]);
    expect(redis.zRange(REGISTRY_KEY, 0, -1, { by: 'rank' })).toEqual([
      { member: '2026-11-28:easy', score: Date.parse('2026-11-28T00:00:00Z') },
    ]);
    expect(
      redis.read(generationLockKey(TARGET.date, TARGET.difficulty))
    ).toBeUndefined();
  });

  it('retries a failed target and increments its attempt count', async () => {
    const redis = createMemoryRedis(NOW);
    const options = { store: redis.store, target: TARGET, now: () => NOW };
    await generateDailyGame({
      ...options,
      generate: async () => {
        throw new Error('first attempt failed');
      },
    });

    const retry = await generateDailyGame({
      ...options,
      generate: async () => validGame,
    });

    expect(retry).toEqual({ status: 'generated', game: validGame });
    expect(await loadGenerationState(redis.store, TARGET)).toMatchObject({
      status: 'ready',
      attempts: 2,
      error: null,
    });
  });

  it.each(invalidCandidates)(
    'rejects $name without publishing it',
    async ({ candidate }) => {
      const redis = createMemoryRedis(NOW);
      const outcome = await generateDailyGame({
        store: redis.store,
        target: TARGET,
        now: () => NOW,
        generate: async () => candidate,
      });

      expect(outcome.status).toBe('failed');
      expect(
        await loadDailyGame(redis.store, TARGET.date, TARGET.difficulty)
      ).toBeNull();
      expect(redis.zRange(UPCOMING_KEY, 0, -1, { by: 'rank' })).toEqual([]);
      expect(await loadGenerationState(redis.store, TARGET)).toMatchObject({
        status: 'failed',
        error: 'Generator returned an invalid game for this target',
      });
      expect(
        redis.read(generationLockKey(TARGET.date, TARGET.difficulty))
      ).toBeUndefined();
    }
  );

  it('keeps the old game until a forced replacement is published', async () => {
    const redis = createMemoryRedis(NOW);
    const oldGame = makeGame(TARGET, { seed: 'old-seed', letter: 'A' });
    const replacement = makeGame(TARGET, {
      seed: 'replacement-seed',
      letter: 'B',
    });
    const gameKey = dailyGameKey(TARGET.date, TARGET.difficulty);
    redis.write(gameKey, JSON.stringify(oldGame));
    const started = deferred();
    const pending = deferred<DailyGame>();

    const run = generateDailyGame({
      store: redis.store,
      target: TARGET,
      seed: replacement.seed,
      force: true,
      now: () => NOW,
      generate: async () => {
        started.resolve();
        return pending.promise;
      },
    });
    await started.promise;

    expect(
      await loadDailyGame(redis.store, TARGET.date, TARGET.difficulty)
    ).toEqual(oldGame);
    expect(redis.read(gameKey)).toBe(JSON.stringify(oldGame));

    pending.resolve(replacement);
    expect(await run).toEqual({ status: 'generated', game: replacement });
    expect(
      await loadDailyGame(redis.store, TARGET.date, TARGET.difficulty)
    ).toEqual(replacement);
  });

  it('retries a forced replacement when the old game remains', async () => {
    const redis = createMemoryRedis(NOW);
    const oldGame = makeGame(TARGET, { seed: gameSeed(TARGET), letter: 'A' });
    const gameKey = dailyGameKey(TARGET.date, TARGET.difficulty);
    redis.write(gameKey, JSON.stringify(oldGame));
    let attempts = 0;

    const outcome = await generateDailyGame({
      store: redis.store,
      target: TARGET,
      force: true,
      now: () => NOW,
      generate: async (_date, seed) => {
        attempts += 1;
        if (attempts === 1) {
          redis.setBeforeExec(async () => {
            redis.clearBeforeExec();
            redis.write(gameKey, JSON.stringify(oldGame));
          });
        }
        return makeGame(TARGET, { seed, letter: 'B' });
      },
    });

    expect(attempts).toBe(2);
    expect(outcome).toMatchObject({
      status: 'generated',
      game: { seed: `${gameSeed(TARGET)}:retry:1` },
    });
    expect(
      await loadDailyGame(redis.store, TARGET.date, TARGET.difficulty)
    ).toMatchObject({ seed: `${gameSeed(TARGET)}:retry:1` });
  });

  it('keeps the old game when a forced candidate is invalid', async () => {
    const redis = createMemoryRedis(NOW);
    const oldGame = makeGame(TARGET, { seed: 'old-seed', letter: 'A' });
    const gameKey = dailyGameKey(TARGET.date, TARGET.difficulty);
    redis.write(gameKey, JSON.stringify(oldGame));

    const outcome = await generateDailyGame({
      store: redis.store,
      target: TARGET,
      seed: 'replacement-seed',
      force: true,
      now: () => NOW,
      generate: async () => ({ ...validGame, seed: 'wrong-seed' }),
    });

    expect(outcome.status).toBe('failed');
    expect(redis.read(gameKey)).toBe(JSON.stringify(oldGame));
    expect(
      await loadDailyGame(redis.store, TARGET.date, TARGET.difficulty)
    ).toEqual(oldGame);
  });

  it('retries an expired lock without a stale overwrite', async () => {
    const redis = createMemoryRedis(NOW);
    let clock = NOW;
    const options = { store: redis.store, target: TARGET, now: () => clock };
    const started = deferred();
    const pending = deferred<DailyGame>();
    const staleGame = makeGame(TARGET, { letter: 'A' });
    const winnerGame = makeGame(TARGET, { letter: 'B' });

    const staleRun = generateDailyGame({
      ...options,
      generate: async () => {
        started.resolve();
        return pending.promise;
      },
    });
    await started.promise;

    clock += GENERATION_LOCK_SECONDS * 1000;
    redis.advanceTo(clock);
    const retry = await generateDailyGame({
      ...options,
      generate: async () => winnerGame,
    });
    pending.resolve(staleGame);
    const staleOutcome = await staleRun;

    expect(retry).toEqual({ status: 'generated', game: winnerGame });
    expect(staleOutcome).toEqual({ status: 'exists', game: winnerGame });
    expect(
      await loadDailyGame(redis.store, TARGET.date, TARGET.difficulty)
    ).toEqual(winnerGame);
    expect(await loadGenerationState(redis.store, TARGET)).toMatchObject({
      status: 'ready',
      attempts: 2,
      startedAt: clock,
      finishedAt: clock,
    });
  });

  it('retries a publication WATCH conflict with a fresh seed', async () => {
    const redis = createMemoryRedis(NOW);
    const gameKey = dailyGameKey(TARGET.date, TARGET.difficulty);
    let attempts = 0;
    const outcome = await generateDailyGame({
      store: redis.store,
      target: TARGET,
      now: () => NOW,
      generate: async (_date, seed) => {
        attempts += 1;
        if (attempts === 1) {
          redis.setBeforeExec(async () => {
            redis.clearBeforeExec();
            await redis.store.set(gameKey, 'concurrent-writer');
          });
        }
        return makeGame(TARGET, { seed });
      },
    });

    expect(outcome).toEqual({
      status: 'generated',
      game: makeGame(TARGET, {
        seed: `${gameSeed(TARGET)}:retry:1`,
      }),
    });
    expect(
      await loadDailyGame(redis.store, TARGET.date, TARGET.difficulty)
    ).not.toBeNull();
    expect(await loadGenerationState(redis.store, TARGET)).toMatchObject({
      status: 'ready',
      attempts: 1,
    });
    expect(
      redis.read(generationLockKey(TARGET.date, TARGET.difficulty))
    ).toBeUndefined();
  });

  it('fails after three publication conflicts', async () => {
    const redis = createMemoryRedis(NOW);
    const gameKey = dailyGameKey(TARGET.date, TARGET.difficulty);
    const outcome = await generateDailyGame({
      store: redis.store,
      target: TARGET,
      now: () => NOW,
      generate: async (_date, seed) => {
        redis.setBeforeExec(async () => {
          await redis.store.set(gameKey, `concurrent:${seed}`);
        });
        return makeGame(TARGET, { seed });
      },
    });

    expect(outcome).toEqual({
      status: 'failed',
      error: 'Game publication conflicted',
    });
    expect(
      await loadDailyGame(redis.store, TARGET.date, TARGET.difficulty)
    ).toBeNull();
    expect(await loadGenerationState(redis.store, TARGET)).toMatchObject({
      status: 'failed',
      attempts: 1,
      error: 'Game publication conflicted',
    });
    expect(
      redis.read(generationLockKey(TARGET.date, TARGET.difficulty))
    ).toBeUndefined();
  });
});
