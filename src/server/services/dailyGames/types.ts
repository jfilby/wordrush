import {
  GENERATION_HORIZON_DAYS,
  RETENTION_DAYS,
  isRecord,
  isUtcDate,
  type DailyGameTarget,
} from '../../../shared/dailyGame';
import { isDifficulty } from '../../../shared/difficulty';

export type DailyGameTaskData = DailyGameTarget & {
  seed: string;
  force: boolean;
};

export type DailyGamesRebuildTaskData = {
  dates: string[];
  index: number;
  batch: string;
  /** Retries already spent for this job. */
  attempt?: number;
};

const MAX_REBUILD_DATES = RETENTION_DAYS + GENERATION_HORIZON_DAYS;
/** A failed date is retried twice before the chain gives up. */
export const MAX_REBUILD_RETRIES = 2;

export const parseDailyGamesRebuildTaskData = (
  value: unknown
): DailyGamesRebuildTaskData | null => {
  if (!isRecord(value)) return null;
  if (
    !Array.isArray(value.dates) ||
    value.dates.length === 0 ||
    value.dates.length > MAX_REBUILD_DATES
  ) {
    return null;
  }
  const dates: string[] = [];
  for (const date of value.dates) {
    if (!isUtcDate(date) || dates.includes(date)) return null;
    dates.push(date);
  }
  const attempt = value.attempt === undefined ? 0 : value.attempt;
  if (
    typeof value.index !== 'number' ||
    !Number.isInteger(value.index) ||
    value.index < 0 ||
    value.index >= dates.length ||
    typeof value.batch !== 'string' ||
    value.batch.trim() === '' ||
    value.batch.length > 64 ||
    typeof attempt !== 'number' ||
    !Number.isInteger(attempt) ||
    attempt < 0 ||
    attempt > MAX_REBUILD_RETRIES
  ) {
    return null;
  }
  return {
    dates,
    index: value.index,
    batch: value.batch,
    ...(attempt === 0 ? {} : { attempt }),
  };
};

export const parseDailyGameTaskData = (
  value: unknown
): DailyGameTaskData | null => {
  if (!isRecord(value)) return null;
  if (
    !isUtcDate(value.date) ||
    !isDifficulty(value.difficulty) ||
    typeof value.seed !== 'string' ||
    value.seed === '' ||
    typeof value.force !== 'boolean'
  ) {
    return null;
  }
  return {
    date: value.date,
    difficulty: value.difficulty,
    seed: value.seed,
    force: value.force,
  };
};
