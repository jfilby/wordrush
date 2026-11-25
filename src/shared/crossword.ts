import type { Difficulty } from './difficulty';

export type Direction = 'across' | 'down';

export type CellPos = {
  readonly row: number;
  readonly col: number;
};

export type CellView = CellPos & {
  readonly block: boolean;
  /** Crossword clue number, or null for cells that start no entry. */
  readonly number: number | null;
};

export type EntryView = CellPos & {
  readonly key: string;
  readonly number: number;
  readonly direction: Direction;
  readonly length: number;
  readonly clue: string;
  readonly cells: readonly CellPos[];
};

/** A puzzle as sent to the client. Never contains answers. */
export type PuzzleView = {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly difficulty: Difficulty;
  readonly size: number;
  readonly cells: readonly CellView[];
  readonly entries: readonly EntryView[];
};

/** A puzzle as authored on the server. */
export type PuzzleSpec = {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly difficulty: Difficulty;
  /** Rows of `A`-`Z` letters and `#` blocks, all the same length. */
  readonly rows: readonly string[];
  readonly clues: {
    readonly across: Readonly<Record<number, string>>;
    readonly down: Readonly<Record<number, string>>;
  };
};

/** A built puzzle. Server-only because it carries the solution. */
export type Crossword = PuzzleView & {
  readonly solution: readonly string[];
};

export const BLOCK = '#';
export const EMPTY = '.';

/** Most letters a player can hold in their rack. */
export const RACK_SIZE = 5;

/** Grid rows as strings: `A`-`Z` for letters, `.` for empty, `#` for blocks. */
export type LetterGrid = readonly string[];

export const cellKey = (pos: CellPos): string => `${pos.row}:${pos.col}`;

const fail = (id: string, message: string): never => {
  throw new Error(`Invalid puzzle ${id}: ${message}`);
};

export const buildCrossword = (spec: PuzzleSpec): Crossword => {
  const size = spec.rows.length;
  if (size < 6) fail(spec.id, 'grid must be at least 6x6');
  const unusableRow = spec.rows.some((row) =>
    [...row].every((char) => char === BLOCK)
  );
  if (unusableRow) fail(spec.id, 'grid has an unusable row');
  const unusableColumn = Array.from({ length: size }, (_, col) =>
    spec.rows.every((row) => row[col] === BLOCK)
  ).some(Boolean);
  if (unusableColumn) fail(spec.id, 'grid has an unusable column');

  const grid = spec.rows.map((row, index) => {
    if (row.length !== size) {
      fail(spec.id, `row ${index} must be ${size} cells long`);
    }
    if (!/^[A-Z#]+$/.test(row)) {
      fail(spec.id, `row ${index} must contain only A-Z and #`);
    }
    return row;
  });

  const blockAt = (row: number, col: number): boolean => {
    if (row < 0 || col < 0 || row >= size || col >= size) return true;
    return grid[row]?.[col] === BLOCK;
  };

  const makeEntry = (
    direction: Direction,
    number: number,
    row: number,
    col: number
  ): EntryView => {
    const clue = spec.clues[direction][number] ?? '';
    if (clue.trim() === '') {
      fail(spec.id, `missing ${direction} clue ${number}`);
    }
    const cells: CellPos[] = [];
    if (direction === 'across') {
      for (let c = col; c < size && !blockAt(row, c); c += 1) {
        cells.push({ row, col: c });
      }
    } else {
      for (let r = row; r < size && !blockAt(r, col); r += 1) {
        cells.push({ row: r, col });
      }
    }
    return {
      key: `${direction}-${number}`,
      number,
      direction,
      row,
      col,
      length: cells.length,
      clue,
      cells,
    };
  };

  const cells: CellView[] = [];
  const entries: EntryView[] = [];
  let number = 0;

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (blockAt(row, col)) {
        cells.push({ row, col, block: true, number: null });
        continue;
      }
      const startsAcross = blockAt(row, col - 1) && !blockAt(row, col + 1);
      const startsDown = blockAt(row - 1, col) && !blockAt(row + 1, col);
      if (!startsAcross && !startsDown) {
        cells.push({ row, col, block: false, number: null });
        continue;
      }
      number += 1;
      cells.push({ row, col, block: false, number });
      if (startsAcross) entries.push(makeEntry('across', number, row, col));
      if (startsDown) entries.push(makeEntry('down', number, row, col));
    }
  }

  for (const direction of ['across', 'down'] as const) {
    const used = new Set(
      entries.filter((e) => e.direction === direction).map((e) => e.number)
    );
    for (const clueNumber of Object.keys(spec.clues[direction])) {
      if (!used.has(Number(clueNumber))) {
        fail(spec.id, `unused ${direction} clue ${clueNumber}`);
      }
    }
  }

  const covered = new Set(
    entries.flatMap((entry) => entry.cells.map((cell) => cellKey(cell)))
  );
  for (const cell of cells) {
    if (!cell.block && !covered.has(cellKey(cell))) {
      fail(spec.id, `cell ${cellKey(cell)} starts no entry`);
    }
  }

  return {
    id: spec.id,
    title: spec.title,
    author: spec.author,
    difficulty: spec.difficulty,
    size,
    cells,
    entries,
    solution: [...grid],
  };
};

