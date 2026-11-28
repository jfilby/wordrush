import { createHash, randomUUID } from 'node:crypto';
import type { RedisClient, TxClientLike } from '@devvit/web/server';
import { isRecord } from '../../../shared/dailyGame';
import seedData from './seed.json';
import type { CrosswordCorpus, CrosswordEntry } from './types';
import {
  normalizeCategory,
  parseCorpusEntry,
  validateCorpusEntry,
} from './validation';

export const CORPUS_VERSION_KEY = 'corpus:version';
export const CORPUS_ANSWERS_KEY = 'corpus:answers';
export const CORPUS_LOCK_KEY = 'corpus:lock';
export const CORPUS_SEED_BATCH_SIZE = 500;
const CORPUS_LOCK_SECONDS = 600;
const CACHE_MS = 300_000;

export type CorpusRedis = Pick<
  RedisClient,
  | 'get'
  | 'set'
  | 'del'
  | 'mGet'
  | 'mSet'
  | 'watch'
  | 'zAdd'
  | 'zRem'
  | 'zRange'
  | 'zCard'
>;

export type CorpusManifest = {
  status: 'seeding' | 'ready';
  version: number;
  count: number;
  checksum: string | null;
  seededAt: number | null;
};

const entryKey = (answer: string): string => `corpus:entry:${answer}`;
const lengthKey = (length: number): string => `corpus:length:${length}`;
const categoryKey = (category: string): string => `corpus:category:${category}`;

const unique = (keys: string[]): string[] => [...new Set(keys)];

const parseManifest = (raw: string | undefined): CorpusManifest | null => {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    if (
      (value.status !== 'seeding' && value.status !== 'ready') ||
      typeof value.version !== 'number' ||
      !Number.isInteger(value.version) ||
      value.version < 1 ||
      typeof value.count !== 'number' ||
      !Number.isInteger(value.count) ||
      value.count < 0 ||
      (value.checksum !== null && typeof value.checksum !== 'string') ||
      (value.seededAt !== null && typeof value.seededAt !== 'number')
    ) {
      return null;
    }
    return {
      status: value.status,
      version: value.version,
      count: value.count,
      checksum: value.checksum,
      seededAt: value.seededAt,
    };
  } catch {
    return null;
  }
};

export const loadCorpusManifest = async (
  store: CorpusRedis
): Promise<CorpusManifest | null> =>
  parseManifest(await store.get(CORPUS_VERSION_KEY));

export const corpusChecksum = (entries: readonly CrosswordEntry[]): string =>
  createHash('sha256').update(JSON.stringify(entries)).digest('hex');

export const prepareCorpusEntries = (
  values: readonly unknown[]
): CrosswordEntry[] => {
  const byAnswer = new Map<string, CrosswordEntry>();
  for (const value of values) {
    const entry = validateCorpusEntry(value);
    if (byAnswer.has(entry.answer)) {
      throw new Error(`Duplicate corpus answer: ${entry.answer}`);
    }
    byAnswer.set(entry.answer, entry);
  }
  return [...byAnswer.values()].sort((a, b) =>
    a.answer < b.answer ? -1 : a.answer > b.answer ? 1 : 0
  );
};

let preparedSeed: CrosswordEntry[] | undefined;

export const loadSeedCorpus = (): CrosswordEntry[] => {
  preparedSeed ??= prepareCorpusEntries(seedData.entries);
  return preparedSeed;
};

export const seedCorpusMetadata = () => ({
  version: seedData.version,
  checksum: corpusChecksum(loadSeedCorpus()),
  count: loadSeedCorpus().length,
});

const watchOwnedLock = async (
  store: CorpusRedis,
  token: string
): Promise<TxClientLike | null> => {
  const tx = await store.watch(CORPUS_LOCK_KEY);
  if ((await store.get(CORPUS_LOCK_KEY)) === token) return tx;
  await tx.unwatch();
  return null;
};

