import { answerFitsDifficulty, clueFitsDifficulty } from '../corpus/scoring';
import type {
  CorpusClue,
  CrosswordCorpus,
  CrosswordEntry,
} from '../corpus/types';
import {
  buildCrossword,
  type CellPos,
  type Crossword,
  type Direction,
  type PuzzleSpec,
} from '../../../shared/crossword';
import {
  DAILY_GAME_VERSION,
  dailyGameId,
  isPlayableCrossword,
  isRecord,
  isUtcDate,
  utcDayStart,
  type DailyGame,
} from '../../../shared/dailyGame';
import {
  DIFFICULTIES,
  GRID_SIZES,
  isDifficulty,
  type Difficulty,
} from '../../../shared/difficulty';
import { computeAiBenchmark } from '../../core/ai';

const MAX_RESTARTS = 16;
const MAX_SEARCH_NODES = 4_000;
const MAX_WORD_OPTIONS = 48;
const MAX_CENTRAL_WORDS = 96;
const MAX_CORPUS_CLUE_LENGTH = 140;
const CLUE_TARGET_LEVEL: Readonly<Record<Difficulty, number>> = {
  easy: 1,
  medium: 3,
  hard: 5,
};
const MIN_OPEN_RATIO: Readonly<Record<Difficulty, number>> = {
  easy: 0.6,
  medium: 0.5,
  hard: 0.4,
};
const MAX_CATEGORY_SHARE = 0.35;

/** Compact standard layouts with orthogonal word intersections. */
const BASE_PATTERNS: Readonly<Record<Difficulty, readonly string[]>> = {
  easy: ['.....#', '.#.#.#', '......', '.#.#.#', '.....#', '.#####'],
  medium: [
    '.....##',
    '.#.#.#.',
    '.#.#.#.',
    '.......',
    '.#.#.#.',
    '.....#.',
    '.######',
  ],
  hard: [
    '.......##',
    '.#.#.#.#.',
    '.........',
    '.#.#.#.#.',
    '.........',
    '.#.#.#.#.',
    '.#.#.#.#.',
    '.......#.',
    '.########',
  ],
};

type Word = {
  readonly answer: string;
  readonly clue: CorpusClue;
  readonly selectionScore: number;
};

type NormalizedEntry = {
  readonly answer: string;
  readonly familiarity: number;
  readonly frequency: number;
  readonly clues: readonly CorpusClue[];
};

type NormalizedCorpus = {
  readonly entries: ReadonlyMap<string, NormalizedEntry>;
  readonly byLength: ReadonlyMap<number, readonly string[]>;
};

type CandidateIndex = {
  readonly byLength: ReadonlyMap<number, readonly Word[]>;
  readonly byLetter: ReadonlyMap<string, readonly Word[]>;
};

type Slot = {
  readonly key: string;
  readonly direction: Direction;
  readonly row: number;
  readonly col: number;
  readonly length: number;
  readonly cells: readonly CellPos[];
};

type SlotReference = {
  readonly slot: number;
  readonly offset: number;
};

type PatternInfo = {
  readonly size: number;
  readonly grid: string[];
  readonly slots: readonly Slot[];
  readonly references: readonly (readonly SlotReference[])[];
  readonly centralSlots: readonly number[];
};

type SearchState = {
  readonly grid: string[];
  readonly placements: ReadonlyMap<string, Word>;
  readonly used: ReadonlySet<string>;
  readonly usedClues: ReadonlySet<string>;
  readonly categoryCounts: ReadonlyMap<string, number>;
};

const compareText = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

const fnv1a = (value: string): number => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
};

const isCorpusClue = (value: unknown): value is CorpusClue =>
  isRecord(value) &&
  typeof value.text === 'string' &&
  typeof value.difficulty === 'number' &&
  Number.isInteger(value.difficulty) &&
  value.difficulty >= 1 &&
  value.difficulty <= 5 &&
  typeof value.category === 'string';

