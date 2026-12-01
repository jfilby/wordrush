import {
  buildCrossword,
  type CellPos,
  type Crossword,
  type EntryView,
  type PuzzleSpec,
} from './crossword';
import {
  DIFFICULTIES,
  GRID_SIZES,
  isDifficulty,
  type Difficulty,
} from './difficulty';

/** Bump when the generation rules change in a incompatible way. */
export const DAILY_GAME_VERSION = 3;
export const GENERATION_HORIZON_DAYS = 3;
export const RETENTION_DAYS = 14;

/** An answer is unavailable to games dated within this many days. */
export const ENTRY_REUSE_DAYS = 10;

export type DailyGame = {
  id: string;
  date: string;
  difficulty: Difficulty;
  version: number;
  seed: string;
  crossword: Crossword;
  solution: string[];
  generatedAt: number;
  /** Immutable AI score used by the daily leaderboard. */
  aiBenchmark?: number;
};

export type GenerationStatus = 'missing' | 'generating' | 'ready' | 'failed';

export type GenerationState = {
  status: GenerationStatus;
  date: string;
  difficulty: Difficulty;
  version: number;
  seed: string;
  attempts: number;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
};

export type DailyGameTarget = {
  date: string;
  difficulty: Difficulty;
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isUtcDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const time = Date.parse(`${value}T00:00:00Z`);
  return (
    Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
  );
};

export const utcDate = (now: Date = new Date()): string =>
  now.toISOString().slice(0, 10);

export const addUtcDate = (date: string, days: number): string => {
  if (!isUtcDate(date)) throw new Error(`Invalid UTC date: ${date}`);
  const time = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
};

export const utcDayStart = (date: string): number => {
  if (!isUtcDate(date)) throw new Error(`Invalid UTC date: ${date}`);
  return Date.parse(`${date}T00:00:00Z`);
};

/** Four inclusive dates: today and the next three UTC days. */
export const generationHorizon = (now: Date = new Date()): string[] => {
  const today = utcDate(now);
  return Array.from({ length: GENERATION_HORIZON_DAYS + 1 }, (_, offset) =>
    addUtcDate(today, offset)
  );
};

/** Today plus the previous 13 dates are the 14 retained dates. */
export const retentionStart = (now: Date = new Date()): string =>
  addUtcDate(utcDate(now), -(RETENTION_DAYS - 1));

/** The 14 retained dates plus the three future horizon dates. */
export const rebuildDates = (now: Date = new Date()): string[] => {
  const start = retentionStart(now);
  return Array.from(
    { length: RETENTION_DAYS + GENERATION_HORIZON_DAYS },
    (_, index) => addUtcDate(start, index)
  );
};

/** Dates whose games may not share an answer with a game on `date`. */
export const entryReuseDates = (date: string): string[] => {
  if (!isUtcDate(date)) throw new Error(`Invalid UTC date: ${date}`);
  return Array.from({ length: ENTRY_REUSE_DAYS * 2 + 1 }, (_, index) =>
    addUtcDate(date, index - ENTRY_REUSE_DAYS)
  );
};

export const dailyGameId = (date: string, difficulty: Difficulty): string =>
  `wordrush-${date}-${difficulty}`;

export const dailyGameMember = (date: string, difficulty: Difficulty): string =>
  `${date}:${difficulty}`;

/** The answers placed in a game, for reuse checks. */
export const dailyGameAnswers = (game: DailyGame): string[] =>
  game.crossword.entries.map((entry) =>
    entry.cells
      .map((cell) => game.solution[cell.row]?.[cell.col] ?? '')
      .join('')
  );

export const parseDailyGameMember = (
  value: unknown
): DailyGameTarget | null => {
  if (typeof value !== 'string') return null;
  const parts = value.split(':');
  const date = parts[0];
  const difficulty = parts[1];
  if (parts.length !== 2 || !isUtcDate(date) || !isDifficulty(difficulty)) {
    return null;
  }
  return { date, difficulty };
};

export const dailyGameKey = (date: string, difficulty: Difficulty): string =>
  `games:${date}:${difficulty}`;

export const generationKey = (date: string, difficulty: Difficulty): string =>
  `games:generation:${date}:${difficulty}`;

export const generationLockKey = (
  date: string,
  difficulty: Difficulty
): string => `games:lock:${date}:${difficulty}`;

const stringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const cellPosition = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value.row === 'number' &&
  Number.isInteger(value.row) &&
  typeof value.col === 'number' &&
  Number.isInteger(value.col);

const entryValue = (value: unknown): value is EntryView =>
  isRecord(value) &&
  typeof value.key === 'string' &&
  typeof value.number === 'number' &&
  (value.direction === 'across' || value.direction === 'down') &&
  typeof value.length === 'number' &&
  typeof value.clue === 'string' &&
  cellPosition(value) &&
  Array.isArray(value.cells) &&
  value.cells.every(cellPosition);

const cluesFromEntries = (entries: readonly EntryView[]) => {
  const across: Record<number, string> = {};
  const down: Record<number, string> = {};
  for (const entry of entries) {
    const clues = entry.direction === 'across' ? across : down;
    if (clues[entry.number] !== undefined) return null;
    clues[entry.number] = entry.clue;
  }
  return { across, down };
};

