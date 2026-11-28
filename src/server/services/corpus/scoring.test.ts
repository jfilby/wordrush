import { describe, expect, it } from 'vitest';
import {
  answerFitsDifficulty,
  clueFitsDifficulty,
  scoreAnswerFamiliarity,
} from './scoring';
import type { CrosswordEntry } from './types';

const entry = (familiarity: number, frequency: number): CrosswordEntry => ({
  answer: 'TEST',
  familiarity,
  frequency,
  clues: [],
});

describe('answer familiarity scoring', () => {
  it('combines frequency, usage, recognition, and complexity', () => {
    expect(
      scoreAnswerFamiliarity({
        zipfFrequency: 5,
        frequencyTier: 1,
        answerLength: 5,
      })
    ).toBe(4);
    expect(
      scoreAnswerFamiliarity({
        zipfFrequency: 5,
        frequencyTier: 1,
        answerLength: 9,
      })
    ).toBe(4);
    expect(
      scoreAnswerFamiliarity({
        zipfFrequency: 0,
        frequencyTier: 1,
        answerLength: 5,
      })
    ).toBe(2);
    expect(
      scoreAnswerFamiliarity({
        zipfFrequency: 0,
        frequencyTier: 5,
        answerLength: 12,
      })
    ).toBe(1);
    expect(
      scoreAnswerFamiliarity({
        zipfFrequency: 7,
        frequencyTier: 1,
        answerLength: 5,
      })
    ).toBe(5);
  });

  it('keeps answer eligibility separate from clue difficulty', () => {
    expect(answerFitsDifficulty(entry(4, 3), 'easy')).toBe(true);
    expect(answerFitsDifficulty(entry(4, 2.9), 'easy')).toBe(false);
    expect(answerFitsDifficulty(entry(3, 5), 'easy')).toBe(false);
    expect(answerFitsDifficulty(entry(3, 0), 'medium')).toBe(true);
    expect(answerFitsDifficulty(entry(4, 0), 'medium')).toBe(true);
    expect(answerFitsDifficulty(entry(5, 5), 'medium')).toBe(false);
    expect(answerFitsDifficulty(entry(1, 0), 'hard')).toBe(true);
    expect(answerFitsDifficulty(entry(3, 0), 'hard')).toBe(true);
    expect(answerFitsDifficulty(entry(4, 5), 'hard')).toBe(false);
  });

  it('enforces independent clue bands', () => {
    const clue = (difficulty: number) => ({
      text: 'A test clue.',
      difficulty,
      category: 'test',
    });
    expect(clueFitsDifficulty(clue(1), 'easy')).toBe(true);
    expect(clueFitsDifficulty(clue(2), 'easy')).toBe(true);
    expect(clueFitsDifficulty(clue(3), 'easy')).toBe(false);
    expect(clueFitsDifficulty(clue(2), 'medium')).toBe(true);
    expect(clueFitsDifficulty(clue(4), 'medium')).toBe(true);
    expect(clueFitsDifficulty(clue(5), 'medium')).toBe(false);
    expect(clueFitsDifficulty(clue(3), 'hard')).toBe(true);
    expect(clueFitsDifficulty(clue(5), 'hard')).toBe(true);
    expect(clueFitsDifficulty(clue(2), 'hard')).toBe(false);
  });
});