const isCrosswordEntry = (value: unknown): value is CrosswordEntry =>
  isRecord(value) &&
  typeof value.answer === 'string' &&
  typeof value.familiarity === 'number' &&
  Number.isInteger(value.familiarity) &&
  value.familiarity >= 1 &&
  value.familiarity <= 5 &&
  typeof value.frequency === 'number' &&
  Number.isFinite(value.frequency) &&
  value.frequency >= 0 &&
  value.frequency <= 8 &&
  Array.isArray(value.clues) &&
  value.clues.every(isCorpusClue);

const isReadonlyMap = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value.get === 'function' &&
  typeof value.has === 'function' &&
  typeof value.entries === 'function' &&
  typeof value.keys === 'function' &&
  typeof value.values === 'function' &&
  typeof value.forEach === 'function' &&
  typeof Reflect.get(value, Symbol.iterator) === 'function';

const cleanText = (value: string, label: string, maximum: number): string => {
  const text = value.trim();
  if (text === '' || text.length > maximum) {
    throw new Error(`Invalid corpus ${label}`);
  }
  if (
    [...text].some((character) => {
      const code = character.charCodeAt(0);
      return code < 0x20 || code === 0x7f;
    })
  ) {
    throw new Error(`Invalid corpus ${label}`);
  }
  return text;
};

const normalizeCorpus = (corpus: CrosswordCorpus): NormalizedCorpus => {
  if (corpus === null || typeof corpus !== 'object') {
    throw new Error('Invalid crossword corpus');
  }
  if (!Number.isInteger(corpus.version) || corpus.version < 1) {
    throw new Error('Invalid corpus version');
  }
  const sourceEntries = corpus.entries;
  const sourceLengths = corpus.byLength;
  if (!isReadonlyMap(sourceEntries) || !isReadonlyMap(sourceLengths)) {
    throw new Error('Corpus entries and byLength must be maps');
  }

  const entries = new Map<string, NormalizedEntry>();
  for (const [key, value] of sourceEntries) {
    if (typeof key !== 'string' || !isCrosswordEntry(value)) {
      throw new Error('Invalid corpus entry');
    }
    const answer = value.answer.trim().toUpperCase();
    if (key.trim().toUpperCase() !== answer || !/^[A-Z]{3,12}$/.test(answer)) {
      throw new Error(`Invalid corpus answer: ${key}`);
    }
    if (entries.has(answer)) {
      throw new Error(`Duplicate corpus answer: ${answer}`);
    }
    if (value.clues.length === 0) {
      throw new Error(`Corpus answer has no clues: ${answer}`);
    }
    const clues: CorpusClue[] = [];
    for (const valueClue of value.clues) {
      const clue: CorpusClue = {
        text: cleanText(
          valueClue.text,
          `clue for ${answer}`,
          MAX_CORPUS_CLUE_LENGTH
        ),
        difficulty: valueClue.difficulty,
        category: cleanText(valueClue.category, `category for ${answer}`, 60),
      };
      if (
        !clues.some(
          (item) =>
            item.text === clue.text &&
            item.difficulty === clue.difficulty &&
            item.category === clue.category
        )
      ) {
        clues.push(clue);
      }
    }
    clues.sort(
      (a, b) =>
        a.difficulty - b.difficulty ||
        compareText(a.text, b.text) ||
        compareText(a.category, b.category)
    );
    entries.set(answer, {
      answer,
      familiarity: value.familiarity,
      frequency: value.frequency,
      clues,
    });
  }

  const byLength = new Map<number, string[]>();
  const indexed = new Set<string>();
  for (const [length, values] of sourceLengths) {
    if (!Number.isInteger(length) || length < 3 || !Array.isArray(values)) {
      throw new Error('Invalid corpus length index');
    }
    const answers = byLength.get(length) ?? [];
    for (const value of values) {
      if (typeof value !== 'string') {
        throw new Error('Invalid corpus index key');
      }
      const answer = value.trim().toUpperCase();
      const entry = entries.get(answer);
      if (entry === undefined || entry.answer.length !== length) {
        throw new Error(`Corpus length index mismatch: ${value}`);
      }
      if (indexed.has(answer)) {
        throw new Error(`Duplicate corpus index answer: ${answer}`);
      }
      indexed.add(answer);
      answers.push(answer);
    }
    answers.sort();
    byLength.set(length, answers);
  }
  for (const answer of entries.keys()) {
    if (!indexed.has(answer)) {
      throw new Error(`Corpus answer missing from byLength: ${answer}`);
    }
  }
  return { entries, byLength };
};

