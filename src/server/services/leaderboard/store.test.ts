import { describe, expect, it } from 'vitest';
import type {
  SetOptions,
  TxClientLike,
  ZRangeOptions,
} from '@devvit/web/server';
import {
  aiDayKey,
  aiFirstOpenKey,
  aiResultKey,
  encodeAiDayMember,
} from '../../../shared/leaderboard';
import {
  ensureAiFirstOpen,
  getAiDailyLeaderboard,
  aiLeaderboardPlayerIds,
  readAiResult,
  recordAiResult,
  type LeaderboardRedis,
} from './store';

const DATE = '2026-11-14';
const DIFFICULTY = 'easy';

type Member = { member: string; score: number };

const createStore = () => {
  const strings = new Map<string, string>();
  const zsets = new Map<string, Map<string, number>>();
  const versions = new Map<string, number>();

  const bump = (key: string): void => {
    versions.set(key, (versions.get(key) ?? 0) + 1);
  };
  const zset = (key: string): Map<string, number> => {
    const current = zsets.get(key);
    if (current !== undefined) return current;
    const next = new Map<string, number>();
    zsets.set(key, next);
    return next;
  };
  const zAdd = (key: string, ...members: Member[]): number => {
    const set = zset(key);
    for (const member of members) set.set(member.member, member.score);
    bump(key);
    return members.length;
  };
  const zRange = (
    key: string,
    start: number | string,
    stop: number | string,
    options?: ZRangeOptions
  ): Member[] => {
    let rows = [...zset(key).entries()]
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => a.score - b.score || a.member.localeCompare(b.member));
    if (options?.by === 'lex') {
      const lower =
        typeof start === 'string' && start !== '-'
          ? start.replace(/^[[(]/, '')
          : null;
      const upper =
        typeof stop === 'string' && stop !== '+'
          ? stop.replace(/^[[(]/, '')
          : null;
      if (lower !== null) rows = rows.filter((row) => row.member >= lower);
      if (upper !== null) rows = rows.filter((row) => row.member <= upper);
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
  };
  const write = (
    key: string,
    value: string,
    options?: SetOptions
  ): 'OK' => {
    if (options?.nx === true && strings.has(key)) return 'OK';
    strings.set(key, value);
    bump(key);
    return 'OK';
  };
  const remove = (key: string): void => {
    strings.delete(key);
    zsets.delete(key);
    bump(key);
  };

  const watch = async (...keys: string[]): Promise<TxClientLike> => {
    const watched = new Map(
      keys.map((key) => [key, versions.get(key) ?? 0])
    );
    let commands: (() => unknown)[] = [];
    let active = false;
    const tx: TxClientLike = Object.assign(Object.create(null), {
      watch: async (...next: string[]) => {
        for (const key of next) {
          watched.set(key, versions.get(key) ?? 0);
        }
        return tx;
      },
      unwatch: async () => {
        watched.clear();
        return tx;
      },
      multi: async () => {
        commands = [];
        active = true;
      },
      discard: async () => {
        commands = [];
        active = false;
        watched.clear();
      },
      exec: async () => {
        const conflict = [...watched].some(
          ([key, version]) => (versions.get(key) ?? 0) !== version
        );
        const pending = commands;
        commands = [];
        active = false;
        watched.clear();
        if (conflict) return null;
        return pending.map((command) => command());
      },
      set: async (key: string, value: string, options?: SetOptions) => {
        const command = () => write(key, value, options);
        if (active) commands.push(command);
        else command();
        return tx;
      },
      zAdd: async (key: string, ...members: Member[]) => {
        const command = () => zAdd(key, ...members);
        if (active) commands.push(command);
        else command();
        return tx;
      },
      expire: async () => tx,
    });
    return tx;
  };

  const store: LeaderboardRedis = {
    get: async (key) => strings.get(key),
    set: async (key, value, options) => write(key, value, options),
    hGetAll: async () => ({}),
    hSet: async () => 0,
    zAdd: async (key, ...members) => zAdd(key, ...members),
    zRem: async (key, members) => {
      const set = zset(key);
      let removed = 0;
      for (const member of members) {
        if (set.delete(member)) removed += 1;
      }
      if (removed > 0) bump(key);
      return removed;
    },
    zRange: async (key, start, stop, options) =>
      zRange(key, start, stop, options),
    zRank: async (key, member) => {
      const index = zRange(key, 0, -1, { by: 'rank' }).findIndex(
        (row) => row.member === member
      );
      return index < 0 ? undefined : index;
    },
    watch,
    expire: async () => undefined,
    del: async (...keys) => {
      for (const key of keys) remove(key);
    },
  };

  return { store, strings, zsets };
};

const win = (
  store: LeaderboardRedis,
  userId: string,
  username: string,
  elapsedMs: number,
  score: number
) =>
  recordAiResult({
    store,
    date: DATE,
    difficulty: DIFFICULTY,
    userId,
    username,
    completedAt: 10_000 + elapsedMs,
    elapsedMs,
    score,
    opponentScore: 5,
  });

describe('leaderboard store', () => {
  it('writes the first-open anchor once', async () => {
    const { store, strings } = createStore();
    const first = await ensureAiFirstOpen(
      store,
      DATE,
      DIFFICULTY,
      'u1',
      1_000,
      2_000
    );
    const second = await ensureAiFirstOpen(
      store,
      DATE,
      DIFFICULTY,
      'u1',
      9_999,
      3_000
    );

    expect(first).toBe(1_000);
    expect(second).toBe(1_000);
    expect(strings.get(aiFirstOpenKey(DATE, DIFFICULTY, 'u1'))).toBe('1000');
  });

  it('writes no result for a zero score', async () => {
    const { store, strings, zsets } = createStore();

    const result = await win(store, 'u0', 'zero', 2_000, 0);

    expect(result).toBeNull();
    expect(strings.has(aiResultKey(DATE, DIFFICULTY, 'u0'))).toBe(false);
    expect(zsets.has(aiDayKey(DATE, DIFFICULTY))).toBe(false);
  });

  it('stores one immutable result and only ranks wins', async () => {    const { store } = createStore();
    const first = await win(store, 'u1', 'alice', 5_000, 20);
    const duplicate = await win(store, 'u1', 'alice', 1_000, 30);
    const draw = await recordAiResult({
      store,
      date: DATE,
      difficulty: DIFFICULTY,
      userId: 'u2',
      username: 'bob',
      completedAt: 20_000,
      elapsedMs: 4_000,
      score: 5,
      opponentScore: 5,
    });
    const loss = await recordAiResult({
      store,
      date: DATE,
      difficulty: DIFFICULTY,
      userId: 'u3',
      username: 'cara',
      completedAt: 30_000,
      elapsedMs: 3_000,
      score: 4,
      opponentScore: 5,
    });

    expect(first?.outcome).toBe('win');
    expect(duplicate?.elapsedMs).toBe(5_000);
    expect(draw?.outcome).toBe('draw');
    expect(loss?.outcome).toBe('loss');
    expect(
      await readAiResult(store, DATE, DIFFICULTY, 'u1')
    ).toMatchObject({ elapsedMs: 5_000, score: 20, outcome: 'win' });
    expect(
      await store.zRange(aiDayKey(DATE, DIFFICULTY), '-', '+', {
        by: 'lex',
      })
    ).toEqual([
      {
        member: encodeAiDayMember(5_000, 15_000, 'u1'),
        score: 0,
      },
    ]);
    expect(await aiLeaderboardPlayerIds(store, DATE, DIFFICULTY)).toEqual([
      'u1',
      'u2',
      'u3',
    ]);
    expect(aiResultKey(DATE, DIFFICULTY, 'u2')).toBe(
      'lb:result:ai:2026-11-14:easy:u2'
    );
  });

  it('returns the daily board, viewer row, and unranked outcome', async () => {
    const { store } = createStore();
    await win(store, 'u1', 'alice', 5_000, 20);
    await win(store, 'u2', 'bob', 3_000, 20);

    const bob = await getAiDailyLeaderboard({
      store,
      date: DATE,
      difficulty: DIFFICULTY,
      viewerId: 'u2',
      now: 50_000,
    });
    expect(bob.rows.map((row) => [row.rank, row.username])).toEqual([
      [1, 'bob'],
      [2, 'alice'],
    ]);
    expect(bob.viewerRow).toBeNull();
    expect(bob.viewerResult).toMatchObject({
      outcome: 'win',
      elapsedMs: 3_000,
      rank: 1,
    });

    const cara = await getAiDailyLeaderboard({
      store,
      date: DATE,
      difficulty: DIFFICULTY,
      viewerId: 'u3',
      now: 50_000,
    });
    expect(cara.rows).toHaveLength(2);
    expect(cara.viewerRow).toBeNull();
    expect(cara.viewerResult).toBeNull();
  });

  it('pins a ranked viewer outside the visible rows', async () => {
    const { store } = createStore();
    for (let index = 0; index < 11; index += 1) {
      await win(
        store,
        `u${index}`,
        `player${index}`,
        1_000 + index,
        20
      );
    }

    const viewer = await getAiDailyLeaderboard({
      store,
      date: DATE,
      difficulty: DIFFICULTY,
      viewerId: 'u10',
      now: 50_000,
    });
    expect(viewer.rows).toHaveLength(10);
    expect(viewer.viewerRow).toMatchObject({
      rank: 11,
      username: 'player10',
      isCurrentUser: true,
    });
    expect(viewer.viewerResult?.rank).toBe(11);
  });
});
