import { describe, expect, it, vi } from 'vitest';
import {
  CORPUS_ANSWERS_KEY,
  CORPUS_LOCK_KEY,
  CORPUS_SEED_BATCH_SIZE,
  CORPUS_VERSION_KEY,
  corpusChecksum,
  loadCorpusManifest,
  loadCrosswordCorpus,
  prepareCorpusEntries,
  seedCorpusBatch,
  upsertCorpusEntries,
} from './store';
import type { CrosswordEntry } from './types';
import { createMemoryRedis, type MemoryRedis } from './memoryRedis';

const NOW = Date.UTC(2026, 0, 1);
let nextVersion = 100;

const entry = (
  answer: string,
  category: string = 'places',
  text: string = 'A simple test clue.'
): CrosswordEntry => ({
  answer,
  familiarity: 4,
  frequency: 4.5,
  clues: [
    { text, difficulty: 2, category },
    { text: 'Another test clue.', difficulty: 3, category },
  ],
});

const testAnswer = (index: number): string => {
  let value = index + 1;
  let suffix = '';
  while (value > 0) {
    value -= 1;
    suffix = String.fromCharCode(65 + (value % 26)) + suffix;
    value = Math.floor(value / 26);
  }
  return `WORD${suffix}`;
};

const seed = async (
  store: MemoryRedis,
  values: readonly unknown[],
  version: number = (nextVersion += 1)
) => {
  const entries = prepareCorpusEntries(values);
  const checksum = corpusChecksum(entries);
  let cursor = 0;
  let result = await seedCorpusBatch({
    store,
    entries,
    cursor,
    version,
    checksum,
    now: NOW,
  });
  while (!result.done) {
    cursor = result.nextCursor;
    result = await seedCorpusBatch({
      store,
      entries,
      cursor,
      version,
      checksum,
      now: NOW,
    });
  }
  expect(result.done).toBe(true);
  return { entries, checksum, version };
};

const members = async (store: MemoryRedis, key: string): Promise<string[]> =>
  (await store.zRange(key, 0, -1, { by: 'rank' })).map((row) => row.member);

