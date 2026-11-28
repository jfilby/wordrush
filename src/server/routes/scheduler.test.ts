import { beforeEach, describe, expect, it, vi } from 'vitest';

const CHECKSUM = 'a'.repeat(64);
const game = { id: 'game-1' };

const mock = vi.hoisted(() => ({
  runJob: vi.fn(async () => 'job-1'),
  seedBatch: vi.fn(async () => ({ nextCursor: 500, done: false, changed: 1 })),
  loadCorpus: vi.fn(async () => ({ version: 1 })),
  loadManifest: vi.fn(async () => ({ status: 'ready', version: 1 })),
  loadSeed: vi.fn(() => []),
  bootstrap: vi.fn(async () => ({ scheduled: 0, failed: 0, removed: 0 })),
  maintenance: vi.fn(async () => ({ scheduled: 0, failed: 0, removed: 0 })),
  generateDaily: vi.fn<
    (options: {
      generate: (date: string, seed: string) => Promise<unknown>;
    }) => Promise<{ status: string }>
  >(async () => ({ status: 'generated' })),
  generateGame: vi.fn(() => game),
}));

vi.mock('@devvit/web/server', () => ({
  redis: {},
  scheduler: { runJob: mock.runJob },
}));

vi.mock('../services/corpus/store', () => ({
  seedCorpusBatch: mock.seedBatch,
  seedCorpusMetadata: () => ({ version: 1, checksum: CHECKSUM, count: 1000 }),
  loadSeedCorpus: mock.loadSeed,
  loadCrosswordCorpus: mock.loadCorpus,
  loadCorpusManifest: mock.loadManifest,
}));

vi.mock('../services/dailyGames/bootstrap', () => ({
  runDailyMaintenanceWhenReady: mock.bootstrap,
}));

vi.mock('../services/dailyGames/maintenance', () => ({
  runDailyMaintenance: mock.maintenance,
}));

vi.mock('../services/dailyGames/generation', () => ({
  generateDailyGame: mock.generateDaily,
}));

vi.mock('../services/generating/proceduralGame', () => ({
  generateGame: mock.generateGame,
}));

import { schedulerRoutes } from './scheduler';

const post = (path: string, data: Record<string, unknown>) =>
  schedulerRoutes.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: path, data }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mock.loadManifest.mockResolvedValue({ status: 'ready', version: 1 });
  mock.seedBatch.mockResolvedValue({
    nextCursor: 500,
    done: false,
    changed: 1,
  });
});

describe('scheduler routes', () => {
  it('rejects invalid corpus seed data', async () => {
    const response = await post('/corpus-seed', { cursor: -1 });
    expect(response.status).toBe(400);
    expect(mock.seedBatch).not.toHaveBeenCalled();
  });

  it('daisy-chains corpus seed batches', async () => {
    const data = {
      cursor: 0,
      version: 1,
      checksum: CHECKSUM,
      maintain: true,
    };
    const response = await post('/corpus-seed', data);
    expect(response.status).toBe(200);
    expect(mock.seedBatch).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: 0, version: 1, checksum: CHECKSUM })
    );
    expect(mock.runJob).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'corpus-seed',
        data: { ...data, cursor: 500 },
      })
    );
    expect(mock.maintenance).not.toHaveBeenCalled();
  });

  it('runs maintenance after the final corpus batch', async () => {
    mock.seedBatch.mockResolvedValue({
      nextCursor: 1000,
      done: true,
      changed: 0,
    });
    const response = await post('/corpus-seed', {
      cursor: 500,
      version: 1,
      checksum: CHECKSUM,
      maintain: true,
    });
    expect(response.status).toBe(200);
    expect(mock.maintenance).toHaveBeenCalledOnce();
  });

  it('delegates daily maintenance to the corpus-ready bootstrap', async () => {
    const response = await post('/daily-maintenance', {});
    expect(response.status).toBe(200);
    expect(mock.bootstrap).toHaveBeenCalledOnce();
  });

  it('defers stale generation jobs while the corpus is not ready', async () => {
    mock.loadManifest.mockResolvedValue({ status: 'seeding', version: 1 });
    const response = await post('/daily-game-generation', {
      date: '2026-11-28',
      difficulty: 'easy',
      seed: 'seed-1',
      force: false,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      outcome: 'deferred',
    });
    expect(mock.generateDaily).not.toHaveBeenCalled();
  });

  it('loads the Redis corpus and invokes the pure generator', async () => {
    mock.generateDaily.mockImplementation(async (options) => {
      const generated = await options.generate('2026-11-28', 'seed-1');
      expect(generated).toBe(game);
      return { status: 'generated' };
    });
    const response = await post('/daily-game-generation', {
      date: '2026-11-28',
      difficulty: 'easy',
      seed: 'seed-1',
      force: false,
    });
    expect(response.status).toBe(200);
    expect(mock.loadCorpus).toHaveBeenCalledOnce();
    expect(mock.generateGame).toHaveBeenCalledWith('2026-11-28', 'seed-1', {
      version: 1,
    });
  });
});
