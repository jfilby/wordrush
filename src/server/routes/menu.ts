import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, redis, scheduler } from '@devvit/web/server';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  DIFFICULTY_LABELS,
} from '../../shared/difficulty';
import { utcDate } from '../../shared/dailyGame';
import { compactPost } from '../core/post';
import { queueCorpusSeed } from '../services/corpus/scheduling';
import { loadCorpusManifest } from '../services/corpus/store';
import { loadDailyPostsEnabled } from '../services/dailyPosts/settings';

export const menu = new Hono();

menu.post('/post-create', async (c) =>
  c.json<UiResponse>({
    showForm: {
      name: 'postCreate',
      form: {
        title: 'Create a crossword race',
        description: 'Name this game and choose its difficulty.',
        fields: [
          {
            type: 'string',
            name: 'name',
            label: 'Game name',
            helpText: 'Leave blank for a generated name.',
            placeholder: 'The Drowsy Cartographer',
          },
          {
            type: 'select',
            name: 'difficulty',
            label: 'Difficulty',
            options: DIFFICULTIES.map((tier) => ({
              label: DIFFICULTY_LABELS[tier],
              value: tier,
            })),
            defaultValue: [DEFAULT_DIFFICULTY],
            required: true,
          },
        ],
        acceptLabel: 'Create post',
        cancelLabel: 'Cancel',
      },
    },
  })
);

menu.post('/corpus-seed', async (c) => {
  try {
    const queued = await queueCorpusSeed({
      store: redis,
      schedule: (job) => scheduler.runJob(job),
    });
    const manifest = await loadCorpusManifest(redis);
    return c.json<UiResponse>({
      showToast: queued
        ? 'Corpus seeding queued. Daily generation resumes when it finishes.'
        : `Corpus v${manifest?.version ?? 0} is already up to date.`,
    });
  } catch (error) {
    console.error(`Error queueing corpus seed: ${error}`);
    return c.json<UiResponse>(
      { showToast: 'Could not queue corpus seeding.' },
      400
    );
  }
});

menu.post('/daily-game-regenerate', async (c) =>
  c.json<UiResponse>({
    showForm: {
      name: 'dailyGameRegenerate',
      form: {
        title: 'Regenerate a daily game',
        description:
          'Queue one difficulty. Replacing a published game invalidates its ' +
          'current progress and leaderboard after the replacement is ready.',
        fields: [
          {
            type: 'string',
            name: 'date',
            label: 'UTC game date',
            helpText: 'Use YYYY-MM-DD, from 13 days ago through 3 days ahead.',
            defaultValue: utcDate(),
            required: true,
          },
          {
            type: 'select',
            name: 'difficulty',
            label: 'Difficulty',
            options: DIFFICULTIES.map((tier) => ({
              label: DIFFICULTY_LABELS[tier],
              value: tier,
            })),
            defaultValue: [DEFAULT_DIFFICULTY],
            required: true,
          },
          {
            type: 'boolean',
            name: 'force',
            label: 'Replace an existing game',
            helpText: 'Leave off to only retry a missing or invalid game.',
            defaultValue: false,
          },
        ],
        acceptLabel: 'Queue generation',
        cancelLabel: 'Cancel',
      },
    },
  })
);

menu.post('/daily-games-regenerate-all', async (c) =>
  c.json<UiResponse>({
    showForm: {
      name: 'dailyGamesRegenerateAll',
      form: {
        title: 'Regenerate all existing games?',
        description:
          'Queue replacements for every published date and difficulty. ' +
          'Progress and leaderboards reset as each replacement becomes ready.',
        fields: [
          {
            type: 'boolean',
            name: 'confirm',
            label: 'Replace all published games',
            defaultValue: false,
          },
        ],
        acceptLabel: 'Regenerate all games',
        cancelLabel: 'Cancel',
      },
    },
  })
);

menu.post('/daily-games-rebuild', async (c) =>
  c.json<UiResponse>({
    showForm: {
      name: 'dailyGamesRebuild',
      form: {
        title: 'Wipe and rebuild all daily games?',
        description:
          'Deletes all 14 retained dates and 3 upcoming dates, resets their ' +
          'progress and leaderboards, then rebuilds every game without ' +
          'repeating an entry for 10 days. This cannot be undone.',
        fields: [
          {
            type: 'boolean',
            name: 'confirm',
            label: 'Wipe and rebuild all retained and upcoming games',
            defaultValue: false,
          },
        ],
        acceptLabel: 'Wipe and rebuild',
        cancelLabel: 'Cancel',
      },
    },
  })
);

menu.post('/daily-posts-toggle', async (c) => {
  try {
    const enabled = await loadDailyPostsEnabled(redis);
    return c.json<UiResponse>({
      showForm: {
        name: 'dailyPostsToggle',
        form: {
          title: 'Automatic daily posts',
          description:
            'When enabled, one post per difficulty is created each UTC day ' +
            'once that game is ready.',
          fields: [
            {
              type: 'boolean',
              name: 'enabled',
              label: 'Post daily games automatically',
              defaultValue: enabled,
            },
          ],
          acceptLabel: 'Save',
          cancelLabel: 'Cancel',
        },
      },
    });
  } catch (error) {
    console.error(`Error loading daily post settings: ${error}`);
    return c.json<UiResponse>(
      { showToast: 'Could not load daily post settings.' },
      400
    );
  }
});

menu.post('/post-compact', async (c) => {
  try {
    if (!context.postId) {
      return c.json<UiResponse>({ showToast: 'Not a WordRush post' }, 400);
    }
    await compactPost(context.postId);
    return c.json<UiResponse>({ showToast: 'Post height compacted' });
  } catch (error) {
    console.error(`Error compacting post: ${error}`);
    return c.json<UiResponse>({ showToast: 'Failed to compact post' }, 400);
  }
});
