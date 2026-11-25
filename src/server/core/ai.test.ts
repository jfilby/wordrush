import { describe, expect, it } from 'vitest';
import type { RackTile } from '../../shared/api';
import {
  buildCrossword,
  emptyGrid,
  type Crossword,
  type PuzzleSpec,
} from '../../shared/crossword';
import { takeAiTurn } from './ai';

const grid = (...rows: string[]): string[] => {
  const padded = rows.map((row) => row.padEnd(6, '#'));
  if (padded.length >= 6) return padded;
  return [
    '#####X',
    `${padded[1]?.slice(0, 5) ?? '#####'}X`,
    `${padded[2]?.slice(0, 5) ?? '#####'}X`,
    padded[3] ?? '######',
    '#####X',
    '#####X',
  ];
};

const crossword = buildCrossword({
  id: 'ai-test',
  title: 'AI test',
  author: 'Tester',
  difficulty: 'easy',
  rows: grid('#####', 'ABCDE', '#####', 'FGHIJ', '#####'),
  clues: {
    across: { 2: 'First', 3: 'Second' },
    down: { 1: 'Test', 4: 'Test' },
  },
} satisfies PuzzleSpec);

const shortCrossword = buildCrossword({
  id: 'ai-short',
  title: 'AI short',
  author: 'Tester',
  difficulty: 'easy',
  rows: grid('#####', 'ABCD#', '#####', 'FGHIJ', '#####'),
  clues: { across: { 2: 'Four', 3: 'Five' }, down: { 1: 'Test', 4: 'Test' } },
} satisfies PuzzleSpec);

const doubleCrossword = buildCrossword({
  id: 'ai-double',
  title: 'AI double',
  author: 'Tester',
  difficulty: 'easy',
  rows: grid('#####', 'ABCDE', '#####', 'EDCBA', '#####'),
  clues: {
    across: { 2: 'Forward', 3: 'Reverse' },
    down: { 1: 'Test', 4: 'Test' },
  },
} satisfies PuzzleSpec);

const crossedCrossword = buildCrossword({
  id: 'ai-crossed',
  title: 'AI crossed',
  author: 'Tester',
  difficulty: 'easy',
  rows: ['#####X', 'XABC#X', '###D#X', '###E#X', '#HIFJX', '###G#X'],
  clues: {
    across: { 2: 'Short', 4: 'Other' },
    down: { 1: 'Long', 3: 'Test' },
  },
} satisfies PuzzleSpec);

const HUMAN = 'human';
const noOwners: Readonly<Record<string, string>> = {};

const rackOf = (...letters: string[]): RackTile[] =>
  letters.map((letter, index) => ({ id: `tile-${index}`, letter }));

const ownedByHuman = (...keys: string[]): Readonly<Record<string, string>> =>
  Object.fromEntries(keys.map((key) => [key, HUMAN]));

/** Deterministic generator for placement sampling. */
const seededRandom = (): (() => number) => {
  let state = 1972;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
};

type TurnParams = {
  crossword: Crossword;
  letters: string[];
  rack: RackTile[];
  owners?: Readonly<Record<string, string>>;
  random?: () => number;
};

const takeTurn = (params: TurnParams) =>
  takeAiTurn({
    ...params,
    owners: params.owners ?? noOwners,
    opponentId: HUMAN,
  });

describe('takeAiTurn', () => {
  it('chooses the turn size with the best value', () => {
    const rack = rackOf('A', 'B', 'C', 'D', 'E');
    const move = takeTurn({
      crossword,
      letters: emptyGrid(crossword),
      rack,
      random: seededRandom(),
    });

    expect(move.placed).toBe(4);
    expect(move.completed).toBe(0);
    expect(move.rack).toHaveLength(1);
    expect(rack).toHaveLength(5);
  });

  it('keeps a short gap when a long word can be finished', () => {
    const letters = grid(
      '#####',
      'A..D#',
      '#####',
      'F..IJ',
      '#####'
    );
    const move = takeTurn({
      crossword: shortCrossword,
      letters,
      rack: rackOf('B', 'G', 'H'),
      random: seededRandom(),
    });

    expect(move.placed).toBe(2);
    expect(move.completed).toBe(1);
    expect(move.letters[3]?.[1]).toBe('G');
    expect(move.letters[3]?.[2]).toBe('H');
    expect(move.letters[1]?.[1]).toBe('.');
    expect(move.letters[1]?.[2]).toBe('.');
  });

  it('does not let chance choose the turn size', () => {
    const letters = grid(
      '#####',
      'AB.D#',
      '#####',
      'F..IJ',
      '#####'
    );
    const params = {
      crossword: shortCrossword,
      letters,
      rack: rackOf('B', 'G', 'H'),
    };

    expect(takeTurn({ ...params, random: () => 0 }).placed).toBe(2);
    expect(takeTurn({ ...params, random: () => 0.99 }).placed).toBe(2);
  });

  it('takes both letters when each completes a word', () => {
    const letters = grid(
      '#####',
      'ABC.#',
      '#####',
      'FGHI.',
      '#####'
    );
    const move = takeTurn({
      crossword: shortCrossword,
      letters,
      rack: rackOf('D', 'J'),
      random: seededRandom(),
    });

    expect(move.placed).toBe(2);
    expect(move.completed).toBe(2);
    expect(move.letters[1]?.[3]).toBe('D');
    expect(move.letters[3]?.[4]).toBe('J');
  });

  it('steals the human-staked word when completions tie', () => {
    const letters = grid(
      '#####',
      'ABCD.',
      '#####',
      '.DCBA',
      '#####'
    );
    const owners = ownedByHuman(
      '1:0',
      '1:1',
      '1:2',
      '1:3',
      '3:1'
    );
    const move = takeTurn({
      crossword: doubleCrossword,
      letters,
      rack: rackOf('E'),
      owners,
      random: seededRandom(),
    });

    expect(move.placed).toBe(1);
    expect(move.letters[1]?.[4]).toBe('E');
    expect(move.letters[3]?.[0]).toBe('.');
  });

  it('scores even when a completion leaves a longer one-gap word', () => {
    const letters = grid(
      '#####X',
      'XAB.#X',
      '###D#X',
      '###E#X',
      '#HIFJX',
      '###.#X'
    );
    const move = takeTurn({
      crossword: crossedCrossword,
      letters,
      rack: rackOf('C'),
      random: seededRandom(),
    });

    expect(move.placed).toBe(1);
    expect(move.letters[1]?.[3]).toBe('C');
    expect(move.letters[5]?.[3]).toBe('.');
  });

  it('does nothing when the rack cannot fill any cell', () => {
    const letters = emptyGrid(crossword);
    const move = takeTurn({ crossword, letters, rack: [] });

    expect(move).toEqual({
      letters,
      rack: [],
      placed: 0,
      completed: 0,
    });
  });
});
