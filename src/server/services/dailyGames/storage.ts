import { randomUUID } from 'node:crypto';
import type { RedisClient, TxClientLike } from '@devvit/web/server';
import {
  DAILY_GAME_VERSION,
  addUtcDate,
  dailyGameAnswers,
  dailyGameId,
  dailyGameKey,
  dailyGameMember,
  entryReuseDates,
  generationKey,
  generationLockKey,
  generationHorizon,
  GENERATION_HORIZON_DAYS,
  isUtcDate,
  parseDailyGame,
  parseDailyGameMember,
  parseGenerationState,
  rebuildDates,
  retentionStart,
  utcDate,
  utcDayStart,
  type DailyGame,
  type DailyGameTarget,
  type GenerationState,
} from '../../../shared/dailyGame';
import { DIFFICULTIES, type Difficulty } from '../../../shared/difficulty';
import { aiDailyLeaderboardKeys } from '../../../shared/leaderboard';
import { aiLeaderboardPlayerIds } from '../leaderboard/store';

export const UPCOMING_KEY = 'games:upcoming';
export const REGISTRY_KEY = 'games:registry';
export const RECOVERY_KEY = 'games:recovery';
export const GENERATION_LOCK_SECONDS = 120;
export const CLEANUP_BATCH_SIZE = 50;

export type DailyGameRedis = Pick<
  RedisClient,
  | 'get'
  | 'set'
  | 'del'
  | 'mGet'
  | 'watch'
  | 'hKeys'
  | 'zAdd'
  | 'zRange'
  | 'zRem'
>;

export type PublishResult = 'published' | 'conflict';

const memberOf = (target: DailyGameTarget): string =>
  dailyGameMember(target.date, target.difficulty);

const statePrefix = (target: DailyGameTarget): string =>
  `games:state:${target.date}:${target.difficulty}`;

const stateKeys = (target: DailyGameTarget, players: string[]): string[] => {
  const prefix = statePrefix(target);
  return [
    `${prefix}:players`,
    `${prefix}:scores`,
    `${prefix}:names`,
    ...players.flatMap((player) => [
      `${prefix}:user:${player}:board`,
      `${prefix}:user:${player}:attempt`,
      `${prefix}:user:${player}:attempt:wordrush-ai`,
      `${prefix}:user:${player}:lock`,
    ]),
    // Legacy keys from when every player shared one board.
    `${prefix}:board`,
    `${prefix}:lock`,
    `${prefix}:attempt:wordrush-ai`,
    ...players.map((player) => `${prefix}:attempt:${player}`),
  ];
};

const unique = (keys: string[]): string[] => [...new Set(keys)];

/** A lost WATCH yields no replies; clients report null or an empty array. */
const transactionAborted = (result: unknown): boolean =>
  result === null || (Array.isArray(result) && result.length === 0);

export const LEGACY_SOLO_PURGE_KEY = 'games:state:legacy-solo-purge:v1';

/** The 14 retained dates, which are the only dates players can have state. */
const retainedTargets = (now: Date): DailyGameTarget[] => {
  const end = utcDate(now);
  const targets: DailyGameTarget[] = [];
  for (
    let date = retentionStart(now);
    date <= end;
    date = addUtcDate(date, 1)
  ) {
    for (const difficulty of DIFFICULTIES) {
      targets.push({ date, difficulty });
    }
  }
  return targets;
};

/**
 * Deletes the shared keys from when every player had one board, once.
 * Per-player keys never match these shapes and are left alone.
 */
export const purgeLegacySoloState = async (
  store: DailyGameRedis,
  now: Date
): Promise<boolean> => {
  if ((await store.get(LEGACY_SOLO_PURGE_KEY)) !== undefined) return false;
  for (const target of retainedTargets(now)) {
    const prefix = statePrefix(target);
    const players = unique([
      ...(await store.hKeys(`${prefix}:players`)),
      ...(await aiLeaderboardPlayerIds(store, target.date, target.difficulty)),
    ]);
    await store.del(
      `${prefix}:board`,
      `${prefix}:lock`,
      `${prefix}:attempt:wordrush-ai`,
      ...players.map((player) => `${prefix}:attempt:${player}`)
    );
  }
  await store.set(LEGACY_SOLO_PURGE_KEY, 'done');
  return true;
};

