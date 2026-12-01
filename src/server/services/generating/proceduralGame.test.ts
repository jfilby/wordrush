import { describe, expect, it, vi } from 'vitest';
import { answerFitsDifficulty, clueFitsDifficulty } from '../corpus/scoring';
import { loadSeedCorpus } from '../corpus/store';
import type {
  CorpusClue,
  CrosswordCorpus,
  CrosswordEntry,
} from '../corpus/types';
import {
  buildCrossword,
  cellKey,
  type CellPos,
  type Crossword,
  type Direction,
  type EntryView,
} from '../../../shared/crossword';
import {
  DAILY_GAME_VERSION,
  dailyGameId,
  isPlayableCrossword,
  type DailyGame,
} from '../../../shared/dailyGame';
import {
  DIFFICULTIES,
  GRID_SIZES,
  type Difficulty,
} from '../../../shared/difficulty';
import { generateGame } from './proceduralGame';

const DATE = '2026-11-28';
const TARGET_LEVEL: Readonly<Record<Difficulty, number>> = {
  easy: 1,
  medium: 3,
  hard: 5,
};
const DIRECTIONS: readonly Direction[] = ['across', 'down'];

const corpusFromEntries = (
  entries: readonly CrosswordEntry[]
): CrosswordCorpus => {
  const byLength = new Map<number, string[]>();
  for (const entry of entries) {
    const answers = byLength.get(entry.answer.length) ?? [];
    answers.push(entry.answer);
    byLength.set(entry.answer.length, answers);
  }
  for (const answers of byLength.values()) answers.sort();
  return {
    version: 1,
    entries: new Map(entries.map((entry) => [entry.answer, entry])),
    byLength,
  };
};

const seedEntries = loadSeedCorpus();
const realCorpus = corpusFromEntries(seedEntries);

const clueFor = (answer: string, difficulty = 1): CorpusClue => ({
  text: `Fixture clue for ${answer}`,
  difficulty,
  category: 'fixture',
});

const answerForEntry = (crossword: Crossword, key: string): string => {
  const entry = crossword.entries.find((item) => item.key === key);
  if (entry === undefined) throw new Error(`Missing test entry ${key}`);
  return entry.cells
    .map((cell) => crossword.solution[cell.row]?.[cell.col] ?? '')
    .join('');
};

const cellAt = (game: DailyGame, row: number, col: number): boolean =>
  game.solution[row]?.[col] !== '#' && game.solution[row]?.[col] !== undefined;

const intervalFor = (entry: EntryView): { start: number; end: number } =>
  entry.direction === 'across'
    ? { start: entry.col, end: entry.col + entry.length - 1 }
    : { start: entry.row, end: entry.row + entry.length - 1 };

const overlaps = (
  first: { start: number; end: number },
  second: { start: number; end: number }
): boolean => first.start <= second.end && second.start <= first.end;

