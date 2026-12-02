import { beforeEach, describe, expect, it, vi } from 'vitest';

const CHECKSUM = 'a'.repeat(64);
const game = { id: 'game-1' };

const mock = vi.hoisted(() => ({
  runJob: vi.fn(
    async (_job: { name: string; data: unknown; runAt: Date }) => 'job-1'
  ),
  seedBatch: vi.fn(async () => ({ nextCursor: 500, done: false, changed: 1 })),
  loadCorpus: vi.fn(async () => ({ version: 1 })),
  loadManifest: vi.fn<() => Promise<{ status: string; version: number }>>(
    async () => ({ status: 'ready', version: 1 })
  ),
  loadSeed: vi.fn(() => []),
  bootstrap: vi.fn(async () => ({ scheduled: 0, failed: 0, removed: 0 })),
  maintenance: vi.fn(async () => ({ scheduled: 0, failed: 0, removed: 0 })),
  generateDaily: vi.fn<
    (options: {
      generate: (date: string, seed: string) => Promise<unknown>;
    }) => Promise<{ status: string }>
  >(async () => ({ status: 'generated' })),
  generateGame: vi.fn(() => game),
  loadDailyPostsEnabled: vi.fn(async () => false),
  loadDailyGame: vi.fn(async () => ({ id: 'game-1' })),
  recentlyUsed: vi.fn(async () => new Set<string>()),
  gameSeed: vi.fn(
    (target: { date: string; difficulty: string }) =>
      `${target.date}:${target.difficulty}:v3`
  ),
  createPost: vi.fn(async () => ({ id: 'post-1' })),
  runDailyPosting: vi.fn<
    (options: {
      gameAvailable: (date: string, difficulty: string) => Promise<boolean>;
      post: (input: { difficulty: string }) => Promise<{ id: string }>;
      subredditName?: string;
    }) => Promise<{
      created: string[];
      skipped: unknown[];
      failed: unknown[];
    }>
  >(async () => ({ created: ['post-1'], skipped: [], failed: [] })),
  tournamentMaintenance: vi.fn(async () => ({
    ensured: 3,
    processed: 0,
    deferred: 0,
    queued: 0,
    closed: 0,
    recalculated: 3,
  })),
  voidTournament: vi.fn(async () => true),
}));

