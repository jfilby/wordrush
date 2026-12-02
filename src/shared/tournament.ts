import {
  addUtcDate,
  isRecord,
  isUtcDate,
  utcDayStart,
} from './dailyGame';
import {
  DIFFICULTY_LABELS,
  isDifficulty,
  type Difficulty,
} from './difficulty';

export const TOURNAMENT_PAGE_SIZE = 10;
export const TOURNAMENT_HISTORY_LIMIT = 8;
export const TOURNAMENT_MAX_GAMES = 7;
export const TOURNAMENT_SETTLEMENT_GRACE_MS = 5 * 60 * 1000;
export const TOURNAMENT_RECORD_TTL_MS = 35 * 24 * 60 * 60 * 1000;
export const TOURNAMENT_RECORD_TTL_SECONDS = 35 * 24 * 60 * 60;

export type TournamentStatus = 'open' | 'closed';
export type TournamentPhase = 'active' | 'finalizing' | 'final';

export type Tournament = {
  id: string;
  weekStart: string;
  weekEnd: string;
  difficulty: Difficulty;
  name: string;
  startAt: number;
  endAt: number;
  status: TournamentStatus;
  createdAt: number;
  closedAt: number | null;
  updatedAt: number;
  version: number;
};

export type TournamentEntry = {
  tournamentId: string;
  userId: string;
  username: string;
  rank: number;
  totalPoints: number;
  gamesCompleted: number;
  firstPlaceFinishes: number;
  secondPlaceFinishes: number;
  updatedAt: number;
};

export type TournamentGameResult = {
  tournamentId: string;
  gameId: string;
  difficulty: Difficulty;
  userId: string;
  username: string;
  matchId: string;
  score: number;
  completedAt: number;
  gameSeed: string;
  finishingPosition: number;
  pointsAwarded: number;
  updatedAt: number;
};

export type TournamentSummary = {
  id: string;
  name: string;
  weekStart: string;
  weekEnd: string;
  difficulty: Difficulty;
  startAt: number;
  endAt: number;
  status: TournamentStatus;
  phase: TournamentPhase;
};

export type TournamentRow = {
  rank: number;
  username: string;
  totalPoints: number;
  gamesCompleted: number;
  firstPlaceFinishes: number;
  secondPlaceFinishes: number;
  isCurrentUser: boolean;
};

export type TournamentHistoryItem = {
  tournament: TournamentSummary;
  winners: {
    rank: number;
    username: string;
    totalPoints: number;
  }[];
};

export type TournamentResponse = {
  tournament: TournamentSummary;
  rows: TournamentRow[];
  viewer: TournamentRow | null;
  history: TournamentHistoryItem[];
  currentId: string;
  serverNow: number;
  updatedAt: number;
};

export const isTournamentStatus = (
  value: unknown
): value is TournamentStatus => value === 'open' || value === 'closed';

export const isTournamentPhase = (
  value: unknown
): value is TournamentPhase =>
  value === 'active' || value === 'finalizing' || value === 'final';

export const tournamentId = (
  weekStart: string,
  difficulty: Difficulty
): string => `wt-${weekStart}-${difficulty}`;

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const dayLabel = (date: string): string => {
  const time = Date.parse(`${date}T00:00:00Z`);
  const value = new Date(time);
  return `${MONTHS[value.getUTCMonth()]} ${value.getUTCDate()}`;
};

const yearLabel = (date: string): number =>
  new Date(Date.parse(`${date}T00:00:00Z`)).getUTCFullYear();

export const tournamentDateRange = (
  weekStart: string,
  weekEnd: string
): string => {
  if (!isUtcDate(weekStart) || !isUtcDate(weekEnd)) {
    throw new Error('Invalid tournament week');
  }
  const startYear = yearLabel(weekStart);
  const endYear = yearLabel(weekEnd);
  if (startYear !== endYear) {
    return (
      `${dayLabel(weekStart)}, ${startYear}–` +
      `${dayLabel(weekEnd)}, ${endYear}`
    );
  }
  return `${dayLabel(weekStart)}–${dayLabel(weekEnd)}, ${startYear}`;
};

export const tournamentName = (
  weekStart: string,
  weekEnd: string,
  difficulty: Difficulty
): string => {
  const range = tournamentDateRange(weekStart, weekEnd);
  return `Weekly Tournament · ${range} · ${DIFFICULTY_LABELS[difficulty]}`;
};

export const tournamentWeekEnd = (weekStart: string): string =>
  addUtcDate(weekStart, 6);