const selectClue = (
  entry: NormalizedEntry | undefined,
  difficulty: Difficulty,
  hash: number
): CorpusClue | undefined => {
  if (entry === undefined) return undefined;
  const target = CLUE_TARGET_LEVEL[difficulty];
  const eligible = entry.clues.filter((clue) =>
    clueFitsDifficulty(clue, difficulty)
  );
  if (eligible.length === 0) return undefined;
  let distance = Number.POSITIVE_INFINITY;
  for (const clue of eligible) {
    distance = Math.min(distance, Math.abs(clue.difficulty - target));
  }
  const choices = eligible.filter(
    (clue) => Math.abs(clue.difficulty - target) === distance
  );
  return choices[fnv1a(`${hash}:${entry.answer}`) % choices.length];
};

const createCandidateIndex = (
  corpus: NormalizedCorpus,
  difficulty: Difficulty,
  pattern: PatternInfo,
  hash: number,
  excludedAnswers: ReadonlySet<string>
): CandidateIndex => {
  const lengths = new Set(pattern.slots.map((slot) => slot.length));
  const byLength = new Map<number, Word[]>();
  for (const length of [...lengths].sort((a, b) => a - b)) {
    const words: Word[] = [];
    for (const answer of corpus.byLength.get(length) ?? []) {
      if (excludedAnswers.has(answer)) continue;
      const entry = corpus.entries.get(answer);
      if (entry === undefined || !answerFitsDifficulty(entry, difficulty)) {
        continue;
      }
      const clue = selectClue(entry, difficulty, hash);
      if (clue === undefined) continue;
      const selectionScore = entry.familiarity * 100 + entry.frequency * 10;
      words.push({ answer, clue, selectionScore });
    }
    words.sort(
      (a, b) =>
        b.selectionScore - a.selectionScore || compareText(a.answer, b.answer)
    );
    byLength.set(length, words);
  }

  const byLetter = new Map<string, Word[]>();
  for (const [length, words] of byLength) {
    for (const word of words) {
      for (let offset = 0; offset < length; offset += 1) {
        const letter = word.answer[offset];
        if (letter === undefined) continue;
        const key = `${length}:${offset}:${letter}`;
        const bucket = byLetter.get(key) ?? [];
        bucket.push(word);
        byLetter.set(key, bucket);
      }
    }
  }
  return { byLength, byLetter };
};

const transformPattern = (
  pattern: readonly string[],
  variant: number
): string[] => {
  const rows = variant % 2 === 0 ? [...pattern] : [...pattern].reverse();
  return rows.map((row) => (variant < 2 ? row : [...row].reverse().join('')));
};

const blockedAt = (
  grid: readonly string[],
  size: number,
  row: number,
  col: number
): boolean =>
  row < 0 || col < 0 || row >= size || col >= size || grid[row]?.[col] === '#';

const overlaps = (
  firstStart: number,
  firstEnd: number,
  secondStart: number,
  secondEnd: number
): boolean => firstStart <= secondEnd && secondStart <= firstEnd;

