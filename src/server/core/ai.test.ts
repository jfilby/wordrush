import { describe, expect, it } from 'vitest';
import type { RackTile } from '../../shared/api';
import { buildCrossword, emptyGrid } from '../../shared/crossword';
import type { PuzzleSpec } from '../../shared/crossword';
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

const rackOf = (...letters: string[]): RackTile[] =>
  letters.map((letter, index) => ({ id: `tile-${index}`, letter }));

/** Deterministic generator whose first value keeps the turn to one letter. */
const seededRandom = (): (() => number) => {
  let state = 1972;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
};

const grid = (...rows: string[]): string[] => rows;

describe('takeAiTurn', () => {
  it('places between one and five letters depending on chance', () => {
    const rack = rackOf('A', 'B', 'C', 'D', 'E');
    const params = {
      crossword,
      letters: emptyGrid(crossword),
      rack,
    };

    const few = takeAiTurn({ ...params, random: () => 0 });
    const many = takeAiTurn({ ...params, random: () => 0.99 });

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
    const move = takeAiTurn({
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
    const move = takeAiTurn({
      crossword: shortCrossword,
      letters,
      rack: rackOf('B', 'G', 'H'),
      random: seededRandom(),
    });

    expect(move.placed).toBe(1);
    expect(move.letters[1]?.[1]).toBe('B');
    expect(move.letters[3]?.[1]).toBe('.');
  });

  it('skips a short word if it exposes a longer one', () => {
    const letters = grid(
      '#####',
      'ABC.#',
      '#####',
      'FGHI.',
      '#####'
    );
    const move = takeAiTurn({
      crossword: shortCrossword,
      letters,
      rack: rackOf('D', 'J'),
      random: seededRandom(),
    });

    expect(move.placed).toBe(1);
    expect(move.letters[3]?.[4]).toBe('J');
    expect(move.letters[1]?.[3]).toBe('.');
  });

  it('does nothing when the rack cannot fill any cell', () => {
    const letters = emptyGrid(crossword);
    const move = takeAiTurn({ crossword, letters, rack: [] });

    expect(move).toEqual({
      letters,
      rack: [],
      placed: 0,
      completed: 0,
    });
  });
});
