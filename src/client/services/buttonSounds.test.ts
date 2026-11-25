// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ButtonSounds } from './buttonSounds';

const setupAudio = () => {
  const start = vi.fn();
  const fetchMock = vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(8),
  }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'suspended';
      currentTime = 3;
      destination = {};
      decodeAudioData = vi.fn(async () => ({}));
      resume = vi.fn(async () => {
        this.state = 'running';
      });
      close = vi.fn(async () => {});
      createBufferSource = vi.fn(() => ({
        buffer: null,
        connect: vi.fn(),
        start,
      }));
      createGain = vi.fn(() => ({
        gain: { value: 1 },
        connect: vi.fn(),
      }));
    }
  );
  return { start, fetchMock };
};

describe('ButtonSounds', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('plays release samples only, in sprite order', async () => {
    const { start } = setupAudio();
    const sounds = new ButtonSounds();
    await sounds.load('/sounds/hi75-soft.mp3', 7);
    await sounds.playRelease();
    await sounds.playRelease();
    expect(start).toHaveBeenNthCalledWith(1, 3, 1.2, 0.8);
    expect(start).toHaveBeenNthCalledWith(2, 3, 2.2, 0.8);
  });

  it('ignores playback before loading', async () => {
    const { start } = setupAudio();
    const sounds = new ButtonSounds();
    await sounds.playRelease();
    expect(start).not.toHaveBeenCalled();
  });

  it('shares one load across repeated calls', async () => {
    const { fetchMock } = setupAudio();
    const sounds = new ButtonSounds();
    await Promise.all([
      sounds.load('/sounds/hi75-soft.mp3', 7),
      sounds.load('/sounds/hi75-soft.mp3', 7),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