/** Rebuilds a crossword so corrupt client-facing data is never trusted. */
const readCrossword = (value: unknown): Crossword | null => {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    typeof value.author !== 'string' ||
    !isDifficulty(value.difficulty) ||
    typeof value.size !== 'number' ||
    !stringArray(value.solution) ||
    !Array.isArray(value.entries) ||
    !value.entries.every(entryValue) ||
    !Array.isArray(value.cells)
  ) {
    return null;
  }
  const clues = cluesFromEntries(value.entries);
  if (clues === null) return null;
  const spec: PuzzleSpec = {
    id: value.id,
    title: value.title,
    author: value.author,
    difficulty: value.difficulty,
    rows: value.solution,
    clues,
  };
  try {
    const built = buildCrossword(spec);
    if (
      built.size !== GRID_SIZES[value.difficulty] ||
      value.size !== built.size ||
      JSON.stringify(value.cells) !== JSON.stringify(built.cells) ||
      JSON.stringify(value.entries) !== JSON.stringify(built.entries)
    ) {
      return null;
    }
    return built;
  } catch {
    return null;
  }
};

const hasEnoughLetters = (crossword: Crossword): boolean => {
  const white =
    crossword.cells.length -
    crossword.cells.filter((cell) => cell.block).length;
  const minimum =
    crossword.difficulty === 'easy'
      ? 0.6
      : crossword.difficulty === 'medium'
        ? 0.5
        : 0.4;
  return white / crossword.size ** 2 >= minimum;
};

const isConnected = (crossword: Crossword): boolean => {
  const open = crossword.cells.filter((cell) => !cell.block);
  const first = open[0];
  if (!first) return false;
  const remaining = new Map<string, CellPos>();
  for (const cell of open) {
    remaining.set(`${cell.row}:${cell.col}`, cell);
  }
  const queue: CellPos[] = [first];
  remaining.delete(`${first.row}:${first.col}`);
  const steps: CellPos[] = [
    { row: -1, col: 0 },
    { row: 1, col: 0 },
    { row: 0, col: -1 },
    { row: 0, col: 1 },
  ];
  for (let index = 0; index < queue.length; index += 1) {
    const cell = queue[index];
    if (!cell) continue;
    for (const step of steps) {
      const key = `${cell.row + step.row}:${cell.col + step.col}`;
      const next = remaining.get(key);
      if (!next) continue;
      remaining.delete(key);
      queue.push(next);
    }
  }
  return remaining.size === 0;
};

export const isPlayableCrossword = (crossword: Crossword): boolean =>
  crossword.size === GRID_SIZES[crossword.difficulty] &&
  crossword.entries.length > 0 &&
  hasEnoughLetters(crossword) &&
  isConnected(crossword);

/** Parses and validates a complete stored game without trusting its JSON. */
export const parseDailyGame = (raw: string | undefined): DailyGame | null => {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    if (
      typeof value.id !== 'string' ||
      !isUtcDate(value.date) ||
      !isDifficulty(value.difficulty) ||
      typeof value.version !== 'number' ||
      !Number.isInteger(value.version) ||
      value.version < 1 ||
      typeof value.seed !== 'string' ||
      value.seed === '' ||
      typeof value.generatedAt !== 'number' ||
      !Number.isFinite(value.generatedAt) ||
      value.generatedAt <= 0 ||
      !stringArray(value.solution)
    ) {
      return null;
    }
    const crossword = readCrossword(value.crossword);
    if (crossword === null || !isPlayableCrossword(crossword)) return null;
    const rawBenchmark = value.aiBenchmark;
    const aiBenchmark =
      typeof rawBenchmark === 'number' &&
      Number.isFinite(rawBenchmark) &&
      rawBenchmark >= 0
        ? rawBenchmark
        : undefined;
    if (rawBenchmark !== undefined && aiBenchmark === undefined) return null;
    if (value.version >= 2 && aiBenchmark === undefined) return null;
    if (
      value.id !== dailyGameId(value.date, value.difficulty) ||
      crossword.id !== value.id ||
      crossword.difficulty !== value.difficulty ||
      JSON.stringify(value.solution) !== JSON.stringify(crossword.solution)
    ) {
      return null;
    }
    return {
      id: value.id,
      date: value.date,
      difficulty: value.difficulty,
      version: value.version,
      seed: value.seed,
      crossword,
      solution: [...crossword.solution],
      generatedAt: value.generatedAt,
      ...(aiBenchmark === undefined ? {} : { aiBenchmark }),
    };
  } catch {
    return null;
  }
};

export const parseGenerationState = (
  raw: string | undefined
): GenerationState | null => {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    if (
      (value.status !== 'missing' &&
        value.status !== 'generating' &&
        value.status !== 'ready' &&
        value.status !== 'failed') ||
      !isUtcDate(value.date) ||
      !isDifficulty(value.difficulty) ||
      typeof value.version !== 'number' ||
      typeof value.seed !== 'string' ||
      typeof value.attempts !== 'number' ||
      !Number.isInteger(value.attempts) ||
      value.attempts < 0 ||
      (value.startedAt !== null && typeof value.startedAt !== 'number') ||
      (value.finishedAt !== null && typeof value.finishedAt !== 'number') ||
      (value.error !== null && typeof value.error !== 'string')
    ) {
      return null;
    }
    return {
      status: value.status,
      date: value.date,
      difficulty: value.difficulty,
      version: value.version,
      seed: value.seed,
      attempts: value.attempts,
      startedAt: value.startedAt,
      finishedAt: value.finishedAt,
      error: value.error,
    };
  } catch {
    return null;
  }
};

export const dailyGameTargets = (now: Date = new Date()): DailyGameTarget[] =>
  generationHorizon(now).flatMap((date) =>
    DIFFICULTIES.map((difficulty) => ({ date, difficulty }))
  );
