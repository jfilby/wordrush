/** Ordered from smallest grid to largest. */
export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;

export type Difficulty = (typeof DIFFICULTIES)[number];

/** Expected grid dimension for each tier. */
export const GRID_SIZES: Readonly<Record<Difficulty, number>> = {
  easy: 6,
  medium: 7,
  hard: 9,
};

export const DIFFICULTY_LABELS: Readonly<Record<Difficulty, string>> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
};

export const DEFAULT_DIFFICULTY: Difficulty = 'easy';

export const isDifficulty = (value: unknown): value is Difficulty =>
  DIFFICULTIES.some((item) => item === value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The difficulty stored on a post; older posts default to easy. */
export const postDifficulty = (data: unknown): Difficulty => {
  const raw = isRecord(data) ? data.difficulty : undefined;
  return isDifficulty(raw) ? raw : DEFAULT_DIFFICULTY;
};
