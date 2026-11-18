import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { DEFAULT_DIFFICULTY, isDifficulty } from '../../shared/difficulty';
import { createPost } from '../core/post';

export const forms = new Hono();

type CreatePostForm = {
  name?: unknown;
  difficulty?: unknown;
};

/** Select fields submit an array; accept a plain value as well. */
const firstValue = (value: unknown): unknown =>
  Array.isArray(value) ? value[0] : value;

const navigateTo = (postId: string): UiResponse => ({
  navigateTo: `https://reddit.com/r/${context.subredditName}/comments/` +
    `${postId}`,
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