const emptyState = (
  target: DailyGameTarget,
  seed: string
): GenerationState => ({
  status: 'missing',
  date: target.date,
  difficulty: target.difficulty,
  version: DAILY_GAME_VERSION,
  seed,
  attempts: 0,
  startedAt: null,
  finishedAt: null,
  error: null,
});

export const gameSeed = (target: DailyGameTarget): string =>
  `${target.date}:${target.difficulty}:v${DAILY_GAME_VERSION}`;

export const loadDailyGame = async (
  store: DailyGameRedis,
  date: string,
  difficulty: Difficulty
): Promise<DailyGame | null> =>
  parseDailyGame(await store.get(dailyGameKey(date, difficulty)));

/** Every other variant whose answers are unavailable to `target`. */
const nearbyGameKeys = (target: DailyGameTarget): string[] => {
  const own = dailyGameKey(target.date, target.difficulty);
  return entryReuseDates(target.date)
    .flatMap((date) =>
      DIFFICULTIES.map((difficulty) => dailyGameKey(date, difficulty))
    )
    .filter((key) => key !== own);
};

const answersIn = async (
  store: DailyGameRedis,
  keys: readonly string[]
): Promise<Set<string>> => {
  const values = await store.mGet([...keys]);
  const answers = new Set<string>();
  for (const value of values) {
    const game = parseDailyGame(value ?? undefined);
    if (game === null) continue;
    for (const answer of dailyGameAnswers(game)) answers.add(answer);
  }
  return answers;
};

/** Answers used by games in the 10-day reuse window, excluding the target. */
export const recentlyUsedAnswers = async (
  store: DailyGameRedis,
  target: DailyGameTarget
): Promise<ReadonlySet<string>> => answersIn(store, nearbyGameKeys(target));

export const loadGenerationState = async (
  store: DailyGameRedis,
  target: DailyGameTarget
): Promise<GenerationState | null> =>
  parseGenerationState(
    await store.get(generationKey(target.date, target.difficulty))
  );

/** SET NX with an expiry is one atomic Redis operation. */
export const acquireGenerationLock = async (
  store: DailyGameRedis,
  target: DailyGameTarget,
  now: number
): Promise<string | null> => {
  const token = randomUUID();
  const result = await store.set(
    generationLockKey(target.date, target.difficulty),
    token,
    {
      nx: true,
      expiration: new Date(now + GENERATION_LOCK_SECONDS * 1000),
    }
  );
  return result === 'OK' ? token : null;
};

/** WATCH makes the delete conditional on this worker still owning the lock. */
const watchOwnedLock = async (
  store: DailyGameRedis,
  target: DailyGameTarget,
  token: string
): Promise<TxClientLike | null> => {
  const key = generationLockKey(target.date, target.difficulty);
  const tx = await store.watch(key);
  if ((await store.get(key)) === token) return tx;
  await tx.unwatch();
  return null;
};

export const releaseGenerationLock = async (
  store: DailyGameRedis,
  target: DailyGameTarget,
  token: string
): Promise<void> => {
  const tx = await watchOwnedLock(store, target, token);
  if (tx === null) return;
  await tx.multi();
  await tx.del(generationLockKey(target.date, target.difficulty));
  await tx.exec();
};

