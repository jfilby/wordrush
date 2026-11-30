// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameSounds } from './useGameSounds';

const sounds = vi.hoisted(() => ({
  play: vi.fn(),
  setEnabled: vi.fn(),
  unlock: vi.fn(),
  setButtonSoundsEnabled: vi.fn(),
}));

vi.mock('../services/gameSounds', () => ({
  gameSounds: {
    play: sounds.play,
    setEnabled: sounds.setEnabled,
    unlock: sounds.unlock,
  },
}));

vi.mock('../services/buttonSounds', () => ({
  setButtonSoundsEnabled: sounds.setButtonSoundsEnabled,
}));

type Props = {
  gameId: string | null;
  resultTone: 'win' | 'tie' | 'lose' | null;
};

const Harness = (props: Props) => {
  const { soundEnabled, toggleSound } = useGameSounds(props);
  return createElement(
    'button',
    { type: 'button', onClick: toggleSound },
    soundEnabled ? 'on' : 'off'
  );
};

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | null = null;

const render = async (props: Props): Promise<void> => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () => {
    root?.render(createElement(Harness, props));
  });
};

const update = async (props: Props): Promise<void> => {
  await act(async () => {
    root?.render(createElement(Harness, props));
  });
};

describe('useGameSounds', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (root) act(() => root?.unmount());
    root = null;
    document.body.innerHTML = '';
  });

  it('plays the start chime once per game', async () => {
    await render({ gameId: 'ai:1', resultTone: null });
    expect(sounds.play).toHaveBeenCalledTimes(1);
    expect(sounds.play).toHaveBeenCalledWith('start');
    await update({ gameId: 'ai:1', resultTone: null });
    expect(sounds.play).toHaveBeenCalledTimes(1);
    await update({ gameId: 'match-2', resultTone: null });
    expect(sounds.play).toHaveBeenCalledTimes(2);
  });

  it('plays one result per game without repeats', async () => {
    await render({ gameId: 'ai:1', resultTone: null });
    await update({ gameId: 'ai:1', resultTone: 'win' });
    expect(sounds.play).toHaveBeenLastCalledWith('win');
    expect(sounds.play).toHaveBeenCalledTimes(2);
    await update({ gameId: 'ai:1', resultTone: 'win' });
    expect(sounds.play).toHaveBeenCalledTimes(2);
    await update({ gameId: 'match-2', resultTone: 'lose' });
    expect(sounds.play).toHaveBeenCalledTimes(3);
    expect(sounds.play).toHaveBeenLastCalledWith('lose');
  });

  it('skips the start chime when a finished game is restored', async () => {
    await render({ gameId: 'ai:9', resultTone: 'tie' });
    expect(sounds.play).toHaveBeenCalledTimes(1);
    expect(sounds.play).toHaveBeenCalledWith('tie');
  });

  it('persists the preference and syncs sound services', async () => {
    localStorage.setItem('wordrush.sound.enabled', 'off');
    await render({ gameId: 'ai:1', resultTone: null });
    expect(sounds.setEnabled).toHaveBeenCalledWith(false);
    expect(sounds.setButtonSoundsEnabled).toHaveBeenCalledWith(false);
    expect(document.querySelector('button')?.textContent).toBe('off');
    await act(async () => document.querySelector('button')?.click());
    expect(document.querySelector('button')?.textContent).toBe('on');
    expect(localStorage.getItem('wordrush.sound.enabled')).toBe('on');
    expect(sounds.setEnabled).toHaveBeenLastCalledWith(true);
    expect(sounds.setButtonSoundsEnabled).toHaveBeenLastCalledWith(true);
  });

  it('unlocks audio after a user gesture', async () => {
    await render({ gameId: 'ai:1', resultTone: null });
    await act(async () => {
      window.dispatchEvent(new Event('pointerdown'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    });
    expect(sounds.unlock).toHaveBeenCalledTimes(2);
  });
});