const releaseCorpusLock = async (
  store: CorpusRedis,
  token: string
): Promise<void> => {
  const tx = await watchOwnedLock(store, token);
  if (tx === null) return;
  await tx.multi();
  await tx.del(CORPUS_LOCK_KEY);
  await tx.exec();
};

const acquireCorpusLock = async (
  store: CorpusRedis,
  now: number
): Promise<string | null> => {
  const token = randomUUID();
  const result = await store.set(CORPUS_LOCK_KEY, token, {
    nx: true,
    expiration: new Date(now + CORPUS_LOCK_SECONDS * 1000),
  });
  return result === 'OK' ? token : null;
};

const beginSeed = async (
  store: CorpusRedis,
  manifest: CorpusManifest
): Promise<void> => {
  const current = await loadCorpusManifest(store);
  if (
    current?.status === 'ready' &&
    current.version === manifest.version &&
    current.checksum === manifest.checksum
  ) {
    return;
  }
  if (current?.status === 'ready' && current.version >= manifest.version) {
    throw new Error('A new corpus seed must advance the version');
  }
  if (
    current?.status === 'seeding' &&
    current.version >= manifest.version &&
    (current.version !== manifest.version ||
      current.checksum !== manifest.checksum)
  ) {
    throw new Error('A different corpus seed is already in progress');
  }
  const seeding: CorpusManifest = {
    ...manifest,
    status: 'seeding',
    seededAt: null,
  };
  const tx = await store.watch(CORPUS_VERSION_KEY);
  await tx.multi();
  await tx.set(CORPUS_VERSION_KEY, JSON.stringify(seeding));
  if ((await tx.exec()) === null)
    throw new Error('Corpus seed start conflicted');
};

const categoriesOf = (entry: CrosswordEntry): Set<string> =>
  new Set(entry.clues.map((clue) => clue.category));

const legacyCategories = (raw: string | null): string[] => {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || !Array.isArray(value.clues)) return [];
    const categories = value.clues.flatMap((clue) => {
      if (!isRecord(clue) || typeof clue.category !== 'string') return [];
      const category = normalizeCategory(clue.category);
      return category === '' ? [] : [category];
    });
    return [...new Set(categories)];
  } catch {
    return [];
  }
};

const removeStaleEntries = async (
  store: CorpusRedis,
  currentAnswers: ReadonlySet<string>
): Promise<number> => {
  const indexed = await store.zRange(CORPUS_ANSWERS_KEY, 0, -1, { by: 'rank' });
  const stale = indexed
    .map((row) => row.member)
    .filter((answer) => !currentAnswers.has(answer))
    .slice(0, CORPUS_SEED_BATCH_SIZE);
  if (stale.length === 0) return 0;

  const existing = await store.mGet(stale.map(entryKey));
  const lengths = new Map<number, string[]>();
  const categories = new Map<string, string[]>();
  for (let index = 0; index < stale.length; index += 1) {
    const answer = stale[index];
    if (answer === undefined) continue;
    const lengthEntries = lengths.get(answer.length) ?? [];
    lengthEntries.push(answer);
    lengths.set(answer.length, lengthEntries);
    for (const category of legacyCategories(existing[index] ?? null)) {
      const categoryEntries = categories.get(category) ?? [];
      categoryEntries.push(answer);
      categories.set(category, categoryEntries);
    }
  }

  const keys = unique([
    CORPUS_ANSWERS_KEY,
    ...stale.map(entryKey),
    ...[...lengths.keys()].map(lengthKey),
    ...[...categories.keys()].map(categoryKey),
  ]);
  const tx = await store.watch(...keys);
  await tx.multi();
  await tx.del(...stale.map(entryKey));
  await tx.zRem(CORPUS_ANSWERS_KEY, stale);
  for (const [length, answers] of lengths) {
    await tx.zRem(lengthKey(length), answers);
  }
  for (const [category, answers] of categories) {
    await tx.zRem(categoryKey(category), answers);
  }
  if ((await tx.exec()) === null) throw new Error('Corpus cleanup conflicted');

  return (
    indexed.filter((row) => !currentAnswers.has(row.member)).length -
    stale.length
  );
};

