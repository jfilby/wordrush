import {
  dailyGameTargets,
  rebuildDates,
  utcDate,
  type DailyGameTarget,
} from '../../../shared/dailyGame';
import {
  cleanupExpiredGames,
  clearAllDailyGames,
  flagRecovery,
  gameSeed,
  isRetainedDate,
  missingDailyGames,
  publishedDailyGameTargets,
  purgeLegacySoloState,
  recoverableTargets,
  registerTargets,
  type DailyGameRedis,
} from './storage';
import type { DailyGameTaskData, DailyGamesRebuildTaskData } from './types';

export type ScheduleDailyJob = (job: {
  name: string;
  data: DailyGameTaskData | DailyGamesRebuildTaskData;
  runAt: Date;
}) => Promise<string>;

export const BULK_REGENERATION_LOCK_KEY = 'games:lock:regenerate-all';
const BULK_REGENERATION_LOCK_SECONDS = 600;
export const BULK_REBUILD_LOCK_KEY = 'games:lock:rebuild-all';
const BULK_REBUILD_LOCK_SECONDS = 30 * 60;

type MaintenanceOptions = {
  store: DailyGameRedis;
  schedule: ScheduleDailyJob;
  now?: Date;
};

const sameTarget = (a: DailyGameTarget, b: DailyGameTarget): boolean =>
  a.date === b.date && a.difficulty === b.difficulty;

/** Scans a fixed horizon and delegates slow work to one-off scheduler jobs. */
export const runDailyMaintenance = async (
  options: MaintenanceOptions
): Promise<{ scheduled: number; failed: number; removed: number }> => {
  const now = options.now ?? new Date();
  const targets = dailyGameTargets(now);
  await registerTargets(options.store, targets);
  const missing = await missingDailyGames(options.store, now);
  const recovery = await recoverableTargets(options.store, now);
  const queued = [
    ...missing,
    ...recovery.filter(
      (target) => !missing.some((item) => sameTarget(item, target))
    ),
  ];

  const results = await Promise.allSettled(
    queued.map(async (target, index) => {
      await flagRecovery(options.store, target, now.getTime() + index);
      await options.schedule({
        name: 'daily-game-generation',
        data: {
          ...target,
          seed: gameSeed(target),
          force: false,
        },
        runAt: new Date(now.getTime() + index * 1000),
      });
    })
  );
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error('Could not schedule daily game generation', result.reason);
    }
  }

  let removed = 0;
  try {
    removed = await cleanupExpiredGames(options.store, now);
  } catch (error) {
    console.error('Daily game retention cleanup failed', error);
  }
  try {
    if (await purgeLegacySoloState(options.store, now)) {
      console.info('Purged legacy shared solo state');
    }
  } catch (error) {
    console.error('Legacy solo state cleanup failed', error);
  }
  return {
    scheduled: results.filter((result) => result.status === 'fulfilled').length,
    failed: results.filter((result) => result.status === 'rejected').length,
    removed,
  };
};

export const scheduleDailyGame = async (options: {
  store: DailyGameRedis;
  schedule: ScheduleDailyJob;
  target: DailyGameTarget;
  force: boolean;
  seed?: string;
  now?: Date;
}): Promise<void> => {
  const now = options.now ?? new Date();
  if (!isRetainedDate(options.target.date, now)) {
    throw new Error('Choose a date within the retained range or horizon');
  }
  await options.schedule({
    name: 'daily-game-generation',
    data: {
      ...options.target,
      seed: options.seed ?? gameSeed(options.target),
      force: options.force,
    },
    runAt: new Date(now.getTime() + 1000),
  });
};

/** Queues forced replacements for every currently published variant. */
export const schedulePublishedDailyGameRegeneration = async (options: {
  store: DailyGameRedis;
  schedule: ScheduleDailyJob;
  now?: Date;
}): Promise<{ dates: number; scheduled: number; failed: number }> => {
  const now = options.now ?? new Date();
  const targets = (await publishedDailyGameTargets(options.store)).filter(
    (target) => isRetainedDate(target.date, now)
  );
  if (targets.length === 0) return { dates: 0, scheduled: 0, failed: 0 };

  const lock = await options.store.set(BULK_REGENERATION_LOCK_KEY, 'active', {
    nx: true,
    expiration: new Date(now.getTime() + BULK_REGENERATION_LOCK_SECONDS * 1000),
  });
  if (lock !== 'OK') throw new Error('Bulk regeneration is already queued');

  const batch = now.getTime();
  const results = await Promise.allSettled(
    targets.map(async (target, index) => {
      await options.schedule({
        name: 'daily-game-generation',
        data: {
          ...target,
          seed: `${gameSeed(target)}:all:${batch}`,
          force: true,
        },
        runAt: new Date(now.getTime() + (index + 1) * 1000),
      });
    })
  );
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error('Could not schedule bulk game regeneration', result.reason);
    }
  }
  return {
    dates: new Set(targets.map((target) => target.date)).size,
    scheduled: results.filter((result) => result.status === 'fulfilled').length,
    failed: results.filter((result) => result.status === 'rejected').length,
  };
};

/**
 * Wipes every retained and upcoming game, then queues a rebuild chain.
 * Today is rebuilt first so the current puzzle returns quickly.
 */
export const scheduleDailyGamesRebuild = async (options: {
  store: DailyGameRedis;
  schedule: ScheduleDailyJob;
  now?: Date;
}): Promise<{ dates: number; cleared: number }> => {
  const now = options.now ?? new Date();
  const lock = await options.store.set(BULK_REBUILD_LOCK_KEY, 'active', {
    nx: true,
    expiration: new Date(now.getTime() + BULK_REBUILD_LOCK_SECONDS * 1000),
  });
  if (lock !== 'OK') throw new Error('A daily game rebuild is already queued');

  try {
    const dates = rebuildDates(now);
    const today = utcDate(now);
    const ordered = [
      today,
      ...dates.filter((date) => date > today),
      ...dates.filter((date) => date < today).reverse(),
    ];
    const { cleared } = await clearAllDailyGames(options.store, now);
    await options.schedule({
      name: 'daily-games-rebuild',
      data: { dates: ordered, index: 0, batch: `${now.getTime()}` },
      runAt: new Date(now.getTime() + 1000),
    });
    return { dates: ordered.length, cleared };
  } catch (error) {
    await options.store.del(BULK_REBUILD_LOCK_KEY).catch(() => undefined);
    throw error;
  }
};
