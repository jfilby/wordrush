import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  SetOptions,
  TxClientLike,
  ZRangeOptions,
} from '@devvit/web/server';
import { buildCrossword } from '../../../shared/crossword';
import {
  DAILY_GAME_VERSION,
  addUtcDate,
  dailyGameId,
  dailyGameKey,
  dailyGameMember,
  dailyGameTargets,
  generationKey,
  generationLockKey,
  rebuildDates,
  utcDayStart,
  type DailyGame,
  type DailyGameTarget,
  type GenerationState,
} from '../../../shared/dailyGame';
import { DIFFICULTIES, GRID_SIZES } from '../../../shared/difficulty';
import {
  BULK_REBUILD_LOCK_KEY,
  BULK_REGENERATION_LOCK_KEY,
  runDailyMaintenance,
  scheduleDailyGame,
  scheduleDailyGamesRebuild,
  schedulePublishedDailyGameRegeneration,
  type ScheduleDailyJob,
} from './maintenance';
import {
  CLEANUP_BATCH_SIZE,
  LEGACY_SOLO_PURGE_KEY,
  RECOVERY_KEY,
  REGISTRY_KEY,
  UPCOMING_KEY,
  cleanupExpiredGames,
  flagRecovery,
  gameSeed,
  recoverableTargets,
  type DailyGameRedis,
} from './storage';

const NOW = Date.parse('2026-11-28T23:59:59.000Z');
const NOW_DATE = new Date(NOW);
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

const stateKeys = (target: DailyGameTarget): string[] => {
  const prefix = `games:state:${target.date}:${target.difficulty}`;
  return [
    `${prefix}:players`,
    `${prefix}:scores`,
    `${prefix}:names`,
    `${prefix}:user:alice:board`,
    `${prefix}:user:alice:attempt`,
    `${prefix}:user:alice:attempt:wordrush-ai`,
    `${prefix}:user:alice:lock`,
    `${prefix}:board`,
    `${prefix}:lock`,
    `${prefix}:attempt:wordrush-ai`,
    `${prefix}:attempt:alice`,
  ];
};

const seedStoredTarget = (
  redis: ReturnType<typeof createMemoryRedis>,
  target: DailyGameTarget
): void => {
  const game = makeGame(target);
  const state: GenerationState = {
    status: 'ready',
    date: target.date,
    difficulty: target.difficulty,
    version: DAILY_GAME_VERSION,
    seed: game.seed,
    attempts: 1,
    startedAt: NOW,
    finishedAt: NOW,
    error: null,
  };
  const member = dailyGameMember(target.date, target.difficulty);
  const score = utcDayStart(target.date);
  redis.write(
    dailyGameKey(target.date, target.difficulty),
    JSON.stringify(game)
  );
  redis.write(
    generationKey(target.date, target.difficulty),
    JSON.stringify(state)
  );
  for (const key of stateKeys(target)) redis.write(key, 'stored-state');
  redis.hSet(
    `games:state:${target.date}:${target.difficulty}:players`,
    'alice',
    'Alice'
  );
  redis.zAdd(UPCOMING_KEY, { member, score });
  redis.zAdd(REGISTRY_KEY, { member, score });
  redis.zAdd(RECOVERY_KEY, { member, score: NOW });
};

