import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  runJob: vi.fn(async () => 'job-1'),
  queueCorpusSeed: vi.fn(async () => true),
  loadManifest: vi.fn(async () => ({ version: 1 })),
  scheduleDailyGame: vi.fn(async () => undefined),
  loadDailyGame: vi.fn<() => Promise<{ id: string } | null>>(async () => null),
  gameSeed: vi.fn(
    (target: { date: string; difficulty: string }) =>
      `${target.date}:${target.difficulty}:v1`
  ),
}));

vi.mock('@devvit/web/server', () => ({
  redis: {},
  scheduler: { runJob: mock.runJob },
  reddit: {},
  context: { subredditName: 'playwordrush' },
}));

vi.mock('../services/corpus/scheduling', () => ({
  queueCorpusSeed: mock.queueCorpusSeed,
}));

vi.mock('../services/corpus/store', () => ({
  loadCorpusManifest: mock.loadManifest,
}));

vi.mock('../services/dailyGames/maintenance', () => ({
  scheduleDailyGame: mock.scheduleDailyGame,
}));

vi.mock('../services/dailyGames/storage', () => ({
  loadDailyGame: mock.loadDailyGame,
  gameSeed: mock.gameSeed,
}));

import { forms } from './forms';
import { menu } from './menu';

const submit = async (body: Record<string, unknown>) =>
  await forms.request('/daily-game-regenerate-submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mock.loadDailyGame.mockResolvedValue(null);
  mock.queueCorpusSeed.mockResolvedValue(true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('daily game moderator operations', () => {
  it('offers one form row per regeneration field', async () => {
    const response = await menu.request('/daily-game-regenerate', {
      method: 'POST',
    });
    const body = await response.json();
    expect(
      body.showForm.form.fields.map((field: { name: string }) => field.name)
    ).toEqual(['date', 'difficulty', 'force']);
    expect(body.showForm.form.fields[2].defaultValue).toBe(false);
  });

  it('rejects an invalid UTC date', async () => {
    const response = await submit({ date: 'tomorrow', difficulty: 'easy' });
    expect(response.status).toBe(400);
    expect(mock.scheduleDailyGame).not.toHaveBeenCalled();
  });

  it('does not schedule an existing game without force', async () => {
    mock.loadDailyGame.mockResolvedValue({ id: 'existing' });
    const response = await submit({
      date: '2026-11-28',
      difficulty: ['easy'],
    });
    expect(response.status).toBe(200);
    expect(mock.scheduleDailyGame).not.toHaveBeenCalled();
  });

  it('queues a missing game without replacing anything', async () => {
    const response = await submit({
      date: '2026-11-28',
      difficulty: ['medium'],
      force: false,
    });
    expect(response.status).toBe(200);
    expect(mock.scheduleDailyGame).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { date: '2026-11-28', difficulty: 'medium' },
        force: false,
      })
    );
  });

  it('uses a fresh seed for an explicit forced replacement', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
    mock.loadDailyGame.mockResolvedValue({ id: 'existing' });
    const response = await submit({
      date: '2026-11-28',
      difficulty: 'hard',
      force: true,
    });
    expect(response.status).toBe(200);
    expect(mock.scheduleDailyGame).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { date: '2026-11-28', difficulty: 'hard' },
        force: true,
        seed: '2026-11-28:hard:v1:1795867200000',
      })
    );
  });

  it('queues corpus seeding and reports an already current corpus', async () => {
    const queued = await menu.request('/corpus-seed', { method: 'POST' });
    expect(await queued.json()).toEqual({
      showToast:
        'Corpus seeding queued. Daily generation resumes when it finishes.',
    });
    mock.queueCorpusSeed.mockResolvedValue(false);
    const current = await menu.request('/corpus-seed', { method: 'POST' });
    expect(await current.json()).toEqual({
      showToast: 'Corpus v1 is already up to date.',
    });
  });
});
