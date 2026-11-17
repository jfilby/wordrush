import { reddit } from '@devvit/web/server';

/** One post hosts every difficulty; puzzles are derived from its id. */
export const createPost = async () =>
  await reddit.submitCustomPost({
    title: 'Reddword — Crossword Race',
    postData: {},
    styles: { heightPixels: 96 },
  });

type PostId = Parameters<typeof reddit.getPostById>[0];

/** Applies the compact height to posts created before the style was set. */
export const compactPost = async (postId: PostId): Promise<void> => {
  const post = await reddit.getPostById(postId);
  await post.setCustomPostStyles({ heightPixels: 96 });
};