const expectTargetStored = (
  redis: ReturnType<typeof createMemoryRedis>,
  target: DailyGameTarget,
  stored: boolean
): void => {
  const member = dailyGameMember(target.date, target.difficulty);
  for (const key of [
    dailyGameKey(target.date, target.difficulty),
    generationKey(target.date, target.difficulty),
    ...stateKeys(target),
  ]) {
    expect(redis.read(key) === undefined).toBe(!stored);
  }
  for (const key of [UPCOMING_KEY, REGISTRY_KEY, RECOVERY_KEY]) {
    const members = redis
      .zRange(key, 0, -1, { by: 'rank' })
      .map((row) => row.member);
    expect(members.includes(member)).toBe(stored);
  }
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('runDailyMaintenance', () => {
  it('schedules only missing or invalid horizon variants', async () => {
    const redis = createMemoryRedis(NOW);
    const targets = dailyGameTargets(NOW_DATE);
    const invalidTarget = targets[1];
    if (invalidTarget === undefined) throw new Error('Horizon target missing');
    for (const target of targets.slice(2)) {
      redis.write(
        dailyGameKey(target.date, target.difficulty),
        JSON.stringify(makeGame(target))
      );
    }
    redis.write(
      dailyGameKey(invalidTarget.date, invalidTarget.difficulty),
      '{bad'
    );
    const jobs: Parameters<ScheduleDailyJob>[0][] = [];
    const schedule: ScheduleDailyJob = async (job) => {
      jobs.push(job);
      return `job-${jobs.length}`;
    };

    const result = await runDailyMaintenance({
      store: redis.store,
      schedule,
      now: NOW_DATE,
    });

    expect(result).toEqual({ scheduled: 2, failed: 0, removed: 0 });
    expect(jobs.map((job) => job.data)).toEqual(
      targets.slice(0, 2).map((target) => ({
        ...target,
        seed: gameSeed(target),
        force: false,
      }))
    );
    expect(jobs.map((job) => job.runAt.toISOString())).toEqual([
      new Date(NOW).toISOString(),
      new Date(NOW + 1000).toISOString(),
    ]);
    expect(jobs.every((job) => job.name === 'daily-game-generation')).toBe(
      true
    );
    expect(redis.zRange(REGISTRY_KEY, 0, -1, { by: 'rank' })).toHaveLength(12);
  });

  it('caps an empty horizon scan at twelve generation jobs', async () => {
    const redis = createMemoryRedis(NOW);
    const jobs: Parameters<ScheduleDailyJob>[0][] = [];
    const schedule: ScheduleDailyJob = async (job) => {
      jobs.push(job);
      return `job-${jobs.length}`;
    };

    const result = await runDailyMaintenance({
      store: redis.store,
      schedule,
      now: NOW_DATE,
    });

    expect(result).toEqual({ scheduled: 12, failed: 0, removed: 0 });
    expect(jobs.map((job) => job.data)).toEqual(
      dailyGameTargets(NOW_DATE).map((target) => ({
        ...target,
        seed: gameSeed(target),
        force: false,
      }))
    );
    expect(jobs.at(-1)?.runAt.getTime()).toBe(NOW + 11_000);
  });

  it('deduplicates recovery and ignores stale flags', async () => {
    const redis = createMemoryRedis(NOW);
    for (const target of dailyGameTargets(NOW_DATE)) {
      redis.write(
        dailyGameKey(target.date, target.difficulty),
        JSON.stringify(makeGame(target))
      );
    }
    const missing: DailyGameTarget = {
      date: '2026-11-28',
      difficulty: 'hard',
    };
    const recovery: DailyGameTarget = {
      date: TARGET.date,
      difficulty: 'medium',
    };
    await redis.store.del(dailyGameKey(missing.date, missing.difficulty));
    await redis.store.del(dailyGameKey(recovery.date, recovery.difficulty));
    await flagRecovery(redis.store, missing, NOW);
    await flagRecovery(redis.store, recovery, NOW + 1);
    await flagRecovery(
      redis.store,
      { date: '2026-11-27', difficulty: 'easy' },
      NOW + 2
    );
    await flagRecovery(
      redis.store,
      { date: TARGET.date, difficulty: 'easy' },
      NOW + 3
    );
    redis.zAdd(RECOVERY_KEY, { member: 'malformed', score: NOW + 4 });
    const jobs: Parameters<ScheduleDailyJob>[0][] = [];

    const result = await runDailyMaintenance({
      store: redis.store,
      schedule: async (job) => {
        jobs.push(job);
        return `job-${jobs.length}`;
      },
      now: NOW_DATE,
    });

    expect(result).toEqual({ scheduled: 2, failed: 0, removed: 0 });
    expect(jobs.map((job) => job.data)).toEqual(
      [recovery, missing].map((target) => ({
        ...target,
        seed: gameSeed(target),
        force: false,
      }))
    );
    const recoveryMembers = redis
      .zRange(RECOVERY_KEY, 0, -1, { by: 'rank' })
      .map((row) => row.member);
    expect(recoveryMembers).not.toContain(
      dailyGameMember(TARGET.date, 'easy')
    );
  });

  it('limits recovery scans to one hundred ranked flags', async () => {
    const redis = createMemoryRedis(NOW);
    for (let index = 0; index < 99; index += 1) {
      const date = addUtcDate(TARGET.date, -(Math.floor(index / 3) + 1));
      const difficulty = DIFFICULTIES[index % DIFFICULTIES.length] ?? 'easy';
      redis.zAdd(RECOVERY_KEY, {
        member: dailyGameMember(date, difficulty),
        score: index,
      });
    }
    const included: DailyGameTarget = {
      date: TARGET.date,
      difficulty: 'easy',
    };
    const excluded: DailyGameTarget = {
      date: TARGET.date,
      difficulty: 'medium',
    };
    redis.zAdd(RECOVERY_KEY, {
      member: dailyGameMember(included.date, included.difficulty),
      score: 99,
    });
    redis.zAdd(RECOVERY_KEY, {
      member: dailyGameMember(excluded.date, excluded.difficulty),
      score: 100,
    });

    expect(await recoverableTargets(redis.store, NOW_DATE)).toEqual([included]);
  });

  it('purges legacy shared solo state once', async () => {
    const redis = createMemoryRedis(NOW);
    const prefix = `games:state:${TARGET.date}:${TARGET.difficulty}`;
    const playersKey = `${prefix}:players`;
    redis.hSet(playersKey, 'alice', 'Alice');
    const legacy = [
      `${prefix}:board`,
      `${prefix}:lock`,
      `${prefix}:attempt:wordrush-ai`,
      `${prefix}:attempt:alice`,
    ];
    for (const key of legacy) redis.write(key, 'old-state');
    const current = `${prefix}:user:alice:board`;
    redis.write(current, 'new-state');

    await runDailyMaintenance({
      store: redis.store,
      schedule: async () => 'job',
      now: NOW_DATE,
    });

    for (const key of legacy) expect(redis.read(key)).toBeUndefined();
    expect(redis.read(current)).toBe('new-state');
    expect(redis.read(LEGACY_SOLO_PURGE_KEY)).toBe('done');

    // The migration is one-shot: a later legacy key is left alone.
    redis.write(`${prefix}:board`, 'stray');
    await runDailyMaintenance({
      store: redis.store,
      schedule: async () => 'job',
      now: NOW_DATE,
    });
    expect(redis.read(`${prefix}:board`)).toBe('stray');
  });

  it('counts scheduler failures while retaining recovery flags', async () => {
    const redis = createMemoryRedis(NOW);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let attempts = 0;

    const result = await runDailyMaintenance({
      store: redis.store,
      schedule: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('scheduler offline');
        return `job-${attempts}`;
      },
      now: NOW_DATE,
    });

    expect(attempts).toBe(12);
    expect(result).toEqual({ scheduled: 11, failed: 1, removed: 0 });
    expect(redis.zRange(RECOVERY_KEY, 0, -1, { by: 'rank' })).toHaveLength(12);
  });
  it('repairs the ready and recovery indexes', async () => {
    const redis = createMemoryRedis(NOW);
    const ready: DailyGameTarget = { date: '2026-11-27', difficulty: 'easy' };
    const absent: DailyGameTarget = { date: '2026-11-26', difficulty: 'hard' };
    redis.write(
      dailyGameKey(ready.date, ready.difficulty),
      JSON.stringify(makeGame(ready))
    );
    redis.zAdd(RECOVERY_KEY, {
      member: dailyGameMember(ready.date, ready.difficulty),
      score: NOW,
    });
    redis.zAdd(UPCOMING_KEY, {
      member: dailyGameMember(absent.date, absent.difficulty),
      score: NOW,
    });

    await runDailyMaintenance({
      store: redis.store,
      schedule: async () => 'job',
      now: NOW_DATE,
    });

    const upcoming = redis
      .zRange(UPCOMING_KEY, 0, -1, { by: 'rank' })
      .map((row) => row.member);
    expect(upcoming).toContain(
      dailyGameMember(ready.date, ready.difficulty)
    );
    expect(upcoming).not.toContain(
      dailyGameMember(absent.date, absent.difficulty)
    );
    const recovery = redis
      .zRange(RECOVERY_KEY, 0, -1, { by: 'rank' })
      .map((row) => row.member);
    expect(recovery).not.toContain(
      dailyGameMember(ready.date, ready.difficulty)
    );
  });
});

