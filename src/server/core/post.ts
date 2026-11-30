import { reddit, redis } from '@devvit/web/server';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_LABELS,
  isDifficulty,
  type Difficulty,
} from '../../shared/difficulty';
import { claimName, uniqueName } from './name';

export type PostInput = {
  name?: string;
  difficulty?: Difficulty;
  subredditName?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The difficulty stored on a post; older posts default to easy. */
export const postDifficulty = (data: unknown): Difficulty => {
  const raw = isRecord(data) ? data.difficulty : undefined;
  return isDifficulty(raw) ? raw : DEFAULT_DIFFICULTY;
};

/** One post is one named game with a default difficulty. */
export const createPost = async (
  input: PostInput = {},
  random?: () => number
) => {
  const difficulty = isDifficulty(input.difficulty)
    ? input.difficulty
    : DEFAULT_DIFFICULTY;
  const deps = { claims: redis, random: random };
  const name =
    typeof input.name === 'string' && input.name.trim() !== ''
      ? await claimName(deps, input.name)
      : await uniqueName(deps);

  return await reddit.submitCustomPost({
    title: `WordRush — ${name} (${DIFFICULTY_LABELS[difficulty]})`,
    postData: { name: name, difficulty: difficulty },
    styles: { heightPixels: 96 },
    ...(typeof input.subredditName === 'string'
      ? { subredditName: input.subredditName }
      : {}),
  });
};

type PostId = Parameters<typeof reddit.getPostById>[0];

/** Applies the compact height to posts created before the style was set. */
export const compactPost = async (postId: PostId): Promise<void> => {
  const post = await reddit.getPostById(postId);
  await post.setCustomPostStyles({ heightPixels: 96 });
};
