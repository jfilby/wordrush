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
    expect(clues.length).toBeGreaterThan(entries.length);
    expect(entries.some((entry) => entry.clues.length > 1)).toBe(true);
    expect(
      clues.every(
        (value) =>
          Number.isInteger(value.difficulty) &&
          value.difficulty >= 1 &&
          value.difficulty <= 5 &&
          value.category !== '' &&
          normalizeCategory(value.category) === value.category
      )
    ).toBe(true);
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
});
