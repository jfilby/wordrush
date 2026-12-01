// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ButtonSounds, setButtonSoundsEnabled } from './buttonSounds';

const setupAudio = () => {
  const start = vi.fn();
  let contexts = 0;
  const gainParams: {
    value: number;
    cancelScheduledValues: ReturnType<typeof vi.fn>;
    setValueAtTime: ReturnType<typeof vi.fn>;
    linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  }[] = [];
  const fetchMock = vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(8),
  }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        contexts += 1;
      }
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
        disconnect: vi.fn(),
        start,
        onended: () => {},
      }));
      createGain = vi.fn(() => {
        const gain = {
          value: 0.7,
          cancelScheduledValues: vi.fn(),
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
        };
        gainParams.push(gain);
        return { gain, connect: vi.fn(), disconnect: vi.fn() };
      });
    }
  );
  return { start, fetchMock, gainParams, contexts: () => contexts };
};

describe('ButtonSounds', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setButtonSoundsEnabled(true);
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

  it('shares one audio context across sprite instances', async () => {
    const { contexts } = setupAudio();
    const first = new ButtonSounds();
    const second = new ButtonSounds();
    await first.load('/sounds/a.mp3', 2);
    await second.load('/sounds/b.mp3', 2);

    expect(contexts()).toBe(1);
  });

  it('mutes new and already-playing tile sounds', async () => {
    const { start, gainParams } = setupAudio();
    const sounds = new ButtonSounds();
    await sounds.load('/sounds/hi75-soft.mp3', 7);
    await sounds.playRelease();
    setButtonSoundsEnabled(false);
    sounds.silence();
    expect(gainParams[0]?.linearRampToValueAtTime).toHaveBeenCalledWith(
      0,
      3.02
    );
    await sounds.playRelease();
    expect(start).toHaveBeenCalledTimes(1);
    setButtonSoundsEnabled(true);
    await sounds.playRelease();
    expect(start).toHaveBeenCalledTimes(2);
  });
});