const createPatternInfo = (
  difficulty: Difficulty,
  variant: number
): PatternInfo => {
  const pattern = transformPattern(BASE_PATTERNS[difficulty], variant);
  const size = GRID_SIZES[difficulty];
  if (pattern.length !== size) throw new Error('Invalid layout size');
  for (const row of pattern) {
    if (row.length !== size || !/^[.#]+$/.test(row)) {
      throw new Error('Invalid layout row');
    }
  }

  const slots: Slot[] = [];
  const addSlot = (
    direction: Direction,
    row: number,
    col: number,
    length: number
  ): void => {
    if (length < 3) throw new Error('Layout contains a short entry');
    const cells: CellPos[] = [];
    for (let offset = 0; offset < length; offset += 1) {
      cells.push(
        direction === 'across'
          ? { row, col: col + offset }
          : { row: row + offset, col }
      );
    }
    slots.push({
      key: `${direction}:${row}:${col}`,
      direction,
      row,
      col,
      length,
      cells,
    });
  };
  for (let row = 0; row < size; row += 1) {
    let col = 0;
    while (col < size) {
      if (blockedAt(pattern, size, row, col)) {
        col += 1;
        continue;
      }
      const start = col;
      while (col < size && !blockedAt(pattern, size, row, col)) col += 1;
      const length = col - start;
      if (length === 1) continue;
      addSlot('across', row, start, length);
    }
  }
  for (let col = 0; col < size; col += 1) {
    let row = 0;
    while (row < size) {
      if (blockedAt(pattern, size, row, col)) {
        row += 1;
        continue;
      }
      const start = row;
      while (row < size && !blockedAt(pattern, size, row, col)) row += 1;
      const length = row - start;
      if (length === 1) continue;
      addSlot('down', start, col, length);
    }
  }

  const references: SlotReference[][] = Array.from(
    { length: size * size },
    () => []
  );
  let openCells = 0;
  slots.forEach((slot, slotIndex) => {
    slot.cells.forEach((cell, offset) => {
      const index = cell.row * size + cell.col;
      const cellReferences = references[index];
      if (cellReferences === undefined) throw new Error('Invalid layout cell');
      cellReferences.push({ slot: slotIndex, offset });
    });
  });
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (blockedAt(pattern, size, row, col)) continue;
      openCells += 1;
      const cellReferences = references[row * size + col];
      if (cellReferences === undefined || cellReferences.length === 0) {
        throw new Error('Layout contains an unchecked cell');
      }
      if (cellReferences.length === 1) {
        const reference = cellReferences[0];
        const slot =
          reference === undefined ? undefined : slots[reference.slot];
        if (slot === undefined || reference === undefined) {
          throw new Error('Invalid layout reference');
        }
        const neighbors =
          slot.direction === 'across'
            ? [
                [row - 1, col],
                [row + 1, col],
              ]
            : [
                [row, col - 1],
                [row, col + 1],
              ];
        const allBlocked = neighbors.every(([nextRow, nextCol]) =>
          blockedAt(pattern, size, nextRow ?? 0, nextCol ?? 0)
        );
        if (!allBlocked) throw new Error('Layout contains abutting words');
      }
    }
  }
  if (openCells / size ** 2 < MIN_OPEN_RATIO[difficulty]) {
    throw new Error('Layout has too few open cells');
  }

  for (const direction of ['across', 'down'] satisfies Direction[]) {
    const entries = slots.filter((slot) => slot.direction === direction);
    for (let first = 0; first < entries.length; first += 1) {
      for (let second = first + 1; second < entries.length; second += 1) {
        const a = entries[first];
        const b = entries[second];
        if (a === undefined || b === undefined) continue;
        const adjacent =
          direction === 'across'
            ? Math.abs(a.row - b.row) === 1
            : Math.abs(a.col - b.col) === 1;
        const aEnd = a.col + (direction === 'across' ? a.length : 0);
        const bEnd = b.col + (direction === 'across' ? b.length : 0);
        const aRowEnd = a.row + (direction === 'down' ? a.length : 0);
        const bRowEnd = b.row + (direction === 'down' ? b.length : 0);
        if (
          adjacent &&
          direction === 'across' &&
          overlaps(a.col, aEnd - 1, b.col, bEnd - 1)
        ) {
          throw new Error('Layout contains parallel adjacent words');
        }
        if (
          adjacent &&
          direction === 'down' &&
          overlaps(a.row, aRowEnd - 1, b.row, bRowEnd - 1)
        ) {
          throw new Error('Layout contains parallel adjacent words');
        }
      }
    }
  }

  const visited = new Set<number>();
  const firstOpen = pattern.flatMap((row, rowIndex) =>
    [...row].flatMap((char, col) =>
      char === '.' ? [rowIndex * size + col] : []
    )
  )[0];
  if (firstOpen === undefined) throw new Error('Layout has no open cells');
  const queue = [firstOpen];
  visited.add(firstOpen);
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const index = queue[cursor];
    if (index === undefined) continue;
    const row = Math.floor(index / size);
    const col = index % size;
    for (const [dr, dc] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const nextRow = row + (dr ?? 0);
      const nextCol = col + (dc ?? 0);
      if (blockedAt(pattern, size, nextRow, nextCol)) continue;
      const next = nextRow * size + nextCol;
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  if (visited.size !== openCells) throw new Error('Layout is not connected');

  const centralSlots = slots.flatMap((slot, index) =>
    slot.length === size ? [index] : []
  );
  if (centralSlots.length === 0) throw new Error('Layout has no central word');
  return {
    size,
    grid: pattern.flatMap((row) => [...row]),
    slots,
    references,
    centralSlots,
  };
};

