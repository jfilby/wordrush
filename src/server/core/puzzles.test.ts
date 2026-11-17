import { describe, expect, it } from 'vitest';
import { DIFFICULTIES, GRID_SIZES } from '../../shared/difficulty';
import { PUZZLES } from '../data/puzzles';
import { getPuzzle } from './puzzles';

describe('puzzle selection', () => {
  it('picks a puzzle from the requested tier', () => {
    for (const difficulty of DIFFICULTIES) {
      const puzzle = getPuzzle('t3_same_post', difficulty);
      expect(puzzle.difficulty).toBe(difficulty);
      expect(puzzle.size).toBe(GRID_SIZES[difficulty]);
    }
  });

  it('is deterministic for a post and difficulty pair', () => {
    for (const difficulty of DIFFICULTIES) {
      const first = getPuzzle('t3_fixed', difficulty);
      for (let index = 0; index < 20; index += 1) {
        expect(getPuzzle('t3_fixed', difficulty).id).toBe(first.id);
      }
    }
  });

  it('differs across posts when the tier has several puzzles', () => {
    const ids = new Set(
      Array.from({ length: 60 }, (_, index) =>
        getPuzzle(`t3_post_${index}`, 'easy').id
      )
    );
    expect(ids.size).toBe(
      PUZZLES.filter((spec) => spec.difficulty === 'easy').length
    );
  });

  it('honors a legacy puzzle id only in its own tier', () => {
    const easy = PUZZLES.find((spec) => spec.difficulty === 'easy');
    expect(easy).toBeDefined();
    if (!easy) return;
    expect(getPuzzle('t3_legacy', 'easy', easy.id).id).toBe(easy.id);
    expect(getPuzzle('t3_legacy', 'hard', easy.id).difficulty).toBe('hard');
  });
});
