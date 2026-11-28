import type { Difficulty } from '../../../shared/difficulty';
import type { CorpusClue, CrosswordEntry } from './types';

export type FrequencyTier = 1 | 2 | 3 | 4 | 5;

export type FamiliarityInput = {
  zipfFrequency: number;
  frequencyTier: FrequencyTier;
  answerLength: number;
};

export type DifficultyRange = {
  readonly minimum: number;
  readonly maximum: number;
};

export const ANSWER_FAMILIARITY_RANGES: Readonly<
  Record<Difficulty, DifficultyRange>
> = {
  easy: { minimum: 4, maximum: 5 },
  medium: { minimum: 3, maximum: 4 },
  hard: { minimum: 1, maximum: 3 },
};

export const CLUE_DIFFICULTY_RANGES: Readonly<
  Record<Difficulty, DifficultyRange>
> = {
  easy: { minimum: 1, maximum: 2 },
  medium: { minimum: 2, maximum: 4 },
  hard: { minimum: 3, maximum: 5 },
};

export const EASY_MINIMUM_FREQUENCY = 3;

const clampRating = (value: number): number =>
  Math.max(1, Math.min(5, Math.floor(value + 0.5)));

const frequencyRating = (zipfFrequency: number): number => {
  if (zipfFrequency >= 6) return 5;
  if (zipfFrequency >= 4.5) return 4;
  if (zipfFrequency >= 3) return 3;
  if (zipfFrequency >= 1.5) return 2;
  return 1;
};

const usageRating = (frequencyTier: FrequencyTier): number => {
  if (frequencyTier === 1) return 4;
  if (frequencyTier === 2) return 3;
  if (frequencyTier === 3) return 2;
  return 1;
};

/** Scores recognition, not spelling or crossword fill difficulty. */
export const scoreAnswerFamiliarity = (input: FamiliarityInput): number => {
  const frequency = frequencyRating(input.zipfFrequency);
  const usage = usageRating(input.frequencyTier);
  const recognition = input.zipfFrequency > 0 ? frequency : 2;
  const complexityPenalty =
    (input.answerLength >= 9 ? 0.5 : 0) + (input.answerLength >= 11 ? 0.5 : 0);
  return clampRating(
    0.7 * frequency + 0.2 * usage + 0.1 * recognition - complexityPenalty + 1e-9
  );
};

const inRange = (value: number, range: DifficultyRange): boolean =>
  value >= range.minimum && value <= range.maximum;

export const answerFitsDifficulty = (
  entry: Pick<CrosswordEntry, 'familiarity' | 'frequency'>,
  difficulty: Difficulty
): boolean => {
  if (!inRange(entry.familiarity, ANSWER_FAMILIARITY_RANGES[difficulty])) {
    return false;
  }
  if (difficulty === 'easy') {
    return entry.frequency >= EASY_MINIMUM_FREQUENCY;
  }
  return true;
};

export const clueFitsDifficulty = (
  clue: CorpusClue,
  difficulty: Difficulty
): boolean => inRange(clue.difficulty, CLUE_DIFFICULTY_RANGES[difficulty]);
