import { describe, expect, it } from 'vitest';
import { buildCrossword, isSolved } from '../../shared/crossword';
import { DIFFICULTIES, GRID_SIZES } from '../../shared/difficulty';
import { PUZZLES } from './puzzles';

describe('seed puzzles', () => {
  it('uses unique ids', () => {
    const ids = PUZZLES.map((puzzle) => puzzle.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('covers every difficulty with the expected grid size', () => {
    for (const difficulty of DIFFICULTIES) {
      const tier = PUZZLES.filter((puzzle) => puzzle.difficulty === difficulty);
      expect(tier.length).toBeGreaterThan(0);
      for (const spec of tier) {
        expect(spec.rows).toHaveLength(GRID_SIZES[difficulty]);
      }
    }
  });

  it('builds clean, solvable grids', () => {
    for (const spec of PUZZLES) {
      const crossword = buildCrossword(spec);
      expect(crossword.size).toBe(GRID_SIZES[spec.difficulty]);
      expect(crossword.entries.length).toBeGreaterThan(0);
      expect(isSolved(crossword, crossword.solution)).toBe(true);
    }
  });
});
