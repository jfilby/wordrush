import { describe, expect, it } from 'vitest';
import type { RackTile } from '../../shared/api';
import {
  buildCrossword,
  emptyGrid,
  type Crossword,
  type PuzzleSpec,
} from '../../shared/crossword';
import { takeAiTurn } from './ai';

const crossword = buildCrossword({
  id: 'ai-test',
  title: 'AI test',
  author: 'Tester',
  difficulty: 'easy',
  rows: ['#####', 'ABCDE', '#####', 'FGHIJ', '#####'],
  clues: { across: { 1: 'First', 2: 'Second' }, down: {} },
} satisfies PuzzleSpec);

const shortCrossword = buildCrossword({
  id: 'ai-short',
  title: 'AI short',
  author: 'Tester',
  difficulty: 'easy',
  rows: ['#####', 'ABCD#', '#####', 'FGHIJ', '#####'],
  clues: { across: { 1: 'Four', 2: 'Five' }, down: {} },
} satisfies PuzzleSpec);

const doubleCrossword = buildCrossword({
  id: 'ai-double',
  title: 'AI double',
  author: 'Tester',
  difficulty: 'easy',
  rows: ['#####', 'ABCDE', '#####', 'EDCBA', '#####'],
  clues: { across: { 1: 'Forward', 2: 'Reverse' }, down: {} },
} satisfies PuzzleSpec);

const crossedCrossword = buildCrossword({
  id: 'ai-crossed',
  title: 'AI crossed',
  author: 'Tester',
  difficulty: 'easy',
  rows: ['######', '#ABC##', '###D##', '###E##', '#HIFJ#', '###G##'],
  clues: {
    across: { 1: 'Short', 3: 'Other' },
    down: { 2: 'Long' },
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

const grid = (...rows: string[]): string[] => rows;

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

    expect(move.placed).toBe(5);
    expect(move.completed).toBe(1);
    expect(move.rack).toHaveLength(0);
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
      'A..D#',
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
      '######',
      '#AB.##',
      '###D##',
      '###E##',
      '#..F.#',
      '###.##'
    );
    const move = takeTurn({
      crossword: crossedCrossword,
      letters,
      rack: rackOf('C', 'H'),
      random: seededRandom(),
    });

    expect(move.placed).toBe(2);
    expect(move.letters[1]?.[3]).toBe('C');
    expect(move.letters[4]?.[1]).toBe('H');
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
