import type { RedisClient, TxClientLike } from '@devvit/web/server';
import { addUtcDate, isUtcDate, utcDate } from '../../../shared/dailyGame';
import type { Difficulty } from '../../../shared/difficulty';
import { DIFFICULTIES, isDifficulty } from '../../../shared/difficulty';
import { leaderboardWeekStart } from '../../../shared/leaderboard';
import {
  TOURNAMENT_HISTORY_LIMIT,
  TOURNAMENT_MAX_GAMES,
  TOURNAMENT_PAGE_SIZE,
  TOURNAMENT_RECORD_TTL_MS,
  TOURNAMENT_RECORD_TTL_SECONDS,
  TOURNAMENT_SETTLEMENT_GRACE_MS,
  encodeTournamentMember,
  isTournament,
  isTournamentEntry,
  isTournamentGameResult,
  rankTournamentEntries,
  tournamentEndAt,
  tournamentId,
  tournamentMemberUserId,
  tournamentName,
  tournamentPhase,
  tournamentPointsForPosition,
  tournamentStartAt,
  tournamentWeekEnd,
  type Tournament,
  type TournamentEntry,
  type TournamentGameResult,
  type TournamentHistoryItem,
  type TournamentResponse,
  type TournamentRow,
  type TournamentSummary,
} from '../../../shared/tournament';
import {
  acquireTokenLock,
  releaseTokenLock,
} from '../../core/lock';

export const TOURNAMENT_OPEN_KEY = 'tour:open';
export const TOURNAMENT_INBOX_KEY = 'tour:inbox';
export const H2H_COMPLETED_KEY = 'lb:h2h:completed';

const META_PREFIX = 'tour:meta';
const ENTRIES_PREFIX = 'tour:entries';
const BOARD_PREFIX = 'tour:board';
const GAME_PREFIX = 'tour:game';
const INDEX_PREFIX = 'tour:index';
const LOCK_PREFIX = 'tour:lock';
const SEEN_PREFIX = 'tour:seen';
const H2H_MATCH_PREFIX = 'lb:h2h:match';

const LOCK_SECONDS = 10;
const INBOX_BATCH = 100;
const RECOVERY_BATCH = 100;
const MAINTENANCE_BATCH = 12;

export type TournamentRedis = Pick<
  RedisClient,
  | 'get'
  | 'set'
  | 'del'
  | 'watch'
  | 'hGet'
  | 'hGetAll'
  | 'hSet'
  | 'hDel'
  | 'zAdd'
  | 'zRem'
  | 'zRange'
  | 'expire'
>;

export type CompletedMatchPlayer = {
  userId: string;
  username: string;
  score: number;
  elapsedMs: number;
};

export type CompletedMatch = {
  matchId: string;
  date: string;
  difficulty: Difficulty;
  gameSeed: string;
  completedAt: number;
  players: readonly [CompletedMatchPlayer, CompletedMatchPlayer];
};

export type TournamentTx = Pick<TxClientLike, 'set' | 'zAdd' | 'expire'>;

export const tournamentMetaKey = (id: string): string => `${META_PREFIX}:${id}`;
export const tournamentEntriesKey = (id: string): string =>
  `${ENTRIES_PREFIX}:${id}`;
export const tournamentBoardKey = (id: string): string =>
  `${BOARD_PREFIX}:${id}`;
export const tournamentGameKey = (id: string, date: string): string =>
  `${GAME_PREFIX}:${id}:${date}`;
export const tournamentIndexKey = (difficulty: Difficulty): string =>
  `${INDEX_PREFIX}:${difficulty}`;
export const tournamentLockKey = (id: string): string => `${LOCK_PREFIX}:${id}`;
export const tournamentSeenKey = (matchId: string): string =>
  `${SEEN_PREFIX}:${matchId}`;