type BatchWrite = {
  changes: Record<string, string>;
  added: CrosswordEntry[];
  changedEntries: CrosswordEntry[];
  removedCategories: string[];
  addedCategories: string[];
};

const compareBatch = async (
  store: CorpusRedis,
  entries: readonly CrosswordEntry[]
): Promise<BatchWrite> => {
  const existing = await store.mGet(
    entries.map((entry) => entryKey(entry.answer))
  );
  const changes: Record<string, string> = {};
  const added: CrosswordEntry[] = [];
  const changedEntries: CrosswordEntry[] = [];
  const removed = new Set<string>();
  const included = new Set<string>();
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry) continue;
    const old = parseCorpusEntry(existing[index] ?? undefined);
    const raw = JSON.stringify(entry);
    if (existing[index] === raw) continue;
    changes[entryKey(entry.answer)] = raw;
    changedEntries.push(entry);
    if (old === null) added.push(entry);
    const oldCategories =
      old === null
        ? new Set(legacyCategories(existing[index] ?? null))
        : categoriesOf(old);
    const newCategories = categoriesOf(entry);
    for (const category of oldCategories) {
      if (!newCategories.has(category)) removed.add(category);
    }
    for (const category of newCategories) included.add(category);
  }
  return {
    changes,
    added,
    changedEntries,
    removedCategories: [...removed],
    addedCategories: [...included],
  };
};

const writeBatch = async (
  store: CorpusRedis,
  entries: readonly CrosswordEntry[],
  finalManifest?: CorpusManifest
): Promise<{ changed: number; added: number }> => {
  const batch = await compareBatch(store, entries);
  if (Object.keys(batch.changes).length === 0 && finalManifest === undefined) {
    return { changed: 0, added: 0 };
  }
  const lengths = new Set<number>();
  for (const entry of batch.added) lengths.add(entry.answer.length);
  const keys = [
    CORPUS_VERSION_KEY,
    CORPUS_ANSWERS_KEY,
    ...Object.keys(batch.changes),
    ...batch.removedCategories.map(categoryKey),
    ...batch.addedCategories.map(categoryKey),
    ...[...lengths].map(lengthKey),
  ];
  const tx = await store.watch(...unique(keys));
  await tx.multi();
  if (Object.keys(batch.changes).length > 0) {
    await tx.mSet(batch.changes);
    if (batch.added.length > 0) {
      await tx.zAdd(
        CORPUS_ANSWERS_KEY,
        ...batch.added.map((entry) => ({ member: entry.answer, score: 0 }))
      );
    }
    for (const length of lengths) {
      await tx.zAdd(
        lengthKey(length),
        ...batch.added
          .filter((entry) => entry.answer.length === length)
          .map((entry) => ({ member: entry.answer, score: 0 }))
      );
    }
    for (const category of batch.addedCategories) {
      await tx.zAdd(
        categoryKey(category),
        ...batch.changedEntries
          .filter((entry) => categoriesOf(entry).has(category))
          .map((entry) => ({ member: entry.answer, score: 0 }))
      );
    }
    for (const category of batch.removedCategories) {
      await tx.zRem(
        categoryKey(category),
        batch.changedEntries
          .filter((entry) => !categoriesOf(entry).has(category))
          .map((entry) => entry.answer)
      );
    }
  }
  if (finalManifest !== undefined) {
    await tx.set(CORPUS_VERSION_KEY, JSON.stringify(finalManifest));
  }
  if ((await tx.exec()) === null) throw new Error('Corpus write conflicted');
  return {
    changed: Object.keys(batch.changes).length,
    added: batch.added.length,
  };
};

