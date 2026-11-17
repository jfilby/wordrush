/** Ordered from smallest grid to largest. */
export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;

export type Difficulty = (typeof DIFFICULTIES)[number];

/** Expected grid dimension for each tier. */
export const GRID_SIZES: Readonly<Record<Difficulty, number>> = {
  easy: 5,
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
