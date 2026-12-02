import type { RedisClient } from '@devvit/web/server';
import type { Difficulty } from '../../../shared/difficulty';
import {
  AI_DAY_TTL_SECONDS,
  AI_FIRST_OPEN_TTL_MS,
  AI_LEADERBOARD_PAGE_SIZE,
  aiDayKey,
  aiFirstOpenKey,
  aiPlayersKey,
  aiResultKey,
  encodeAiDayMember,
  isAiLeaderboardResult,
  leaderboardMemberUserId,
  type AiLeaderboardResult,
  type GlobalLeaderboardResponse,
  type GlobalLeaderboardRow,
  type ViewerResult,
} from '../../../shared/leaderboard';

export type LeaderboardRedis = Pick<
  RedisClient,
  | 'get'
  | 'set'
  | 'hGetAll'
  | 'hSet'
  | 'zAdd'
  | 'zRem'
  | 'zRange'
  | 'zRank'
  | 'watch'
  | 'expire'
  | 'del'
>;

const parseResult = (raw: string | undefined): AiLeaderboardResult | null => {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isAiLeaderboardResult(value) ? value : null;
  } catch {
    return null;
  }
};

export const readAiResult = async (
  store: LeaderboardRedis,
  date: string,
  difficulty: Difficulty,
  userId: string
): Promise<AiLeaderboardResult | null> =>
  parseResult(await store.get(aiResultKey(date, difficulty, userId)));

type PlayerIndexRedis = Pick<LeaderboardRedis, 'zRange'>;

/** Durable list of players with a stored result for this date. */
export const aiLeaderboardPlayerIds = async (
  store: PlayerIndexRedis,
  date: string,
  difficulty: Difficulty
): Promise<string[]> => {
  const rows = await store.zRange(
    aiPlayersKey(date, difficulty),
    0,
    -1,
    { by: 'rank' }
  );
  return rows
    .map((row) => row.member)
    .filter((member) => member !== '');
};

/**
 * Starts the AI clock at attempt creation. Completion only reads the key;
 * a missing key is backfilled from the server-stored attempt start.
 */
export const ensureAiFirstOpen = async (
  store: LeaderboardRedis,
  date: string,
  difficulty: Difficulty,
  userId: string,
  fallback: number,
  now: number = Date.now()
): Promise<number> => {
  const key = aiFirstOpenKey(date, difficulty, userId);
  const anchor = Math.max(
    1,
    Math.floor(Number.isFinite(fallback) ? fallback : now)
  );
  await store.set(key, String(anchor), {
    nx: true,
    expiration: new Date(now + AI_FIRST_OPEN_TTL_MS),
  });
  const stored = await store.get(key);
  if (stored === undefined) return anchor;
  const value = Number(stored);
  return Number.isFinite(value) && value > 0 ? value : anchor;
};

export type RecordAiResultParams = {
  store: LeaderboardRedis;
  date: string;
  difficulty: Difficulty;
  userId: string;
  username: string;
  completedAt: number;
  elapsedMs: number;
  score: number;
  opponentScore: number;
};

/**
 * Writes one immutable daily AI result. The result key is the idempotency
 * gate; only wins are added to the daily board. The AI opponent score is the
 * final score from this player's race, so the board agrees with the game.
 */
