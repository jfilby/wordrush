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

/** Deterministic generator whose first value keeps the turn to one letter. */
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
  it('places between one and five letters depending on chance', () => {
    const rack = rackOf('A', 'B', 'C', 'D', 'E');
    const params = {
      crossword,
      letters: emptyGrid(crossword),
      rack,
    };

    const few = takeTurn({ ...params, random: () => 0 });
    const many = takeTurn({ ...params, random: () => 0.99 });

    expect(few.placed).toBe(1);
    expect(few.rack).toHaveLength(4);
    expect(many.placed).toBe(5);
    expect(many.rack).toHaveLength(0);
    expect(rack).toHaveLength(5);
  });

  it('avoids leaving a long word one letter short', () => {
    const letters = grid(
      '#####',
      '.....',
      '#####',
      'F..IJ',
      '#####'
    );
    const move = takeTurn({
      crossword,
      letters,
      rack: rackOf('A', 'G', 'H'),
      random: seededRandom(),
    });

    expect(move.placed).toBe(1);
    expect(move.letters[1]?.[0]).toBe('A');
    expect(move.letters[3]?.[1]).toBe('.');
    expect(move.letters[3]?.[2]).toBe('.');
  });

  it('leaves a short word short before a long word', () => {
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

    expect(move.placed).toBe(1);
    expect(move.letters[1]?.[1]).toBe('B');
    expect(move.letters[3]?.[1]).toBe('.');
  });

  it('prefers the longer completion when both score the same', () => {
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
      owners: ownedByHuman('1:0', '1:1', '1:2'),
      random: seededRandom(),
    });

    expect(move.placed).toBe(1);
    expect(move.letters[3]?.[4]).toBe('J');
    expect(move.letters[1]?.[3]).toBe('.');
  });

  it('steals the human-staked word when completions tie', () => {
    const letters = grid(
      '#####',
      'ABCD.',
      '#####',
      'FGHI.',
      '#####'
    );
    const owners = ownedByHuman(
      '1:0',
      '1:1',
      '1:2',
      '1:3',
      '3:0'
    );
    const move = takeTurn({
      crossword,
      letters,
      rack: rackOf('E', 'J'),
      owners,
      random: seededRandom(),
    });

    expect(move.placed).toBe(1);
    expect(move.letters[1]?.[4]).toBe('E');
    expect(move.letters[3]?.[4]).toBe('.');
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

    expect(move.placed).toBe(1);
    expect(move.letters[1]?.[3]).toBe('C');
    expect(move.letters[4]?.[1]).toBe('.');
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
