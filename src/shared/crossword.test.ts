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

const grid = (...rows: string[]): string[] => {
  const padded = rows.map((row) => row.padEnd(6, '#'));
  while (padded.length < 6) padded.push('######');
  return padded;
};

const solutionGrid = (): string[] => [
  'CAT###',
  'ARE###',
  'TEA###',
  '###ON#',
  '####IN',
  '##UP##',
];

const solutionRows = solutionGrid();
const emptyRows = ['...###', '...###', '...###', '###..#', '####..', '##..##'];

const spec = (overrides: Partial<PuzzleSpec> = {}): PuzzleSpec => ({
  id: 'test',
  title: 'Test',
  author: 'Editor',
  difficulty: 'easy',
  rows: solutionGrid(),
  clues: {
    across: {
      1: 'Feline',
      4: 'Exist',
      5: 'Brewed drink',
      6: 'Pair',
      8: 'At home',
      9: 'Up',
    },
    down: {
      1: 'Feline',
      2: 'Exist',
      3: 'Brewed drink',
      7: 'Before',
    },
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
      'across-6',
      'down-7',
      'across-8',
      'across-9',
    ]);
    expect(
      crossword.entries.find((e) => e.key === 'across-1')?.cells
    ).toHaveLength(3);
  });

  it('rejects unusable rows and columns', () => {
    const noRow = solutionGrid();
    noRow[5] = '######';
    expect(() => buildCrossword(spec({ rows: noRow }))).toThrow(
      /unusable row/
    );
    const noColumn = solutionGrid();
    noColumn[0] = '###T##';
    noColumn[1] = '###E##';
    noColumn[2] = '###A##';
    expect(() => buildCrossword(spec({ rows: noColumn }))).toThrow(
      /unusable column/
    );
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
            across: {
              1: 'a',
              4: 'b',
              5: 'c',
              6: 'd',
              8: 'e',
              9: 'f',
              12: 'g',
            },
            down: { 1: 'a', 2: 'b', 3: 'c', 7: 'd' },
          },
        })
      )
    ).toThrow(/unused across clue 12/);
  });

  it('rejects uneven rows and lowercase letters', () => {
    expect(() =>
      buildCrossword(
        spec({
          rows: [
            'CAT###',
            'AR###',
            'TEA###',
            '###ON#',
            '####IN',
            '##UP##',
          ],
        })
      )
    ).toThrow(/row 1/);
    expect(() =>
      buildCrossword(
        spec({
          rows: [
            'CAT###',
            'are###',
            'TEA###',
            '###ON#',
            '####IN',
            '##UP##',
          ],
        })
      )
    ).toThrow(/A-Z/);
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
    expect(emptyGrid(crossword)).toEqual(emptyRows);
  });

  it('accepts only well-formed grids', () => {
    expect(isValidGrid(crossword, emptyRows)).toBe(true);
    expect(isValidGrid(crossword, ['..', '...', '...'])).toBe(false);
    expect(isValidGrid(crossword, ['1..', '...', '...'])).toBe(false);
  });

  it('solves only when every white cell matches', () => {
    expect(isSolved(crossword, solutionRows)).toBe(true);
    const gap = solutionRows.map((row, index) =>
      index === 2 ? 'TE.###' : row
    );
    expect(isSolved(crossword, gap)).toBe(false);
    expect(wrongCells(crossword, gap)).toEqual([{ row: 2, col: 2 }]);
  });

  it('counts only the letters that match the solution', () => {
    expect(correctCells(crossword, grid('...', '...', '...'))).toBe(0);
    expect(correctCells(crossword, grid('C..', '...', '...'))).toBe(1);
    expect(correctCells(crossword, grid('CAT', 'ARE', 'TEA'))).toBe(9);
    expect(correctCells(crossword, grid('CAT', 'ARE', 'TEZ'))).toBe(8);
    expect(correctCells(crossword, grid('CA.', 'R..', '..X'))).toBe(2);
    expect(correctCells(crossword, solutionRows)).toBe(15);
  });

  it('awards the length of each fully filled entry', () => {
    expect(completedWordBonus(crossword, grid('...', '...', '...'))).toBe(0);
    expect(completedWordBonus(crossword, grid('CA.', '...', '...'))).toBe(0);
    expect(completedWordBonus(crossword, grid('CAT', '...', '...'))).toBe(3);
    expect(completedWordBonus(crossword, grid('CAT', 'ARE', 'TE.'))).toBe(12);
    expect(completedWordBonus(crossword, grid('CAT', 'ARE', 'TEA'))).toBe(18);
    expect(completedWordBonus(crossword, solutionRows)).toBe(26);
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
    expect(nextEmptyInEntry(across, { row: 0, col: 0 }, grid('C..'))).toEqual({
      row: 0,
      col: 1,
    });
    expect(nextEmptyInEntry(across, { row: 0, col: 0 }, grid('CA.'))).toEqual({
      row: 0,
      col: 2,
    });
    expect(
      nextEmptyInEntry(across, { row: 0, col: 2 }, grid('CAT'))
    ).toBeUndefined();
  });
});

describe('rack drawing', () => {
  const crossword = buildCrossword(spec());

  it('lists letters from empty and wrong cells only', () => {
    const gap = solutionRows.map((row, index) =>
      index === 2 ? 'TE.###' : row
    );
    expect(neededLetters(crossword, gap)).toEqual(['A']);
    expect(neededLetters(crossword, solutionRows)).toEqual([]);
    expect(neededLetters(crossword, emptyRows)).toHaveLength(15);
  });

  it('draws from the needed letters and caps the rack', () => {
    const rack = drawRack(crossword, emptyRows, 5, () => 0);
    const pool = [...'CATARETEAONINUP'];
    expect(rack).toHaveLength(5);
    for (const letter of rack) expect(pool).toContain(letter);
  });

  it('returns fewer letters when few are left', () => {
    const gap = solutionRows.map((row, index) =>
      index === 2 ? 'TE.###' : row
    );
    expect(drawRack(crossword, gap, 5)).toEqual(['A']);
  });
});