const entryGraphIsConnected = (entries: readonly EntryView[]): boolean => {
  const owners = new Map<string, number[]>();
  entries.forEach((entry, index) => {
    for (const cell of entry.cells) {
      const key = cellKey(cell);
      const indexes = owners.get(key) ?? [];
      indexes.push(index);
      owners.set(key, indexes);
    }
  });
  const adjacent: number[][] = Array.from({ length: entries.length }, () => []);
  for (const indexes of owners.values()) {
    const first = indexes[0];
    const second = indexes[1];
    if (first === undefined || second === undefined) continue;
    adjacent[first]?.push(second);
    adjacent[second]?.push(first);
  }
  const visited = new Set<number>([0]);
  const queue = [0];
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    if (current === undefined) continue;
    for (const next of adjacent[current] ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  return visited.size === entries.length;
};

const expectValidGame = (
  game: DailyGame,
  corpus: CrosswordCorpus,
  difficulty: Difficulty,
  seed: string
): void => {
  expect(game.id).toBe(dailyGameId(DATE, difficulty));
  expect(game.date).toBe(DATE);
  expect(game.difficulty).toBe(difficulty);
  expect(game.version).toBe(DAILY_GAME_VERSION);
  expect(game.seed).toBe(seed);
  expect(game.generatedAt).toBe(Date.parse(`${DATE}T00:00:00Z`));
  expect(typeof game.aiBenchmark).toBe('number');
  expect(game.aiBenchmark).toBeGreaterThanOrEqual(0);
  expect(game.crossword.size).toBe(GRID_SIZES[difficulty]);
  expect(game.solution).toEqual(game.crossword.solution);
  expect(game.solution).not.toBe(game.crossword.solution);
  expect(isPlayableCrossword(game.crossword)).toBe(true);
  expect(entryGraphIsConnected(game.crossword.entries)).toBe(true);

  const across: Record<number, string> = {};
  const down: Record<number, string> = {};
  for (const entry of game.crossword.entries) {
    const clues = entry.direction === 'across' ? across : down;
    clues[entry.number] = entry.clue;
  }
  expect(
    buildCrossword({
      id: game.id,
      title: game.crossword.title,
      author: game.crossword.author,
      difficulty,
      rows: game.solution,
      clues: { across, down },
    })
  ).toEqual(game.crossword);

  const answers = new Set<string>();
  const clueTexts = new Set<string>();
  const categoryCounts = new Map<string, number>();
  const cellDirections = new Map<string, Direction[]>();
  const cellLetters = new Map<string, string[]>();
  for (const entry of game.crossword.entries) {
    expect(entry.length).toBeGreaterThanOrEqual(3);
    const answer = answerForEntry(game.crossword, entry.key);
    expect(answers.has(answer)).toBe(false);
    answers.add(answer);
    const corpusEntry = corpus.entries.get(answer);
    expect(corpusEntry).toBeDefined();
    if (corpusEntry === undefined) continue;
    expect(answerFitsDifficulty(corpusEntry, difficulty)).toBe(true);
    const corpusClue = corpusEntry.clues.find(
      (clue) => clue.text === entry.clue
    );
    expect(corpusClue).toBeDefined();
    if (corpusClue !== undefined) {
      expect(clueFitsDifficulty(corpusClue, difficulty)).toBe(true);
      expect(clueTexts.has(corpusClue.text)).toBe(false);
      clueTexts.add(corpusClue.text);
      categoryCounts.set(
        corpusClue.category,
        (categoryCounts.get(corpusClue.category) ?? 0) + 1
      );
      const nearest = Math.min(
        ...corpusEntry.clues.map((clue) =>
          Math.abs(clue.difficulty - TARGET_LEVEL[difficulty])
        )
      );
      expect(Math.abs(corpusClue.difficulty - TARGET_LEVEL[difficulty])).toBe(
        nearest
      );
    }
    for (let offset = 0; offset < entry.cells.length; offset += 1) {
      const cell = entry.cells[offset];
      if (cell === undefined) throw new Error('Missing entry cell');
      const key = cellKey(cell);
      const directions = cellDirections.get(key) ?? [];
      directions.push(entry.direction);
      cellDirections.set(key, directions);
      const letters = cellLetters.get(key) ?? [];
      letters.push(answer[offset] ?? '');
      cellLetters.set(key, letters);
    }
  }
  expect(answers.size).toBe(game.crossword.entries.length);
  expect(clueTexts.size).toBe(game.crossword.entries.length);
  const categoryLimit = Math.max(
    2,
    Math.ceil(game.crossword.entries.length * 0.35)
  );
  expect(
    [...categoryCounts.values()].every((count) => count <= categoryLimit)
  ).toBe(true);

  for (const cell of game.crossword.cells) {
    if (cell.block) continue;
    const key = cellKey(cell);
    const directions = cellDirections.get(key) ?? [];
    const letters = cellLetters.get(key) ?? [];
    expect(directions.length).toBeGreaterThanOrEqual(1);
    expect(directions.length).toBeLessThanOrEqual(2);
    expect(new Set(letters).size).toBe(1);
    if (directions.length === 1 && directions[0] === 'across') {
      expect(cellAt(game, cell.row - 1, cell.col)).toBe(false);
      expect(cellAt(game, cell.row + 1, cell.col)).toBe(false);
    }
    if (directions.length === 1 && directions[0] === 'down') {
      expect(cellAt(game, cell.row, cell.col - 1)).toBe(false);
      expect(cellAt(game, cell.row, cell.col + 1)).toBe(false);
    }
  }

  for (const direction of DIRECTIONS) {
    const entries = game.crossword.entries.filter(
      (entry) => entry.direction === direction
    );
    for (let first = 0; first < entries.length; first += 1) {
      for (let second = first + 1; second < entries.length; second += 1) {
        const a = entries[first];
        const b = entries[second];
        if (a === undefined || b === undefined) continue;
        const adjacent =
          direction === 'across'
            ? Math.abs(a.row - b.row) === 1
            : Math.abs(a.col - b.col) === 1;
        if (adjacent) {
          expect(overlaps(intervalFor(a), intervalFor(b))).toBe(false);
        }
      }
    }
    for (const entry of entries) {
      const before: CellPos =
        direction === 'across'
          ? { row: entry.row, col: entry.col - 1 }
          : { row: entry.row - 1, col: entry.col };
      const after: CellPos =
        direction === 'across'
          ? { row: entry.row, col: entry.col + entry.length }
          : { row: entry.row + entry.length, col: entry.col };
      expect(cellAt(game, before.row, before.col)).toBe(false);
      expect(cellAt(game, after.row, after.col)).toBe(false);
    }
  }
};

const transformRealCorpus = (
  transform: (entry: CrosswordEntry) => CrosswordEntry
): CrosswordCorpus => ({
  ...realCorpus,
  entries: new Map(
    [...realCorpus.entries].map(([answer, entry]) => [answer, transform(entry)])
  ),
});

const impossibleCorpus = (): CrosswordCorpus => {
  const entries: CrosswordEntry[] = [];
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let cursor = 0;
  for (let length = 3; length <= GRID_SIZES.hard; length += 1) {
    for (let count = 0; count < 3; count += 1) {
      const letter = letters[cursor];
      cursor += 1;
      if (letter === undefined) throw new Error('Fixture letter missing');
      const answer = letter.repeat(length);
      entries.push({
        answer,
        familiarity: 4,
        frequency: 4.5,
        clues: [clueFor(answer)],
      });
    }
  }
  return corpusFromEntries(entries);
};

describe('procedural generateGame', () => {
  it.each(DIFFICULTIES)(
    'generates %s from the real bundled corpus',
    (difficulty) => {
      const seed = `${DATE}:${difficulty}:v1`;
      const game = generateGame(DATE, seed, realCorpus);
      expectValidGame(game, realCorpus, difficulty, seed);
    },
    20_000
  );

  it('returns identical output for an identical date and seed', () => {
    const seed = `${DATE}:easy:v1`;
    const first = generateGame(DATE, seed, realCorpus);
    const second = generateGame(DATE, seed, realCorpus);
    expect(second).toEqual(first);
  });

  it('varies output for a different seed of the same variant', () => {
    const first = generateGame(DATE, `${DATE}:easy:v1`, realCorpus);
    const second = generateGame(DATE, `${DATE}:easy:v2`, realCorpus);
    expect(second.difficulty).toBe('easy');
    expect(second.crossword.solution).not.toEqual(first.crossword.solution);
    expectValidGame(second, realCorpus, 'easy', `${DATE}:easy:v2`);
  });

  it('never places an excluded answer', () => {
    const first = generateGame(DATE, `${DATE}:easy:v1`, realCorpus);
    const excluded = new Set(
      first.crossword.entries.map((entry) =>
        answerForEntry(first.crossword, entry.key)
      )
    );
    const second = generateGame(DATE, `${DATE}:easy:v2`, realCorpus, excluded);
    expectValidGame(second, realCorpus, 'easy', `${DATE}:easy:v2`);
    const repeated = second.crossword.entries
      .map((entry) => answerForEntry(second.crossword, entry.key))
      .filter((answer) => excluded.has(answer));
    expect(repeated).toEqual([]);
  });

  it('returns identical output for identical exclusions', () => {
    const excluded = new Set(['ABOUT', 'OTHER']);
    const seed = `${DATE}:medium:v3`;
    const first = generateGame(DATE, seed, realCorpus, excluded);
    const second = generateGame(DATE, seed, realCorpus, excluded);
    expect(second).toEqual(first);
  });

  it('fails when every answer is excluded', () => {
    const excluded = new Set(realCorpus.entries.keys());
    expect(() =>
      generateGame(DATE, `${DATE}:easy:v1`, realCorpus, excluded)
    ).toThrow('Unable to generate easy crossword');
  });

  it('uses hash fallback only when the seed has no variant component', () => {
    const seed = 'arbitrary-seed';
    let hash = 0x811c9dc5;
    for (const character of `${DATE}:${seed}`) {
      hash ^= character.charCodeAt(0);
      hash = Math.imul(hash, 0x01000193);
    }
    const expected = DIFFICULTIES[(hash >>> 0) % DIFFICULTIES.length];
    const game = generateGame(DATE, seed, realCorpus);
    expect(game.difficulty).toBe(expected);
    expectValidGame(game, realCorpus, expected ?? 'easy', seed);
  });

  it('does not read the clock or Math.random', () => {
    const now = vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('Date.now must not be called');
    });
    const random = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random must not be called');
    });
    let game: DailyGame;
    try {
      game = generateGame(DATE, `${DATE}:medium:v1`, realCorpus);
    } finally {
      now.mockRestore();
      random.mockRestore();
    }
    expect(game).not.toBeInstanceOf(Promise);
    expectValidGame(game, realCorpus, 'medium', `${DATE}:medium:v1`);
  });

  it.each(['2026-02-30', '2026-13-01', '11/28/2026', ''])(
    'rejects invalid UTC date %j',
    (date) => {
      expect(() => generateGame(date, `${DATE}:easy:v1`, realCorpus)).toThrow(
        'Invalid UTC date'
      );
    }
  );

  it('rejects a blank seed', () => {
    expect(() => generateGame(DATE, '   ', realCorpus)).toThrow(
      'Generation seed must not be blank'
    );
  });

  it('rejects malformed corpus maps and versions', () => {
    const malformed: CrosswordCorpus = JSON.parse(
      JSON.stringify({ version: 1, entries: [], byLength: [] })
    );
    expect(() => generateGame(DATE, `${DATE}:easy:v1`, malformed)).toThrow(
      'must be maps'
    );
    expect(() =>
      generateGame(DATE, `${DATE}:easy:v1`, { ...realCorpus, version: 0 })
    ).toThrow('Invalid corpus version');
  });

  it('rejects malformed answers, clues, and clue ratings', () => {
    const badAnswer = corpusFromEntries([
      {
        answer: 'BAD-WORD',
        familiarity: 4,
        frequency: 4.5,
        clues: [clueFor('BAD-WORD')],
      },
    ]);
    expect(() => generateGame(DATE, `${DATE}:easy:v1`, badAnswer)).toThrow(
      'Invalid corpus answer'
    );
    const badClue = corpusFromEntries([
      {
        answer: 'ABCDEF',
        familiarity: 4,
        frequency: 4.5,
        clues: [{ text: '   ', difficulty: 1, category: 'fixture' }],
      },
    ]);
    expect(() => generateGame(DATE, `${DATE}:easy:v1`, badClue)).toThrow(
      'Invalid corpus clue'
    );
    const badRating = corpusFromEntries([
      {
        answer: 'ABCDEF',
        familiarity: 4,
        frequency: 4.5,
        clues: [{ ...clueFor('ABCDEF'), difficulty: 6 }],
      },
    ]);
    expect(() => generateGame(DATE, `${DATE}:easy:v1`, badRating)).toThrow(
      'Invalid corpus entry'
    );
  });

  it('never falls back to obscure answers for Easy', () => {
    const corpus = transformRealCorpus((entry) => ({
      ...entry,
      familiarity: 1,
    }));
    expect(() => generateGame(DATE, `${DATE}:easy:v1`, corpus)).toThrow(
      'within bounded attempts'
    );
  });

  it('never falls back to high-familiarity answers for Hard', () => {
    const corpus = transformRealCorpus((entry) => ({
      ...entry,
      familiarity: 5,
    }));
    expect(() => generateGame(DATE, `${DATE}:hard:v1`, corpus)).toThrow(
      'within bounded attempts'
    );
  });

  it('selects clues independently without crossing tier bounds', () => {
    const corpus = transformRealCorpus((entry) => ({
      ...entry,
      clues: entry.clues.map((clue) => ({ ...clue, difficulty: 5 })),
    }));
    expect(() => generateGame(DATE, `${DATE}:easy:v1`, corpus)).toThrow(
      'within bounded attempts'
    );
  });

  it('accepts multiple clues with the same difficulty rating', () => {
    const entries = seedEntries
      .filter((entry) => entry.answer.length <= GRID_SIZES.easy)
      .map((entry, index) =>
        index === 0
          ? {
              answer: entry.answer,
              familiarity: entry.familiarity,
              frequency: entry.frequency,
              clues: [
                ...entry.clues,
                { ...clueFor(entry.answer), text: 'Alternate same rating' },
              ],
            }
          : entry
      );
    const corpus = corpusFromEntries(entries);
    const seed = `${DATE}:easy:v1`;
    const game = generateGame(DATE, seed, corpus);
    expectValidGame(game, corpus, 'easy', seed);
  });

  it('rejects inconsistent length indexes and duplicate answers', () => {
    const missing = new Map(realCorpus.byLength);
    missing.delete(3);
    expect(() =>
      generateGame(DATE, `${DATE}:easy:v1`, {
        ...realCorpus,
        byLength: missing,
      })
    ).toThrow('missing from byLength');

    const inconsistent = new Map(realCorpus.byLength);
    inconsistent.set(6, ['NOT_IN_ENTRIES']);
    expect(() =>
      generateGame(DATE, `${DATE}:easy:v1`, {
        ...realCorpus,
        byLength: inconsistent,
      })
    ).toThrow('length index mismatch');

    const source = new Map(realCorpus.entries);
    const existing = source.values().next().value;
    if (existing === undefined) throw new Error('Fixture answer is missing');
    source.set(existing.answer.toLowerCase(), existing);
    const duplicate = corpusFromEntries([...source.values()]);
    expect(() => generateGame(DATE, `${DATE}:easy:v1`, duplicate)).toThrow(
      /Duplicate corpus (answer|index answer)/
    );
  });

  it('rejects an empty corpus', () => {
    const empty = corpusFromEntries([]);
    expect(() => generateGame(DATE, `${DATE}:easy:v1`, empty)).toThrow(
      'within bounded attempts'
    );
  });

  it('fails within bounded attempts when words cannot intersect', () => {
    expect(() =>
      generateGame(DATE, `${DATE}:easy:v1`, impossibleCorpus())
    ).toThrow('within bounded attempts');
  });
});
