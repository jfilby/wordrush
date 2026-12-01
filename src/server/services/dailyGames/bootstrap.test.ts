import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRedis } from '../corpus/memoryRedis';

const mock = vi.hoisted(() => ({
  queueSeed: vi.fn(async () => true),
  loadManifest: vi.fn(async () => ({ status: 'ready', version: 1 })),
  cleanup: vi.fn(async () => 2),
  maintenance: vi.fn(async () => ({ scheduled: 12, failed: 0, removed: 0 })),
}));

vi.mock('../corpus/scheduling', () => ({
  queueCorpusSeed: mock.queueSeed,
}));

vi.mock('../corpus/store', () => ({
  loadCorpusManifest: mock.loadManifest,
}));

vi.mock('./storage', () => ({
  cleanupExpiredGames: mock.cleanup,
}));

vi.mock('./maintenance', () => ({
  runDailyMaintenance: mock.maintenance,
}));

import { runDailyMaintenanceWhenReady } from './bootstrap';

const options = () => ({
  store: {
    ...createMemoryRedis(Date.parse('2026-11-28T12:00:00Z')),
    hKeys: async () => [],
  },
  scheduleDaily: vi.fn(async () => 'daily-job'),
  scheduleCorpus: vi.fn(async () => 'corpus-job'),
  now: new Date('2026-11-28T12:00:00Z'),
});

beforeEach(() => {
  vi.clearAllMocks();
  mock.queueSeed.mockResolvedValue(true);
  mock.loadManifest.mockResolvedValue({ status: 'ready', version: 1 });
  mock.cleanup.mockResolvedValue(2);
});

describe('daily maintenance bootstrap', () => {
  it('runs generation when a seed is queued but the corpus is ready', async () => {
    const result = await runDailyMaintenanceWhenReady(options());
    expect(result).toEqual({ scheduled: 12, failed: 0, removed: 0 });
    expect(mock.maintenance).toHaveBeenCalledOnce();
    expect(mock.cleanup).not.toHaveBeenCalled();
  });

  it('runs generation when queueing the seed fails', async () => {
    mock.queueSeed.mockRejectedValue(new Error('scheduler offline'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await runDailyMaintenanceWhenReady(options());
    expect(result).toEqual({ scheduled: 12, failed: 0, removed: 0 });
    expect(mock.maintenance).toHaveBeenCalledOnce();
  });

  it('defers generation while an existing corpus seed is in progress', async () => {
    mock.queueSeed.mockResolvedValue(false);
    mock.loadManifest.mockResolvedValue({ status: 'seeding', version: 2 });
    const result = await runDailyMaintenanceWhenReady(options());
    expect(result).toEqual({ scheduled: 0, failed: 0, removed: 2 });
    expect(mock.maintenance).not.toHaveBeenCalled();
  });

  it('runs generation maintenance when the corpus is ready', async () => {
    mock.queueSeed.mockResolvedValue(false);
    const result = await runDailyMaintenanceWhenReady(options());
    expect(result).toEqual({ scheduled: 12, failed: 0, removed: 0 });
    expect(mock.maintenance).toHaveBeenCalledOnce();
    expect(mock.cleanup).not.toHaveBeenCalled();
  });

  it('keeps a cleanup failure from blocking the scheduler response', async () => {
    mock.queueSeed.mockResolvedValue(false);
    mock.loadManifest.mockResolvedValue({ status: 'seeding', version: 2 });
    mock.cleanup.mockRejectedValue(new Error('offline'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(runDailyMaintenanceWhenReady(options())).resolves.toEqual({
      scheduled: 0,
      failed: 0,
      removed: 0,
    });
  });
});