describe('corpus seeding', () => {
  it('seeds in batches and blocks loading until ready', async () => {
    const store = createMemoryRedis(NOW);
    const entries = Array.from({ length: 501 }, (_, index) =>
      entry(testAnswer(index))
    );
    const version = (nextVersion += 1);
    const checksum = corpusChecksum(entries);
    const options = { store, entries, version, checksum, now: NOW };

    const first = await seedCorpusBatch({ ...options, cursor: 0 });
    expect(first).toEqual({
      nextCursor: CORPUS_SEED_BATCH_SIZE,
      done: false,
      changed: CORPUS_SEED_BATCH_SIZE,
    });
    expect((await loadCorpusManifest(store))?.status).toBe('seeding');
    await expect(loadCrosswordCorpus(store, NOW)).rejects.toThrow('not seeded');
    expect(await store.get(CORPUS_LOCK_KEY)).toBeUndefined();

    const last = await seedCorpusBatch({
      ...options,
      cursor: first.nextCursor,
    });
    expect(last).toEqual({ nextCursor: 501, done: true, changed: 1 });
    expect(await store.zCard(CORPUS_ANSWERS_KEY)).toBe(501);

    const manifest = await loadCorpusManifest(store);
    const entryWrites = store.writtenKeys.filter((key) =>
      key.startsWith('corpus:entry:')
    );
    await expect(seedCorpusBatch({ ...options, cursor: 0 })).resolves.toEqual({
      nextCursor: 501,
      done: true,
      changed: 0,
    });
    expect(
      store.writtenKeys.filter((key) => key.startsWith('corpus:entry:'))
    ).toEqual(entryWrites);
    expect(await loadCorpusManifest(store)).toEqual(manifest);
    expect(await store.get(CORPUS_LOCK_KEY)).toBeUndefined();
  });

  it('only overwrites entries whose canonical data changed', async () => {
    const store = createMemoryRedis(NOW);
    const cat = entry('CAT', 'animals');
    await seed(store, [cat, entry('DOG', 'animals')]);
    const dog = entry('DOG', 'animals', 'A loyal domesticated pet.');
    const fox = entry('FOX', 'animals');
    const writeStart = store.writtenKeys.length;
    const version = (nextVersion += 1);
    const checksum = corpusChecksum(prepareCorpusEntries([cat, dog, fox]));

    const result = await seedCorpusBatch({
      store,
      entries: prepareCorpusEntries([cat, dog, fox]),
      cursor: 0,
      version,
      checksum,
      now: NOW,
    });

    expect(result.changed).toBe(2);
    expect(
      store.writtenKeys
        .slice(writeStart)
        .filter((key) => key.startsWith('corpus:entry:'))
    ).toEqual(['corpus:entry:DOG', 'corpus:entry:FOX']);
    expect(await store.get('corpus:entry:CAT')).toBe(JSON.stringify(cat));
    expect(await members(store, CORPUS_ANSWERS_KEY)).toEqual([
      'CAT',
      'DOG',
      'FOX',
    ]);
  });

  it('removes stale answers in bounded batches when replacing a seed', async () => {
    const store = createMemoryRedis(NOW);
    const oldEntries = Array.from({ length: 501 }, (_, index) =>
      entry(testAnswer(index))
    );
    const oldVersion = (nextVersion += 1);
    await seed(store, oldEntries, oldVersion);

    const fresh = prepareCorpusEntries([entry('CAT')]);
    const version = oldVersion + 1;
    const checksum = corpusChecksum(fresh);
    const first = await seedCorpusBatch({
      store,
      entries: fresh,
      cursor: 0,
      version,
      checksum,
      now: NOW,
    });
    expect(first).toEqual({ nextCursor: 1, done: false, changed: 1 });

    const last = await seedCorpusBatch({
      store,
      entries: fresh,
      cursor: first.nextCursor,
      version,
      checksum,
      now: NOW,
    });
    expect(last).toEqual({ nextCursor: 1, done: true, changed: 0 });
    expect(await store.zCard(CORPUS_ANSWERS_KEY)).toBe(1);
    expect(await members(store, CORPUS_ANSWERS_KEY)).toEqual(['CAT']);
    expect(await store.get('corpus:entry:CAT')).toBe(JSON.stringify(fresh[0]));
    expect(await store.get('corpus:entry:WORDA')).toBeUndefined();
    expect(await members(store, 'corpus:length:4')).toEqual([]);
    expect(await loadCorpusManifest(store)).toMatchObject({
      status: 'ready',
      version,
      count: 1,
    });
    const loaded = await loadCrosswordCorpus(store, NOW);
    expect([...loaded.entries.keys()]).toEqual(['CAT']);
  });

  it('cleans legacy entries that predate familiarity metadata', async () => {
    const store = createMemoryRedis(NOW);
    await store.set(
      'corpus:entry:OLDDOG',
      JSON.stringify({
        answer: 'OLDDOG',
        clues: [{ text: 'An old clue.', difficulty: 2, category: 'animals' }],
      })
    );
    await store.set(
      'corpus:entry:CAT',
      JSON.stringify({
        answer: 'CAT',
        clues: [{ text: 'A legacy clue.', difficulty: 2, category: 'animals' }],
      })
    );
    await store.zAdd(CORPUS_ANSWERS_KEY, { member: 'OLDDOG', score: 0 });
    await store.zAdd(CORPUS_ANSWERS_KEY, { member: 'CAT', score: 0 });
    await store.zAdd('corpus:length:6', { member: 'OLDDOG', score: 0 });
    await store.zAdd('corpus:length:3', { member: 'CAT', score: 0 });
    await store.zAdd('corpus:category:animals', { member: 'OLDDOG', score: 0 });
    await store.zAdd('corpus:category:animals', { member: 'CAT', score: 0 });
    await store.set(
      CORPUS_VERSION_KEY,
      JSON.stringify({
        status: 'ready',
        version: 1,
        count: 2,
        checksum: 'legacy',
        seededAt: NOW,
      })
    );

    const fresh = prepareCorpusEntries([entry('CAT')]);
    const result = await seedCorpusBatch({
      store,
      entries: fresh,
      cursor: 0,
      version: 2,
      checksum: corpusChecksum(fresh),
      now: NOW,
    });

    expect(result.done).toBe(true);
    expect(await store.get('corpus:entry:OLDDOG')).toBeUndefined();
    expect(await members(store, 'corpus:length:6')).toEqual([]);
    expect(await members(store, 'corpus:category:animals')).toEqual([]);
    expect(await members(store, CORPUS_ANSWERS_KEY)).toEqual(['CAT']);
  });

  it('allows a rolled-back seed to supersede a stuck newer seed', async () => {
    const store = createMemoryRedis(NOW);
    const entries = prepareCorpusEntries([entry('CAT'), entry('DOG')]);
    const stuck = (nextVersion += 2);
    await store.set(
      CORPUS_VERSION_KEY,
      JSON.stringify({
        status: 'seeding',
        version: stuck,
        count: 501,
        checksum: 'f'.repeat(64),
        seededAt: null,
      })
    );
    const version = stuck - 1;

    const result = await seedCorpusBatch({
      store,
      entries,
      cursor: 0,
      version,
      checksum: corpusChecksum(entries),
      now: NOW,
    });

    expect(result.done).toBe(true);
    expect(await loadCorpusManifest(store)).toMatchObject({
      status: 'ready',
      version,
    });
  });

  it('allows a newer seed to supersede an interrupted old seed', async () => {    const store = createMemoryRedis(NOW);
    const entries = Array.from({ length: 501 }, (_, index) =>
      entry(testAnswer(index))
    );
    const oldVersion = (nextVersion += 1);
    await seedCorpusBatch({
      store,
      entries,
      cursor: 0,
      version: oldVersion,
      checksum: corpusChecksum(entries),
      now: NOW,
    });
    const updated = [...entries];
    updated[0] = entry('WORD0', 'places', 'Updated association.');
    const version = (nextVersion += 1);
    const result = await seedCorpusBatch({
      store,
      entries: updated,
      cursor: 0,
      version,
      checksum: corpusChecksum(updated),
      now: NOW,
    });
    expect(result.changed).toBe(1);
    expect(await loadCorpusManifest(store)).toMatchObject({
      status: 'seeding',
      version,
    });
  });

  it('allows only one concurrent lock acquisition', async () => {
    const store = createMemoryRedis(NOW);
    const entries = prepareCorpusEntries([entry('CAT'), entry('DOG')]);
    const options = {
      store,
      entries,
      cursor: 0,
      version: (nextVersion += 1),
      checksum: corpusChecksum(entries),
      now: NOW,
    };

    const results = await Promise.allSettled([
      seedCorpusBatch(options),
      seedCorpusBatch(options),
    ]);

    expect(
      results.filter((result) => result.status === 'fulfilled')
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected')
    ).toHaveLength(1);
    expect(await store.zCard(CORPUS_ANSWERS_KEY)).toBe(2);
    expect(await store.get(CORPUS_LOCK_KEY)).toBeUndefined();
  });

  it('does not partially publish a WATCH-conflicted batch', async () => {
    const store = createMemoryRedis(NOW);
    const entries = prepareCorpusEntries([entry('ALPHA'), entry('BETA')]);
    let conflicted = false;
    store.onBeforeExec = async (watched) => {
      if (!conflicted && watched.includes('corpus:entry:ALPHA')) {
        conflicted = true;
        await store.set('corpus:entry:ALPHA', 'external-write');
      }
    };

    await expect(
      seedCorpusBatch({
        store,
        entries,
        cursor: 0,
        version: (nextVersion += 1),
        checksum: corpusChecksum(entries),
        now: NOW,
      })
    ).rejects.toThrow('Corpus write conflicted');

    expect(await store.get('corpus:entry:ALPHA')).toBe('external-write');
    expect(await store.get('corpus:entry:BETA')).toBeUndefined();
    expect(await store.zCard(CORPUS_ANSWERS_KEY)).toBe(0);
    expect(await store.zCard('corpus:length:5')).toBe(0);
    expect(await store.zCard('corpus:category:places')).toBe(0);
    expect((await loadCorpusManifest(store))?.status).toBe('seeding');
    expect(await store.get(CORPUS_LOCK_KEY)).toBeUndefined();
  });
});

