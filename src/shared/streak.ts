import { addUtcDate, isRecord, isUtcDate } from './dailyGame';

/** How many days the activity row shows. */
export const STREAK_WINDOW_DAYS = 7;
/** Extra history kept so a reset does not erase the recent view. */
export const STREAK_HISTORY_DAYS = 14;
/** Bounds corrupt or hostile stored counts. */
export const MAX_STREAK = 10_000;
export const DEFAULT_TIME_ZONE = 'UTC';

/** Persisted per player. */
export type StreakState = {
  currentStreak: number;
  bestStreak: number;
  lastPlayedDate: string | null;
  playedDates: string[];
  timeZone: string;
  /** Latest qualifying completion instant, used to reject replays. */
  lastCompletedAt: number | null;
};

/** Safe to send to the client. */
export type StreakDay = {
  date: string;
  played: boolean;
};

export type StreakView = {
  currentStreak: number;
  bestStreak: number;
  lastPlayedDate: string | null;
  today: string;
  playedToday: boolean;
  days: StreakDay[];
  timeZone: string;
};

export const emptyStreakState = (): StreakState => ({
  currentStreak: 0,
  bestStreak: 0,
  lastPlayedDate: null,
  playedDates: [],
  timeZone: DEFAULT_TIME_ZONE,
  lastCompletedAt: null,
});

export const isValidTimeZone = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  if (value === '' || value.length > 64 || /\s/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

/** The calendar date for an instant in a timezone, falling back to UTC. */
export const dateInTimeZone = (
  now: number,
  timeZone: string
): string => {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(now));
    const part = (type: string): string =>
      parts.find((item) => item.type === type)?.value ?? '';
    const year = part('year');
    const month = part('month');
    const day = part('day');
    if (year === '' || month === '' || day === '') throw new Error('missing');
    return `${year}-${month}-${day}`;
  } catch {
    return new Date(now).toISOString().slice(0, 10);
  }
};

const count = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    return 0;
  }
  return Math.min(value, MAX_STREAK);
};

const optionalDate = (value: unknown): string | null =>
  isUtcDate(value) ? value : null;

const optionalTimestamp = (value: unknown): number | null => {
  if (value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : null;
};

const readDates = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const dates = value.filter((item) => isUtcDate(item));
  return [...new Set(dates)].sort();
};

/** Rebuilds state from a Redis hash without trusting its values. */
export const parseStreakState = (
  fields: Readonly<Record<string, string>>
): StreakState => {
  let playedDates: string[] = [];
  if (fields.playedDates !== undefined) {
    try {
      const value: unknown = JSON.parse(fields.playedDates);
      playedDates = readDates(value);
    } catch {
      playedDates = [];
    }
  }
  return {
    currentStreak: count(Number(fields.currentStreak)),
    bestStreak: count(Number(fields.bestStreak)),
    lastPlayedDate: optionalDate(fields.lastPlayedDate),
    playedDates,
    // An empty value means "never stored", so callers can fall back further.
    timeZone: isValidTimeZone(fields.timeZone) ? fields.timeZone : '',
    lastCompletedAt: optionalTimestamp(fields.lastCompletedAt),
  };
};

export const streakStateFields = (
  state: StreakState
): Record<string, string> => ({
  currentStreak: String(state.currentStreak),
  bestStreak: String(state.bestStreak),
  lastPlayedDate: state.lastPlayedDate ?? '',
  playedDates: JSON.stringify(state.playedDates),
  timeZone: state.timeZone,
  lastCompletedAt:
    state.lastCompletedAt === null ? '' : String(state.lastCompletedAt),
});

/** Keeps the stored history bounded and anchored to the latest play day. */
const mergePlayedDates = (
  existing: readonly string[],
  date: string,
  latest: string
): string[] => {
  const first = addUtcDate(latest, -(STREAK_HISTORY_DAYS - 1));
  const dates = new Set(
    existing.filter((item) => item >= first && item <= latest)
  );
  dates.add(date);
  return [...dates].sort();
};

export type StreakAdvance = {
  state: StreakState;
  changed: boolean;
};

/**
 * Applies one qualifying completion. Replaying the same completion changes
 * nothing, and an older local date never rewinds a streak.
 */