/** Processes one bounded seed batch; the scheduler daisy-chains the rest. */
export const seedCorpusBatch = async (options: {
  store: CorpusRedis;
  entries: readonly CrosswordEntry[];
  cursor: number;
  version: number;
  checksum: string;
  now?: number;
}): Promise<{ nextCursor: number; done: boolean; changed: number }> => {
  const now = options.now ?? Date.now();
  if (
    options.cursor > options.entries.length ||
    corpusChecksum(options.entries) !== options.checksum
  ) {
    throw new Error('Invalid corpus seed batch');
  }
  const token = await acquireCorpusLock(options.store, now);
  if (token === null) throw new Error('Corpus seeding is already in progress');
  try {
    const manifest = await loadCorpusManifest(options.store);
    if (
      manifest?.status === 'ready' &&
      manifest.version === options.version &&
      manifest.checksum === options.checksum
    ) {
      return { nextCursor: options.entries.length, done: true, changed: 0 };
    }
    if (
      options.cursor > 0 &&
      (manifest === null ||
        manifest.status !== 'seeding' ||
        manifest.version !== options.version ||
        manifest.checksum !== options.checksum)
    ) {
      throw new Error('Corpus seed does not match the active version');
    }
    if (
      options.cursor === 0 &&
      manifest?.status === 'seeding' &&
      manifest.version >= options.version &&
      (manifest.version !== options.version ||
        manifest.checksum !== options.checksum)
    ) {
      throw new Error('A different corpus seed is already in progress');
    }
    if (options.cursor === 0) {
      await beginSeed(options.store, {
        status: 'seeding',
        version: options.version,
        count: options.entries.length,
        checksum: options.checksum,
        seededAt: null,
      });
    }
    const currentAnswers = new Set(
      options.entries.map((entry) => entry.answer)
    );
    const remainingStale = await removeStaleEntries(
      options.store,
      currentAnswers
    );
    const end = Math.min(
      options.entries.length,
      options.cursor + CORPUS_SEED_BATCH_SIZE
    );
    const done = end >= options.entries.length && remainingStale === 0;
    const finalManifest: CorpusManifest | undefined = done
      ? {
          status: 'ready',
          version: options.version,
          count: options.entries.length,
          checksum: options.checksum,
          seededAt: now,
        }
      : undefined;
    const result = await writeBatch(
      options.store,
      options.entries.slice(options.cursor, end),
      finalManifest
    );
    return { nextCursor: end, done, changed: result.changed };
  } finally {
    await releaseCorpusLock(options.store, token);
  }
};

/** Adds or updates entries and explicitly advances the corpus version. */
export const upsertCorpusEntries = async (options: {
  store: CorpusRedis;
  entries: readonly unknown[];
  version: number;
  now?: number;
}): Promise<{ changed: number; added: number }> => {
  const entries = prepareCorpusEntries(options.entries);
  const now = options.now ?? Date.now();
  const token = await acquireCorpusLock(options.store, now);
  if (token === null) throw new Error('Corpus update is already in progress');
  try {
    const current = await loadCorpusManifest(options.store);
    if (current === null || current.status !== 'ready') {
      throw new Error('Seed the corpus before updating entries');
    }
    if (options.version <= current.version) {
      throw new Error('A corpus update must advance the version');
    }
    const writes = await compareBatch(options.store, entries);
    const added = writes.added.length;
    if (added === 0 && Object.keys(writes.changes).length === 0) {
      return { changed: 0, added: 0 };
    }
    const lengthKeys = unique(
      entries.map((entry) => lengthKey(entry.answer.length))
    );
    const categoryKeys = unique(
      [...writes.removedCategories, ...writes.addedCategories].map(categoryKey)
    );
    const tx = await options.store.watch(
      CORPUS_VERSION_KEY,
      CORPUS_ANSWERS_KEY,
      ...Object.keys(writes.changes),
      ...lengthKeys,
      ...categoryKeys
    );
    await tx.multi();
    await tx.mSet(writes.changes);
    if (writes.added.length > 0) {
      await tx.zAdd(
        CORPUS_ANSWERS_KEY,
        ...writes.added.map((entry) => ({ member: entry.answer, score: 0 }))
      );
    }
    for (const entry of writes.added) {
      await tx.zAdd(lengthKey(entry.answer.length), {
        member: entry.answer,
        score: 0,
      });
    }
    for (const category of writes.addedCategories) {
      await tx.zAdd(
        categoryKey(category),
        ...writes.changedEntries
          .filter((entry) => categoriesOf(entry).has(category))
          .map((entry) => ({ member: entry.answer, score: 0 }))
      );
    }
    for (const category of writes.removedCategories) {
      await tx.zRem(
        categoryKey(category),
        writes.changedEntries
          .filter((entry) => !categoriesOf(entry).has(category))
          .map((entry) => entry.answer)
      );
    }
    const manifest: CorpusManifest = {
      status: 'ready',
      version: options.version,
      count: current.count + added,
      checksum: null,
      seededAt: now,
    };
    await tx.set(CORPUS_VERSION_KEY, JSON.stringify(manifest));
    if ((await tx.exec()) === null) throw new Error('Corpus update conflicted');
    return { changed: Object.keys(writes.changes).length, added };
  } finally {
    await releaseCorpusLock(options.store, token);
  }
};