describe('corpus updates and indexes', () => {
  it('rejects duplicate normalized answers and sorts entries', () => {
    expect(() =>
      prepareCorpusEntries([
        { ...entry('CAT'), answer: ' cat ' },
        { ...entry('CAT'), answer: 'C-A-T' },
      ])
    ).toThrow('Duplicate corpus answer: CAT');
    expect(
      prepareCorpusEntries([entry('DOG'), entry('CAT')]).map(
        (value) => value.answer
      )
    ).toEqual(['CAT', 'DOG']);
  });

  it('maintains all indexes across updates', async () => {
    const store = createMemoryRedis(NOW);
    const initial = await seed(store, [
      entry('CAT', 'animals'),
      entry('DOG', 'animals'),
    ]);

    await expect(
      upsertCorpusEntries({
        store,
        entries: [entry('DOG', 'motion')],
        version: initial.version,
      })
    ).rejects.toThrow('advance the version');
    await expect(
      upsertCorpusEntries({
        store,
        entries: [entry('DOG', 'motion')],
        version: initial.version - 1,
      })
    ).rejects.toThrow('advance the version');

    await expect(
      upsertCorpusEntries({
        store,
        entries: [entry('DOG', 'motion')],
        version: initial.version + 1,
        now: NOW,
      })
    ).resolves.toEqual({ changed: 1, added: 0 });
    expect(await members(store, CORPUS_ANSWERS_KEY)).toEqual(['CAT', 'DOG']);
    expect(await members(store, 'corpus:length:3')).toEqual(['CAT', 'DOG']);
    expect(await members(store, 'corpus:category:animals')).toEqual(['CAT']);
    expect(await members(store, 'corpus:category:motion')).toEqual(['DOG']);

    await expect(
      upsertCorpusEntries({
        store,
        entries: [entry('ELEPHANT', 'animals')],
        version: initial.version + 2,
        now: NOW,
      })
    ).resolves.toEqual({ changed: 1, added: 1 });
    expect(await members(store, CORPUS_ANSWERS_KEY)).toEqual([
      'CAT',
      'DOG',
      'ELEPHANT',
    ]);
    expect(await members(store, 'corpus:length:8')).toEqual(['ELEPHANT']);
    expect(await members(store, 'corpus:category:animals')).toEqual([
      'CAT',
      'ELEPHANT',
    ]);
    expect(await loadCorpusManifest(store)).toMatchObject({
      status: 'ready',
      version: initial.version + 2,
      count: 3,
      checksum: null,
    });
  });

  it.each(['seed', 'update'])(
    'retains category membership for other entries changed by batched %s',
    async (mode) => {
      const store = createMemoryRedis(NOW);
      const initial = await seed(store, [
        entry('CAT', 'animals'),
        entry('DOG', 'animals'),
      ]);
      const entries = [
        entry('CAT', 'animals', 'A small domesticated feline.'),
        entry('DOG', 'motion'),
      ];

      if (mode === 'seed') {
        await seed(store, entries, initial.version + 1);
      } else {
        await upsertCorpusEntries({
          store,
          entries,
          version: initial.version + 1,
          now: NOW,
        });
      }

      expect(await members(store, 'corpus:category:animals')).toEqual(['CAT']);
      expect(await members(store, 'corpus:category:motion')).toEqual(['DOG']);
    }
  );
});

