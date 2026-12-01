import { describe, expect, it, vi } from 'vitest';
import seedData from './seed.json';
import { createMemoryRedis } from './memoryRedis';
import {
  CORPUS_VERSION_KEY,
  corpusChecksum,
  loadSeedCorpus,
  prepareCorpusEntries,
  seedCorpusMetadata,
} from './store';
import { answerFitsDifficulty, clueFitsDifficulty } from './scoring';
import { normalizeAnswer, normalizeCategory } from './validation';
import { queueCorpusSeed, type ScheduleCorpusJob } from './scheduling';

const NOW = Date.UTC(2026, 0, 1);

describe('bundled corpus seed', () => {
  it('contains a large, valid, multi-clue corpus', () => {
    const entries = loadSeedCorpus();
    const answers = entries.map((entry) => normalizeAnswer(entry.answer));
    const clues = entries.flatMap((entry) => entry.clues);

    expect(entries.length).toBeGreaterThanOrEqual(10_000);
    expect(new Set(answers).size).toBe(answers.length);
    expect(answers).toEqual(entries.map((entry) => entry.answer));
    expect(clues.length).toBeGreaterThan(entries.length * 2);
    expect(
      entries.every(
        (entry) =>
          Number.isInteger(entry.familiarity) &&
          entry.familiarity >= 1 &&
          entry.familiarity <= 5 &&
          Number.isFinite(entry.frequency) &&
          entry.frequency >= 0 &&
          entry.frequency <= 8 &&
          entry.clues.length >= 2 &&
          entry.clues.length <= 5
      )
    ).toBe(true);
    expect(
      clues.every(
        (value) =>
          Number.isInteger(value.difficulty) &&
          value.difficulty >= 1 &&
          value.difficulty <= 5 &&
          value.category !== '' &&
          normalizeCategory(value.category) === value.category &&
          /^[A-Z"_']/.test(value.text) &&
          /[.!?]["']?$/.test(value.text)
      )
    ).toBe(true);
  });

  it('meets the cumulative accessible tier targets', () => {
    const entries = loadSeedCorpus();
    const playable = (difficulty: 'easy' | 'medium' | 'hard') =>
      entries.filter(
        (entry) =>
          answerFitsDifficulty(entry, difficulty) &&
          entry.clues.some((clue) => clueFitsDifficulty(clue, difficulty))
      ).length;

    expect(
      entries.filter((entry) => answerFitsDifficulty(entry, 'easy')).length
    ).toBeGreaterThanOrEqual(2_000);
    expect(
      entries.filter((entry) => answerFitsDifficulty(entry, 'medium')).length
    ).toBeGreaterThanOrEqual(5_000);
    expect(
      entries.filter((entry) => answerFitsDifficulty(entry, 'hard')).length
    ).toBeGreaterThanOrEqual(10_000);
    expect(playable('easy')).toBeGreaterThanOrEqual(1_500);
    expect(playable('medium')).toBeGreaterThanOrEqual(4_000);
    expect(playable('hard')).toBeGreaterThanOrEqual(2_000);
  });

  it('produces deterministic metadata and checksums', () => {
    const entries = loadSeedCorpus();
    const metadata = seedCorpusMetadata();

    expect(metadata).toEqual(seedCorpusMetadata());
    expect(metadata.version).toBe(seedData.version);
    expect(metadata.count).toBe(entries.length);
    expect(metadata.checksum).toBe(corpusChecksum(entries));
    expect(metadata.checksum).toBe(
      corpusChecksum(prepareCorpusEntries(seedData.entries))
    );
    expect(metadata.checksum).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('corpus seed scheduling', () => {
  it('queues the first batch with stable metadata', async () => {
    const store = createMemoryRedis(NOW);
    const schedule = vi.fn<ScheduleCorpusJob>(async () => 'job-1');
    const now = new Date(NOW);

    await expect(
      queueCorpusSeed({ store, schedule, now, maintain: false })
    ).resolves.toBe(true);
    expect(schedule).toHaveBeenCalledOnce();
    expect(schedule.mock.calls[0]?.[0]).toEqual({
      name: 'corpus-seed',
      data: {
        cursor: 0,
        ...seedCorpusMetadata(),
        maintain: false,
      },
      runAt: new Date(NOW + 1000),
    });
  });

  it('does not queue an already-ready matching corpus', async () => {
    const store = createMemoryRedis(NOW);
    const schedule = vi.fn<ScheduleCorpusJob>(async () => 'job-2');
    await store.set(
      CORPUS_VERSION_KEY,
      JSON.stringify({
        ...seedCorpusMetadata(),
        status: 'ready',
        seededAt: NOW,
      })
    );

    await expect(queueCorpusSeed({ store, schedule })).resolves.toBe(false);
    expect(schedule).not.toHaveBeenCalled();
  });

  it('does not queue changed content without a version bump', async () => {
    const store = createMemoryRedis(NOW);
    const schedule = vi.fn<ScheduleCorpusJob>(async () => 'job-3');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await store.set(
      CORPUS_VERSION_KEY,
      JSON.stringify({
        ...seedCorpusMetadata(),
        status: 'ready',
        checksum: 'f'.repeat(64),
        seededAt: NOW,
      })
    );

    await expect(queueCorpusSeed({ store, schedule })).resolves.toBe(false);
    expect(schedule).not.toHaveBeenCalled();
  });

  it('queues a rollback while a newer seed is stuck', async () => {
    const store = createMemoryRedis(NOW);
    const schedule = vi.fn<ScheduleCorpusJob>(async () => 'job-4');
    const metadata = seedCorpusMetadata();
    await store.set(
      CORPUS_VERSION_KEY,
      JSON.stringify({
        ...metadata,
        status: 'seeding',
        version: metadata.version + 1,
        seededAt: null,
      })
    );

    await expect(
      queueCorpusSeed({ store, schedule, now: new Date(NOW) })
    ).resolves.toBe(true);
    expect(schedule).toHaveBeenCalledOnce();
  });
});