export const markGenerating = async (
  store: DailyGameRedis,
  target: DailyGameTarget,
  token: string,
  now: number
): Promise<GenerationState | null> => {
  const previous =
    (await loadGenerationState(store, target)) ??
    emptyState(target, gameSeed(target));
  const state: GenerationState = {
    ...previous,
    status: 'generating',
    version: DAILY_GAME_VERSION,
    attempts: previous.attempts + 1,
    startedAt: now,
    finishedAt: null,
    error: null,
  };
  const key = generationKey(target.date, target.difficulty);
  const tx = await watchOwnedLock(store, target, token);
  if (tx === null) return null;
  await tx.watch(key);
  await tx.multi();
  await tx.set(key, JSON.stringify(state));
  await tx.zAdd(REGISTRY_KEY, {
    member: memberOf(target),
    score: utcDayStart(target.date),
  });
  const result = await tx.exec();
  return transactionAborted(result) ? null : state;
};

export const markFailed = async (
  store: DailyGameRedis,
  target: DailyGameTarget,
  token: string,
  error: unknown,
  now: number
): Promise<void> => {
  const previous =
    (await loadGenerationState(store, target)) ??
    emptyState(target, gameSeed(target));
  const state: GenerationState = {
    ...previous,
    status: 'failed',
    finishedAt: now,
    error:
      error instanceof Error
        ? error.message.slice(0, 500)
        : 'Generation failed',
  };
  const key = generationKey(target.date, target.difficulty);
  const tx = await watchOwnedLock(store, target, token);
  if (tx === null) return;
  await tx.watch(key);
  await tx.multi();
  await tx.set(key, JSON.stringify(state));
  await tx.del(generationLockKey(target.date, target.difficulty));
  await tx.exec();
};

/**
 * Publishes the game, ready status, indexes, and state reset atomically.
 * A failed WATCH never exposes a partially written game.
 */
export const publishDailyGame = async (
  store: DailyGameRedis,
  game: DailyGame,
  token: string,
  now: number
): Promise<PublishResult> => {
  const target = { date: game.date, difficulty: game.difficulty };
  const gameKey = dailyGameKey(target.date, target.difficulty);
  const statusKey = generationKey(target.date, target.difficulty);
  const lockKey = generationLockKey(target.date, target.difficulty);
  const prefix = statePrefix(target);
  const players = unique([
    ...(await store.hKeys(`${prefix}:players`)),
    ...(await aiLeaderboardPlayerIds(store, target.date, target.difficulty)),
  ]);
  const resetKeys = unique([
    ...stateKeys(target, players),
    ...aiDailyLeaderboardKeys(target.date, target.difficulty, players),
  ]);
  const previous =
    (await loadGenerationState(store, target)) ?? emptyState(target, game.seed);
  const state: GenerationState = {
    status: 'ready',
    date: target.date,
    difficulty: target.difficulty,
    version: DAILY_GAME_VERSION,
    seed: game.seed,
    attempts: previous.attempts,
    startedAt: previous.startedAt ?? game.generatedAt,
    finishedAt: now,
    error: null,
  };
  const tx = await watchOwnedLock(store, target, token);
  if (tx === null) return 'conflict';
  const nearbyKeys = nearbyGameKeys(target);
  // Only watched keys whose prior value drives this transaction belong here.
  // The global indexes are write-only, so watching them would abort unrelated
  // publishes, including bulk regenerations.
  await tx.watch(...nearbyKeys, gameKey, statusKey, ...resetKeys);
  const used = await answersIn(store, nearbyKeys);
  // WATCH makes the reuse check atomic with the publish.
  if (dailyGameAnswers(game).some((answer) => used.has(answer))) {
    await tx.unwatch();
    return 'conflict';
  }
  const serialized = JSON.stringify(game);
  await tx.multi();
  if (resetKeys.length > 0) await tx.del(...resetKeys);
  await tx.set(gameKey, serialized);
  await tx.zAdd(UPCOMING_KEY, {
    member: memberOf(target),
    score: utcDayStart(target.date),
  });
  await tx.zAdd(REGISTRY_KEY, {
    member: memberOf(target),
    score: utcDayStart(target.date),
  });
  await tx.set(statusKey, JSON.stringify(state));
  await tx.zRem(RECOVERY_KEY, [memberOf(target)]);
  await tx.del(lockKey);
  try {
    await tx.exec();
  } catch (error) {
    await tx.unwatch().catch(() => undefined);
    console.error('Daily game publish transaction failed', error);
  }
  // EXEC abort reporting varies by client version; the game key is the source
  // of truth, so a lost WATCH is never mistaken for a successful publish.
  return (await store.get(gameKey)) === serialized ? 'published' : 'conflict';
};

