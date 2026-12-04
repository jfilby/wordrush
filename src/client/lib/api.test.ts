// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from './api';

const lastHeaders = (): Headers => {
  const call = vi.mocked(fetch).mock.calls.at(-1);
  const init = call?.[1];
  return new Headers(init?.headers);
};

const browserZone = (): string | null => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

describe('apiFetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('adds the browser timezone header', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));

    await apiFetch('/api/streak');

    expect(lastHeaders().get('x-timezone')).toBe(browserZone());
  });

  it('keeps existing headers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));

    await apiFetch('/api/game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });

    expect(lastHeaders().get('Content-Type')).toBe('application/json');
  });
});
