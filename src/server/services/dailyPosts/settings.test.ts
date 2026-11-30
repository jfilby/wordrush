import { describe, expect, it } from 'vitest';
import type { DailyPostsRedis } from './settings';
import {
  DAILY_POSTS_ENABLED_KEY,
  loadDailyPostsEnabled,
  setDailyPostsEnabled,
} from './settings';

const createStore = () => {
  const values = new Map<string, string>();
  const store: DailyPostsRedis = {
    get: async (key) => values.get(key),
    set: async (key, value) => {
      values.set(key, value);
      return 'OK';
    },
  };
  return { store, values };
};

describe('daily post settings', () => {
  it('defaults to disabled when the key is missing', async () => {
    const { store } = createStore();
    expect(await loadDailyPostsEnabled(store)).toBe(false);
  });

  it('round-trips the enabled flag', async () => {
    const { store, values } = createStore();
    await setDailyPostsEnabled(store, true);
    expect(values.get(DAILY_POSTS_ENABLED_KEY)).toBe('1');
    expect(await loadDailyPostsEnabled(store)).toBe(true);

    await setDailyPostsEnabled(store, false);
    expect(values.get(DAILY_POSTS_ENABLED_KEY)).toBe('0');
    expect(await loadDailyPostsEnabled(store)).toBe(false);
  });
});