const caches = new WeakMap<
  CorpusRedis,
  Map<string, { expiresAt: number; corpus: CrosswordCorpus }>
>();
let pending:
  | { store: CorpusRedis; key: string; promise: Promise<CrosswordCorpus> }
  | undefined;

const readCorpus = async (
  store: CorpusRedis,
  manifest: CorpusManifest
): Promise<CrosswordCorpus> => {
  const lengths = await Promise.all(
    Array.from({ length: 10 }, (_, index) => {
      const length = index + 3;
      return store.zRange(lengthKey(length), 0, -1, { by: 'rank' });
    })
  );
  const answers = lengths.flatMap((rows) => rows.map((row) => row.member));
  const rawEntries = await Promise.all(
    Array.from({ length: Math.ceil(answers.length / 400) }, (_, index) =>
      store.mGet(answers.slice(index * 400, (index + 1) * 400).map(entryKey))
    )
  );
  const rawValues = rawEntries.flat();
  const entries = new Map<string, CrosswordEntry>();
  const byLength = new Map<number, string[]>();
  for (let index = 0; index < answers.length; index += 1) {
    const answer = answers[index];
    if (!answer) continue;
    if (entries.has(answer))
      throw new Error(`Duplicate corpus index: ${answer}`);
    const entry = parseCorpusEntry(rawValues[index] ?? undefined);
    if (entry === null || entry.answer !== answer) {
      throw new Error(`Corpus entry is missing or invalid: ${answer}`);
    }
    entries.set(answer, entry);
    const list = byLength.get(answer.length) ?? [];
    list.push(answer);
    byLength.set(answer.length, list);
  }
  if ((await store.zCard(CORPUS_ANSWERS_KEY)) !== entries.size) {
    throw new Error('Corpus answer index is inconsistent');
  }
  return { version: manifest.version, entries, byLength };
};

/** Loads a ready corpus snapshot using its length indexes. */
export const loadCrosswordCorpus = async (
  store: CorpusRedis,
  now: number = Date.now()
): Promise<CrosswordCorpus> => {
  const manifest = await loadCorpusManifest(store);
  if (manifest === null || manifest.status !== 'ready') {
    throw new Error('Crossword corpus is not seeded');
  }
  const key = `${manifest.version}:${manifest.checksum ?? 'updated'}`;
  const cache = caches.get(store) ?? new Map();
  caches.set(store, cache);
  const cached = cache.get(key);
  if (cached !== undefined && cached.expiresAt > now) return cached.corpus;
  if (pending?.store === store && pending.key === key) return pending.promise;
  const promise = readCorpus(store, manifest)
    .then((corpus) => {
      cache.set(key, { expiresAt: now + CACHE_MS, corpus });
      const oldest = cache.keys().next().value;
      if (cache.size > 2 && oldest !== undefined) cache.delete(oldest);
      return corpus;
    })
    .finally(() => {
      if (pending?.store === store && pending.key === key) pending = undefined;
    });
  pending = { store, key, promise };
  return promise;
};