describe('scheduleDailyGame', () => {
  it('accepts both retention boundaries and the future horizon', async () => {
    const redis = createMemoryRedis(NOW);
    const jobs: Parameters<ScheduleDailyJob>[0][] = [];
    const schedule: ScheduleDailyJob = async (job) => {
      jobs.push(job);
      return 'scheduled';
    };
    const targets: DailyGameTarget[] = [
      { date: '2026-11-15', difficulty: 'easy' },
      { date: '2026-12-01', difficulty: 'hard' },
    ];

    for (const target of targets) {
      await scheduleDailyGame({
        store: redis.store,
        schedule,
        target,
        force: true,
        now: NOW_DATE,
      });
    }

    expect(jobs).toHaveLength(2);
    expect(jobs[0]?.runAt.getTime()).toBe(NOW + 1000);
    expect(jobs[1]?.data).toEqual({
      ...targets[1],
      seed: gameSeed(targets[1] ?? TARGET),
      force: true,
    });
  });

  it('rejects dates outside retention and the horizon', async () => {
    const redis = createMemoryRedis(NOW);
    const schedule = vi.fn(async () => 'scheduled');

    for (const date of ['2026-11-14', '2026-12-02']) {
      await expect(
        scheduleDailyGame({
          store: redis.store,
          schedule,
          target: { date, difficulty: 'easy' },
          force: false,
          now: NOW_DATE,
        })
      ).rejects.toThrow('Choose a date within the retained range or horizon');
    }
    expect(schedule).not.toHaveBeenCalled();
  });
});

