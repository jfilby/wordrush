import { describe, expect, it } from 'vitest';
import {
  cluesAreDiverse,
  normalizeAnswer,
  normalizeCategory,
  parseCorpusEntry,
  validateCorpusEntry,
} from './validation';

const clue = (text = 'A small domesticated animal.') => ({
  text,
  difficulty: 2,
  category: 'Animals',
});

const alternateClue = () => clue('A curious household companion.');

const rawEntry = (clues: unknown[] = [clue(), alternateClue()]) => ({
  answer: ' c-a t 3 ',
  familiarity: 4,
  frequency: 4.5,
  clues,
});

describe('corpus validation', () => {
  it('normalizes answers and categories without mutating input', () => {
    expect(normalizeAnswer('  c-a t 3! ')).toBe('CAT');
    expect(normalizeCategory('  Science & Tech!! ')).toBe('science-tech');
    expect(normalizeCategory('---')).toBe('');

    const input = rawEntry([
      { ...clue(), category: '  Science & Tech!! ' },
      alternateClue(),
    ]);
    const snapshot = structuredClone(input);
    expect(validateCorpusEntry(input)).toEqual({
      answer: 'CAT',
      familiarity: 4,
      frequency: 4.5,
      clues: [
        {
          text: 'A small domesticated animal.',
          difficulty: 2,
          category: 'science-tech',
        },
        {
          text: 'A curious household companion.',
          difficulty: 2,
          category: 'animals',
        },
      ],
    });
    expect(input).toEqual(snapshot);
  });

  it.each(['', 'AB', 'ABCDEFGHIJKLM', 'A-B', '123'])(
    'rejects invalid answer %j',
    (answer) => {
      expect(() => validateCorpusEntry({ answer, clues: [clue()] })).toThrow(
        '3-12 alphabetic'
      );
    }
  );

  it.each([
    null,
    [],
    {},
    { text: '', difficulty: 2, category: 'animals' },
    { text: '   ', difficulty: 2, category: 'animals' },
    { text: 'x'.repeat(181), difficulty: 2, category: 'animals' },
    { text: 42, difficulty: 2, category: 'animals' },
    { text: 'A clue', difficulty: 0, category: 'animals' },
    { text: 'A clue', difficulty: 6, category: 'animals' },
    { text: 'A clue', difficulty: 1.5, category: 'animals' },
    { text: 'A clue', difficulty: Number.NaN, category: 'animals' },
    { text: 'A clue', difficulty: '2', category: 'animals' },
    { text: 'A clue', difficulty: 2, category: '---' },
    { text: 'A clue', difficulty: 2, category: 'x'.repeat(41) },
    { text: 'A clue', difficulty: 2, category: 42 },
  ])('rejects invalid clue %#', (value) => {
    expect(() => validateCorpusEntry(rawEntry([value]))).toThrow();
  });

  it.each([
    { familiarity: 0, frequency: 4.5 },
    { familiarity: 6, frequency: 4.5 },
    { familiarity: 1.5, frequency: 4.5 },
    { familiarity: 4, frequency: -1 },
    { familiarity: 4, frequency: Number.NaN },
    { familiarity: 4, frequency: 8.1 },
  ])('rejects invalid answer metadata %#', (metadata) => {
    expect(() => validateCorpusEntry({ ...rawEntry(), ...metadata })).toThrow(
      'familiarity or frequency'
    );
  });

  it('rejects dictionary artifacts and answer leakage', () => {
    expect(() =>
      validateCorpusEntry(
        rawEntry([
          clue('a raw dictionary definition; copied from a glossary'),
          alternateClue(),
        ])
      )
    ).toThrow('player-facing text');
    expect(() =>
      validateCorpusEntry(
        rawEntry([clue('The CAT sat on the mat.'), alternateClue()])
      )
    ).toThrow('reveals its answer');
  });

  it('requires between two and five clues', () => {
    expect(() => validateCorpusEntry(rawEntry([]))).toThrow('at least two');
    expect(() => validateCorpusEntry(rawEntry([clue()]))).toThrow(
      'at least two'
    );
    expect(() =>
      validateCorpusEntry(
        rawEntry(
          Array.from({ length: 6 }, (_, index) =>
            clue(`Distinct test clue number ${index}.`)
          )
        )
      )
    ).toThrow('too many');
  });

  it('rejects duplicate and insufficiently diverse clue wording', () => {
    expect(() =>
      validateCorpusEntry(
        rawEntry([clue('A large red dog.'), clue(' A LARGE red DOG. ')])
      )
    ).toThrow('not diverse');
    expect(() =>
      validateCorpusEntry(
        rawEntry([
          clue('Large red dog runs quickly through green fields.'),
          clue('Large red dog runs slowly through green fields.'),
        ])
      )
    ).toThrow('not diverse');
    expect(
      cluesAreDiverse(
        clue('large red dog runs quickly'),
        clue('ocean currents shift slowly')
      )
    ).toBe(true);
  });

  it('returns null for missing, malformed, or invalid entries', () => {
    expect(parseCorpusEntry(undefined)).toBeNull();
    expect(parseCorpusEntry('{')).toBeNull();
    expect(parseCorpusEntry('null')).toBeNull();
    expect(parseCorpusEntry(JSON.stringify(rawEntry([])))).toBeNull();
    expect(parseCorpusEntry(JSON.stringify(rawEntry()))?.answer).toBe('CAT');
  });
});