const filledIntersections = (
  pattern: PatternInfo,
  slotIndex: number,
  grid: readonly string[]
): number => {
  const slot = pattern.slots[slotIndex];
  if (slot === undefined) return 0;
  return slot.cells.filter((cell) => {
    const index = cell.row * pattern.size + cell.col;
    if (grid[index] === '.' || grid[index] === '#') return false;
    return pattern.references[index]?.some((ref) => ref.slot !== slotIndex);
  }).length;
};

const categoryLimit = (pattern: PatternInfo): number =>
  Math.max(2, Math.ceil(pattern.slots.length * MAX_CATEGORY_SHARE));

const canUseClue = (word: Word, state: SearchState, limit: number): boolean => {
  if (state.usedClues.has(word.clue.text)) return false;
  return (state.categoryCounts.get(word.clue.category) ?? 0) < limit;
};

const candidatePool = (
  pattern: PatternInfo,
  slotIndex: number,
  index: CandidateIndex,
  state: SearchState,
  searchSeed: number
): Word[] => {
  const slot = pattern.slots[slotIndex];
  if (slot === undefined) return [];
  let pool: readonly Word[] = index.byLength.get(slot.length) ?? [];
  let intersections = 0;
  for (let offset = 0; offset < slot.cells.length; offset += 1) {
    const cell = slot.cells[offset];
    if (cell === undefined) continue;
    const letter = state.grid[cell.row * pattern.size + cell.col];
    if (letter === undefined || letter === '.' || letter === '#') continue;
    intersections += 1;
    const bucket = index.byLetter.get(`${slot.length}:${offset}:${letter}`);
    if (bucket !== undefined && bucket.length < pool.length) pool = bucket;
  }
  if (intersections === 0 && state.placements.size > 0) return [];
  const limit = categoryLimit(pattern);
  const candidates = pool.filter((word) => {
    if (state.used.has(word.answer) || !canUseClue(word, state, limit)) {
      return false;
    }
    return slot.cells.every((cell, offset) => {
      const current = state.grid[cell.row * pattern.size + cell.col];
      return current === '.' || current === word.answer[offset];
    });
  });
  const rank = (word: Word): number =>
    word.selectionScore * 10_000 +
    (fnv1a(`${searchSeed}:${word.answer}`) % 1_000);
  candidates.sort(
    (a, b) => rank(b) - rank(a) || compareText(a.answer, b.answer)
  );
  return candidates.slice(0, MAX_WORD_OPTIONS);
};

const placeWord = (
  pattern: PatternInfo,
  slotIndex: number,
  word: Word,
  state: SearchState
): SearchState => {
  const slot = pattern.slots[slotIndex];
  if (slot === undefined) throw new Error('Missing layout slot');
  const grid = [...state.grid];
  for (let offset = 0; offset < slot.cells.length; offset += 1) {
    const cell = slot.cells[offset];
    const letter = word.answer[offset];
    if (cell === undefined || letter === undefined) {
      throw new Error('Invalid word placement');
    }
    grid[cell.row * pattern.size + cell.col] = letter;
  }
  const placements = new Map(state.placements);
  placements.set(slot.key, word);
  const used = new Set(state.used);
  used.add(word.answer);
  const usedClues = new Set(state.usedClues);
  usedClues.add(word.clue.text);
  const categoryCounts = new Map(state.categoryCounts);
  categoryCounts.set(
    word.clue.category,
    (categoryCounts.get(word.clue.category) ?? 0) + 1
  );
  return { grid, placements, used, usedClues, categoryCounts };
};