describe('schedulePublishedDailyGameRegeneration', () => {
  it('queues forced replacements for every retained published variant', async () => {
    const redis = createMemoryRedis(NOW);
    const targets: DailyGameTarget[] = [
      { date: '2026-11-27', difficulty: 'easy' },
      { date: '2026-11-28', difficulty: 'medium' },
    ];
    for (const target of targets) {
      redis.zAdd(UPCOMING_KEY, {
        member: dailyGameMember(target.date, target.difficulty),
        score: utcDayStart(target.date),
      });
    }
    redis.zAdd(UPCOMING_KEY, {
      member: '2026-11-14:hard',
      score: utcDayStart('2026-11-14'),
    });
    redis.zAdd(UPCOMING_KEY, { member: 'malformed', score: NOW });
    const jobs: Parameters<ScheduleDailyJob>[0][] = [];

    const result = await schedulePublishedDailyGameRegeneration({
      store: redis.store,
      schedule: async (job) => {
        jobs.push(job);
        return `job-${jobs.length}`;
      },
      now: NOW_DATE,
    });

    expect(result).toEqual({ dates: 2, scheduled: 2, failed: 0 });
    expect(jobs.map((job) => job.data)).toEqual(
      targets.map((target) => ({
        ...target,
        seed: `${gameSeed(target)}:all:${NOW}`,
        force: true,
      }))
    );
    expect(jobs.map((job) => job.runAt.getTime())).toEqual([
      NOW + 1000,
      NOW + 2000,
    ]);
    expect(await redis.store.get(BULK_REGENERATION_LOCK_KEY)).toBe('active');
    await expect(
      schedulePublishedDailyGameRegeneration({
        store: redis.store,
        schedule: async () => 'duplicate',
        now: NOW_DATE,
      })
    ).rejects.toThrow('already queued');
  });

  it('does nothing when no published games exist', async () => {
    const redis = createMemoryRedis(NOW);
    const schedule = vi.fn(async () => 'unused');
    await expect(
      schedulePublishedDailyGameRegeneration({
        store: redis.store,
        schedule,
        now: NOW_DATE,
      })
    ).resolves.toEqual({ dates: 0, scheduled: 0, failed: 0 });
    expect(schedule).not.toHaveBeenCalled();
    expect(await redis.store.get(BULK_REGENERATION_LOCK_KEY)).toBeUndefined();
  });
});

