import { describe, expect, it } from 'vitest';
import { buildCrossword, isSolved } from '../../shared/crossword';
import { PUZZLES } from './puzzles';

describe('seed puzzles', () => {
  it('uses unique ids', () => {
    const ids = PUZZLES.map((puzzle) => puzzle.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('builds clean, solvable grids', () => {
    for (const spec of PUZZLES) {
      const crossword = buildCrossword(spec);
      expect(crossword.size).toBe(5);
      expect(crossword.entries.length).toBe(10);
      expect(isSolved(crossword, crossword.solution)).toBe(true);
    }
  });
});
