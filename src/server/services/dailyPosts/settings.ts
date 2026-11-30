import type { RedisClient } from '@devvit/web/server';

export const DAILY_POSTS_ENABLED_KEY = 'posts:enabled';

export type DailyPostsRedis = Pick<RedisClient, 'get' | 'set'>;

/** A missing key means disabled, so upgrades do not start posting blindly. */
export const loadDailyPostsEnabled = async (
  store: DailyPostsRedis
): Promise<boolean> => (await store.get(DAILY_POSTS_ENABLED_KEY)) === '1';

export const setDailyPostsEnabled = async (
  store: DailyPostsRedis,
  enabled: boolean
): Promise<void> => {
  await store.set(DAILY_POSTS_ENABLED_KEY, enabled ? '1' : '0');
};
