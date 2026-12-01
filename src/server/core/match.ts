import type { RedisClient } from '@devvit/web/server';
import type { MatchStatus, MatchView } from '../../shared/api';
import { RETENTION_DAYS } from '../../shared/dailyGame';
import type { Difficulty } from '../../shared/difficulty';
import { isDifficulty } from '../../shared/difficulty';

export type MatchPlayer = {
  userId: string;
  username: string;
};

/** Server-only match metadata; the solution never belongs here. */
export type StoredMatch = {
  id: string;
  postId: string;
  date: string;
  difficulty: Difficulty;
  /** Puzzle seed at pairing; a replacement changes it and voids the match. */
  gameSeed?: string;
  players: readonly [MatchPlayer, MatchPlayer];
  turnUserId: string;
  status: MatchStatus;
  revision: number;
  createdAt: number;
};

type MatchStore = Pick<RedisClient, 'get' | 'set'>;

export const matchKey = (matchId: string): string => `matches:game:${matchId}`;

/** Match data outlives the puzzle slightly so a late review still reads. */
export const MATCH_DATA_TTL_SECONDS = (RETENTION_DAYS + 2) * 24 * 60 * 60;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parsePlayer = (value: unknown): MatchPlayer | null => {
  if (!isRecord(value)) return null;
  const userId = value.userId;
  const username = value.username;
  if (typeof userId !== 'string' || userId === '') return null;
  if (typeof username !== 'string' || username === '') return null;
  return { userId, username };
};

const parsePlayers = (
  value: unknown
): readonly [MatchPlayer, MatchPlayer] | null => {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const first = parsePlayer(value[0]);
  const second = parsePlayer(value[1]);
  if (first === null || second === null || first.userId === second.userId) {
    return null;
  }
  return [first, second];
};

const parseStatus = (value: unknown): MatchStatus | null =>
  value === 'active' || value === 'completed' || value === 'abandoned'
    ? value
    : null;

const positiveInteger = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : null;

export const parseStoredMatch = (
  raw: string | undefined
): StoredMatch | null => {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    const id = value.id;
    const postId = value.postId;
    const date = value.date;
    const difficulty = value.difficulty;
    const gameSeed =
      typeof value.gameSeed === 'string' && value.gameSeed !== ''
        ? value.gameSeed
        : undefined;
    const players = parsePlayers(value.players);
    const turnUserId = value.turnUserId;
    const status = parseStatus(value.status);
    const revision = positiveInteger(value.revision);
    const createdAt = positiveInteger(value.createdAt);
    if (
      typeof id !== 'string' ||
      id === '' ||
      typeof postId !== 'string' ||
      postId === '' ||
      typeof date !== 'string' ||
      date === '' ||
      !isDifficulty(difficulty) ||
      players === null ||
      typeof turnUserId !== 'string' ||
      !players.some((player) => player.userId === turnUserId) ||
      status === null ||
      revision === null ||
      createdAt === null
    ) {
      return null;
    }
    return {
      id,
      postId,
      date,
      difficulty,
      ...(gameSeed === undefined ? {} : { gameSeed }),
      players,
      turnUserId,
      status,
      revision,
      createdAt,
    };
  } catch {
    return null;
  }
};

export const readMatch = async (
  store: MatchStore,
  matchId: string
): Promise<StoredMatch | null> =>
  parseStoredMatch(await store.get(matchKey(matchId)));

export const writeMatch = async (
  store: MatchStore,
  match: StoredMatch
): Promise<void> => {
  const expiresAt = match.createdAt + MATCH_DATA_TTL_SECONDS * 1000;
  await store.set(matchKey(match.id), JSON.stringify(match), {
    expiration: new Date(Math.max(expiresAt, Date.now() + 60_000)),
  });
};

export const matchOpponent = (
  match: StoredMatch,
  userId: string
): MatchPlayer | null =>
  match.players.find((player) => player.userId !== userId) ?? null;

export const isMatchMember = (match: StoredMatch, userId: string): boolean =>
  match.players.some((player) => player.userId === userId);

export const toMatchView = (match: StoredMatch, userId: string): MatchView => ({
  id: match.id,
  status: match.status,
  revision: match.revision,
  yourTurn: match.status === 'active' && match.turnUserId === userId,
  startedAt: match.createdAt,
});