describe('scheduleDailyGamesRebuild', () => {
  it('wipes all 17 dates and rebuilds today first', async () => {
    const redis = createMemoryRedis(NOW);
    const seeded: DailyGameTarget[] = [
      { date: '2026-11-28', difficulty: 'easy' },
      { date: '2026-11-15', difficulty: 'hard' },
      { date: '2026-12-01', difficulty: 'medium' },
    ];
    for (const target of seeded) seedStoredTarget(redis, target);
    const jobs: Parameters<ScheduleDailyJob>[0][] = [];

    const result = await scheduleDailyGamesRebuild({
      store: redis.store,
      schedule: async (job) => {
        jobs.push(job);
        return 'job-1';
      },
      now: NOW_DATE,
    });

    const dates = rebuildDates(NOW_DATE);
    const ordered = [
      '2026-11-28',
      ...dates.filter((date) => date > '2026-11-28'),
      ...dates.filter((date) => date < '2026-11-28').reverse(),
    ];
    expect(result).toEqual({ dates: 17, cleared: 51 });
    expect(jobs).toEqual(
      ordered.map((date, index) => ({
        name: 'daily-games-rebuild',
        data: { dates: [date], index: 0, batch: `${NOW}` },
        runAt: new Date(NOW + 30_000 + index * 1000),
      }))
    );
    for (const target of seeded) expectTargetStored(redis, target, false);
    expect(await redis.store.get(BULK_REBUILD_LOCK_KEY)).toBe('active');
  });

  it('keeps every game when rebuild jobs cannot be queued', async () => {
    const redis = createMemoryRedis(NOW);
    const seeded: DailyGameTarget = { date: '2026-11-20', difficulty: 'easy' };
    seedStoredTarget(redis, seeded);

    await expect(
      scheduleDailyGamesRebuild({
        store: redis.store,
        schedule: async () => {
          throw new Error('scheduler offline');
        },
        now: NOW_DATE,
      })
    ).rejects.toThrow('scheduler offline');

    expectTargetStored(redis, seeded, true);
    expect(await redis.store.get(BULK_REBUILD_LOCK_KEY)).toBeUndefined();
  });

  it('still rebuilds when the wipe fails after queueing', async () => {
    const redis = createMemoryRedis(NOW);
    const seeded: DailyGameTarget = { date: '2026-11-20', difficulty: 'easy' };
    seedStoredTarget(redis, seeded);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = vi
      .spyOn(redis.store, 'hKeys')
      .mockRejectedValueOnce(new Error('storage offline'));
    const jobs: Parameters<ScheduleDailyJob>[0][] = [];

    const result = await scheduleDailyGamesRebuild({
      store: redis.store,
      schedule: async (job) => {
        jobs.push(job);
        return 'job';
      },
      now: NOW_DATE,
    });

    expect(result).toEqual({ dates: 17, cleared: 0 });
    expect(jobs).toHaveLength(17);
    expectTargetStored(redis, seeded, true);
    failing.mockRestore();
  });

  it('refuses a second rebuild while the lock is held', async () => {
    const redis = createMemoryRedis(NOW);
    const options = {
      store: redis.store,
      schedule: async () => 'job-1',
      now: NOW_DATE,
    };

    await scheduleDailyGamesRebuild(options);
    await expect(scheduleDailyGamesRebuild(options)).rejects.toThrow(
      'already queued'
    );
  });
});

describe('cleanupExpiredGames', () => {
  it('removes expired data outside the generation horizon', async () => {
    const redis = createMemoryRedis(NOW);
    const expired: DailyGameTarget = {
      date: '2026-11-14',
      difficulty: 'hard',
    };
    const retained: DailyGameTarget = {
      date: '2026-11-15',
      difficulty: 'medium',
    };
    const upcoming: DailyGameTarget = {
      date: '2026-12-01',
      difficulty: 'easy',
    };
    for (const target of [expired, retained, upcoming]) {
      seedStoredTarget(redis, target);
    }

    expect(await cleanupExpiredGames(redis.store, NOW_DATE)).toBe(1);

    expectTargetStored(redis, expired, false);
    expectTargetStored(redis, retained, true);
    expectTargetStored(redis, upcoming, true);
  });

  it('caps each cleanup pass at fifty registry members', async () => {
    const redis = createMemoryRedis(NOW);
    const targets: DailyGameTarget[] = [];
    for (let offset = 14; offset <= 32; offset += 1) {
      for (const difficulty of DIFFICULTIES) {
        targets.push({ date: addUtcDate(TARGET.date, -offset), difficulty });
      }
    }
    for (const target of targets) {
      redis.zAdd(REGISTRY_KEY, {
        member: dailyGameMember(target.date, target.difficulty),
        score: utcDayStart(target.date),
      });
    }

    expect(await cleanupExpiredGames(redis.store, NOW_DATE)).toBe(
      CLEANUP_BATCH_SIZE
    );
    expect(redis.zRange(REGISTRY_KEY, 0, -1, { by: 'rank' })).toHaveLength(7);
    expect(await cleanupExpiredGames(redis.store, NOW_DATE)).toBe(7);
    expect(redis.zRange(REGISTRY_KEY, 0, -1, { by: 'rank' })).toEqual([]);
  });

  it('does not clean a target with an active generation lock', async () => {
    const redis = createMemoryRedis(NOW);
    const expired: DailyGameTarget = {
      date: '2026-11-14',
      difficulty: 'easy',
    };
    seedStoredTarget(redis, expired);
    const lockKey = generationLockKey(expired.date, expired.difficulty);
    redis.write(lockKey, 'active-owner');

    expect(await cleanupExpiredGames(redis.store, NOW_DATE)).toBe(0);
    expectTargetStored(redis, expired, true);
    expect(redis.read(lockKey)).toBe('active-owner');
  });
});