/** Monday 00:00 through the following Monday 00:00, exclusive. */
export const tournamentStartAt = (weekStart: string): number =>
  utcDayStart(weekStart);

export const tournamentEndAt = (weekStart: string): number =>
  utcDayStart(addUtcDate(weekStart, TOURNAMENT_MAX_GAMES));

export const tournamentPhase = (
  tournament: Pick<Tournament, 'status' | 'endAt'>,
  now: number
): TournamentPhase => {
  if (tournament.status === 'closed') return 'final';
  return now >= tournament.endAt ? 'finalizing' : 'active';
};

export const tournamentPointsForPosition = (position: number): number => {
  if (!Number.isFinite(position) || position < 1) return 0;
  if (position === 1) return 100;
  if (position === 2) return 80;
  if (position === 3) return 70;
  if (position === 4) return 60;
  if (position === 5) return 50;
  if (position <= 10) return 40;
  if (position <= 20) return 25;
  return 10;
};

const compareRankValues = (
  a: TournamentEntry,
  b: TournamentEntry
): number =>
  b.totalPoints - a.totalPoints ||
  b.firstPlaceFinishes - a.firstPlaceFinishes ||
  b.secondPlaceFinishes - a.secondPlaceFinishes ||
  b.gamesCompleted - a.gamesCompleted;

export const compareTournamentEntries = (
  a: TournamentEntry,
  b: TournamentEntry
): number =>
  compareRankValues(a, b) ||
  (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);

/** Sorts entries and applies competition ranking (1, 2, 2, 4). */
export const rankTournamentEntries = (
  entries: readonly TournamentEntry[]
): TournamentEntry[] => {
  const sorted = [...entries].sort(compareTournamentEntries);
  const ranked: TournamentEntry[] = [];
  for (let index = 0; index < sorted.length; index += 1) {
    const entry = sorted[index];
    if (entry === undefined) continue;
    const previous = sorted[index - 1];
    const previousRanked = ranked[index - 1];
    const rank =
      previous !== undefined &&
      previousRanked !== undefined &&
      compareRankValues(previous, entry) === 0
        ? previousRanked.rank
        : index + 1;
    ranked.push({ ...entry, rank });
  }
  return ranked;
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

/** Fixed-width standings key: points, firsts, seconds, games, user id. */
export const encodeTournamentMember = (
  entry: Pick<
    TournamentEntry,
    | 'totalPoints'
    | 'firstPlaceFinishes'
    | 'secondPlaceFinishes'
    | 'gamesCompleted'
    | 'userId'
  >
): string =>
  `${descending(entry.totalPoints, 6)}` +
  `${descending(entry.firstPlaceFinishes, 3)}` +
  `${descending(entry.secondPlaceFinishes, 3)}` +
  `${descending(entry.gamesCompleted, 3)}` +
  `|${entry.userId}`;

export const tournamentMemberUserId = (member: string): string | null => {
  const separator = member.lastIndexOf('|');
  if (separator < 0) return null;
  const userId = member.slice(separator + 1);
  return userId === '' ? null : userId;
};

export const isTournament = (value: unknown): value is Tournament => {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || value.id === '') return false;
  if (!isUtcDate(value.weekStart) || !isUtcDate(value.weekEnd)) return false;
  if (!isDifficulty(value.difficulty)) return false;
  if (typeof value.name !== 'string' || value.name === '') return false;
  if (
    typeof value.startAt !== 'number' ||
    !Number.isFinite(value.startAt) ||
    typeof value.endAt !== 'number' ||
    !Number.isFinite(value.endAt) ||
    value.endAt <= value.startAt
  ) {
    return false;
  }
  if (!isTournamentStatus(value.status)) return false;
  if (
    typeof value.createdAt !== 'number' ||
    !Number.isFinite(value.createdAt) ||
    typeof value.updatedAt !== 'number' ||
    !Number.isFinite(value.updatedAt) ||
    typeof value.version !== 'number' ||
    !Number.isInteger(value.version) ||
    value.version < 0
  ) {
    return false;
  }
  if (value.closedAt !== null) {
    if (
      typeof value.closedAt !== 'number' ||
      !Number.isFinite(value.closedAt)
    ) {
      return false;
    }
  }
  return true;
};

