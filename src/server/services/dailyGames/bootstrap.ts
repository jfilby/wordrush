import { loadCorpusManifest, type CorpusRedis } from '../corpus/store';
import { queueCorpusSeed, type ScheduleCorpusJob } from '../corpus/scheduling';
import { runDailyMaintenance, type ScheduleDailyJob } from './maintenance';
import { cleanupExpiredGames, type DailyGameRedis } from './storage';

type BootstrapOptions = {
  store: DailyGameRedis & CorpusRedis;
  scheduleDaily: ScheduleDailyJob;
  scheduleCorpus: ScheduleCorpusJob;
  now?: Date;
};

/** Seeds first, while keeping retention cleanup independent of generation. */
export const runDailyMaintenanceWhenReady = async (
  options: BootstrapOptions
): Promise<{ scheduled: number; failed: number; removed: number }> => {
  const now = options.now ?? new Date();
  try {
    await queueCorpusSeed({
      store: options.store,
      schedule: options.scheduleCorpus,
      now,
    });
  } catch (error) {
    // A broken seed request must not stop games from the current corpus.
    console.error('Could not queue corpus seeding', error);
  }
  const manifest = await loadCorpusManifest(options.store);
  if (manifest?.status !== 'ready') {
    let removed = 0;
    try {
      removed = await cleanupExpiredGames(options.store, now);
    } catch (error) {
      console.error('Daily game retention cleanup failed', error);
    }
    return { scheduled: 0, failed: 0, removed };
  }
  return await runDailyMaintenance({
    store: options.store,
    schedule: options.scheduleDaily,
    now,
  });
};
