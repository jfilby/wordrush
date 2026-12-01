import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, redis, scheduler } from '@devvit/web/server';
import { isUtcDate } from '../../shared/dailyGame';
import { DEFAULT_DIFFICULTY, isDifficulty } from '../../shared/difficulty';
import { createPost } from '../core/post';
import { loadCorpusManifest } from '../services/corpus/store';
import {
  scheduleDailyGame,
  scheduleDailyGamesRebuild,
  schedulePublishedDailyGameRegeneration,
} from '../services/dailyGames/maintenance';
import { gameSeed, loadDailyGame } from '../services/dailyGames/storage';
import { setDailyPostsEnabled } from '../services/dailyPosts/settings';

export const forms = new Hono();

type CreatePostForm = {
  name?: unknown;
  difficulty?: unknown;
};

/** Select fields submit an array; accept a plain value as well. */
const firstValue = (value: unknown): unknown =>
  Array.isArray(value) ? value[0] : value;

const navigateTo = (postId: string): UiResponse => ({
  navigateTo:
    `https://reddit.com/r/${context.subredditName}/comments/` + `${postId}`,
});

type RegenerateDailyGameForm = {
  date?: unknown;
  difficulty?: unknown;
  force?: unknown;
};

forms.post('/daily-game-regenerate-submit', async (c) => {
  try {
    const body = await c.req.json<RegenerateDailyGameForm>().catch(() => null);
    const date = firstValue(body?.date);
    const difficulty = firstValue(body?.difficulty);
    if (!isUtcDate(date) || !isDifficulty(difficulty)) {
      return c.json<UiResponse>(
        { showToast: 'Enter a UTC date and choose a difficulty.' },
        400
      );
    }
    const target = { date, difficulty };
    const force = body?.force === true;
    const existing = await loadDailyGame(redis, date, difficulty);
    if (existing !== null && !force) {
      return c.json<UiResponse>({
        showToast:
          'That game is already available; enable replacement to retry.',
      });
    }
    await scheduleDailyGame({
      store: redis,
      schedule: (job) => scheduler.runJob(job),
      target,
      force,
      seed: force ? `${gameSeed(target)}:${Date.now()}` : undefined,
    });
    return c.json<UiResponse>({
      showToast: {
        text: force
          ? 'Replacement queued. The old game stays live until the new one ' +
            'is ready.'
          : 'Generation queued. Check the date again shortly.',
        appearance: 'success',
      },
    });
  } catch (error) {
    console.error(`Error queueing daily game: ${error}`);
    return c.json<UiResponse>(
      { showToast: 'Could not queue generation. Check the date and retry.' },
      400
    );
  }
});

type RegenerateAllDailyGamesForm = {
  confirm?: unknown;
};

forms.post('/daily-games-regenerate-all-submit', async (c) => {
  try {
    const body = await c.req
      .json<RegenerateAllDailyGamesForm>()
      .catch(() => null);
    if (firstValue(body?.confirm) !== true) {
      return c.json<UiResponse>(
        { showToast: 'Confirm that all published games should be replaced.' },
        400
      );
    }
    const result = await schedulePublishedDailyGameRegeneration({
      store: redis,
      schedule: (job) => scheduler.runJob(job),
    });
    return c.json<UiResponse>({
      showToast:
        result.scheduled === 0
          ? 'No retained published games were found.'
          : `Queued ${result.scheduled} replacements across ` +
            `${result.dates} dates.` +
            (result.failed > 0
              ? ` ${result.failed} jobs failed to queue.`
              : ''),
    });
  } catch (error) {
    console.error(`Error queueing bulk daily game regeneration: ${error}`);
    return c.json<UiResponse>(
      { showToast: 'Could not queue bulk regeneration. Try again shortly.' },
      400
    );
  }
});

type DailyPostsToggleForm = {
  enabled?: unknown;
};

type RebuildAllDailyGamesForm = {
  confirm?: unknown;
};

forms.post('/daily-games-rebuild-submit', async (c) => {
  try {
    const body = await c.req.json<RebuildAllDailyGamesForm>().catch(() => null);
    if (firstValue(body?.confirm) !== true) {
      return c.json<UiResponse>(
        {
          showToast:
            'Confirm that every daily game should be wiped and rebuilt.',
        },
        400
      );
    }
    const manifest = await loadCorpusManifest(redis);
    if (manifest?.status !== 'ready') {
      return c.json<UiResponse>(
        { showToast: 'The crossword corpus is not ready yet. Seed it first.' },
        400
      );
    }
    const result = await scheduleDailyGamesRebuild({
      store: redis,
      schedule: (job) => scheduler.runJob(job),
    });
    return c.json<UiResponse>({
      showToast: {
        text:
          `Cleared ${result.cleared} games. Rebuilding ${result.dates} ` +
          'dates, starting with today.',
        appearance: 'success',
      },
    });
  } catch (error) {
    console.error(`Error rebuilding daily games: ${error}`);
    return c.json<UiResponse>(
      { showToast: 'Could not start the rebuild. Try again shortly.' },
      400
    );
  }
});

forms.post('/daily-posts-toggle-submit', async (c) => {
  try {
    const body = await c.req.json<DailyPostsToggleForm>().catch(() => null);
    const enabled = firstValue(body?.enabled) === true;
    await setDailyPostsEnabled(redis, enabled);
    return c.json<UiResponse>({
      showToast: {
        text: enabled ? 'Daily posts enabled.' : 'Daily posts disabled.',
        appearance: 'success',
      },
    });
  } catch (error) {
    console.error(`Error updating daily post settings: ${error}`);
    return c.json<UiResponse>(
      { showToast: 'Could not update daily post settings.' },
      400
    );
  }
});

forms.post('/post-create-submit', async (c) => {
  try {
    const body = await c.req.json<CreatePostForm>().catch(() => null);
    const rawDifficulty = firstValue(body?.difficulty);
    const difficulty = isDifficulty(rawDifficulty)
      ? rawDifficulty
      : DEFAULT_DIFFICULTY;
    const name = typeof body?.name === 'string' ? body.name : '';
    const post = await createPost({ name: name, difficulty: difficulty });
    return c.json<UiResponse>(navigateTo(post.id));
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>(
      { showToast: 'Could not create the post. Check the name and retry.' },
      400
    );
  }
});
