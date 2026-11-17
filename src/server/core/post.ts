import { reddit } from '@devvit/web/server';

/** One post hosts every difficulty; puzzles are derived from its id. */
export const createPost = async () =>
  await reddit.submitCustomPost({
    title: 'Reddword — Crossword Race',
    postData: {},
  });
