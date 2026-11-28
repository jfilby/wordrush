import { describe, expect, it } from 'vitest';
import { parseDailyGame } from '../../../shared/dailyGame';
import { DIFFICULTIES } from '../../../shared/difficulty';
import { loadSeedCorpus, seedCorpusMetadata } from '../corpus/store';
import type { CrosswordCorpus } from '../corpus/types';
import { generateGame } from './proceduralGame';

const bundledCorpus = (): CrosswordCorpus => {
  const source = loadSeedCorpus();
  const entries = new Map(source.map((entry) => [entry.answer, entry]));
  const byLength = new Map<number, string[]>();
  for (const entry of source) {
    const answers = byLength.get(entry.answer.length) ?? [];
    answers.push(entry.answer);
    byLength.set(entry.answer.length, answers);
  }
  return { version: seedCorpusMetadata().version, entries, byLength };
};

describe('procedural generation with the bundled corpus', () => {
  it('generates all 12 variants in a four-day horizon', () => {
    const corpus = bundledCorpus();
    for (const date of [
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
    ]) {
      for (const difficulty of DIFFICULTIES) {
        const seed = `${date}:${difficulty}:v1`;
        const game = generateGame(date, seed, corpus);
        expect(game.difficulty).toBe(difficulty);
        expect(parseDailyGame(JSON.stringify(game))).not.toBeNull();
      }
    }
  }, 30_000);

  it.each(DIFFICULTIES)(
    'generates a publishable %s game',
    (difficulty) => {
      const corpus = bundledCorpus();
      const seed = `2026-11-28:${difficulty}:v1`;
      const game = generateGame('2026-11-28', seed, corpus);
      expect(game.difficulty).toBe(difficulty);
      expect(parseDailyGame(JSON.stringify(game))).not.toBeNull();
      expect(generateGame('2026-11-28', seed, corpus)).toEqual(game);
    },
    30_000
  );
});