describe('corpus loading', () => {
  it('loads snapshots through the length indexes', async () => {
    const store = createMemoryRedis(NOW);
    const initial = await seed(store, [
      entry('ELEPHANT'),
      entry('DOG'),
      entry('WORD'),
      entry('CAT'),
    ]);
    const ranges = vi.spyOn(store, 'zRange');
    const reads = vi.spyOn(store, 'mGet');

    const corpus = await loadCrosswordCorpus(store, NOW);

    expect(corpus.version).toBe(initial.version);
    expect([...corpus.entries.keys()]).toEqual([
      'CAT',
      'DOG',
      'WORD',
      'ELEPHANT',
    ]);
    expect([...corpus.byLength]).toEqual([
      [3, ['CAT', 'DOG']],
      [4, ['WORD']],
      [8, ['ELEPHANT']],
    ]);
    expect(ranges.mock.calls.map(([key]) => key)).toEqual(
      Array.from({ length: 10 }, (_, index) => `corpus:length:${index + 3}`)
    );
    expect(reads.mock.calls.flatMap(([keys]) => keys)).toEqual([
      'corpus:entry:CAT',
      'corpus:entry:DOG',
      'corpus:entry:WORD',
      'corpus:entry:ELEPHANT',
    ]);
  });

  it.each(['missing', 'corrupt', 'wrong-answer', 'count'])(
    'rejects a corpus with a %s entry or index',
    async (problem) => {
      const store = createMemoryRedis(NOW);
      await seed(store, [entry('CAT'), entry('DOG')]);
      if (problem === 'missing') await store.del('corpus:entry:CAT');
      if (problem === 'corrupt') {
        await store.set('corpus:entry:CAT', '{');
      }
      if (problem === 'wrong-answer') {
        await store.set('corpus:entry:CAT', JSON.stringify(entry('DOG')));
      }
      if (problem === 'count') {
        await store.zAdd(CORPUS_ANSWERS_KEY, { member: 'GHOST', score: 0 });
      }

      await expect(loadCrosswordCorpus(store, NOW)).rejects.toThrow();
    }
  );

  it('rejects loading before a manifest exists', async () => {
    await expect(
      loadCrosswordCorpus(createMemoryRedis(NOW), NOW)
    ).rejects.toThrow('not seeded');
  });
});
