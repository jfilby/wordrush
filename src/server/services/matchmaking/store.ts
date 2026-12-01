import { randomUUID } from 'node:crypto';
import type { RedisClient } from '@devvit/web/server';
import type { GameResponse, MatchmakingResponse } from '../../../shared/api';
import { toPuzzleView, type Crossword } from '../../../shared/crossword';
import { retentionStart } from '../../../shared/dailyGame';
import type { Difficulty } from '../../../shared/difficulty';
import { isDifficulty } from '../../../shared/difficulty';
import {
  acquireTokenLock,
  assertTokenLock,
  releaseTokenLock,
  renewTokenLock,
} from '../../core/lock';
import {
  abandonMatch,
  createMatchGame,
  deleteMatchGame,
  loadMatchSnapshot,
  type MatchGameSnapshot,
} from '../../core/game';
import {
  isMatchMember,
  MATCH_DATA_TTL_SECONDS,
  readMatch,
  toMatchView,
  type MatchPlayer,
} from '../../core/match';

export type MatchmakingStore = Pick<
  RedisClient,
  | 'get'
  | 'set'
  | 'del'
  | 'watch'
  | 'hGet'
  | 'hSet'
  | 'hDel'
  | 'zAdd'
  | 'zRem'
  | 'zRange'
>;

export type QueueTicket = {
  kind: 'waiting';
  ticketId: string;
  userId: string;
  username: string;
  postId: string;
  date: string;
  difficulty: Difficulty;
  joinedAt: number;
  expiresAt: number;
};

export type ActiveMatchmaking =
  | { kind: 'waiting'; ticket: QueueTicket }
  | {
      kind: 'match';
      matchId: string;
      date: string;
      difficulty: Difficulty;
    };

type PuzzleLoader = (
  date: string,
  difficulty: Difficulty
) => Promise<Crossword | null>;

export const MATCH_LOCK_SECONDS = 10;
export const TICKET_TTL_MS = 10 * 60 * 1000;
const QUEUE_SCAN_LIMIT = 50;
/** Queue hashes and order sets live for the day plus a retry window. */
const QUEUE_TTL_SECONDS = 2 * 24 * 60 * 60;
/** A waiting pointer outlives its ticket a little so cleanup can read it. */
const ACTIVE_TICKET_TTL_SECONDS = Math.ceil(TICKET_TTL_MS / 1000) + 60;

const activeKey = (postId: string, userId: string): string =>
  `matches:active:${postId}:${userId}`;
