import { describe, expect, it } from 'vitest';
import type { TxClientLike } from '@devvit/web/server';
import {
  loadStreak,
  recordStreakCompletion,
  rememberTimeZone,
  streakKey,
  type StreakRedis,
} from './store';

const createStore = () => {
  const hashes = new Map<string, Map<string, string>>();
  const versions = new Map<string, number>();
  let conflicts = 0;

  const hashOf = (key: string): Map<string, string> => {
    let hash = hashes.get(key);
    if (hash === undefined) {
      hash = new Map();
      hashes.set(key, hash);
    }
    return hash;
  };
  const bump = (key: string): void => {
    versions.set(key, (versions.get(key) ?? 0) + 1);
  };
  const write = (key: string, values: Record<string, string>): void => {
    const hash = hashOf(key);
    for (const [field, value] of Object.entries(values)) {
      hash.set(field, value);
    }
    bump(key);
  };

  const watch = async (...keys: string[]): Promise<TxClientLike> => {
    const watched = new Map(
      keys.map((key) => [key, versions.get(key) ?? 0])
    );
    let commands: (() => unknown)[] = [];
    let active = false;
    const tx: TxClientLike = Object.assign(Object.create(null), {
      unwatch: async () => {
        watched.clear();
        return tx;
      },
      multi: async () => {
        commands = [];
        active = true;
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
        if (conflicts > 0) {
          conflicts -= 1;
          return null;
        }
        return pending.map((command) => command());
      },
      hSet: async (key: string, values: Record<string, string>) => {
        if (!active) throw new Error('Transaction was not started');
        commands.push(() => write(key, values));
        return tx;
      },
    });
    return tx;
  };

  const store: StreakRedis = {
    hGetAll: async (key) => Object.fromEntries(hashOf(key)),
    hSet: async (key, values) => {
      write(key, values);
      return Object.keys(values).length;
    },
    watch: async (key) => watch(key),
  };

  return {
    store,
    hashes,
    conflictNextExec: () => {
      conflicts = 1;
    },
  };
};

const complete = (
  store: StreakRedis,
  userId: string,
  completedAt: number,
  timeZone?: string,
  fallbackTimeZone?: string
) =>
  recordStreakCompletion({
    store,
    userId,
    completedAt,
    ...(timeZone === undefined ? {} : { timeZone }),
    ...(fallbackTimeZone === undefined ? {} : { fallbackTimeZone }),
  });

const NOON = Date.parse('2026-12-04T12:00:00Z');
const DAY = 86_400_000;

describe('streak store', () => {
  it('counts the first game and ignores a replay that day', async () => {
    const { store, hashes } = createStore();

    const first = await complete(store, 'u1', NOON);
    const replay = await complete(store, 'u1', NOON + 60_000);

    expect(first).toMatchObject({
      currentStreak: 1,
      bestStreak: 1,
      lastPlayedDate: '2026-12-04',
      playedToday: true,
    });
    expect(replay.currentStreak).toBe(1);
    expect(hashes.get(streakKey('u1'))?.get('currentStreak')).toBe('1');
  });

  it('extends consecutive days and resets after a gap', async () => {
    const { store } = createStore();

    const first = await complete(store, 'u1', NOON);
    const second = await complete(store, 'u1', NOON + DAY);
    const skipped = await complete(store, 'u1', NOON + DAY * 3);

    expect(first.currentStreak).toBe(1);
    expect(second).toMatchObject({ currentStreak: 2, bestStreak: 2 });
    expect(skipped).toMatchObject({ currentStreak: 1, bestStreak: 2 });
  });

  it('uses the stored timezone when a request has none', async () => {
    const { store, hashes } = createStore();
    await rememberTimeZone(store, 'u1', 'Asia/Tokyo');

    const view = await complete(
      store,
      'u1',
      Date.parse('2026-12-04T16:00:00Z')
    );

    expect(view.lastPlayedDate).toBe('2026-12-05');
    expect(view.timeZone).toBe('Asia/Tokyo');
    expect(hashes.get(streakKey('u1'))?.get('timeZone')).toBe('Asia/Tokyo');
  });

  it('falls back for an opponent without a stored timezone', async () => {
    const { store } = createStore();

    const view = await complete(
      store,
      'u2',
      Date.parse('2026-12-04T16:00:00Z'),
      undefined,
      'Asia/Tokyo'
    );

    expect(view.lastPlayedDate).toBe('2026-12-05');
    expect(view.timeZone).toBe('Asia/Tokyo');
  });

  it('keeps the stored timezone when the header is invalid', async () => {
    const { store } = createStore();
    await rememberTimeZone(store, 'u1', 'Europe/London');

    const view = await complete(store, 'u1', NOON, 'Not/AZone');

    expect(view.timeZone).toBe('Europe/London');
  });

  it('remembers a new timezone on a read', async () => {
    const { store, hashes } = createStore();

    const view = await loadStreak(store, 'u1', 'America/New_York', NOON);

    expect(view.timeZone).toBe('America/New_York');
    expect(hashes.get(streakKey('u1'))?.get('timeZone')).toBe(
      'America/New_York'
    );
  });

  it('reports zero after a missed day without losing the best', async () => {
    const { store } = createStore();
    await complete(store, 'u1', NOON);
    await complete(store, 'u1', NOON + DAY);

    const view = await loadStreak(store, 'u1', undefined, NOON + DAY * 3);

    expect(view).toMatchObject({
      currentStreak: 0,
      bestStreak: 2,
      lastPlayedDate: '2026-12-05',
    });
  });

  it('retries when a concurrent write wins the transaction', async () => {
    const { store, conflictNextExec } = createStore();
    conflictNextExec();

    const view = await complete(store, 'u1', NOON);

    expect(view.currentStreak).toBe(1);
    expect(view.bestStreak).toBe(1);
  });
});