export const h2hMatchKey = (matchId: string): string =>
  `${H2H_MATCH_PREFIX}:${matchId}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isPositiveNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const parseCompletedMatch = (
  raw: string | undefined
): CompletedMatch | null => {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    const players = value.players;
    if (!Array.isArray(players) || players.length !== 2) return null;
    const parsed: CompletedMatchPlayer[] = [];
    for (const item of players) {
      if (!isRecord(item)) return null;
      if (
        typeof item.userId !== 'string' ||
        item.userId === '' ||
        typeof item.username !== 'string' ||
        typeof item.score !== 'number' ||
        !Number.isFinite(item.score) ||
        typeof item.elapsedMs !== 'number' ||
        !Number.isFinite(item.elapsedMs)
      ) {
        return null;
      }
      parsed.push({
        userId: item.userId,
        username: item.username,
        score: item.score,
        elapsedMs: item.elapsedMs,
      });
    }
    const first = parsed[0];
    const second = parsed[1];
    if (!first || !second || first.userId === second.userId) return null;
    if (
      typeof value.matchId !== 'string' ||
      value.matchId === '' ||
      !isUtcDate(value.date) ||
      !isDifficulty(value.difficulty) ||
      typeof value.gameSeed !== 'string' ||
      value.gameSeed === '' ||
      !isPositiveNumber(value.completedAt)
    ) {
      return null;
    }
    return {
      matchId: value.matchId,
      date: value.date,
      difficulty: value.difficulty,
      gameSeed: value.gameSeed,
      completedAt: value.completedAt,
      players: [first, second],
    };
  } catch {
    return null;
  }
};

export const serializeCompletedMatch = (match: CompletedMatch): string =>
  JSON.stringify(match);

/**
 * Writes the immutable H2H handoff record, the completed-match index, and the
 * tournament inbox in the same transaction as match completion.
 */
export const queueCompletedMatch = async (
  tx: TournamentTx,
  match: CompletedMatch
): Promise<void> => {
  const expiration = new Date(
    match.completedAt + TOURNAMENT_RECORD_TTL_MS
  );
  await tx.set(h2hMatchKey(match.matchId), serializeCompletedMatch(match), {
    expiration,
  });
  await tx.zAdd(H2H_COMPLETED_KEY, {
    member: match.matchId,
    score: match.completedAt,
  });
  await tx.expire(H2H_COMPLETED_KEY, TOURNAMENT_RECORD_TTL_SECONDS);
  await tx.zAdd(TOURNAMENT_INBOX_KEY, {
    member: match.matchId,
    score: match.completedAt,
  });
  await tx.expire(TOURNAMENT_INBOX_KEY, TOURNAMENT_RECORD_TTL_SECONDS);
};

const parseTournament = (raw: string | undefined): Tournament | null => {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isTournament(value) ? value : null;
  } catch {
    return null;
  }
};

export const readTournament = async (
  store: TournamentRedis,
  id: string
): Promise<Tournament | null> =>
  parseTournament(await store.get(tournamentMetaKey(id)));

const readEntry = async (
  store: TournamentRedis,
  id: string,
  userId: string
): Promise<TournamentEntry | null> => {
  const raw = await store.hGet(tournamentEntriesKey(id), userId);
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isTournamentEntry(value) ? value : null;
  } catch {
    return null;
  }
};

const readDailySeed = async (
  store: TournamentRedis,
  date: string,
  difficulty: Difficulty
): Promise<string | null> => {
  const raw = await store.get(`games:${date}:${difficulty}`);
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) && typeof value.seed === 'string'
      ? value.seed
      : null;
  } catch {
    return null;
  }
};

const readGameRows = async (
  store: TournamentRedis,
  tournament: Tournament
): Promise<Map<string, Map<string, TournamentGameResult>>> => {
  const rows = new Map<string, Map<string, TournamentGameResult>>();
  for (let offset = 0; offset < TOURNAMENT_MAX_GAMES; offset += 1) {
    const date = addUtcDate(tournament.weekStart, offset);
    const seed = await readDailySeed(store, date, tournament.difficulty);
    const stored = await store.hGetAll(tournamentGameKey(tournament.id, date));
    const day = new Map<string, TournamentGameResult>();
    const stale: string[] = [];
    for (const [userId, raw] of Object.entries(stored)) {
      try {
        const value: unknown = JSON.parse(raw);
        if (
          isTournamentGameResult(value) &&
          (seed === null || value.gameSeed === seed)
        ) {
          day.set(userId, value);
        } else {
          stale.push(userId);
        }
      } catch {
        stale.push(userId);
      }
    }
    if (stale.length > 0) {
      await store.hDel(tournamentGameKey(tournament.id, date), stale);
    }
    rows.set(date, day);
  }
  return rows;
};

const betterResult = (
  candidate: TournamentGameResult,
  existing: TournamentGameResult
): boolean =>
  candidate.score > existing.score ||
  (candidate.score === existing.score &&
    candidate.completedAt < existing.completedAt);

type BuiltTournament = {
  rows: Map<string, Map<string, TournamentGameResult>>;
  entries: TournamentEntry[];
  members: string[];
  changedRows: TournamentGameResult[];
};

const buildTournament = (
  tournament: Tournament,
  rows: Map<string, Map<string, TournamentGameResult>>,
  now: number
): BuiltTournament => {
  const changedRows: TournamentGameResult[] = [];
  const totals = new Map<
    string,
    {
      username: string;
      totalPoints: number;
      gamesCompleted: number;
      firsts: number;
      seconds: number;
    }
  >();

  for (let offset = 0; offset < TOURNAMENT_MAX_GAMES; offset += 1) {
    const date = addUtcDate(tournament.weekStart, offset);
    const day = rows.get(date) ?? new Map<string, TournamentGameResult>();
    const sorted = [...day.values()].sort(
      (a, b) =>
        b.score - a.score ||
        a.completedAt - b.completedAt ||
        (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0)
    );
    for (let index = 0; index < sorted.length; index += 1) {
      const row = sorted[index];
      if (!row) continue;
      const position = index + 1;
      const points = tournamentPointsForPosition(position);
      const next: TournamentGameResult = {
        ...row,
        finishingPosition: position,
        pointsAwarded: points,
        updatedAt: now,
      };
      day.set(next.userId, next);
      rows.set(date, day);
      if (
        row.finishingPosition !== position ||
        row.pointsAwarded !== points
      ) {
        changedRows.push(next);
      }
      const total = totals.get(next.userId) ?? {
        username: next.username,
        totalPoints: 0,
        gamesCompleted: 0,
        firsts: 0,
        seconds: 0,
      };
      total.username = next.username;
      total.totalPoints += points;
      total.gamesCompleted += 1;
      if (position === 1) total.firsts += 1;
      if (position === 2) total.seconds += 1;
      totals.set(next.userId, total);
    }
  }

  const entries = rankTournamentEntries(
    [...totals.entries()].map(([userId, total]) => ({
      tournamentId: tournament.id,
      userId,
      username: total.username,
      rank: 0,
      totalPoints: total.totalPoints,
      gamesCompleted: total.gamesCompleted,
      firstPlaceFinishes: total.firsts,
      secondPlaceFinishes: total.seconds,
      updatedAt: now,
    }))
  );
  const members = entries.map((entry) => encodeTournamentMember(entry));
  return { rows, entries, members, changedRows };
};

const commitTournament = async (params: {
  store: TournamentRedis;
  tournament: Tournament;
  built: BuiltTournament;
  now: number;
  closed: boolean;
  expectedVersion: number;
}): Promise<boolean> => {
  const { store, tournament, built, now, closed, expectedVersion } = params;
  const metaKey = tournamentMetaKey(tournament.id);
  const lockKey = tournamentLockKey(tournament.id);
  const tx = await store.watch(metaKey, lockKey);
  const current = parseTournament(await store.get(metaKey));
  if (current === null || current.version !== expectedVersion) {
    await tx.unwatch();
    return false;
  }
  const next: Tournament = {
    ...current,
    status: closed ? 'closed' : current.status,
    closedAt: closed ? now : current.closedAt,
    updatedAt: now,
    version: current.version + 1,
  };
  await tx.multi();
  for (const row of built.changedRows) {
    await tx.hSet(tournamentGameKey(tournament.id, row.gameId), {
      [row.userId]: JSON.stringify(row),
    });
  }
  await tx.del(
    tournamentEntriesKey(tournament.id),
    tournamentBoardKey(tournament.id)
  );
  if (built.entries.length > 0) {
    await tx.hSet(
      tournamentEntriesKey(tournament.id),
      Object.fromEntries(
        built.entries.map((entry) => [entry.userId, JSON.stringify(entry)])
      )
    );
    await tx.zAdd(
      tournamentBoardKey(tournament.id),
      ...built.members.map((member) => ({ member, score: 0 }))
    );
  }
  await tx.set(metaKey, JSON.stringify(next));
  if (closed) {
    await tx.zRem(TOURNAMENT_OPEN_KEY, [tournament.id]);
  }
  return (await tx.exec()) !== null;
};

export const ensureTournament = async (
  store: TournamentRedis,
  weekStart: string,
  difficulty: Difficulty,
  now: number = Date.now()
): Promise<Tournament> => {
  const id = tournamentId(weekStart, difficulty);
  const existing = await readTournament(store, id);
  if (existing !== null) {
    if (existing.status === 'open') {
      await store.zAdd(TOURNAMENT_OPEN_KEY, {
        member: id,
        score: existing.startAt,
      });
    }
    await store.zAdd(tournamentIndexKey(difficulty), {
      member: id,
      score: existing.startAt,
    });
    return existing;
  }
  const weekEnd = tournamentWeekEnd(weekStart);
  const created: Tournament = {
    id,
    weekStart,
    weekEnd,
    difficulty,
    name: tournamentName(weekStart, weekEnd, difficulty),
    startAt: tournamentStartAt(weekStart),
    endAt: tournamentEndAt(weekStart),
    status: 'open',
    createdAt: now,
    closedAt: null,
    updatedAt: now,
    version: 0,
  };
  await store.set(tournamentMetaKey(id), JSON.stringify(created), {
    nx: true,
  });
  const stored = (await readTournament(store, id)) ?? created;
  if (stored.status === 'open') {
    await store.zAdd(TOURNAMENT_OPEN_KEY, {
      member: id,
      score: stored.startAt,
    });
  }
  await store.zAdd(tournamentIndexKey(difficulty), {
    member: id,
    score: stored.startAt,
  });
  return stored;
};

const currentWeekStart = (now: number): string =>
  leaderboardWeekStart(utcDate(new Date(now)));

export type SettleOutcome = 'settled' | 'skipped' | 'deferred';

const markSeen = async (
  store: TournamentRedis,
  matchId: string,
  now: number
): Promise<void> => {
  await store.set(tournamentSeenKey(matchId), '1', {
    expiration: new Date(now + TOURNAMENT_RECORD_TTL_MS),
  });
};

export const settleTournamentMatch = async (
  store: TournamentRedis,
  matchId: string,
  now: number = Date.now()
): Promise<SettleOutcome> => {
  const match = parseCompletedMatch(await store.get(h2hMatchKey(matchId)));
  if (match === null) return 'skipped';
  const weekStart = leaderboardWeekStart(match.date);
  const id = tournamentId(weekStart, match.difficulty);
  const isCurrent = weekStart === currentWeekStart(now);
  const tournament = isCurrent
    ? await ensureTournament(store, weekStart, match.difficulty, now)
    : await readTournament(store, id);
  if (tournament === null || tournament.status === 'closed') {
    return 'skipped';
  }
  if (
    match.completedAt < tournament.startAt ||
    match.completedAt >= tournament.endAt
  ) {
    return 'skipped';
  }
  const seed = await readDailySeed(store, match.date, match.difficulty);
  if (seed === null) {
    return now >= tournament.endAt + TOURNAMENT_SETTLEMENT_GRACE_MS
      ? 'skipped'
      : 'deferred';
  }
  if (seed !== match.gameSeed) return 'skipped';

  const lockKey = tournamentLockKey(id);
  const token = await acquireTokenLock(store, lockKey, LOCK_SECONDS, now);
  if (token === null) return 'deferred';
  try {
    const current = await readTournament(store, id);
    if (current === null || current.status === 'closed') {
      return 'skipped';
    }
    if (
      match.completedAt < current.startAt ||
      match.completedAt >= current.endAt
    ) {
      return 'skipped';
    }
    const lockedSeed = await readDailySeed(
      store,
      match.date,
      match.difficulty
    );
    if (lockedSeed === null) {
      return now >= current.endAt + TOURNAMENT_SETTLEMENT_GRACE_MS
        ? 'skipped'
        : 'deferred';
    }
    if (lockedSeed !== match.gameSeed) return 'skipped';
    const rows = await readGameRows(store, current);
    const day = rows.get(match.date) ?? new Map<string, TournamentGameResult>();
    let changed = false;
    for (const player of match.players) {
      const candidate: TournamentGameResult = {
        tournamentId: id,
        gameId: match.date,
        difficulty: match.difficulty,
        userId: player.userId,
        username: player.username,
        matchId: match.matchId,
        score: player.score,
        completedAt: match.completedAt,
        gameSeed: match.gameSeed,
        finishingPosition: 0,
        pointsAwarded: 0,
        updatedAt: now,
      };
      const existing = day.get(player.userId);
      if (existing === undefined || betterResult(candidate, existing)) {
        day.set(player.userId, candidate);
        changed = true;
      }
    }
    rows.set(match.date, day);
    if (!changed) {
      await markSeen(store, matchId, now);
      await store.zRem(TOURNAMENT_INBOX_KEY, [matchId]);
      return 'settled';
    }
    const built = buildTournament(current, rows, now);
    const committed = await commitTournament({
      store,
      tournament: current,
      built,
      now,
      closed: false,
      expectedVersion: current.version,
    });
    if (!committed) return 'deferred';
    await markSeen(store, matchId, now);
    await store.zRem(TOURNAMENT_INBOX_KEY, [matchId]);
    return 'settled';
  } finally {
    await releaseTokenLock(store, lockKey, token);
  }
};

export const recalculateTournament = async (
  store: TournamentRedis,
  id: string,
  now: number = Date.now()
): Promise<boolean> => {
  const tournament = await readTournament(store, id);
  if (tournament === null || tournament.status === 'closed') return false;
  const lockKey = tournamentLockKey(id);
  const token = await acquireTokenLock(store, lockKey, LOCK_SECONDS, now);
  if (token === null) return false;
  try {
    const current = await readTournament(store, id);
    if (current === null || current.status === 'closed') return false;
    const rows = await readGameRows(store, current);
    const built = buildTournament(current, rows, now);
    return await commitTournament({
      store,
      tournament: current,
      built,
      now,
      closed: false,
      expectedVersion: current.version,
    });
  } finally {
    await releaseTokenLock(store, lockKey, token);
  }
};

const closeTournament = async (
  store: TournamentRedis,
  id: string,
  now: number
): Promise<boolean> => {
  const tournament = await readTournament(store, id);
  if (tournament === null || tournament.status === 'closed') return false;
  const lockKey = tournamentLockKey(id);
  const token = await acquireTokenLock(store, lockKey, LOCK_SECONDS, now);
  if (token === null) return false;
  try {
    const current = await readTournament(store, id);
    if (current === null || current.status === 'closed') return false;
    const rows = await readGameRows(store, current);
    const built = buildTournament(current, rows, now);
    return await commitTournament({
      store,
      tournament: current,
      built,
      now,
      closed: true,
      expectedVersion: current.version,
    });
  } finally {
    await releaseTokenLock(store, lockKey, token);
  }
};

const drainInbox = async (
  store: TournamentRedis,
  now: number
): Promise<{ processed: number; deferred: number; backlog: boolean }> => {
  const rows = await store.zRange(TOURNAMENT_INBOX_KEY, 0, INBOX_BATCH, {
    by: 'rank',
  });
  const backlog = rows.length > INBOX_BATCH;
  const batch = rows.slice(0, INBOX_BATCH);
  let processed = 0;
  let deferred = 0;
  for (const row of batch) {
    const outcome = await settleTournamentMatch(store, row.member, now);
    if (outcome === 'deferred') {
      deferred += 1;
    } else {
      processed += 1;
      await markSeen(store, row.member, now);
      await store.zRem(TOURNAMENT_INBOX_KEY, [row.member]);
    }
  }
  return { processed, deferred, backlog };
};

const pruneCompletedIndex = async (
  store: TournamentRedis,
  now: number
): Promise<void> => {
  const cutoff = now - TOURNAMENT_RECORD_TTL_MS;
  const rows = await store.zRange(H2H_COMPLETED_KEY, '-inf', cutoff, {
    by: 'score',
    limit: { offset: 0, count: RECOVERY_BATCH },
  });
  if (rows.length > 0) {
    await store.zRem(
      H2H_COMPLETED_KEY,
      rows.map((row) => row.member)
    );
  }
};

const recoverInbox = async (
  store: TournamentRedis,
  tournament: Tournament
): Promise<number> => {
  const rows = await store.zRange(
    H2H_COMPLETED_KEY,
    tournament.startAt,
    tournament.endAt - 1,
    { by: 'score', limit: { offset: 0, count: RECOVERY_BATCH } }
  );
  let queued = 0;
  for (const row of rows) {
    const seen = await store.get(tournamentSeenKey(row.member));
    if (seen !== undefined) continue;
    const match = parseCompletedMatch(await store.get(h2hMatchKey(row.member)));
    if (
      match === null ||
      match.difficulty !== tournament.difficulty ||
      match.date < tournament.weekStart ||
      match.date > tournament.weekEnd
    ) {
      continue;
    }
    await store.zAdd(TOURNAMENT_INBOX_KEY, {
      member: row.member,
      score: row.score,
    });
    queued += 1;
  }
  if (queued > 0) {
    await store.expire(TOURNAMENT_INBOX_KEY, TOURNAMENT_RECORD_TTL_SECONDS);
  }
  return queued;
};

export const runTournamentMaintenance = async (
  store: TournamentRedis,
  now: number = Date.now()
): Promise<{
  ensured: number;
  processed: number;
  deferred: number;
  queued: number;
  closed: number;
  recalculated: number;
}> => {
  const weekStart = currentWeekStart(now);
  let ensured = 0;
  for (const difficulty of DIFFICULTIES) {
    await ensureTournament(store, weekStart, difficulty, now);
    ensured += 1;
  }

  await pruneCompletedIndex(store, now);
  const openRows = (
    await store.zRange(TOURNAMENT_OPEN_KEY, 0, -1, { by: 'rank' })
  ).slice(0, MAINTENANCE_BATCH);
  let queued = 0;
  for (const row of openRows) {
    const tournament = await readTournament(store, row.member);
    if (tournament !== null && tournament.status === 'open') {
      queued += await recoverInbox(store, tournament);
    }
  }

  const drain = await drainInbox(store, now);
  let closed = 0;
  let recalculated = 0;
  for (const row of openRows) {
    const tournament = await readTournament(store, row.member);
    if (tournament === null) {
      await store.zRem(TOURNAMENT_OPEN_KEY, [row.member]);
      continue;
    }
    if (tournament.status === 'closed') {
      await store.zRem(TOURNAMENT_OPEN_KEY, [tournament.id]);
      continue;
    }
    if (
      now >= tournament.endAt + TOURNAMENT_SETTLEMENT_GRACE_MS &&
      drain.deferred === 0 &&
      !drain.backlog
    ) {
      if (await closeTournament(store, tournament.id, now)) closed += 1;
    } else if (await recalculateTournament(store, tournament.id, now)) {
      recalculated += 1;
    }
  }

  return {
    ensured,
    processed: drain.processed,
    deferred: drain.deferred,
    queued,
    closed,
    recalculated,
  };
};

const summaryOf = (tournament: Tournament, now: number): TournamentSummary => ({
  id: tournament.id,
  name: tournament.name,
  weekStart: tournament.weekStart,
  weekEnd: tournament.weekEnd,
  difficulty: tournament.difficulty,
  startAt: tournament.startAt,
  endAt: tournament.endAt,
  status: tournament.status,
  phase: tournamentPhase(tournament, now),
});

const rowOf = (
  entry: TournamentEntry,
  viewerId: string
): TournamentRow => ({
  rank: entry.rank,
  username: entry.username,
  totalPoints: entry.totalPoints,
  gamesCompleted: entry.gamesCompleted,
  firstPlaceFinishes: entry.firstPlaceFinishes,
  secondPlaceFinishes: entry.secondPlaceFinishes,
  isCurrentUser: entry.userId === viewerId,
});

const topEntries = async (
  store: TournamentRedis,
  id: string
): Promise<TournamentEntry[]> => {
  const members = await store.zRange(tournamentBoardKey(id), '-', '+', {
    by: 'lex',
    limit: { offset: 0, count: TOURNAMENT_PAGE_SIZE },
  });
  const entries: TournamentEntry[] = [];
  for (const member of members) {
    const userId = tournamentMemberUserId(member.member);
    if (userId === null) continue;
    const entry = await readEntry(store, id, userId);
    if (entry !== null) entries.push(entry);
  }
  if (entries.length > 0) return entries;
  const stored = await store.hGetAll(tournamentEntriesKey(id));
  const fallback: TournamentEntry[] = [];
  for (const raw of Object.values(stored)) {
    try {
      const value: unknown = JSON.parse(raw);
      if (isTournamentEntry(value)) fallback.push(value);
    } catch {
      // Ignore corrupt entry rows; maintenance rebuilds them.
    }
  }
  return rankTournamentEntries(fallback).slice(0, TOURNAMENT_PAGE_SIZE);
};

const historyFor = async (
  store: TournamentRedis,
  difficulty: Difficulty,
  now: number,
  limit: number = TOURNAMENT_HISTORY_LIMIT
): Promise<TournamentHistoryItem[]> => {
  const rows = await store.zRange(
    tournamentIndexKey(difficulty),
    -(limit * 8),
    -1,
    { by: 'rank' }
  );
  const history: TournamentHistoryItem[] = [];
  const end = rows.length;
  for (let index = end - 1; index >= 0 && history.length < limit; index -= 1) {
    const row = rows[index];
    if (!row) continue;
    const tournament = await readTournament(store, row.member);
    if (tournament === null || tournament.status !== 'closed') continue;
    const winners = (await topEntries(store, row.member))
      .filter((entry) => entry.rank === 1)
      .map((entry) => ({
        rank: entry.rank,
        username: entry.username,
        totalPoints: entry.totalPoints,
      }));
    if (winners.length === 0) continue;
    history.push({
      tournament: summaryOf(tournament, now),
      winners,
    });
  }
  return history;
};

export const getTournamentResponse = async (params: {
  store: TournamentRedis;
  difficulty: Difficulty;
  weekStart: string;
  viewerId: string;
  now?: number;
}): Promise<TournamentResponse | null> => {
  const { store, difficulty, weekStart, viewerId, now = Date.now() } = params;
  const currentId = tournamentId(currentWeekStart(now), difficulty);
  await ensureTournament(store, currentWeekStart(now), difficulty, now);
  const id = tournamentId(weekStart, difficulty);
  const tournament =
    id === currentId
      ? await readTournament(store, currentId)
      : await readTournament(store, id);
  if (tournament === null) return null;

  const entries = await topEntries(store, id);
  const viewerEntry = await readEntry(store, id, viewerId);
  const history = await historyFor(store, difficulty, now);
  return {
    tournament: summaryOf(tournament, now),
    rows: entries.map((entry) => rowOf(entry, viewerId)),
    viewer: viewerEntry === null ? null : rowOf(viewerEntry, viewerId),
    history,
    currentId,
    serverNow: now,
    updatedAt: tournament.updatedAt,
  };
};

/** Exposed for tests and the replacement hook. */
export const voidTournamentGame = async (
  store: TournamentRedis,
  date: string,
  difficulty: Difficulty,
  now: number = Date.now()
): Promise<boolean> => {
  const weekStart = leaderboardWeekStart(date);
  const id = tournamentId(weekStart, difficulty);
  const tournament = await readTournament(store, id);
  if (tournament === null || tournament.status === 'closed') return false;
  const lockKey = tournamentLockKey(id);
  const token = await acquireTokenLock(store, lockKey, LOCK_SECONDS, now);
  if (token === null) return false;
  try {
    const current = await readTournament(store, id);
    if (current === null || current.status === 'closed') return false;
    const rows = await readGameRows(store, current);
    const built = buildTournament(current, rows, now);
    return await commitTournament({
      store,
      tournament: current,
      built,
      now,
      closed: false,
      expectedVersion: current.version,
    });
  } finally {
    await releaseTokenLock(store, lockKey, token);
  }
};


