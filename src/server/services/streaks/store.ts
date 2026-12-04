import type { RedisClient } from '@devvit/web/server';
import {
  advanceStreak,
  buildStreakView,
  dateInTimeZone,
  DEFAULT_TIME_ZONE,
  isValidTimeZone,
  parseStreakState,
  streakStateFields,
  type StreakState,
  type StreakView,
} from '../../../shared/streak';

export type StreakRedis = Pick<RedisClient, 'hGetAll' | 'hSet' | 'watch'>;

export const streakKey = (userId: string): string => `streak:player:${userId}`;

/** Picks the first usable timezone from an ordered list of candidates. */
const resolveTimeZone = (
  ...candidates: (string | undefined)[]
): string => {
  for (const candidate of candidates) {
    if (isValidTimeZone(candidate)) return candidate;
  }
  return DEFAULT_TIME_ZONE;
};

const readState = async (
  store: StreakRedis,
  userId: string
): Promise<StreakState> =>
  parseStreakState(await store.hGetAll(streakKey(userId)));

/** Stores a player's latest timezone so match completions can reuse it. */
export const rememberTimeZone = async (
  store: StreakRedis,
  userId: string,
  timeZone: string | undefined
): Promise<void> => {
  if (!isValidTimeZone(timeZone)) return;
  const state = await readState(store, userId);
  if (state.timeZone === timeZone) return;
  await store.hSet(streakKey(userId), { timeZone });
};

/** Reads a streak view, refreshing the stored timezone when it changed. */
export const loadStreak = async (
  store: StreakRedis,
  userId: string,
  timeZone?: string,
  now: number = Date.now()
): Promise<StreakView> => {
  const state = await readState(store, userId);
  const zone = resolveTimeZone(timeZone, state.timeZone);
  if (isValidTimeZone(timeZone) && state.timeZone !== timeZone) {
    await store.hSet(streakKey(userId), { timeZone });
  }
  return buildStreakView(state, now, zone);
};

export type RecordStreakParams = {
  store: StreakRedis;
  userId: string;
  completedAt: number;
  /** The acting player's timezone, when the request carries one. */
  timeZone?: string;
  /** Used for another player when their own timezone is not stored yet. */
  fallbackTimeZone?: string;
};

/**
 * Atomically applies one completed game. Replays for the same day are
 * idempotent, and a conflict retries against the freshly stored state.
 */
export const recordStreakCompletion = async (
  params: RecordStreakParams
): Promise<StreakView> => {
  const { store, userId, completedAt } = params;
  if (!Number.isFinite(completedAt) || completedAt <= 0) {
    return await loadStreak(store, userId, params.timeZone);
  }

  const key = streakKey(userId);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const tx = await store.watch(key);
    const state = parseStreakState(await store.hGetAll(key));
    const zone = resolveTimeZone(
      params.timeZone,
      state.timeZone,
      params.fallbackTimeZone
    );
    const localDate = dateInTimeZone(completedAt, zone);
    const advanced = advanceStreak(state, localDate, zone, completedAt);
    if (!advanced.changed) {
      await tx.unwatch();
      return buildStreakView(advanced.state, completedAt, zone);
    }
    await tx.multi();
    await tx.hSet(key, streakStateFields(advanced.state));
    if ((await tx.exec()) !== null) {
      return buildStreakView(advanced.state, completedAt, zone);
    }
  }

  // Streaks are best effort: a persistent race still reports stored state.
  const state = await readState(store, userId);
  return buildStreakView(
    state,
    completedAt,
    resolveTimeZone(params.timeZone, state.timeZone, params.fallbackTimeZone)
  );
};
