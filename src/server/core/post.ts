import { reddit, redis } from '@devvit/web/server';
import { uniqueName } from './name';

/** One post hosts every difficulty; its name gives the post its character. */
export const createPost = async (random?: () => number) => {
  const name = await uniqueName({ claims: redis, random: random });
  const post = await reddit.submitCustomPost({
    title: `Reddword — ${name}`,
    postData: { name: name },
    styles: { heightPixels: 96 },
  });
  return post;
};

type PostId = Parameters<typeof reddit.getPostById>[0];

/** Applies the compact height to posts created before the style was set. */
export const compactPost = async (postId: PostId): Promise<void> => {
  const post = await reddit.getPostById(postId);
  await post.setCustomPostStyles({ heightPixels: 96 });
};
