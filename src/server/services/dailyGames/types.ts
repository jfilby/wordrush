import {
  isRecord,
  isUtcDate,
  type DailyGameTarget,
} from '../../../shared/dailyGame';
import { isDifficulty } from '../../../shared/difficulty';

export type DailyGameTaskData = DailyGameTarget & {
  seed: string;
  force: boolean;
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