export const registerTargets = async (
  store: DailyGameRedis,
  targets: readonly DailyGameTarget[]
): Promise<void> => {
  if (targets.length === 0) return;
  await store.zAdd(
    REGISTRY_KEY,
    ...targets.map((target) => ({
      member: memberOf(target),
      score: utcDayStart(target.date),
    }))
  );
};

export const publishedDailyGameTargets = async (
  store: DailyGameRedis
): Promise<DailyGameTarget[]> => {
  const rows = await store.zRange(UPCOMING_KEY, 0, -1, { by: 'rank' });
  const order = new Map(
    DIFFICULTIES.map((difficulty, index) => [difficulty, index])
  );
  return rows
    .flatMap((row) => {
      const target = parseDailyGameMember(row.member);
      return target === null ? [] : [target];
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (order.get(a.difficulty) ?? 0) - (order.get(b.difficulty) ?? 0)
    );
};

export type DailyGameScan = {
  missing: DailyGameTarget[];
  ready: DailyGameTarget[];
};

/** Reads a target list once, splitting valid stored games from missing ones. */
export const scanDailyGames = async (
  store: DailyGameRedis,
  targets: readonly DailyGameTarget[]
): Promise<DailyGameScan> => {
  const values = await store.mGet(
    targets.map((target) => dailyGameKey(target.date, target.difficulty))
  );
  const missing: DailyGameTarget[] = [];
  const ready: DailyGameTarget[] = [];
  targets.forEach((target, index) => {
    const game = parseDailyGame(values[index] ?? undefined);
    (game === null ? missing : ready).push(target);
  });
  return { missing, ready };
};

export const missingDailyGames = async (
  store: DailyGameRedis,
  now: Date
): Promise<DailyGameTarget[]> => {
  const targets = generationHorizon(now).flatMap((date) =>
    DIFFICULTIES.map((difficulty) => ({ date, difficulty }))
  );
  return (await scanDailyGames(store, targets)).missing;
};

/** The 14 retained dates plus the three upcoming dates. */
const windowTargets = (now: Date): DailyGameTarget[] =>
  rebuildDates(now).flatMap((date) =>
    DIFFICULTIES.map((difficulty) => ({ date, difficulty }))
  );

/**
 * Reconciles the ready and recovery indexes with the stored games. This
 * repairs missing derived keys and drops stale ready or recovery members.
 */
export const repairDailyIndexes = async (
  store: DailyGameRedis,
  now: Date = new Date()
): Promise<number> => {
  const targets = windowTargets(now);
  const { missing, ready } = await scanDailyGames(store, targets);
  const rows = (list: readonly DailyGameTarget[]) =>
    list.map((target) => ({
      member: memberOf(target),
      score: utcDayStart(target.date),
    }));
  if (ready.length > 0) {
    await store.zAdd(REGISTRY_KEY, ...rows(ready));
    await store.zAdd(UPCOMING_KEY, ...rows(ready));
    await store.zRem(
      RECOVERY_KEY,
      ready.map((target) => memberOf(target))
    );
  }
  if (missing.length > 0) {
    await store.zRem(
      UPCOMING_KEY,
      missing.map((target) => memberOf(target))
    );
  }
  return ready.length + missing.length;
};

/** Player reads only flag recovery; they never invoke generation. */
export const flagRecovery = async (
  store: DailyGameRedis,
  target: DailyGameTarget,
  now: number
): Promise<void> => {
  await store.zAdd(RECOVERY_KEY, {
    member: memberOf(target),
    score: now,
  });
};

export const recoverableTargets = async (
  store: DailyGameRedis,
  now: Date
): Promise<DailyGameTarget[]> => {
  const rows = await store.zRange(RECOVERY_KEY, 0, 99, { by: 'rank' });
  const today = utcDate(now);
  return rows.flatMap((row) => {
    const target = parseDailyGameMember(row.member);
    return target !== null && target.date === today ? [target] : [];
  });
};

/** Deletes all retained and upcoming games, their status, and player state. */
export const clearAllDailyGames = async (
  store: DailyGameRedis,
  now: Date
): Promise<{ targets: number; cleared: number }> => {
  const targets = rebuildDates(now).flatMap((date) =>
    DIFFICULTIES.map((difficulty) => ({ date, difficulty }))
  );
  let cleared = 0;
  for (const target of targets) {
    const prefix = statePrefix(target);
    const players = unique([
      ...(await store.hKeys(`${prefix}:players`)),
      ...(await aiLeaderboardPlayerIds(store, target.date, target.difficulty)),
    ]);
    const keys = unique([
      dailyGameKey(target.date, target.difficulty),
      generationKey(target.date, target.difficulty),
      generationLockKey(target.date, target.difficulty),
      ...stateKeys(target, players),
      ...aiDailyLeaderboardKeys(target.date, target.difficulty, players),
    ]);
    const tx = await store.watch(
      ...keys,
      UPCOMING_KEY,
      REGISTRY_KEY,
      RECOVERY_KEY
    );
    await tx.multi();
    await tx.del(...keys);
    await tx.zRem(UPCOMING_KEY, [memberOf(target)]);
    await tx.zRem(REGISTRY_KEY, [memberOf(target)]);
    await tx.zRem(RECOVERY_KEY, [memberOf(target)]);
    if (!transactionAborted(await tx.exec())) cleared += 1;
  }
  return { targets: targets.length, cleared };
};

/** Deletes dates older than today minus 13, independently of the horizon. */
export const cleanupExpiredGames = async (
  store: DailyGameRedis,
  now: Date
): Promise<number> => {
  const cutoff = utcDayStart(retentionStart(now)) - 1;
  const rows = await store.zRange(REGISTRY_KEY, '-inf', cutoff, {
    by: 'score',
    limit: { offset: 0, count: CLEANUP_BATCH_SIZE },
  });
  let removed = 0;
  for (const row of rows) {
    const target = parseDailyGameMember(row.member);
    if (target === null) {
      await store.zRem(REGISTRY_KEY, [row.member]);
      continue;
    }
    const prefix = statePrefix(target);
    const lock = generationLockKey(target.date, target.difficulty);
    const watched = await store.watch(lock);
    if ((await store.get(lock)) !== undefined) {
      await watched.unwatch();
      continue;
    }
    const players = await store.hKeys(`${prefix}:players`);
    const keys = [
      dailyGameKey(target.date, target.difficulty),
      generationKey(target.date, target.difficulty),
      ...stateKeys(target, players),
    ];
    const tx = watched;
    await tx.watch(UPCOMING_KEY, REGISTRY_KEY, RECOVERY_KEY, ...keys);
    await tx.multi();
    await tx.del(...unique(keys));
    await tx.zRem(UPCOMING_KEY, [memberOf(target)]);
    await tx.zRem(REGISTRY_KEY, [memberOf(target)]);
    await tx.zRem(RECOVERY_KEY, [memberOf(target)]);
    if (!transactionAborted(await tx.exec())) removed += 1;
  }
  return removed;
};

export const isRetainedDate = (date: string, now: Date): boolean =>
  isUtcDate(date) &&
  date >= retentionStart(now) &&
  date <= addUtcDate(utcDate(now), GENERATION_HORIZON_DAYS);

export const expectedGameId = dailyGameId;