/** Answers are never part of the client payload. */
export const toPuzzleView = (crossword: Crossword): PuzzleView => ({
  id: crossword.id,
  title: crossword.title,
  author: crossword.author,
  difficulty: crossword.difficulty,
  size: crossword.size,
  cells: crossword.cells,
  entries: crossword.entries,
});

export const emptyGrid = (view: Pick<PuzzleView, 'size' | 'cells'>): string[] =>
  Array.from({ length: view.size }, (_, row) =>
    Array.from({ length: view.size }, (_, col) => {
      const index = row * view.size + col;
      return view.cells[index]?.block ? BLOCK : EMPTY;
    }).join('')
  );

export const isLetterGrid = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

/** Rejects malformed grids and letters in block cells. */
export const isValidGrid = (
  view: Pick<PuzzleView, 'size' | 'cells'>,
  letters: readonly string[]
): boolean => {
  if (letters.length !== view.size) return false;
  for (let row = 0; row < view.size; row += 1) {
    const line = letters[row];
    if (!line || line.length !== view.size) return false;
    for (let col = 0; col < view.size; col += 1) {
      const block = view.cells[row * view.size + col]?.block === true;
      const char = line[col];
      if (block ? char !== BLOCK : !/[A-Z.]/.test(char ?? '')) {
        return false;
      }
    }
  }
  return true;
};

export const isSolved = (
  crossword: Crossword,
  letters: readonly string[]
): boolean =>
  letters.length === crossword.size &&
  crossword.solution.every((row, index) => {
    const guess = letters[index] ?? '';
    for (let col = 0; col < row.length; col += 1) {
      const answer = row[col];
      if (answer !== BLOCK && guess[col] !== answer) return false;
    }
    return true;
  });

/** Wrong white cells, for feedback only. */
export const wrongCells = (
  crossword: Crossword,
  letters: readonly string[]
): CellPos[] => {
  const wrong: CellPos[] = [];
  for (let row = 0; row < crossword.size; row += 1) {
    const answer = crossword.solution[row] ?? '';
    const guess = letters[row] ?? '';
    for (let col = 0; col < crossword.size; col += 1) {
      if (answer[col] !== BLOCK && guess[col] !== answer[col]) {
        wrong.push({ row, col });
      }
    }
  }
  return wrong;
};

/** True when a cell holds its solution letter. */
export const cellCorrect = (
  crossword: Crossword,
  letters: LetterGrid,
  cell: CellPos
): boolean => {
  const answer = crossword.solution[cell.row]?.[cell.col];
  return (
    answer !== undefined &&
    answer !== BLOCK &&
    letters[cell.row]?.[cell.col] === answer
  );
};

/** True when every cell of an entry holds its solution letter. */
export const entryCorrect = (
  crossword: Crossword,
  letters: LetterGrid,
  entry: EntryView
): boolean =>
  entry.cells.every((cell) => cellCorrect(crossword, letters, cell));