export const isTournamentEntry = (
  value: unknown
): value is TournamentEntry => {
  if (!isRecord(value)) return false;
  if (
    typeof value.tournamentId !== 'string' ||
    typeof value.userId !== 'string' ||
    value.userId === '' ||
    typeof value.username !== 'string'
  ) {
    return false;
  }
  return (
    typeof value.rank === 'number' &&
    Number.isInteger(value.rank) &&
    value.rank > 0 &&
    typeof value.totalPoints === 'number' &&
    Number.isFinite(value.totalPoints) &&
    typeof value.gamesCompleted === 'number' &&
    Number.isInteger(value.gamesCompleted) &&
    value.gamesCompleted >= 0 &&
    typeof value.firstPlaceFinishes === 'number' &&
    Number.isInteger(value.firstPlaceFinishes) &&
    value.firstPlaceFinishes >= 0 &&
    typeof value.secondPlaceFinishes === 'number' &&
    Number.isInteger(value.secondPlaceFinishes) &&
    value.secondPlaceFinishes >= 0 &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt)
  );
};

export const isTournamentGameResult = (
  value: unknown
): value is TournamentGameResult => {
  if (!isRecord(value)) return false;
  if (
    typeof value.tournamentId !== 'string' ||
    !isUtcDate(value.gameId) ||
    !isDifficulty(value.difficulty) ||
    typeof value.userId !== 'string' ||
    value.userId === '' ||
    typeof value.username !== 'string' ||
    typeof value.matchId !== 'string' ||
    value.matchId === '' ||
    typeof value.gameSeed !== 'string' ||
    value.gameSeed === ''
  ) {
    return false;
  }
  return (
    typeof value.score === 'number' &&
    Number.isFinite(value.score) &&
    typeof value.completedAt === 'number' &&
    Number.isFinite(value.completedAt) &&
    typeof value.finishingPosition === 'number' &&
    Number.isInteger(value.finishingPosition) &&
    value.finishingPosition >= 0 &&
    typeof value.pointsAwarded === 'number' &&
    Number.isFinite(value.pointsAwarded) &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt)
  );
};

const isTournamentSummary = (value: unknown): value is TournamentSummary => {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || typeof value.name !== 'string') {
    return false;
  }
  if (!isUtcDate(value.weekStart) || !isUtcDate(value.weekEnd)) return false;
  if (!isDifficulty(value.difficulty)) return false;
  if (!isTournamentStatus(value.status)) return false;
  if (!isTournamentPhase(value.phase)) return false;
  return (
    typeof value.startAt === 'number' &&
    Number.isFinite(value.startAt) &&
    typeof value.endAt === 'number' &&
    Number.isFinite(value.endAt)
  );
};

const isTournamentRow = (value: unknown): value is TournamentRow => {
  if (!isRecord(value)) return false;
  return (
    typeof value.rank === 'number' &&
    Number.isInteger(value.rank) &&
    value.rank > 0 &&
    typeof value.username === 'string' &&
    typeof value.totalPoints === 'number' &&
    Number.isFinite(value.totalPoints) &&
    typeof value.gamesCompleted === 'number' &&
    Number.isInteger(value.gamesCompleted) &&
    value.gamesCompleted >= 0 &&
    typeof value.firstPlaceFinishes === 'number' &&
    Number.isInteger(value.firstPlaceFinishes) &&
    value.firstPlaceFinishes >= 0 &&
    typeof value.secondPlaceFinishes === 'number' &&
    Number.isInteger(value.secondPlaceFinishes) &&
    value.secondPlaceFinishes >= 0 &&
    typeof value.isCurrentUser === 'boolean'
  );
};

const isHistoryItem = (value: unknown): value is TournamentHistoryItem => {
  if (!isRecord(value) || !isTournamentSummary(value.tournament)) {
    return false;
  }
  if (!Array.isArray(value.winners)) return false;
  return value.winners.every((winner) => {
    if (!isRecord(winner)) return false;
    return (
      typeof winner.rank === 'number' &&
      Number.isInteger(winner.rank) &&
      winner.rank > 0 &&
      typeof winner.username === 'string' &&
      typeof winner.totalPoints === 'number' &&
      Number.isFinite(winner.totalPoints)
    );
  });
};

export const isTournamentResponse = (
  value: unknown
): value is TournamentResponse => {
  if (!isRecord(value)) return false;
  if (!isTournamentSummary(value.tournament)) return false;
  if (!Array.isArray(value.rows) || !value.rows.every(isTournamentRow)) {
    return false;
  }
  if (value.viewer !== null && !isTournamentRow(value.viewer)) return false;
  if (
    !Array.isArray(value.history) ||
    !value.history.every(isHistoryItem)
  ) {
    return false;
  }
  return (
    typeof value.currentId === 'string' &&
    typeof value.serverNow === 'number' &&
    Number.isFinite(value.serverNow) &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt)
  );
};
