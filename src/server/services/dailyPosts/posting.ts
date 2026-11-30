import { randomUUID } from 'node:crypto';
import type { RedisClient } from '@devvit/web/server';
import { RETENTION_DAYS, utcDate } from '../../../shared/dailyGame';
import { DIFFICULTIES, type Difficulty } from '../../../shared/difficulty';
import type { PostInput } from '../../core/post';

export type DailyPostRedis = Pick<RedisClient, 'get' | 'set' | 'del'>;

/** A submitted post that the app account can approve. */
export type DailyPost = {
  id: string;
  approve: () => Promise<void>;
};

const CLAIM_TTL_MS = 24 * 60 * 60 * 1000;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

export const dailyPostKey = (date: string, difficulty: Difficulty): string =>
  `posts:${date}:${difficulty}`;

export type DailyPostSkipReason = 'already-posted' | 'game-unavailable';

export type DailyPostingResult = {
  created: string[];
  skipped: { difficulty: Difficulty; reason: DailyPostSkipReason }[];
  failed: { difficulty: Difficulty; message: string }[];
};

export type DailyPostingOptions = {
  store: DailyPostRedis;
  gameAvailable: (date: string, difficulty: Difficulty) => Promise<boolean>;
  post: (input: PostInput) => Promise<DailyPost>;
  now?: Date;
  subredditName?: string;
};

/**
 * Creates at most one post per date and difficulty. The short-lived claim is
 * released on failure, but never after a post exists, so retries cannot
 * create duplicates. Posts are approved before their ID marker is stored.
 */
export const runDailyPosting = async (
  options: DailyPostingOptions
): Promise<DailyPostingResult> => {
  const now = options.now ?? new Date();
  const date = utcDate(now);
  const result: DailyPostingResult = { created: [], skipped: [], failed: [] };

  for (const difficulty of DIFFICULTIES) {
    const key = dailyPostKey(date, difficulty);
    let claimed = false;
    let posted = false;
    try {
      if ((await options.store.get(key)) !== undefined) {
        result.skipped.push({ difficulty, reason: 'already-posted' });
        continue;
      }
      if (!(await options.gameAvailable(date, difficulty))) {
        result.skipped.push({ difficulty, reason: 'game-unavailable' });
        continue;
      }
      const token = `pending:${randomUUID()}`;
      const claim = await options.store.set(key, token, {
        nx: true,
        expiration: new Date(now.getTime() + CLAIM_TTL_MS),
      });
      if (claim !== 'OK') {
        result.skipped.push({ difficulty, reason: 'already-posted' });
        continue;
      }
      claimed = true;
      const post = await options.post({
        difficulty: difficulty,
        ...(options.subredditName === undefined
          ? {}
          : { subredditName: options.subredditName }),
      });
      posted = true;
      await post.approve();
      await options.store.set(key, post.id, {
        expiration: new Date(now.getTime() + RETENTION_MS),
      });
      result.created.push(post.id);
    } catch (error) {
      if (claimed && !posted) {
        try {
          await options.store.del(key);
        } catch (releaseError) {
          console.error('Could not release daily post claim', releaseError);
        }
      }
      const message = error instanceof Error ? error.message : 'Unknown error';
      result.failed.push({
        difficulty: difficulty,
        message: message.slice(0, 500),
      });
      console.error('Daily post failed', { date, difficulty, error });
    }
  }
  return result;
};