const queueKey = (
  postId: string,
  date: string,
  difficulty: Difficulty
): string => `matches:queue:${postId}:${date}:${difficulty}`;
const queueOrderKey = (
  postId: string,
  date: string,
  difficulty: Difficulty
): string => `matches:queue-order:${postId}:${date}:${difficulty}`;
const lockKey = (postId: string): string => `matches:lock:${postId}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const positiveInteger = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : null;

const parseTicket = (raw: string | undefined): QueueTicket | null => {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || value.kind !== 'waiting') return null;
    const ticketId = value.ticketId;
    const userId = value.userId;
    const username = value.username;
    const postId = value.postId;
    const date = value.date;
    const difficulty = value.difficulty;
    const joinedAt = positiveInteger(value.joinedAt);
    const expiresAt = positiveInteger(value.expiresAt);
    if (
      typeof ticketId !== 'string' ||
      ticketId === '' ||
      typeof userId !== 'string' ||
      userId === '' ||
      typeof username !== 'string' ||
      username === '' ||
      typeof postId !== 'string' ||
      postId === '' ||
      typeof date !== 'string' ||
      date === '' ||
      !isDifficulty(difficulty) ||
      joinedAt === null ||
      expiresAt === null
    ) {
      return null;
    }
    return {
      kind: 'waiting',
      ticketId,
      userId,
      username,
      postId,
      date,
      difficulty,
      joinedAt,
      expiresAt,
    };
  } catch {
    return null;
  }
};

const parseActive = (raw: string | undefined): ActiveMatchmaking | null => {
  const ticket = parseTicket(raw);
  if (ticket !== null) return { kind: 'waiting', ticket };
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || value.kind !== 'match') return null;
    const matchId = value.matchId;
    const date = value.date;
    const difficulty = value.difficulty;
    if (
      typeof matchId !== 'string' ||
      matchId === '' ||
      typeof date !== 'string' ||
      date === '' ||
      !isDifficulty(difficulty)
    ) {
      return null;
    }
    return { kind: 'match', matchId, date, difficulty };
  } catch {
    return null;
  }
};

const activeValue = (active: ActiveMatchmaking): string =>
  active.kind === 'waiting'
    ? JSON.stringify(active.ticket)
    : JSON.stringify(active);

const withPostLock = async <T>(
  store: MatchmakingStore,
  postId: string,
  run: (token: string) => Promise<T>,
  now: number = Date.now()
): Promise<T> => {
  const key = lockKey(postId);
  const token = await acquireTokenLock(store, key, MATCH_LOCK_SECONDS, now);
  if (token === null) throw new Error('Matchmaking is already in progress');
  try {
    await assertTokenLock(store, key, token);
    if (!(await renewTokenLock(store, key, token, MATCH_LOCK_SECONDS))) {
      throw new Error('Lock ownership lost');
    }
    return await run(token);
  } finally {
    await releaseTokenLock(store, key, token);
  }
};

const clearIfCurrent = async (
  store: MatchmakingStore,
  postId: string,
  userId: string,
  raw: string | undefined
): Promise<void> => {
  const key = activeKey(postId, userId);
  const tx = await store.watch(key);
  if ((await store.get(key)) !== raw) {
    await tx.unwatch();
    return;
  }
  await tx.multi();
  await tx.del(key);
  await tx.exec();
};

const removeTicket = async (
  store: MatchmakingStore,
  ticket: QueueTicket
): Promise<void> => {
  const dataKey = queueKey(ticket.postId, ticket.date, ticket.difficulty);
  const orderKey = queueOrderKey(
    ticket.postId,
    ticket.date,
    ticket.difficulty
  );
  const tx = await store.watch(dataKey, orderKey);
  const queued = parseTicket(await store.hGet(dataKey, ticket.userId));
  if (queued === null || queued.ticketId !== ticket.ticketId) {
    await tx.unwatch();
    return;
  }
  await tx.multi();
  await tx.hDel(dataKey, [ticket.userId]);
  await tx.zRem(orderKey, [ticket.userId]);
  await tx.exec();
};

const publishTicket = async (
  store: MatchmakingStore,
  ticket: QueueTicket,
  token: string
): Promise<void> => {
  const dataKey = queueKey(ticket.postId, ticket.date, ticket.difficulty);
  const orderKey = queueOrderKey(ticket.postId, ticket.date, ticket.difficulty);
  const active = activeKey(ticket.postId, ticket.userId);
  const postLock = lockKey(ticket.postId);
  if (!(await renewTokenLock(store, postLock, token, MATCH_LOCK_SECONDS))) {
    throw new Error('Lock ownership lost');
  }
  const tx = await store.watch(dataKey, orderKey, active, postLock);
  await assertTokenLock(store, postLock, token);
  await tx.multi();
  await tx.hSet(dataKey, { [ticket.userId]: JSON.stringify(ticket) });
  await tx.zAdd(orderKey, { member: ticket.userId, score: ticket.joinedAt });
  await tx.set(active, JSON.stringify(ticket));
  await tx.expire(active, ACTIVE_TICKET_TTL_SECONDS);
  await tx.expire(dataKey, QUEUE_TTL_SECONDS);
  await tx.expire(orderKey, QUEUE_TTL_SECONDS);
  if ((await tx.exec()) === null) {
    throw new Error('Matchmaking is already in progress');
  }
};

const restoreTicket = async (
  store: MatchmakingStore,
  ticket: QueueTicket,
  token: string
): Promise<void> => {
  await publishTicket(store, ticket, token);
};

/** Drops a bounded number of expired or corrupt head entries. */
const purgeExpiredTickets = async (
  store: MatchmakingStore,
  postId: string,
  date: string,
  difficulty: Difficulty,
  now: number
): Promise<void> => {
  const orderKey = queueOrderKey(postId, date, difficulty);
  const dataKey = queueKey(postId, date, difficulty);
  const rows = await store.zRange(orderKey, 0, QUEUE_SCAN_LIMIT - 1, {
    by: 'rank',
  });
  for (const row of rows) {
    const raw = await store.hGet(dataKey, row.member);
    const ticket = parseTicket(raw);
    if (ticket !== null && ticket.expiresAt > now) continue;
    if (ticket !== null) {
      await removeTicket(store, ticket);
      await clearIfCurrent(store, postId, ticket.userId, raw);
      continue;
    }
    await store.zRem(orderKey, [row.member]);
    if (raw !== undefined && (await store.hGet(dataKey, row.member)) === raw) {
      await store.hDel(dataKey, [row.member]);
    }
  }
};

export const getActiveMatchmaking = async (
  store: MatchmakingStore,
  postId: string,
  userId: string,
  now: number,
  seedFor?: (date: string, difficulty: Difficulty) => Promise<string | undefined>
): Promise<ActiveMatchmaking | null> => {
  const key = activeKey(postId, userId);
  const raw = await store.get(key);
  const active = parseActive(raw);
  if (active === null) {
    await clearIfCurrent(store, postId, userId, raw);
    return null;
  }
  if (active.kind === 'waiting') {
    if (active.ticket.expiresAt > now) return active;
    await removeTicket(store, active.ticket);
    await clearIfCurrent(store, postId, userId, raw);
    return null;
  }
  const match = await readMatch(store, active.matchId);
  if (match === null) {
    await clearIfCurrent(store, postId, userId, raw);
    return null;
  }
  // A match outlives its puzzle only briefly. Drop stale pointers so a
  // retained-but-unavailable match cannot trap the game view.
  if (
    match.postId !== postId ||
    match.date < retentionStart(new Date(now))
  ) {
    await clearIfCurrent(store, postId, userId, raw);
    return null;
  }
  const currentSeed = await seedFor?.(match.date, match.difficulty);
  if (
    currentSeed !== undefined &&
    match.gameSeed !== undefined &&
    currentSeed !== match.gameSeed
  ) {
    await clearIfCurrent(store, postId, userId, raw);
    return null;
  }
  return active;
};

const gameForViewer = (
  snapshot: MatchGameSnapshot,
  userId: string,
  username: string
): GameResponse => ({
  type: 'game',
  mode: 'human',
  difficulty: snapshot.match.difficulty,
  date: snapshot.match.date,
  puzzle: toPuzzleView(snapshot.puzzle),
  letters: snapshot.attempt.letters,
  rack: snapshot.attempt.rack,
  pending: snapshot.attempt.pending,
  pileCount: snapshot.attempt.pileCount,
  turn: snapshot.attempt.turn,
  score: snapshot.attempt.score,
  startedAt: snapshot.attempt.startedAt,
  username,
  completion:
    snapshot.attempt.elapsedMs === null
      ? null
      : { elapsedMs: snapshot.attempt.elapsedMs, rank: null },
  leaderboard: [],
  opponent: snapshot.opponent,
  match: toMatchView(snapshot.match, userId),
});

export const loadMatchmakingGame = async (
  active: Extract<ActiveMatchmaking, { kind: 'match' }>,
  userId: string,
  username: string,
  puzzle: Crossword
): Promise<GameResponse> => {
  const snapshot = await loadMatchSnapshot(
    active.date,
    active.difficulty,
    active.matchId,
    userId,
    puzzle
  );
  return gameForViewer(snapshot, userId, username);
};

const waitingResponse = (ticket: QueueTicket): MatchmakingResponse => ({
  type: 'waiting',
  ticketId: ticket.ticketId,
  joinedAt: ticket.joinedAt,
  difficulty: ticket.difficulty,
});

export const joinMatchmaking = async (params: {
  store: MatchmakingStore;
  postId: string;
  date: string;
  difficulty: Difficulty;
  userId: string;
  username: string;
  gameSeed: string;
  puzzle: Crossword;
  loadPuzzle: PuzzleLoader;
  now: number;
}): Promise<MatchmakingResponse> => {
  const {
    store,
    postId,
    date,
    difficulty,
    userId,
    username,
    gameSeed,
    puzzle,
    loadPuzzle,
    now,
  } = params;
  return await withPostLock(
    store,
    postId,
    async (token) => {
      const activeRaw = await store.get(activeKey(postId, userId));
      const active = parseActive(activeRaw);
      if (active?.kind === 'waiting' && active.ticket.expiresAt > now) {
        return waitingResponse(active.ticket);
      }
      if (active?.kind === 'waiting') {
        await removeTicket(store, active.ticket);
        await clearIfCurrent(store, postId, userId, activeRaw);
      }
      if (active?.kind === 'match') {
        const current = await readMatch(store, active.matchId);
        if (current !== null && current.status === 'active') {
          const currentPuzzle = await loadPuzzle(
            current.date,
            current.difficulty
          );
          if (currentPuzzle !== null) {
            return {
              type: 'game',
              game: await loadMatchmakingGame(
                active,
                userId,
                username,
                currentPuzzle
              ),
            };
          }
          await abandonMatch(
            current.date,
            current.difficulty,
            current.id,
            userId
          );
        }
        await clearIfCurrent(store, postId, userId, activeRaw);
      }

      await purgeExpiredTickets(store, postId, date, difficulty, now);
      const orderKey = queueOrderKey(postId, date, difficulty);
      const dataKey = queueKey(postId, date, difficulty);
      const rows = await store.zRange(orderKey, 0, QUEUE_SCAN_LIMIT - 1, {
        by: 'rank',
      });
      let waiting: QueueTicket | null = null;
      for (const row of rows) {
        if (row.member === userId) continue;
        const ticket = parseTicket(await store.hGet(dataKey, row.member));
        if (ticket !== null && ticket.expiresAt > now) {
          waiting = ticket;
          break;
        }
      }

      if (waiting === null) {
        const ticket: QueueTicket = {
          kind: 'waiting',
          ticketId: randomUUID(),
          userId,
          username,
          postId,
          date,
          difficulty,
          joinedAt: now,
          expiresAt: now + TICKET_TTL_MS,
        };
        await publishTicket(store, ticket, token);
        return waitingResponse(ticket);
      }

      const matchId = randomUUID();
      const players: readonly [MatchPlayer, MatchPlayer] = [
        { userId: waiting.userId, username: waiting.username },
        { userId, username },
      ];
      try {
        await createMatchGame({
          date,
          difficulty,
          matchId,
          postId,
          gameSeed,
          players,
          puzzle,
          now,
        });
      } catch (error) {
        await deleteMatchGame(
          matchId,
          players.map((player) => player.userId)
        );
        throw error;
      }
      const matchActive: ActiveMatchmaking = {
        kind: 'match',
        matchId,
        date,
        difficulty,
      };
      const waitingActiveKey = activeKey(postId, waiting.userId);
      const joiningActiveKey = activeKey(postId, userId);
      const postLock = lockKey(postId);
      if (!(await renewTokenLock(store, postLock, token, MATCH_LOCK_SECONDS))) {
        throw new Error('Lock ownership lost');
      }
      const tx = await store.watch(
        dataKey,
        orderKey,
        waitingActiveKey,
        joiningActiveKey,
        postLock
      );
      await assertTokenLock(store, postLock, token);
      await tx.multi();
      await tx.hDel(dataKey, [waiting.userId]);
      await tx.zRem(orderKey, [waiting.userId]);
      await tx.set(waitingActiveKey, activeValue(matchActive));
      await tx.set(joiningActiveKey, activeValue(matchActive));
      await tx.expire(waitingActiveKey, MATCH_DATA_TTL_SECONDS);
      await tx.expire(joiningActiveKey, MATCH_DATA_TTL_SECONDS);
      if ((await tx.exec()) === null) {
        await deleteMatchGame(
          matchId,
          players.map((player) => player.userId)
        );
        await restoreTicket(store, waiting, token);
        throw new Error('Matchmaking is already in progress');
      }
      const snapshot = await loadMatchSnapshot(
        date,
        difficulty,
        matchId,
        userId,
        puzzle
      );
      return {
        type: 'game',
        game: gameForViewer(snapshot, userId, username),
      };
    },
    now
  );
};

export const cancelMatchmaking = async (
  store: MatchmakingStore,
  postId: string,
  userId: string
): Promise<void> => {
  await withPostLock(store, postId, async () => {
    const raw = await store.get(activeKey(postId, userId));
    const active = parseActive(raw);
    if (active === null) {
      await clearIfCurrent(store, postId, userId, raw);
      return;
    }
    if (active.kind === 'waiting') {
      await removeTicket(store, active.ticket);
      await clearIfCurrent(store, postId, userId, raw);
      return;
    }
    const match = await readMatch(store, active.matchId);
    if (match !== null && isMatchMember(match, userId)) {
      await abandonMatch(match.date, match.difficulty, match.id, userId);
    }
    await clearIfCurrent(store, postId, userId, raw);
  });
};
