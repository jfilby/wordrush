import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetOptions } from '@devvit/web/server';
import { dailyPostKey, runDailyPosting, type DailyPostRedis } from './posting';

const NOW = Date.parse('2026-11-30T12:00:00.000Z');
const DATE = '2026-11-30';
const DAY_MS = 24 * 60 * 60 * 1000;

type Stored = { value: string; expiresAt?: number };

const createStore = () => {
  const values = new Map<string, Stored>();
  let now = NOW;

  const purge = (key: string): void => {
    const stored = values.get(key);
    if (stored?.expiresAt !== undefined && stored.expiresAt <= now) {
      values.delete(key);
    }
  };

  const store: DailyPostRedis = {
    get: async (key) => {
      purge(key);
      return values.get(key)?.value;
    },
    set: async (key, value, options?: SetOptions) => {
      purge(key);
      if (options?.nx === true && values.has(key)) return '';
      values.set(key, {
        value: value,
        ...(options?.expiration === undefined
          ? {}
          : { expiresAt: options.expiration.getTime() }),
      });
      return 'OK';
    },
    del: async (...keys) => {
      for (const key of keys) values.delete(key);
    },
  };

  return {
    store,
    values,
    read: (key: string) => store.get(key),
    advanceTo: (time: number) => {
      now = time;
    },
  };
};

const setup = () => {
  const redis = createStore();
  const gameAvailable = vi.fn(
    async (_date: string, _difficulty: string) => true
  );
  let count = 0;
  const approve = vi.fn(async () => undefined);
  const post = vi.fn(async () => ({
    id: `post-${(count += 1)}`,
    approve: approve,
  }));
  return { redis, gameAvailable, post, approve };
};

const run = (
  redis: ReturnType<typeof createStore>,
  gameAvailable: ReturnType<typeof setup>['gameAvailable'],
  post: ReturnType<typeof setup>['post']
) =>
  runDailyPosting({
    store: redis.store,
    gameAvailable,
    post,
    now: new Date(NOW),
    subredditName: 'playwordrush',
  });

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('runDailyPosting', () => {
  it('creates one post per difficulty for the UTC date', async () => {
    const { redis, gameAvailable, post, approve } = setup();

    const result = await run(redis, gameAvailable, post);

    expect(result.created).toEqual(['post-1', 'post-2', 'post-3']);
    expect(result.skipped).toEqual([]);
    expect(result.failed).toEqual([]);
    expect(approve).toHaveBeenCalledTimes(3);
    expect(gameAvailable.mock.calls).toEqual([
      [DATE, 'easy'],
      [DATE, 'medium'],
      [DATE, 'hard'],
    ]);
    expect(post.mock.calls).toEqual([
      [{ difficulty: 'easy', subredditName: 'playwordrush' }],
      [{ difficulty: 'medium', subredditName: 'playwordrush' }],
      [{ difficulty: 'hard', subredditName: 'playwordrush' }],
    ]);
    expect(await redis.read(dailyPostKey(DATE, 'easy'))).toBe('post-1');
    expect(await redis.read(dailyPostKey(DATE, 'hard'))).toBe('post-3');
  });

  it('expires markers after the retention window', async () => {
    const { redis, gameAvailable, post } = setup();

    await run(redis, gameAvailable, post);
    redis.advanceTo(NOW + 15 * DAY_MS);

    expect(await redis.read(dailyPostKey(DATE, 'easy'))).toBeUndefined();
  });

  it('skips difficulties that already have a marker', async () => {
    const { redis, gameAvailable, post } = setup();
    await redis.store.set(dailyPostKey(DATE, 'easy'), 'old-post');

    const result = await run(redis, gameAvailable, post);

    expect(result.skipped).toEqual([
      { difficulty: 'easy', reason: 'already-posted' },
    ]);
    expect(post).toHaveBeenCalledTimes(2);
    expect(await redis.read(dailyPostKey(DATE, 'easy'))).toBe('old-post');
  });

  it('skips missing games without claiming a marker', async () => {
    const { redis, gameAvailable, post } = setup();
    gameAvailable.mockImplementation(async (_date, difficulty) =>
      difficulty !== 'hard'
    );

    const result = await run(redis, gameAvailable, post);

    expect(result.skipped).toEqual([
      { difficulty: 'hard', reason: 'game-unavailable' },
    ]);
    expect(await redis.read(dailyPostKey(DATE, 'hard'))).toBeUndefined();
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('releases a claim when posting fails so a later run retries', async () => {
    const { redis, gameAvailable, post } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    post.mockRejectedValueOnce(new Error('Reddit unavailable'));

    const first = await run(redis, gameAvailable, post);

    expect(first.created).toEqual(['post-1', 'post-2']);
    expect(first.failed).toEqual([
      { difficulty: 'easy', message: 'Reddit unavailable' },
    ]);
    expect(await redis.read(dailyPostKey(DATE, 'easy'))).toBeUndefined();

    const second = await run(redis, gameAvailable, post);

    expect(second.created).toEqual(['post-3']);
  });

  it('treats a lost claim race as already posted', async () => {
    const { redis, gameAvailable, post } = setup();
    const originalSet = redis.store.set.bind(redis.store);
    let calls = 0;
    vi.spyOn(redis.store, 'set').mockImplementation(
      async (key, value, options) => {
        calls += 1;
        if (calls === 1) {
          await originalSet(key, 'winner');
          return '';
        }
        return await originalSet(key, value, options);
      }
    );

    const result = await run(redis, gameAvailable, post);

    expect(result.skipped).toEqual([
      { difficulty: 'easy', reason: 'already-posted' },
    ]);
    expect(post).toHaveBeenCalledTimes(2);
    expect(await redis.read(dailyPostKey(DATE, 'easy'))).toBe('winner');
  });

  it('keeps the marker when confirmation fails after posting', async () => {
    const { redis, gameAvailable, post } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const originalSet = redis.store.set.bind(redis.store);
    let calls = 0;
    vi.spyOn(redis.store, 'set').mockImplementation(
      async (key, value, options) => {
        calls += 1;
        if (calls === 2) throw new Error('Redis write failed');
        return await originalSet(key, value, options);
      }
    );

    const result = await run(redis, gameAvailable, post);

    expect(result.failed).toHaveLength(1);
    expect(
      (await redis.read(dailyPostKey(DATE, 'easy')))?.startsWith('pending:')
    ).toBe(true);
    expect(post).toHaveBeenCalledTimes(3);
  });

  it('keeps the marker when approval fails after posting', async () => {
    const { redis, gameAvailable, post, approve } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    approve.mockRejectedValueOnce(new Error('Approval unavailable'));

    const first = await run(redis, gameAvailable, post);

    expect(first.created).toEqual(['post-2', 'post-3']);
    expect(first.failed).toEqual([
      { difficulty: 'easy', message: 'Approval unavailable' },
    ]);
    expect(
      (await redis.read(dailyPostKey(DATE, 'easy')))?.startsWith('pending:')
    ).toBe(true);

    const second = await run(redis, gameAvailable, post);

    expect(second.skipped).toEqual([
      { difficulty: 'easy', reason: 'already-posted' },
      { difficulty: 'medium', reason: 'already-posted' },
      { difficulty: 'hard', reason: 'already-posted' },
    ]);
    expect(post).toHaveBeenCalledTimes(3);
  });
});
