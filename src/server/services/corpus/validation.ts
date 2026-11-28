import { isRecord } from '../../../shared/dailyGame';
import type { CorpusClue, CrosswordEntry } from './types';

export const normalizeAnswer = (value: string): string =>
  value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');

export const normalizeCategory = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const clueTokens = (text: string): Set<string> => {
  const stop = new Set([
    'a',
    'an',
    'and',
    'are',
    'as',
    'at',
    'be',
    'by',
    'for',
    'from',
    'in',
    'is',
    'it',
    'of',
    'on',
    'or',
    'that',
    'the',
    'to',
    'with',
  ]);
  return new Set(
    text
      .toLowerCase()
      .match(/[a-z]+/g)
      ?.filter((word) => !stop.has(word)) ?? []
  );
};

export const cluesAreDiverse = (a: CorpusClue, b: CorpusClue): boolean => {
  const left = clueTokens(a.text);
  const right = clueTokens(b.text);
  const union = new Set([...left, ...right]);
  if (union.size === 0) return false;
  const overlap = [...left].filter((word) => right.has(word)).length;
  return overlap / union.size < 0.65;
};

const dictionaryArtifact =
  /[;<>[\]{}]|\b(?:etc\.?|i\.e\.?|e\.g\.?|cf\.?|viz\.?)\b/i;

const hasControlCharacter = (text: string): boolean =>
  [...text].some((character) => {
    const code = character.charCodeAt(0);
    return code < 0x20 || code === 0x7f;
  });

const leaksAnswer = (answer: string, text: string): boolean => {
  const lower = text.toLowerCase();
  if (answer.length >= 4) return lower.includes(answer.toLowerCase());
  return new RegExp(`\\b${answer.toLowerCase()}\\b`, 'i').test(lower);
};

const readClue = (value: unknown): CorpusClue => {
  if (!isRecord(value)) throw new Error('Corpus clue must be an object');
  if (
    typeof value.text !== 'string' ||
    typeof value.difficulty !== 'number' ||
    !Number.isInteger(value.difficulty) ||
    value.difficulty < 1 ||
    value.difficulty > 5 ||
    typeof value.category !== 'string'
  ) {
    throw new Error('Corpus clue has invalid text, difficulty, or category');
  }
  const text = value.text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/_{3,}/g, '_____');
  if (
    text.length < 8 ||
    text.length > 140 ||
    hasControlCharacter(text) ||
    dictionaryArtifact.test(text) ||
    (text.match(/_____/g)?.length ?? 0) > 1 ||
    !/[.!?]["']?$/.test(text) ||
    !/^[A-Z"_']/.test(text)
  ) {
    throw new Error('Corpus clue has invalid player-facing text');
  }
  const category = normalizeCategory(value.category);
  if (category === '' || category.length > 40) {
    throw new Error('Corpus clue has an invalid category');
  }
  return { text, difficulty: value.difficulty, category };
};

/** Validates and normalizes one entry without mutating the caller's data. */
export const validateCorpusEntry = (value: unknown): CrosswordEntry => {
  if (!isRecord(value) || typeof value.answer !== 'string') {
    throw new Error('Corpus entry must have an answer');
  }
  const answer = normalizeAnswer(value.answer);
  if (!/^[A-Z]{3,12}$/.test(answer)) {
    throw new Error('Corpus answers must contain 3-12 alphabetic characters');
  }
  if (
    typeof value.familiarity !== 'number' ||
    !Number.isInteger(value.familiarity) ||
    value.familiarity < 1 ||
    value.familiarity > 5 ||
    typeof value.frequency !== 'number' ||
    !Number.isFinite(value.frequency) ||
    value.frequency < 0 ||
    value.frequency > 8
  ) {
    throw new Error('Corpus entry has invalid familiarity or frequency');
  }
  if (!Array.isArray(value.clues) || value.clues.length < 2) {
    throw new Error('Corpus entry must have at least two clues');
  }
  if (value.clues.length > 5) {
    throw new Error('Corpus entry has too many clues');
  }
  const clues = value.clues.map(readClue);
  for (const clue of clues) {
    if (leaksAnswer(answer, clue.text)) {
      throw new Error(`Corpus clue reveals its answer: ${answer}`);
    }
  }
  for (let index = 0; index < clues.length; index += 1) {
    const clue = clues[index];
    if (!clue) continue;
    for (const other of clues.slice(index + 1)) {
      if (
        clue.text.toLowerCase() === other.text.toLowerCase() ||
        !cluesAreDiverse(clue, other)
      ) {
        throw new Error(`Corpus clues for ${answer} are not diverse`);
      }
    }
  }
  return {
    answer,
    familiarity: value.familiarity,
    frequency: value.frequency,
    clues,
  };
};

export const parseCorpusEntry = (
  raw: string | undefined
): CrosswordEntry | null => {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return validateCorpusEntry(value);
  } catch {
    return null;
  }
};
