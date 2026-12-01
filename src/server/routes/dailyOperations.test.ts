import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  runJob: vi.fn(async () => 'job-1'),
  queueCorpusSeed: vi.fn(async () => true),
  loadManifest: vi.fn<() => Promise<{ status: string; version: number }>>(
    async () => ({ status: 'ready', version: 1 })
  ),
  scheduleDailyGame: vi.fn(async () => undefined),
  schedulePublishedDailyGameRegeneration: vi.fn(async () => ({
    dates: 2,
    scheduled: 6,
    failed: 0,
  })),
  scheduleDailyGamesRebuild: vi.fn(async () => ({
    dates: 17,
    cleared: 51,
  })),
  loadDailyGame: vi.fn<() => Promise<{ id: string } | null>>(async () => null),
  gameSeed: vi.fn(
    (target: { date: string; difficulty: string }) =>
      `${target.date}:${target.difficulty}:v1`
  ),
  loadDailyPostsEnabled: vi.fn(async () => false),
  setDailyPostsEnabled: vi.fn(async () => undefined),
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
  schedulePublishedDailyGameRegeneration:
    mock.schedulePublishedDailyGameRegeneration,
  scheduleDailyGamesRebuild: mock.scheduleDailyGamesRebuild,
}));

vi.mock('../services/dailyGames/storage', () => ({
  loadDailyGame: mock.loadDailyGame,
  gameSeed: mock.gameSeed,
}));

vi.mock('../services/dailyPosts/settings', () => ({
  loadDailyPostsEnabled: mock.loadDailyPostsEnabled,
  setDailyPostsEnabled: mock.setDailyPostsEnabled,
}));

import { forms } from './forms';
import { menu } from './menu';

const submit = async (body: Record<string, unknown>) =>
  await forms.request('/daily-game-regenerate-submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const submitAll = async (body: Record<string, unknown>) =>
  await forms.request('/daily-games-regenerate-all-submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const submitRebuild = async (body: Record<string, unknown>) =>
  await forms.request('/daily-games-rebuild-submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const submitToggle = async (body: Record<string, unknown>) =>
  await forms.request('/daily-posts-toggle-submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mock.loadDailyGame.mockResolvedValue(null);
  mock.queueCorpusSeed.mockResolvedValue(true);
  mock.loadDailyPostsEnabled.mockResolvedValue(false);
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

  it('confirms bulk regeneration and queues every published game', async () => {
    const form = await menu.request('/daily-games-regenerate-all', {
      method: 'POST',
    });
    const formBody = await form.json();
    expect(
      formBody.showForm.form.fields.map((field: { name: string }) => field.name)
    ).toEqual(['confirm']);

    const rejected = await submitAll({ confirm: false });
    expect(rejected.status).toBe(400);
    expect(mock.schedulePublishedDailyGameRegeneration).not.toHaveBeenCalled();

    const response = await submitAll({ confirm: true });
    expect(response.status).toBe(200);
    expect(mock.schedulePublishedDailyGameRegeneration).toHaveBeenCalledWith({
      store: {},
      schedule: expect.any(Function),
    });
    expect(await response.json()).toEqual({
      showToast: 'Queued 6 replacements across 2 dates.',
    });
  });

  it('reports when bulk regeneration finds no games', async () => {
    mock.schedulePublishedDailyGameRegeneration.mockResolvedValue({
      dates: 0,
      scheduled: 0,
      failed: 0,
    });
    const response = await submitAll({ confirm: true });
    expect(await response.json()).toEqual({
      showToast: 'No retained published games were found.',
    });
  });

  it('wipes and rebuilds all games after confirmation', async () => {
    const form = await menu.request('/daily-games-rebuild', { method: 'POST' });
    const formBody = await form.json();
    expect(
      formBody.showForm.form.fields.map((field: { name: string }) => {
        return field.name;
      })
    ).toEqual(['confirm']);

    const rejected = await submitRebuild({ confirm: false });
    expect(rejected.status).toBe(400);
    expect(mock.scheduleDailyGamesRebuild).not.toHaveBeenCalled();

    const response = await submitRebuild({ confirm: true });
    expect(response.status).toBe(200);
    expect(mock.scheduleDailyGamesRebuild).toHaveBeenCalledWith({
      store: {},
      schedule: expect.any(Function),
    });
    expect(await response.json()).toEqual({
      showToast: {
        text: 'Cleared 51 games. Rebuilding 17 dates, starting with today.',
        appearance: 'success',
      },
    });
  });

  it('refuses to rebuild until the corpus is ready', async () => {
    mock.loadManifest.mockResolvedValue({ status: 'seeding', version: 1 });
    const response = await submitRebuild({ confirm: true });

    expect(response.status).toBe(400);
    expect(mock.scheduleDailyGamesRebuild).not.toHaveBeenCalled();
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

describe('daily post moderator toggle', () => {
  it('shows the current setting in a single-field form', async () => {
    mock.loadDailyPostsEnabled.mockResolvedValue(true);
    const response = await menu.request('/daily-posts-toggle', {
      method: 'POST',
    });
    const body = await response.json();
    expect(body.showForm.name).toBe('dailyPostsToggle');
    expect(body.showForm.form.fields).toHaveLength(1);
    expect(body.showForm.form.fields[0].name).toBe('enabled');
    expect(body.showForm.form.fields[0].defaultValue).toBe(true);
  });

  it('persists both enabled and disabled selections', async () => {
    const enabled = await submitToggle({ enabled: [true] });
    expect(enabled.status).toBe(200);
    expect(mock.setDailyPostsEnabled).toHaveBeenCalledWith({}, true);
    expect(await enabled.json()).toEqual({
      showToast: {
        text: 'Daily posts enabled.',
        appearance: 'success',
      },
    });

    const disabled = await submitToggle({ enabled: false });
    expect(disabled.status).toBe(200);
    expect(mock.setDailyPostsEnabled).toHaveBeenCalledWith({}, false);
    expect(await disabled.json()).toEqual({
      showToast: {
        text: 'Daily posts disabled.',
        appearance: 'success',
      },
    });
  });
});
