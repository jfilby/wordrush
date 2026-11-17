import { describe, expect, it } from 'vitest';
import {
  buildCrossword,
  completedWordBonus,
  drawRack,
  emptyGrid,
  isSolved,
  isValidGrid,
  correctCells,
  neededLetters,
  nextEmptyInEntry,
  stepInEntry,
  toPuzzleView,
  wrongCells,
  type PuzzleSpec,
} from './crossword';

const spec = (overrides: Partial<PuzzleSpec> = {}): PuzzleSpec => ({
  id: 'test',
  title: 'Test',
  author: 'Editor',
  difficulty: 'easy',
  rows: ['CAT', 'ARE', 'TEA'],
  clues: {
    across: { 1: 'Feline', 4: 'Exist', 5: 'Brewed drink' },
    down: { 1: 'Feline', 2: 'Exist', 3: 'Brewed drink' },
  },
  ...overrides,
});

describe('buildCrossword', () => {
  it('numbers entries in reading order', () => {
    const crossword = buildCrossword(spec());
    expect(crossword.entries.map((e) => e.key)).toEqual([
      'across-1',
      'down-1',
      'down-2',
      'down-3',
      'across-4',
      'across-5',
    ]);
    expect(
      crossword.entries.find((e) => e.key === 'across-1')?.cells
    ).toHaveLength(3);
  });

  it('rejects missing clues', () => {
    expect(() =>
      buildCrossword(spec({ clues: { across: { 1: 'x' }, down: { 1: 'x' } } }))
    ).toThrow(/missing (across|down) clue/);
  });

  it('rejects clues for absent entries', () => {
    expect(() =>
      buildCrossword(
        spec({
          clues: {
            across: { 1: 'a', 4: 'b', 5: 'c', 9: 'd' },
            down: { 1: 'a', 2: 'b', 3: 'c' },
          },
        })
      )
    ).toThrow(/unused across clue 9/);
  });

  it('rejects uneven rows and lowercase letters', () => {
    expect(() => buildCrossword(spec({ rows: ['CAT', 'AR', 'TEA'] }))).toThrow(
      /row 1/
    );
    expect(() => buildCrossword(spec({ rows: ['CAT', 'are', 'TEA'] }))).toThrow(
      /A-Z/
    );
  });

  it('strips the solution from the client view', () => {
    const view = toPuzzleView(buildCrossword(spec()));
    expect(JSON.stringify(view)).not.toContain('solution');
    expect(view.cells.every((cell) => !('letter' in cell))).toBe(true);
  });
});

describe('grid helpers', () => {
  const crossword = buildCrossword(spec());

  it('starts empty with blocks preserved', () => {
    expect(emptyGrid(crossword)).toEqual(['...', '...', '...']);
  });

  it('accepts only well-formed grids', () => {
    expect(isValidGrid(crossword, ['...', '...', '...'])).toBe(true);
    expect(isValidGrid(crossword, ['..', '...', '...'])).toBe(false);
    expect(isValidGrid(crossword, ['1..', '...', '...'])).toBe(false);
  });

  it('solves only when every white cell matches', () => {
    expect(isSolved(crossword, ['CAT', 'ARE', 'TEA'])).toBe(true);
    expect(isSolved(crossword, ['CAT', 'ARE', 'TEA'.replace('E', '.')])).toBe(
      false
    );
    expect(wrongCells(crossword, ['CAT', 'ARE', 'TE.'])).toEqual([
      { row: 2, col: 2 },
    ]);
  });

  it('counts only the letters that match the solution', () => {
    expect(correctCells(crossword, ['...', '...', '...'])).toBe(0);
    expect(correctCells(crossword, ['C..', '...', '...'])).toBe(1);
    expect(correctCells(crossword, ['CAT', 'ARE', 'TEA'])).toBe(9);
    expect(correctCells(crossword, ['CAT', 'ARE', 'TEZ'])).toBe(8);
    expect(correctCells(crossword, ['CA.', 'R..', '..X'])).toBe(2);
  });

  it('awards the length of each fully filled entry', () => {
    expect(completedWordBonus(crossword, ['...', '...', '...'])).toBe(0);
    expect(completedWordBonus(crossword, ['CA.', '...', '...'])).toBe(0);
    expect(completedWordBonus(crossword, ['CAT', '...', '...'])).toBe(3);
    expect(completedWordBonus(crossword, ['CAT', 'ARE', 'TE.'])).toBe(12);
    expect(completedWordBonus(crossword, ['CAT', 'ARE', 'TEA'])).toBe(18);
  });

  it('steps inside an entry and stops at the end', () => {
    const across = crossword.entries.find((e) => e.key === 'across-1');
    expect(across).toBeDefined();
    if (!across) return;
    expect(stepInEntry(across, { row: 0, col: 1 }, 1)).toEqual({
      row: 0,
      col: 2,
    });
    expect(stepInEntry(across, { row: 0, col: 2 }, 1)).toBeUndefined();
  });

  it('skips filled cells to reach the next empty one', () => {
    const across = crossword.entries.find((e) => e.key === 'across-1');
    expect(across).toBeDefined();
    if (!across) return;
    expect(nextEmptyInEntry(across, { row: 0, col: 0 }, ['C..'])).toEqual({
      row: 0,
      col: 1,
    });
    expect(nextEmptyInEntry(across, { row: 0, col: 0 }, ['CA.'])).toEqual({
      row: 0,
      col: 2,
    });
    expect(
      nextEmptyInEntry(across, { row: 0, col: 2 }, ['CAT'])
    ).toBeUndefined();
  });
});

describe('rack drawing', () => {
  const crossword = buildCrossword(spec());

  it('lists letters from empty and wrong cells only', () => {
    expect(neededLetters(crossword, ['CAT', 'ARE', 'TE.'])).toEqual(['A']);
    expect(neededLetters(crossword, ['CAT', 'ARE', 'TEA'])).toEqual([]);
    expect(neededLetters(crossword, ['...', '...', '...'])).toHaveLength(9);
  });

  it('draws from the needed letters and caps the rack', () => {
    const rack = drawRack(crossword, ['...', '...', '...'], 5, () => 0);
    const pool = ['C', 'A', 'T', 'A', 'R', 'E', 'T', 'E', 'A'];
    expect(rack).toHaveLength(5);
    for (const letter of rack) expect(pool).toContain(letter);
  });

  it('returns fewer letters when few are left', () => {
    expect(drawRack(crossword, ['CAT', 'ARE', 'TE.'], 5)).toEqual(['A']);
  });
});