/** White cells already holding their solution letter. */
export const correctCells = (
  crossword: Crossword,
  letters: LetterGrid
): number => {
  let correct = 0;
  for (let row = 0; row < crossword.size; row += 1) {
    const answer = crossword.solution[row] ?? '';
    const guess = letters[row] ?? '';
    for (let col = 0; col < crossword.size; col += 1) {
      const letter = answer[col];
      if (letter !== undefined && letter !== BLOCK && guess[col] === letter) {
        correct += 1;
      }
    }
  }
  return correct;
};

/** Correct letters on the board that a given player placed. */
export const correctCellsOwned = (
  crossword: Crossword,
  letters: LetterGrid,
  owners: Readonly<Record<string, string>>,
  playerId: string
): number => {
  let correct = 0;
  for (const cell of crossword.cells) {
    if (cell.block) continue;
    if (owners[cellKey(cell)] !== playerId) continue;
    if (cellCorrect(crossword, letters, cell)) correct += 1;
  }
  return correct;
};

/** Sum of lengths of entries fully filled with their solution letters. */
export const completedWordBonus = (
  crossword: Crossword,
  letters: LetterGrid
): number =>
  crossword.entries.reduce(
    (total, entry) =>
      entryCorrect(crossword, letters, entry) ? total + entry.length : total,
    0
  );

/** Bonus for entries filled by the player who completed them. */
export const completedWordBonusOwned = (
  crossword: Crossword,
  letters: LetterGrid,
  completers: Readonly<Record<string, string>>,
  playerId: string
): number =>
  crossword.entries.reduce((total, entry) => {
    if (completers[entry.key] !== playerId) return total;
    return entryCorrect(crossword, letters, entry)
      ? total + entry.length
      : total;
  }, 0);

/** Entries with exactly one cell still missing its solution letter. */
export const oneAwayEntries = (
  crossword: Crossword,
  letters: LetterGrid
): EntryView[] =>
  crossword.entries.filter(
    (entry) =>
      entry.cells.filter((cell) => cellCorrect(crossword, letters, cell))
        .length ===
      entry.length - 1
  );

/** Solution letters for white cells that are still empty or wrong. */
export const neededLetters = (
  crossword: Crossword,
  letters: LetterGrid
): string[] => {
  const needed: string[] = [];
  for (let row = 0; row < crossword.size; row += 1) {
    const answer = crossword.solution[row] ?? '';
    const guess = letters[row] ?? '';
    for (let col = 0; col < crossword.size; col += 1) {
      const letter = answer[col];
      if (letter !== undefined && letter !== BLOCK && guess[col] !== letter) {
        needed.push(letter);
      }
    }
  }
  return needed;
};

/**
 * Draws up to `count` letters from the cells that still need filling.
 * Using the solution letters keeps every refill playable; positions stay
 * hidden. `random` is injectable so tests can be deterministic.
 */
export const drawRack = (
  crossword: Crossword,
  letters: LetterGrid,
  count: number,
  random: () => number = Math.random
): string[] => {
  const pool = neededLetters(crossword, letters);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const current = pool[i];
    const swap = pool[j];
    if (current === undefined || swap === undefined) continue;
    pool[i] = swap;
    pool[j] = current;
  }
  return pool.slice(0, Math.max(0, count));
};

export const orderedEntries = (
  view: Pick<PuzzleView, 'entries'>
): EntryView[] =>
  [...view.entries].sort(
    (a, b) =>
      a.number - b.number ||
      (a.direction === b.direction ? 0 : a.direction === 'across' ? -1 : 1)
  );

/** Cell `offset` steps along `entry` from `pos`, or undefined past the end. */
export const stepInEntry = (
  entry: EntryView,
  pos: CellPos,
  offset: number
): CellPos | undefined => {
  const index = entry.cells.findIndex(
    (cell) => cell.row === pos.row && cell.col === pos.col
  );
  if (index < 0) return undefined;
  return entry.cells[index + offset];
};

/** First empty cell after `pos` along `entry`, skipping filled cells. */
export const nextEmptyInEntry = (
  entry: EntryView,
  pos: CellPos,
  letters: readonly string[]
): CellPos | undefined => {
  const index = entry.cells.findIndex(
    (cell) => cell.row === pos.row && cell.col === pos.col
  );
  if (index < 0) return undefined;
  return entry.cells
    .slice(index + 1)
    .find((cell) => (letters[cell.row]?.[cell.col] ?? EMPTY) === EMPTY);
};
