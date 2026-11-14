import { redis } from '@devvit/web/server';
import type { LeaderboardRow } from '../../shared/api';
import {
  emptyGrid,
  isLetterGrid,
  isSolved,
  isValidGrid,
  wrongCells,
  type Crossword,
  type LetterGrid,
} from '../../shared/crossword';

const PREFIX = 'reddword';
const LEADERBOARD_SIZE = 10;

export type Attempt = {
  letters: string[];
  startedAt: number;
  elapsedMs: number | null;
};

export type SubmitResult =
  | { correct: false; wrongCount: number }
  | {
      correct: true;
      elapsedMs: number;
      rank: number | null;
      leaderboard: LeaderboardRow[];
    };

const attemptKey = (postId: string, userId: string): string =>
  `${PREFIX}:${postId}:attempt:${userId}`;
const scoresKey = (postId: string): string => `${PREFIX}:${postId}:scores`;
const namesKey = (postId: string): string => `${PREFIX}:${postId}:names`;

const parseLetters = (raw: string | undefined, puzzle: Crossword): string[] => {
  if (raw === undefined) return emptyGrid(puzzle);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isLetterGrid(parsed) && isValidGrid(puzzle, parsed)) return parsed;
  } catch {
    // Corrupt storage: fall back to an empty grid.
  }
  return emptyGrid(puzzle);
};

const positiveNumber = (raw: string | undefined): number | null => {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
};

export const loadAttempt = async (
  postId: string,
  userId: string,
  puzzle: Crossword
): Promise<Attempt> => {
  const key = attemptKey(postId, userId);
  const stored = await redis.hGetAll(key);
  const startedAt = positiveNumber(stored.startedAt);
  const elapsedMs = positiveNumber(stored.elapsedMs);
  const letters = parseLetters(stored.letters, puzzle);
  if (startedAt === null) {
    const now = Date.now();
    await redis.hSet(key, {
      startedAt: String(now),
      letters: JSON.stringify(letters),
    });
    return { letters, startedAt: now, elapsedMs };
  }
  return { letters, startedAt, elapsedMs };
};

export const saveLetters = async (
  postId: string,
  userId: string,
  letters: LetterGrid
): Promise<void> => {
  const key = attemptKey(postId, userId);
  const completed = await redis.hGet(key, 'elapsedMs');
  if (completed !== undefined) return;
  await redis.hSet(key, { letters: JSON.stringify(letters) });
};

export const rankOf = async (
  postId: string,
  userId: string
): Promise<number | null> => {
  const rank = await redis.zRank(scoresKey(postId), userId);
  return rank === undefined ? null : rank + 1;
};

export const getLeaderboard = async (
  postId: string,
  currentUserId: string
): Promise<LeaderboardRow[]> => {
  const rows = await redis.zRange(scoresKey(postId), 0, LEADERBOARD_SIZE - 1, {
    by: 'rank',
  });
  if (rows.length === 0) return [];
  const names = await redis.hMGet(
    namesKey(postId),
    rows.map((row) => row.member)
  );
  return rows.map((row, index) => ({
    rank: index + 1,
    username: names[index] ?? 'anonymous',
    elapsedMs: row.score,
    isCurrentUser: row.member === currentUserId,
  }));
};

export const submitAttempt = async (params: {
  postId: string;
  userId: string;
  username: string;
  puzzle: Crossword;
  letters: LetterGrid;
}): Promise<SubmitResult> => {
  const { postId, userId, username, puzzle, letters } = params;
  if (!isSolved(puzzle, letters)) {
    return { correct: false, wrongCount: wrongCells(puzzle, letters).length };
  }

  const key = attemptKey(postId, userId);
  const stored = await redis.hGetAll(key);
  const recorded = positiveNumber(stored.elapsedMs);
  let elapsedMs = recorded;

  if (elapsedMs === null) {
    const startedAt = positiveNumber(stored.startedAt) ?? Date.now();
    elapsedMs = Math.max(1, Date.now() - startedAt);
    const scores = scoresKey(postId);
    const previous = await redis.zScore(scores, userId);
    await redis.hSet(key, {
      letters: JSON.stringify(letters),
      elapsedMs: String(elapsedMs),
      completedAt: String(Date.now()),
    });
    await redis.hSet(namesKey(postId), { [userId]: username });
    if (previous === undefined || elapsedMs < previous) {
      await redis.zAdd(scores, { member: userId, score: elapsedMs });
    }
  }

  return {
    correct: true,
    elapsedMs,
    rank: await rankOf(postId, userId),
    leaderboard: await getLeaderboard(postId, userId),
  };
};
