import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { compactPost, createPost } from '../core/post';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const post = await createPost();
    return c.json<UiResponse>(
      {
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>({ showToast: 'Failed to create post' }, 400);
  }
});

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
