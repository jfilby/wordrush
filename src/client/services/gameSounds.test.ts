// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameSounds } from './gameSounds';

type Param = {
  value: number;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
};

type GainNodeStub = {
  gain: Param;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
};

type OscillatorStub = {
  type: string;
  frequency: Param;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  onended: () => void;
};

const makeParam = (): Param => ({
  value: 1,
  cancelScheduledValues: vi.fn(),
  setValueAtTime: vi.fn(),
  linearRampToValueAtTime: vi.fn(),
  exponentialRampToValueAtTime: vi.fn(),
});

const setupAudio = () => {
  const gains: GainNodeStub[] = [];
  const oscillators: OscillatorStub[] = [];
  const resume = vi.fn(async () => {});
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'suspended';
      currentTime = 1;
      destination = {};
      resume = resume;
      createGain = vi.fn(() => {
        const gain = makeParam();
        const node: GainNodeStub = {
          gain,
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        gains.push(node);
        return node;
      });
      createOscillator = vi.fn(() => {
        const oscillator: OscillatorStub = {
          type: 'sine',
          frequency: makeParam(),
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          onended: () => {},
        };
        oscillators.push(oscillator);
        return oscillator;
      });
    }
  );
  return { gains, oscillators, resume };
};

describe('GameSounds', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('schedules a rising two-note start with smooth envelopes', () => {
    const { gains, oscillators, resume } = setupAudio();
    const sounds = new GameSounds();
    sounds.play('start');
    expect(resume).toHaveBeenCalledTimes(1);
    expect(oscillators).toHaveLength(2);
    expect(oscillators[0]?.type).toBe('triangle');
    expect(oscillators[0]?.frequency.setValueAtTime).toHaveBeenCalledWith(
      587.33,
      1.01
    );
    expect(oscillators[1]?.frequency.setValueAtTime).toHaveBeenCalledWith(
      880,
      1.01 + 0.12
    );
    expect(oscillators[1]?.start).toHaveBeenCalledWith(1.01 + 0.12);
    const noteGain = gains[1]?.gain;
    expect(noteGain?.setValueAtTime).toHaveBeenCalledWith(0, 1.01);
    expect(noteGain?.linearRampToValueAtTime).toHaveBeenCalledWith(
      0.05,
      1.01 + 0.012
    );
    expect(noteGain?.exponentialRampToValueAtTime).toHaveBeenCalledWith(
      0.0001,
      1.21
    );
  });

  it('uses a longer ascending figure for a win', () => {
    const { oscillators } = setupAudio();
    new GameSounds().play('win');
    expect(oscillators).toHaveLength(5);
    expect(oscillators[3]?.start).toHaveBeenCalledWith(1.01 + 0.39);
    expect(oscillators[3]?.stop).toHaveBeenCalledWith(
      1.01 + 0.39 + 0.55 + 0.01
    );
  });

  it('plays a neutral tie fifth and three falling loss notes', () => {
    const { oscillators } = setupAudio();
    const sounds = new GameSounds();
    sounds.play('tie');
    expect(oscillators).toHaveLength(2);
    expect(oscillators[0]?.frequency.setValueAtTime).toHaveBeenCalledWith(
      587.33,
      1.01
    );
    expect(oscillators[1]?.frequency.setValueAtTime).toHaveBeenCalledWith(
      880,
      1.01 + 0.08
    );
    sounds.play('lose');
    expect(oscillators).toHaveLength(5);
    expect(oscillators[4]?.frequency.setValueAtTime).toHaveBeenCalledWith(
      392,
      1.01 + 0.28
    );
  });

  it('fades the master gain when muted and skips new sounds', () => {
    const { gains, oscillators } = setupAudio();
    const sounds = new GameSounds();
    sounds.unlock();
    sounds.setEnabled(false);
    expect(gains[0]?.gain.linearRampToValueAtTime).toHaveBeenCalledWith(
      0,
      1.02
    );
    sounds.play('win');
    expect(oscillators).toHaveLength(0);
    sounds.setEnabled(true);
    sounds.play('start');
    expect(oscillators).toHaveLength(2);
  });

  it('resumes on unlock without starting a sound', () => {
    const { oscillators, resume } = setupAudio();
    const sounds = new GameSounds();
    sounds.unlock();
    expect(resume).toHaveBeenCalledTimes(1);
    expect(oscillators).toHaveLength(0);
  });

  it('ignores missing or failing audio support', () => {
    vi.stubGlobal('AudioContext', undefined);
    const sounds = new GameSounds();
    expect(() => {
      sounds.unlock();
      sounds.play('win');
      sounds.setEnabled(false);
    }).not.toThrow();
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new Error('no audio');
        }
      }
    );
    expect(() => new GameSounds().play('lose')).not.toThrow();
  });
});
