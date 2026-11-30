import { Hono } from 'hono';
import {
  context,
  redis,
  scheduler,
  type TaskRequest,
} from '@devvit/web/server';
import { createPost } from '../core/post';
import {
  loadCorpusManifest,
  loadCrosswordCorpus,
  loadSeedCorpus,
  seedCorpusBatch,
  seedCorpusMetadata,
} from '../services/corpus/store';
import { runDailyMaintenanceWhenReady } from '../services/dailyGames/bootstrap';
import { generateDailyGame } from '../services/dailyGames/generation';
import { runDailyMaintenance } from '../services/dailyGames/maintenance';
import { loadDailyGame } from '../services/dailyGames/storage';
import { parseDailyGameTaskData } from '../services/dailyGames/types';
import { runDailyPosting } from '../services/dailyPosts/posting';
import { loadDailyPostsEnabled } from '../services/dailyPosts/settings';
import { generateGame } from '../services/generating/proceduralGame';
import { isRecord } from '../../shared/dailyGame';

export const schedulerRoutes = new Hono();

const corpusTaskData = (value: unknown) => {
  if (!isRecord(value)) return null;
  if (
    typeof value.cursor !== 'number' ||
    !Number.isInteger(value.cursor) ||
    value.cursor < 0 ||
    typeof value.version !== 'number' ||
    !Number.isInteger(value.version) ||
    typeof value.checksum !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.checksum) ||
    typeof value.maintain !== 'boolean'
  ) {
    return null;
  }
  return {
    cursor: value.cursor,
    version: value.version,
    checksum: value.checksum,
    maintain: value.maintain,
  };
};

schedulerRoutes.post('/corpus-seed', async (c) => {
  const body = await c.req.json<TaskRequest>().catch(() => null);
  const data = corpusTaskData(body?.data);
  const metadata = seedCorpusMetadata();
  if (
    data === null ||
    data.version !== metadata.version ||
    data.checksum !== metadata.checksum
  ) {
    return c.json({ status: 'error', message: 'Invalid corpus seed job' }, 400);
  }
  try {
    const result = await seedCorpusBatch({
      store: redis,
      entries: loadSeedCorpus(),
      cursor: data.cursor,
      version: data.version,
      checksum: data.checksum,
    });
    if (data.cursor === 0 || result.done || result.nextCursor % 2500 === 0) {
      console.info('Corpus seed progress', {
        cursor: result.nextCursor,
        count: metadata.count,
        done: result.done,
      });
    }
    if (!result.done) {
      await scheduler.runJob({
        name: 'corpus-seed',
        data: { ...data, cursor: result.nextCursor },
        runAt: new Date(Date.now() + 1000),
      });
    } else if (data.maintain) {
      await runDailyMaintenance({
        store: redis,
        schedule: (job) => scheduler.runJob(job),
      });
    }
    return c.json({ status: 'ok', ...result });
  } catch (error) {
    console.error('Corpus seed batch failed', error);
    return c.json({ status: 'error' }, 500);
  }
});

schedulerRoutes.post('/daily-maintenance', async (c) => {
  try {
    const result = await runDailyMaintenanceWhenReady({
      store: redis,
      scheduleDaily: (job) => scheduler.runJob(job),
      scheduleCorpus: (job) => scheduler.runJob(job),
    });
    return c.json({ status: 'ok', ...result });
  } catch (error) {
    console.error('Daily game maintenance failed', error);
    return c.json({ status: 'error' }, 500);
  }
});

schedulerRoutes.post('/daily-post', async (c) => {
  try {
    if (!(await loadDailyPostsEnabled(redis))) {
      return c.json({ status: 'ok', outcome: 'disabled' });
    }
    const result = await runDailyPosting({
      store: redis,
      gameAvailable: async (date, difficulty) =>
        (await loadDailyGame(redis, date, difficulty)) !== null,
      post: (input) => createPost(input),
      subredditName: context.subredditName,
    });
    if (result.created.length > 0 || result.failed.length > 0) {
      console.info('Daily posts', result);
    }
    return c.json({ status: 'ok', ...result });
  } catch (error) {
    console.error('Daily posting failed', error);
    return c.json({ status: 'error' }, 500);
  }
});

schedulerRoutes.post('/daily-game-generation', async (c) => {
  const body = await c.req.json<TaskRequest>().catch(() => null);
  const data = parseDailyGameTaskData(body?.data);
  if (data === null) {
    return c.json({ status: 'error', message: 'Invalid generation job' }, 400);
  }
  try {
    const manifest = await loadCorpusManifest(redis);
    if (manifest?.status !== 'ready') {
      return c.json({ status: 'ok', outcome: 'deferred' });
    }
    const result = await generateDailyGame({
      store: redis,
      target: data,
      seed: data.seed,
      force: data.force,
      generate: async (date, seed) =>
        generateGame(date, seed, await loadCrosswordCorpus(redis)),
    });
    return c.json({ status: 'ok', outcome: result.status });
  } catch (error) {
    console.error('Daily game worker failed', error);
    return c.json({ status: 'error' }, 500);
  }
});
