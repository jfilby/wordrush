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
import {
  gameSeed,
  loadDailyGame,
  recentlyUsedAnswers,
} from '../services/dailyGames/storage';
import {
  MAX_REBUILD_RETRIES,
  parseDailyGameTaskData,
  parseDailyGamesRebuildTaskData,
} from '../services/dailyGames/types';
import { runDailyPosting } from '../services/dailyPosts/posting';
import { loadDailyPostsEnabled } from '../services/dailyPosts/settings';
import { generateGame } from '../services/generating/proceduralGame';
import {
  runTournamentMaintenance,
  voidTournamentGame,
} from '../services/tournament/store';
import { isRecord } from '../../shared/dailyGame';
import { DIFFICULTIES } from '../../shared/difficulty';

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

schedulerRoutes.post('/tournament-maintenance', async (c) => {
  try {
    const result = await runTournamentMaintenance(redis, Date.now());
    return c.json({ status: 'ok', ...result });
  } catch (error) {
    console.error('Tournament maintenance failed', error);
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
    const corpus = await loadCrosswordCorpus(redis);
    const result = await generateDailyGame({
      store: redis,
      target: data,
      seed: data.seed,
      force: data.force,
      generate: async (date, seed) =>
        generateGame(
          date,
          seed,
          corpus,
          await recentlyUsedAnswers(redis, {
            date,
            difficulty: data.difficulty,
          })
        ),
      voidTournamentDay: async (date, difficulty) => {
        await voidTournamentGame(redis, date, difficulty);
      },
    });
    return c.json({ status: 'ok', outcome: result.status });
  } catch (error) {
    console.error('Daily game worker failed', error);
    return c.json({ status: 'error' }, 500);
  }
});

schedulerRoutes.post('/daily-games-rebuild', async (c) => {
  const body = await c.req.json<TaskRequest>().catch(() => null);
  const data = parseDailyGamesRebuildTaskData(body?.data);
  if (data === null) {
    return c.json({ status: 'error', message: 'Invalid rebuild job' }, 400);
  }
  try {
    const manifest = await loadCorpusManifest(redis);
    if (manifest?.status !== 'ready') {
      await scheduler.runJob({
        name: 'daily-games-rebuild',
        data,
        runAt: new Date(Date.now() + 60_000),
      });
      return c.json({ status: 'ok', outcome: 'deferred' });
    }
    const date = data.dates[data.index];
    if (date === undefined) {
      return c.json({ status: 'ok', outcome: 'done' });
    }
    const corpus = await loadCrosswordCorpus(redis);
    let generated = 0;
    let failed = 0;
    for (const difficulty of DIFFICULTIES) {
      const target = { date, difficulty };
      try {
        const result = await generateDailyGame({
          store: redis,
          target,
          seed: `${gameSeed(target)}:rebuild:${data.batch}`,
          force: true,
          generate: async (targetDate, seed) =>
            generateGame(
              targetDate,
              seed,
              corpus,
              await recentlyUsedAnswers(redis, target)
            ),
          voidTournamentDay: async (targetDate, targetDifficulty) => {
            await voidTournamentGame(redis, targetDate, targetDifficulty);
          },
        });
        if (result.status === 'generated' || result.status === 'exists') {
          generated += 1;
        } else {
          failed += 1;
        }
      } catch (error) {
        failed += 1;
        console.error('Rebuilt variant failed', { date, difficulty, error });
      }
    }
    const nextIndex = data.index + 1;
    const attempt = data.attempt ?? 0;
    let retrying = false;
    if (nextIndex < data.dates.length) {
      await scheduler.runJob({
        name: 'daily-games-rebuild',
        data: { ...data, index: nextIndex },
        runAt: new Date(Date.now() + 1000),
      });
    } else if (failed > 0 && attempt < MAX_REBUILD_RETRIES) {
      retrying = true;
      await scheduler.runJob({
        name: 'daily-games-rebuild',
        data: { ...data, attempt: attempt + 1 },
        runAt: new Date(Date.now() + 60_000),
      });
    } else {
      console.info('Daily games rebuild finished', { batch: data.batch });
    }
    return c.json({
      status: 'ok',
      outcome: 'rebuilt',
      date,
      generated,
      failed,
      ...(retrying ? { retrying: true } : {}),
    });
  } catch (error) {
    console.error('Daily games rebuild failed', error);
    return c.json({ status: 'error' }, 500);
  }
});