export const recordAiResult = async (
  params: RecordAiResultParams
): Promise<AiLeaderboardResult | null> => {
  const {
    store,
    date,
    difficulty,
    userId,
    username,
    completedAt,
    elapsedMs,
    score,
    opponentScore,
  } = params;
  if (!Number.isFinite(opponentScore) || opponentScore < 0) return null;
  if (!Number.isFinite(completedAt) || completedAt < 0) return null;
  if (!Number.isFinite(elapsedMs) || elapsedMs < 1) return null;
  if (!Number.isFinite(score)) return null;

  const finalScore = Math.floor(score);
  if (finalScore <= 0) return null;
  const finalOpponentScore = Math.floor(opponentScore);
  const outcome =
    finalScore > finalOpponentScore
      ? 'win'
      : finalScore === finalOpponentScore
        ? 'draw'
        : 'loss';
  const result: AiLeaderboardResult = {
    mode: 'ai',
    userId,
    username,
    difficulty,
    gameDate: date,
    completedAt: Math.floor(completedAt),
    elapsedMs: Math.floor(elapsedMs),
    score: finalScore,
    opponentScore: finalOpponentScore,
    outcome,
  };
  const key = aiResultKey(date, difficulty, userId);
  const board = aiDayKey(date, difficulty);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tx = await store.watch(key);
    const existing = parseResult(await store.get(key));
    if (existing !== null) {
      await tx.unwatch();
      await store.zAdd(aiPlayersKey(date, difficulty), {
        member: userId,
        score: 0,
      });
      await store.expire(
        aiPlayersKey(date, difficulty),
        AI_DAY_TTL_SECONDS
      );
      if (existing.outcome === 'win') {
        await store.zAdd(board, {
          member: encodeAiDayMember(
            existing.elapsedMs,
            existing.completedAt,
            userId
          ),
          score: 0,
        });
        await store.expire(board, AI_DAY_TTL_SECONDS);
      }
      return existing;
    }
    await tx.multi();
    await tx.set(key, JSON.stringify(result));
    await tx.zAdd(aiPlayersKey(date, difficulty), {
      member: userId,
      score: 0,
    });
    await tx.expire(aiPlayersKey(date, difficulty), AI_DAY_TTL_SECONDS);
    if (outcome === 'win') {
      await tx.zAdd(board, {
        member: encodeAiDayMember(
          result.elapsedMs,
          result.completedAt,
          userId
        ),
        score: 0,
      });
      await tx.expire(board, AI_DAY_TTL_SECONDS);
    }
    if ((await tx.exec()) !== null) return result;
  }

  return parseResult(await store.get(key));
};

export const aiDailyRank = async (
  store: LeaderboardRedis,
  date: string,
  difficulty: Difficulty,
  result: AiLeaderboardResult
): Promise<number | null> => {
  if (result.outcome !== 'win') return null;
  const rank = await store.zRank(
    aiDayKey(date, difficulty),
    encodeAiDayMember(result.elapsedMs, result.completedAt, result.userId)
  );
  return rank === undefined ? null : rank + 1;
};

const rowFor = (
  result: AiLeaderboardResult,
  rank: number,
  viewerId: string
): GlobalLeaderboardRow => ({
  rank,
  username: result.username,
  isCurrentUser: result.userId === viewerId,
  stats: {
    wins: 1,
    bestTimeMs: result.elapsedMs,
    streak: 1,
  },
});

export type GetAiLeaderboardParams = {
  store: LeaderboardRedis;
  date: string;
  difficulty: Difficulty;
  viewerId: string;
  now?: number;
};

export const getAiDailyLeaderboard = async (
  params: GetAiLeaderboardParams
): Promise<GlobalLeaderboardResponse> => {
  const { store, date, difficulty, viewerId, now = Date.now() } = params;
  const members = await store.zRange(
    aiDayKey(date, difficulty),
    '-',
    '+',
    {
      by: 'lex',
      limit: { offset: 0, count: AI_LEADERBOARD_PAGE_SIZE },
    }
  );

  const rows: GlobalLeaderboardRow[] = [];
  for (const member of members) {
    const userId = leaderboardMemberUserId(member.member);
    if (userId === null) continue;
    const result = await readAiResult(store, date, difficulty, userId);
    if (result === null || result.outcome !== 'win') continue;
    rows.push(rowFor(result, rows.length + 1, viewerId));
  }

  const viewer = await readAiResult(store, date, difficulty, viewerId);
  let viewerResult: ViewerResult | null = null;
  let viewerRow: GlobalLeaderboardRow | null = null;
  if (viewer !== null) {
    const rank = await aiDailyRank(store, date, difficulty, viewer);
    viewerResult = {
      outcome: viewer.outcome,
      elapsedMs: viewer.elapsedMs,
      score: viewer.score,
      opponentScore: viewer.opponentScore,
      rank,
    };
    if (rank !== null && rank > rows.length) {
      viewerRow = rowFor(viewer, rank, viewerId);
    }
  }

  return {
    category: 'ai',
    period: 'daily',
    difficulty,
    enabled: true,
    rows,
    viewerRow,
    viewerResult,
    updatedAt: now,
  };
};
