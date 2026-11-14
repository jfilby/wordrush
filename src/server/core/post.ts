import { reddit } from '@devvit/web/server';
import type { Crossword } from '../../shared/crossword';

export const createPost = async (puzzle: Crossword) =>
  await reddit.submitCustomPost({
    title: `${puzzle.title} — Reddword`,
    postData: { puzzleId: puzzle.id },
  });