const searchLayout = (
  pattern: PatternInfo,
  index: CandidateIndex,
  searchSeed: number,
  initial: SearchState
): SearchState | null => {
  let nodes = 0;
  const search = (state: SearchState): SearchState | null => {
    if (state.placements.size === pattern.slots.length) return state;
    nodes += 1;
    if (nodes > MAX_SEARCH_NODES) return null;
    let bestSlot = -1;
    let bestCandidates: Word[] = [];
    let bestIntersections = -1;
    for (let slotIndex = 0; slotIndex < pattern.slots.length; slotIndex += 1) {
      const slot = pattern.slots[slotIndex];
      if (slot === undefined || state.placements.has(slot.key)) continue;
      const intersections = filledIntersections(pattern, slotIndex, state.grid);
      if (intersections === 0) continue;
      const candidates = candidatePool(
        pattern,
        slotIndex,
        index,
        state,
        searchSeed
      );
      if (candidates.length === 0) return null;
      if (
        bestSlot < 0 ||
        candidates.length < bestCandidates.length ||
        (candidates.length === bestCandidates.length &&
          intersections > bestIntersections)
      ) {
        bestSlot = slotIndex;
        bestCandidates = candidates;
        bestIntersections = intersections;
      }
    }
    if (bestSlot < 0) return null;
    for (const word of bestCandidates) {
      const result = search(placeWord(pattern, bestSlot, word, state));
      if (result !== null) return result;
    }
    return null;
  };
  return search(initial);
};

const sameCells = (
  first: readonly CellPos[],
  second: readonly CellPos[]
): boolean =>
  first.length === second.length &&
  first.every(
    (cell, index) =>
      cell.row === second[index]?.row && cell.col === second[index]?.col
  );

const answerForEntry = (crossword: Crossword, key: string): string => {
  const entry = crossword.entries.find((item) => item.key === key);
  if (entry === undefined) throw new Error(`Missing generated entry: ${key}`);
  return entry.cells
    .map((cell) => crossword.solution[cell.row]?.[cell.col] ?? '')
    .join('');
};

const finalizeGame = (
  state: SearchState,
  pattern: PatternInfo,
  corpus: NormalizedCorpus,
  target: {
    readonly date: string;
    readonly seed: string;
    readonly difficulty: Difficulty;
    readonly id: string;
    readonly hash: number;
  }
): DailyGame | null => {
  const rows = Array.from({ length: pattern.size }, (_, row) =>
    state.grid.slice(row * pattern.size, (row + 1) * pattern.size).join('')
  );
  const blocked = (row: number, col: number): boolean =>
    blockedAt(rows, pattern.size, row, col);
  const across: Record<number, string> = {};
  const down: Record<number, string> = {};
  const numbered = new Set<string>();
  let number = 0;
  for (let row = 0; row < pattern.size; row += 1) {
    for (let col = 0; col < pattern.size; col += 1) {
      if (blocked(row, col)) continue;
      const startsAcross = blocked(row, col - 1) && !blocked(row, col + 1);
      const startsDown = blocked(row - 1, col) && !blocked(row + 1, col);
      if (!startsAcross && !startsDown) continue;
      number += 1;
      if (startsAcross) {
        const key = `across:${row}:${col}`;
        const word = state.placements.get(key);
        if (word === undefined) return null;
        numbered.add(key);
        across[number] = word.clue.text;
      }
      if (startsDown) {
        const key = `down:${row}:${col}`;
        const word = state.placements.get(key);
        if (word === undefined) return null;
        numbered.add(key);
        down[number] = word.clue.text;
      }
    }
  }
  if (numbered.size !== pattern.slots.length) return null;

  const spec: PuzzleSpec = {
    id: target.id,
    title: `WordRush ${target.difficulty} crossword`,
    author: 'WordRush',
    difficulty: target.difficulty,
    rows,
    clues: { across, down },
  };
  let crossword: Crossword;
  try {
    crossword = buildCrossword(spec);
  } catch {
    return null;
  }
  if (!isPlayableCrossword(crossword)) return null;
  if (crossword.entries.length !== pattern.slots.length) return null;

  const answers = new Set<string>();
  const usedClues = new Set<string>();
  const categoryCounts = new Map<string, number>();
  const limit = categoryLimit(pattern);
  for (const entry of crossword.entries) {
    if (entry.length < 3) return null;
    const key = `${entry.direction}:${entry.row}:${entry.col}`;
    const slot = pattern.slots.find((item) => item.key === key);
    const word = state.placements.get(key);
    if (
      slot === undefined ||
      word === undefined ||
      !sameCells(entry.cells, slot.cells)
    ) {
      return null;
    }
    const answer = answerForEntry(crossword, entry.key);
    if (answer !== word.answer || answers.has(answer)) return null;
    answers.add(answer);
    const expectedClue = selectClue(
      corpus.entries.get(answer),
      target.difficulty,
      target.hash
    );
    if (
      expectedClue === undefined ||
      expectedClue.text !== word.clue.text ||
      expectedClue.difficulty !== word.clue.difficulty ||
      expectedClue.category !== word.clue.category ||
      entry.clue !== expectedClue.text ||
      usedClues.has(word.clue.text) ||
      (categoryCounts.get(word.clue.category) ?? 0) >= limit
    ) {
      return null;
    }
    usedClues.add(word.clue.text);
    categoryCounts.set(
      word.clue.category,
      (categoryCounts.get(word.clue.category) ?? 0) + 1
    );
  }
  return {
    id: target.id,
    date: target.date,
    difficulty: target.difficulty,
    version: DAILY_GAME_VERSION,
    seed: target.seed,
    crossword,
    solution: [...crossword.solution],
    generatedAt: utcDayStart(target.date),
    aiBenchmark: computeAiBenchmark(crossword),
  };
};

