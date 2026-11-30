import { Hono } from 'hono';
import type { OnAppInstallRequest, TriggerResponse } from '@devvit/web/shared';
import { context, redis, scheduler } from '@devvit/web/server';
import { DEFAULT_DIFFICULTY } from '../../shared/difficulty';
import { createPost } from '../core/post';
import { runDailyMaintenanceWhenReady } from '../services/dailyGames/bootstrap';
import { queueCorpusSeed } from '../services/corpus/scheduling';
import { setDailyPostsEnabled } from '../services/dailyPosts/settings';

export const triggers = new Hono();

triggers.post('/on-app-install', async (c) => {
  try {
    await queueCorpusSeed({
      store: redis,
      schedule: (job) => scheduler.runJob(job),
    });
    const post = await createPost({ difficulty: DEFAULT_DIFFICULTY });
    await setDailyPostsEnabled(redis, true);
    const input = await c.req.json<OnAppInstallRequest>();

    return c.json<TriggerResponse>(
      {
        status: 'success',
        message: `Post created in subreddit ${context.subredditName} with id ${post.id} (trigger: ${input.type})`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<TriggerResponse>(
      {
        status: 'error',
        message: 'Failed to create post',
      },
      400
    );
  }
});

triggers.post('/on-app-upgrade', async (c) => {
  try {
    await runDailyMaintenanceWhenReady({
      store: redis,
      scheduleDaily: (job) => scheduler.runJob(job),
      scheduleCorpus: (job) => scheduler.runJob(job),
    });
    return c.json<TriggerResponse>({
      status: 'success',
      message: 'Daily game maintenance scheduled',
    });
  } catch (error) {
    console.error(`Error scheduling daily games: ${error}`);
    return c.json<TriggerResponse>(
      { status: 'error', message: 'Failed to schedule daily games' },
      400
    );
  }
});