vi.mock('@devvit/web/server', () => ({
  redis: {},
  scheduler: { runJob: mock.runJob },
  context: { subredditName: 'playwordrush' },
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

vi.mock('../core/post', () => ({
  createPost: mock.createPost,
}));

vi.mock('../services/dailyGames/storage', () => ({
  loadDailyGame: mock.loadDailyGame,
  recentlyUsedAnswers: mock.recentlyUsed,
  gameSeed: mock.gameSeed,
}));

vi.mock('../services/dailyPosts/posting', () => ({
  runDailyPosting: mock.runDailyPosting,
}));

vi.mock('../services/dailyPosts/settings', () => ({
  loadDailyPostsEnabled: mock.loadDailyPostsEnabled,
}));

vi.mock('../services/tournament/store', () => ({
  runTournamentMaintenance: mock.tournamentMaintenance,
  voidTournamentGame: mock.voidTournament,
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
  mock.loadDailyPostsEnabled.mockResolvedValue(false);
  mock.generateDaily.mockResolvedValue({ status: 'generated' });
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

  it('runs tournament maintenance', async () => {
    const response = await post('/tournament-maintenance', {});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      ensured: 3,
      processed: 0,
      deferred: 0,
      queued: 0,
      closed: 0,
      recalculated: 3,
    });
    expect(mock.tournamentMaintenance).toHaveBeenCalledOnce();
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
    expect(mock.generateGame).toHaveBeenCalledWith(
      '2026-11-28',
      'seed-1',
      { version: 1 },
      new Set()
    );
    expect(mock.recentlyUsed).toHaveBeenCalledWith(
      {},
      { date: '2026-11-28', difficulty: 'easy' }
    );
  });

  it('rebuilds one date per chained job', async () => {
    const data = {
      dates: ['2026-11-28', '2026-11-29'],
      index: 0,
      batch: 'batch-1',
    };
    const response = await post('/daily-games-rebuild', data);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      outcome: 'rebuilt',
      date: '2026-11-28',
      generated: 3,
      failed: 0,
    });
    expect(mock.generateDaily).toHaveBeenCalledTimes(3);
    expect(mock.runJob).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'daily-games-rebuild',
        data: { ...data, index: 1 },
      })
    );
  });

  it('rejects an invalid rebuild job', async () => {
    const response = await post('/daily-games-rebuild', {
      dates: ['2026-11-28'],
      index: 1,
      batch: 'batch-1',
    });

    expect(response.status).toBe(400);
    expect(mock.generateDaily).not.toHaveBeenCalled();
  });

  it('retries a failed rebuild date', async () => {
    mock.generateDaily.mockResolvedValue({ status: 'failed' });
    const data = {
      dates: ['2026-11-28'],
      index: 0,
      batch: 'batch-1',
    };
    const response = await post('/daily-games-rebuild', data);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      outcome: 'rebuilt',
      date: '2026-11-28',
      generated: 0,
      failed: 3,
      retrying: true,
    });
    expect(mock.runJob).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'daily-games-rebuild',
        data: { ...data, attempt: 1 },
      })
    );
    const retry = mock.runJob.mock.calls.at(-1)?.[0];
    expect((retry?.runAt.getTime() ?? 0) - Date.now()).toBeGreaterThan(
      59_000
    );
  });

  it('stops retrying a rebuild after the budget', async () => {
    mock.generateDaily.mockResolvedValue({ status: 'failed' });
    const response = await post('/daily-games-rebuild', {
      dates: ['2026-11-28'],
      index: 0,
      batch: 'batch-1',
      attempt: 2,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      outcome: 'rebuilt',
      date: '2026-11-28',
      generated: 0,
      failed: 3,
    });
    expect(mock.runJob).not.toHaveBeenCalled();
  });

  it('rejects an oversized rebuild retry', async () => {
    const response = await post('/daily-games-rebuild', {
      dates: ['2026-11-28'],
      index: 0,
      batch: 'batch-1',
      attempt: 3,
    });

    expect(response.status).toBe(400);
  });

  it('defers a rebuild while the corpus is not ready', async () => {
    mock.loadManifest.mockResolvedValue({ status: 'seeding', version: 1 });
    const data = {
      dates: ['2026-11-28'],
      index: 0,
      batch: 'batch-1',
    };
    const response = await post('/daily-games-rebuild', data);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      outcome: 'deferred',
    });
    expect(mock.generateDaily).not.toHaveBeenCalled();
    expect(mock.runJob).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'daily-games-rebuild',
        data,
      })
    );
  });

  it('skips daily posting while the moderator toggle is off', async () => {
    const response = await post('/daily-post', {});

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      outcome: 'disabled',
    });
    expect(mock.runDailyPosting).not.toHaveBeenCalled();
  });

  it('wires daily posting to subreddit, games, and post creation', async () => {
    mock.loadDailyPostsEnabled.mockResolvedValue(true);
    const response = await post('/daily-post', {});

    expect(response.status).toBe(200);
    expect(mock.runDailyPosting).toHaveBeenCalledOnce();
    const options = mock.runDailyPosting.mock.calls[0]?.[0];
    expect(options?.subredditName).toBe('playwordrush');
    expect(await options?.gameAvailable('2026-11-30', 'easy')).toBe(true);
    expect(mock.loadDailyGame).toHaveBeenCalledWith({}, '2026-11-30', 'easy');
    expect(await options?.post({ difficulty: 'easy' })).toEqual({
      id: 'post-1',
    });
    expect(mock.createPost).toHaveBeenCalledWith({ difficulty: 'easy' });
  });
});