export const advanceStreak = (
  state: StreakState,
  localDate: string,
  timeZone: string,
  completedAt?: number
): StreakAdvance => {
  if (!isUtcDate(localDate)) return { state, changed: false };
  const zone = isValidTimeZone(timeZone) ? timeZone : state.timeZone;
  const timestamp =
    completedAt !== undefined &&
    Number.isFinite(completedAt) &&
    completedAt > 0
      ? Math.floor(completedAt)
      : null;

  // A retry can arrive with another timezone. The completion instant is the
  // idempotency key, so it cannot be replayed as a new calendar day.
  if (
    timestamp !== null &&
    state.lastCompletedAt !== null &&
    timestamp <= state.lastCompletedAt
  ) {
    const next = { ...state, timeZone: zone };
    return { state: next, changed: next.timeZone !== state.timeZone };
  }

  const yesterday = addUtcDate(localDate, -1);
  let currentStreak = state.currentStreak;
  let lastPlayedDate = state.lastPlayedDate;
  let playedDates = state.playedDates;

  if (state.lastPlayedDate === localDate) {
    currentStreak = Math.max(1, currentStreak);
  } else if (state.lastPlayedDate === yesterday) {
    currentStreak = Math.min(currentStreak + 1, MAX_STREAK);
    lastPlayedDate = localDate;
  } else if (
    state.lastPlayedDate === null ||
    state.lastPlayedDate < localDate
  ) {
    currentStreak = 1;
    lastPlayedDate = localDate;
  }

  if (lastPlayedDate !== null) {
    const latest =
      state.lastPlayedDate !== null && state.lastPlayedDate > localDate
        ? state.lastPlayedDate
        : localDate;
    playedDates = mergePlayedDates(state.playedDates, localDate, latest);
  }

  const bestStreak = Math.max(state.bestStreak, currentStreak);
  const next: StreakState = {
    currentStreak,
    bestStreak,
    lastPlayedDate,
    playedDates,
    timeZone: zone,
    lastCompletedAt: timestamp ?? state.lastCompletedAt,
  };
  return {
    state: next,
    changed:
      next.currentStreak !== state.currentStreak ||
      next.bestStreak !== state.bestStreak ||
      next.lastPlayedDate !== state.lastPlayedDate ||
      next.timeZone !== state.timeZone ||
      next.lastCompletedAt !== state.lastCompletedAt ||
      next.playedDates.join('/') !== state.playedDates.join('/'),
  };
};

/** A streak is still alive through the day after the last completed game. */
export const effectiveCurrentStreak = (
  state: StreakState,
  today: string
): number => {
  if (state.lastPlayedDate === null) return 0;
  if (state.lastPlayedDate >= today) return state.currentStreak;
  if (state.lastPlayedDate === addUtcDate(today, -1)) {
    return state.currentStreak;
  }
  return 0;
};

/** Builds the seven-day response for a player in their timezone. */
export const buildStreakView = (
  state: StreakState,
  now: number,
  timeZone: string
): StreakView => {
  const zone = isValidTimeZone(timeZone)
    ? timeZone
    : isValidTimeZone(state.timeZone)
      ? state.timeZone
      : DEFAULT_TIME_ZONE;
  const today = dateInTimeZone(now, zone);
  const currentStreak = effectiveCurrentStreak(state, today);
  const played = new Set(state.playedDates);

  // Older records may predate the activity history. Rebuild the visible
  // window from the stored streak so the indicator agrees with the count.
  if (state.lastPlayedDate !== null && currentStreak > 0) {
    const days = Math.min(currentStreak, STREAK_HISTORY_DAYS);
    for (let offset = 0; offset < days; offset += 1) {
      played.add(addUtcDate(state.lastPlayedDate, -offset));
    }
  }

  const days = Array.from(
    { length: STREAK_WINDOW_DAYS },
    (_, index): StreakDay => {
      const date = addUtcDate(today, index - (STREAK_WINDOW_DAYS - 1));
      return { date, played: played.has(date) };
    }
  );

  return {
    currentStreak,
    bestStreak: state.bestStreak,
    lastPlayedDate: state.lastPlayedDate,
    today,
    playedToday: state.lastPlayedDate === today,
    days,
    timeZone: zone,
  };
};

const isCount = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= MAX_STREAK;

const isStreakDay = (value: unknown): value is StreakDay =>
  isRecord(value) && isUtcDate(value.date) && typeof value.played === 'boolean';

/** Validates a streak payload before the client renders it. */
export const isStreakView = (value: unknown): value is StreakView => {
  if (!isRecord(value)) return false;
  if (!isCount(value.currentStreak) || !isCount(value.bestStreak)) {
    return false;
  }
  if (
    value.lastPlayedDate !== null &&
    !isUtcDate(value.lastPlayedDate)
  ) {
    return false;
  }
  if (!isUtcDate(value.today)) return false;
  if (typeof value.playedToday !== 'boolean') return false;
  if (typeof value.timeZone !== 'string' || value.timeZone === '') {
    return false;
  }
  if (!Array.isArray(value.days) || value.days.length !== STREAK_WINDOW_DAYS) {
    return false;
  }
  if (!value.days.every(isStreakDay)) return false;
  const last = value.days[value.days.length - 1];
  return last?.date === value.today;
};
