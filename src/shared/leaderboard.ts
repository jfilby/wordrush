import { isRecord, isUtcDate } from './dailyGame';
import { isDifficulty, type Difficulty } from './difficulty';

export const AI_LEADERBOARD_PAGE_SIZE = 10;
export const AI_FIRST_OPEN_TTL_MS = 35 * 24 * 60 * 60 * 1000;
export const AI_DAY_TTL_SECONDS = 35 * 24 * 60 * 60;
export const AI_BENCHMARK_FRACTION = 0.75;

export type LeaderboardCategory = 'ai' | 'human';
export type LeaderboardPeriod = 'daily' | 'weekly' | 'all';
export type AiOutcome = 'win' | 'draw' | 'loss';
export type ViewerOutcome = AiOutcome | 'unfinished';

export type AiLeaderboardStats = {
  wins: number;
  bestTimeMs: number;
  streak: number;
};

export type GlobalLeaderboardRow = {
  rank: number | null;
  username: string;
  isCurrentUser: boolean;
  stats: AiLeaderboardStats;
};

export type ViewerResult = {
  outcome: ViewerOutcome;
  elapsedMs: number | null;
  score: number | null;
  opponentScore: number | null;
  rank: number | null;
};

export type GlobalLeaderboardResponse = {
  category: LeaderboardCategory;
  period: LeaderboardPeriod;
  difficulty: Difficulty;
  enabled: boolean;
  rows: GlobalLeaderboardRow[];
  viewerRow: GlobalLeaderboardRow | null;
  viewerResult: ViewerResult | null;
  updatedAt: number;
};

export type AiLeaderboardResult = {
  mode: 'ai';
  userId: string;
  username: string;
  difficulty: Difficulty;
  gameDate: string;
  completedAt: number;
  elapsedMs: number;
  score: number;
  opponentScore: number;
  outcome: AiOutcome;
};

export const isLeaderboardCategory = (
  value: unknown
): value is LeaderboardCategory => value === 'ai' || value === 'human';

export const isLeaderboardPeriod = (
  value: unknown
): value is LeaderboardPeriod =>
  value === 'daily' || value === 'weekly' || value === 'all';

export const isAiOutcome = (value: unknown): value is AiOutcome =>
  value === 'win' || value === 'draw' || value === 'loss';

export const isViewerOutcome = (value: unknown): value is ViewerOutcome =>
  isAiOutcome(value) || value === 'unfinished';

export const isAiLeaderboardResult = (
  value: unknown
): value is AiLeaderboardResult => {
  if (!isRecord(value)) return false;
  if (value.mode !== 'ai' || !isDifficulty(value.difficulty)) return false;
  if (!isUtcDate(value.gameDate)) return false;
  if (typeof value.userId !== 'string' || value.userId === '') return false;
  if (typeof value.username !== 'string') return false;
  if (typeof value.completedAt !== 'number') return false;
  if (!Number.isFinite(value.completedAt) || value.completedAt < 0) {
    return false;
  }
  if (typeof value.elapsedMs !== 'number') return false;
  if (!Number.isFinite(value.elapsedMs) || value.elapsedMs < 1) return false;
  if (typeof value.score !== 'number' || !Number.isFinite(value.score)) {
    return false;
  }
  if (
    typeof value.opponentScore !== 'number' ||
    !Number.isFinite(value.opponentScore) ||
    value.opponentScore < 0
  ) {
    return false;
  }
  return isAiOutcome(value.outcome);
};

const isStats = (value: unknown): value is AiLeaderboardStats => {
  if (!isRecord(value)) return false;
  return (
    typeof value.wins === 'number' &&
    Number.isFinite(value.wins) &&
    typeof value.bestTimeMs === 'number' &&
    Number.isFinite(value.bestTimeMs) &&
    typeof value.streak === 'number' &&
    Number.isFinite(value.streak)
  );
};

const isGlobalRow = (value: unknown): value is GlobalLeaderboardRow => {
  if (!isRecord(value)) return false;
  if (
    value.rank !== null &&
    (typeof value.rank !== 'number' || !Number.isFinite(value.rank))
  ) {
    return false;
  }
  return (
    typeof value.username === 'string' &&
    typeof value.isCurrentUser === 'boolean' &&
    isStats(value.stats)
  );
};