const difficultyFor = (seed: string, hash: number): Difficulty => {
  const explicit = seed.split(':').find((part) => isDifficulty(part));
  if (explicit !== undefined && isDifficulty(explicit)) return explicit;
  return DIFFICULTIES[hash % DIFFICULTIES.length] ?? 'easy';
};

/** Pure, bounded, deterministic constructive crossword generation. */
export const generateGame = (
  date: string,
  seed: string,
  corpus: CrosswordCorpus,
  excludedAnswers: ReadonlySet<string> = new Set()
): DailyGame => {
  if (!isUtcDate(date)) throw new Error(`Invalid UTC date: ${date}`);
  if (seed.trim() === '') throw new Error('Generation seed must not be blank');
  const hash = fnv1a(`${date}:${seed}`);
  const difficulty = difficultyFor(seed, hash);
  const target = {
    date,
    seed,
    difficulty,
    id: dailyGameId(date, difficulty),
    hash,
  };
  const normalized = normalizeCorpus(corpus);

  for (let restart = 0; restart < MAX_RESTARTS; restart += 1) {
    const pattern = createPatternInfo(difficulty, hash + restart);
    const index = createCandidateIndex(
      normalized,
      difficulty,
      pattern,
      hash,
      excludedAnswers
    );
    const centralSlot =
      pattern.centralSlots[
        fnv1a(`${hash}:${restart}:slot`) % pattern.centralSlots.length
      ];
    const slot =
      centralSlot === undefined ? undefined : pattern.slots[centralSlot];
    const centralWords =
      slot === undefined ? [] : (index.byLength.get(slot.length) ?? []);
    const centralWord =
      centralWords[
        fnv1a(`${hash}:${restart}:word`) %
          Math.min(MAX_CENTRAL_WORDS, centralWords.length)
      ];
    if (centralWord === undefined || centralSlot === undefined) continue;
    const initial = placeWord(pattern, centralSlot, centralWord, {
      grid: [...pattern.grid],
      placements: new Map(),
      used: new Set(),
      usedClues: new Set(),
      categoryCounts: new Map(),
    });
    const searchSeed = (hash + Math.imul(restart + 1, 0x9e3779b9)) >>> 0;
    const state = searchLayout(pattern, index, searchSeed, initial);
    if (state === null) continue;
    const game = finalizeGame(state, pattern, normalized, target);
    if (game !== null) return game;
  }
  throw new Error(
    `Unable to generate ${difficulty} crossword within bounded attempts`
  );
};
