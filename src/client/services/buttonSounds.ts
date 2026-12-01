import gridSoundUrl from 'button-sounds/assets/hi75-soft.mp3';
import opponentSoundUrl from 'button-sounds/assets/hi75-knob.mp3';
import opponentRackSoundUrl from 'button-sounds/assets/halo-soft.mp3';
import playerLetterSoundUrl from 'button-sounds/assets/tonal-off.mp3';
import playerWordSoundUrl from 'button-sounds/assets/tonal-on.mp3';
import opponentLetterSoundUrl from 'button-sounds/assets/hi75-medium.mp3';
import opponentWordSoundUrl from 'button-sounds/assets/hi75-hard.mp3';
import rackSoundUrl from 'button-sounds/assets/led-blacklight.mp3';

type ReleaseSample = {
  start: number;
  duration: number;
};

let soundsEnabled = true;

/**
 * Every sprite shares one hardware context: browsers cap concurrent contexts
 * and silently refuse the extras.
 */
let sharedContext: AudioContext | undefined;
let sharedConstructor: typeof AudioContext | undefined;

const audioContext = (): AudioContext | undefined => {
  const Constructor = globalThis.AudioContext;
  if (Constructor === undefined) return undefined;
  if (sharedContext === undefined || sharedConstructor !== Constructor) {
    try {
      sharedContext = new Constructor();
      sharedConstructor = Constructor;
    } catch {
      return undefined;
    }
  }
  return sharedContext;
};

/** Plays only the release half of a button-sounds sprite file. */
export class ButtonSounds {
  private buffer: AudioBuffer | undefined;
  private samples: ReleaseSample[] = [];
  private nextSample = 0;
  private loading: Promise<void> | undefined;
  private activeGains = new Set<GainNode>();

  /** Preloads a sprite; repeated calls share the in-flight load. */
  load(url: string, sampleCount: number): Promise<void> {
    this.loading ??= this.loadBuffer(url, sampleCount);
    return this.loading;
  }

  private async loadBuffer(url: string, sampleCount: number): Promise<void> {
    // Tests and non-browser runtimes have no Web Audio to decode with.
    const context = audioContext();
    if (context === undefined) return;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to load sound: ${response.status}`);
    }
    const data = await response.arrayBuffer();
    this.buffer = await context.decodeAudioData(data);
    // Each pair starts at 1s, 2s, ...; release is 200ms after the press.
    this.samples = Array.from({ length: sampleCount }, (_, index) => ({
      start: index + 1.2,
      duration: 0.8,
    }));
  }

  async playRelease(): Promise<void> {
    if (!soundsEnabled || !this.buffer) return;
    const context = audioContext();
    if (context === undefined) return;
    const sample = this.samples[this.nextSample++ % this.samples.length];
    if (!sample) return;
    // Resume audio after browser autoplay restrictions.
    if (context.state === 'suspended') {
      await context.resume();
    }
    if (!soundsEnabled) return;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = this.buffer;
    source.connect(gain);
    gain.connect(context.destination);
    gain.gain.value = 0.7;
    source.start(context.currentTime, sample.start, sample.duration);
    this.activeGains.add(gain);
    source.onended = () => this.activeGains.delete(gain);
  }

  /** Fades any sprite still ringing when the player mutes. */
  silence(): void {
    const now = sharedContext?.currentTime ?? 0;
    for (const gain of this.activeGains) {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + 0.02);
    }
  }

  /** Releases this sprite's buffer; the shared context stays alive. */
  async dispose(): Promise<void> {
    this.buffer = undefined;
    this.samples = [];
    this.nextSample = 0;
    this.activeGains.clear();
    this.loading = undefined;
  }
}

// Sprite sample pairs: hi75 7, led 4, halo 6, tonal 4, synth 8.
const GRID_SAMPLE_COUNT = 7;
const RACK_SAMPLE_COUNT = 4;
const OPPONENT_SAMPLE_COUNT = 8;
const OPPONENT_RACK_SAMPLE_COUNT = 6;
const PLAYER_LETTER_SAMPLE_COUNT = 4;
const PLAYER_WORD_SAMPLE_COUNT = 4;
const OPPONENT_LETTER_SAMPLE_COUNT = 8;
const OPPONENT_WORD_SAMPLE_COUNT = 6;

export const gridSounds = new ButtonSounds();
export const rackSounds = new ButtonSounds();
export const opponentSounds = new ButtonSounds();
export const opponentRackSounds = new ButtonSounds();
export const playerLetterSounds = new ButtonSounds();
export const playerWordSounds = new ButtonSounds();
export const opponentLetterSounds = new ButtonSounds();
export const opponentWordSounds = new ButtonSounds();

const allButtonSounds = [
  gridSounds,
  rackSounds,
  opponentSounds,
  opponentRackSounds,
  playerLetterSounds,
  playerWordSounds,
  opponentLetterSounds,
  opponentWordSounds,
];

/** Mutes every tile sound, including samples already playing. */
export const setButtonSoundsEnabled = (enabled: boolean): void => {
  soundsEnabled = enabled;
  if (enabled) return;
  for (const sounds of allButtonSounds) sounds.silence();
};

const preload = (
  sounds: ButtonSounds,
  url: string,
  sampleCount: number
): void => {
  void sounds.load(url, sampleCount).catch(() => {
    // Sounds are a nice-to-have, so loading failures are ignored.
  });
};

export const preloadButtonSounds = (): void => {
  preload(gridSounds, gridSoundUrl, GRID_SAMPLE_COUNT);
  preload(rackSounds, rackSoundUrl, RACK_SAMPLE_COUNT);
  preload(opponentSounds, opponentSoundUrl, OPPONENT_SAMPLE_COUNT);
  preload(opponentRackSounds, opponentRackSoundUrl, OPPONENT_RACK_SAMPLE_COUNT);
  preload(playerLetterSounds, playerLetterSoundUrl, PLAYER_LETTER_SAMPLE_COUNT);
  preload(playerWordSounds, playerWordSoundUrl, PLAYER_WORD_SAMPLE_COUNT);
  preload(
    opponentLetterSounds,
    opponentLetterSoundUrl,
    OPPONENT_LETTER_SAMPLE_COUNT
  );
  preload(opponentWordSounds, opponentWordSoundUrl, OPPONENT_WORD_SAMPLE_COUNT);
};