const isViewerResult = (value: unknown): value is ViewerResult => {
  if (!isRecord(value)) return false;
  if (!isViewerOutcome(value.outcome)) return false;
  const optionalNumber = (item: unknown): boolean =>
    item === null || (typeof item === 'number' && Number.isFinite(item));
  return (
    optionalNumber(value.elapsedMs) &&
    optionalNumber(value.score) &&
    optionalNumber(value.opponentScore) &&
    optionalNumber(value.rank)
  );
};

export const isGlobalLeaderboardResponse = (
  value: unknown
): value is GlobalLeaderboardResponse => {
  if (!isRecord(value)) return false;
  if (!isLeaderboardCategory(value.category)) return false;
  if (!isLeaderboardPeriod(value.period)) return false;
  if (!isDifficulty(value.difficulty)) return false;
  if (typeof value.enabled !== 'boolean') return false;
  if (typeof value.updatedAt !== 'number') return false;
  if (!Array.isArray(value.rows) || !value.rows.every(isGlobalRow)) {
    return false;
  }
  if (value.viewerRow !== null && !isGlobalRow(value.viewerRow)) return false;
  if (value.viewerResult !== null && !isViewerResult(value.viewerResult)) {
    return false;
  }
  return true;
};

export const leaderboardWeekStart = (date: string): string => {
  if (!isUtcDate(date)) throw new Error(`Invalid UTC date: ${date}`);
  const time = Date.parse(`${date}T00:00:00Z`);
  const day = new Date(time).getUTCDay();
  const offset = day === 0 ? 6 : day - 1;
  return new Date(time - offset * 86_400_000).toISOString().slice(0, 10);
};

const digits = (value: number, width: number): string => {
  if (!Number.isFinite(value)) return '0'.repeat(width);
  const maximum = 10 ** width - 1;
  const bounded = Math.min(maximum, Math.max(0, Math.floor(value)));
  return String(bounded).padStart(width, '0');
};

const descending = (value: number, width: number): string => {
  if (!Number.isFinite(value)) return '0'.repeat(width);
  const maximum = 10 ** width - 1;
  const bounded = Math.min(maximum, Math.max(0, Math.floor(value)));
  return digits(maximum - bounded, width);
};

/** 9-digit elapsed time, 13-digit completion time, then the user id. */
export const encodeAiDayMember = (
  elapsedMs: number,
  completedAt: number,
  userId: string
): string =>
  `${digits(elapsedMs, 9)}${digits(completedAt, 13)}|${userId}`;

export const encodeAiAggregateMember = (params: {
  wins: number;
  bestTimeMs: number;
  streak: number;
  firstWinAt: number;
  userId: string;
}): string =>
  `${descending(params.wins, 4)}${digits(params.bestTimeMs, 9)}` +
  `${descending(params.streak, 4)}${digits(params.firstWinAt, 13)}` +
  `|${params.userId}`;

export const leaderboardMemberUserId = (member: string): string | null => {
  const separator = member.lastIndexOf('|');
  if (separator < 0) return null;
  const userId = member.slice(separator + 1);
  return userId === '' ? null : userId;
};

export const aiFirstOpenKey = (
  date: string,
  difficulty: Difficulty,
  userId: string
): string => `lb:first-open:${date}:${difficulty}:${userId}`;

export const aiResultKey = (
  date: string,
  difficulty: Difficulty,
  userId: string
): string => `lb:result:ai:${date}:${difficulty}:${userId}`;

export const aiDayKey = (date: string, difficulty: Difficulty): string =>
  `lb:ai:day:${date}:${difficulty}`;

export const aiPlayersKey = (
  date: string,
  difficulty: Difficulty
): string => `lb:ai:players:${date}:${difficulty}`;

export const aiWeekKey = (
  weekStart: string,
  difficulty: Difficulty
): string => `lb:ai:week:${weekStart}:${difficulty}`;

export const aiAllKey = (difficulty: Difficulty): string =>
  `lb:ai:all:${difficulty}`;

export const aiStatsKey = (
  scope: string,
  difficulty: Difficulty,
  userId: string
): string => `lb:ai:stats:${scope}:${difficulty}:${userId}`;

export const aiDailyLeaderboardKeys = (
  date: string,
  difficulty: Difficulty,
  players: readonly string[]
): string[] => [
  aiDayKey(date, difficulty),
  aiPlayersKey(date, difficulty),
  ...players.flatMap((userId) => [
    aiResultKey(date, difficulty, userId),
    aiFirstOpenKey(date, difficulty, userId),
  ]),
];
