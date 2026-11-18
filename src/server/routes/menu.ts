import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  DIFFICULTY_LABELS,
} from '../../shared/difficulty';
import { compactPost } from '../core/post';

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

menu.post('/post-compact', async (c) => {
  try {
    if (!context.postId) {
      return c.json<UiResponse>({ showToast: 'Not a Reddword post' }, 400);
    }
    await compactPost(context.postId);
    return c.json<UiResponse>({ showToast: 'Post height compacted' });
  } catch (error) {
    console.error(`Error compacting post: ${error}`);
    return c.json<UiResponse>({ showToast: 'Failed to compact post' }, 400);
  }
});
