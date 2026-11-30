export type GameSound = 'start' | 'win' | 'tie' | 'lose';

type Note = {
  at: number;
  from: number;
  to: number;
  duration: number;
  gain: number;
  wave: OscillatorType;
};

// Gentle two-note rise, just under a third of a second.
const startNotes: Note[] = [
  { at: 0, from: 587.33, to: 603, duration: 0.2, gain: 0.05, wave: 'triangle' },
  { at: 0.12, from: 880, to: 905, duration: 0.22, gain: 0.045, wave: 'sine' },
];

// Rising major arpeggio with a quiet octave sparkle on the last note.
const winNotes: Note[] = [
  {
    at: 0,
    from: 523.25,
    to: 540,
    duration: 0.42,
    gain: 0.055,
    wave: 'triangle',
  },
  {
    at: 0.13,
    from: 659.25,
    to: 680,
    duration: 0.44,
    gain: 0.055,
    wave: 'triangle',
  },
  {
    at: 0.26,
    from: 783.99,
    to: 810,
    duration: 0.46,
    gain: 0.055,
    wave: 'triangle',
  },
  {
    at: 0.39,
    from: 1046.5,
    to: 1080,
    duration: 0.55,
    gain: 0.05,
    wave: 'sine',
  },
  {
    at: 0.39,
    from: 1567.98,
    to: 1600,
    duration: 0.22,
    gain: 0.012,
    wave: 'sine',
  },
];

// A sustained fifth reads as neutral rather than happy or sad.
const tieNotes: Note[] = [
  { at: 0, from: 587.33, to: 596, duration: 0.42, gain: 0.05, wave: 'sine' },
  { at: 0.08, from: 880, to: 893, duration: 0.44, gain: 0.04, wave: 'sine' },
];

// Three soft falling notes, each lower than the last.
const loseNotes: Note[] = [
  { at: 0, from: 659.25, to: 640, duration: 0.32, gain: 0.045, wave: 'sine' },
  {
    at: 0.14,
    from: 523.25,
    to: 505,
    duration: 0.34,
    gain: 0.045,
    wave: 'sine',
  },
  { at: 0.28, from: 392, to: 378, duration: 0.36, gain: 0.04, wave: 'sine' },
];

const notes: Record<GameSound, Note[]> = {
  start: startNotes,
  win: winNotes,
  tie: tieNotes,
  lose: loseNotes,
};

const ATTACK = 0.012;
const RELEASE_FLOOR = 0.0001;
const MUTE_TIME = 0.02;

const scheduleNote = (
  context: AudioContext,
  output: GainNode,
  note: Note,
  start: number
): void => {
  const at = start + note.at;
  const end = at + note.duration;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = note.wave;
  oscillator.frequency.setValueAtTime(note.from, at);
  oscillator.frequency.exponentialRampToValueAtTime(note.to, end);
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(note.gain, at + ATTACK);
  gain.gain.setValueAtTime(note.gain, at + note.duration / 2);
  gain.gain.exponentialRampToValueAtTime(RELEASE_FLOOR, end);
  gain.gain.setValueAtTime(0, end);
  oscillator.connect(gain);
  gain.connect(output);
  oscillator.start(at);
  oscillator.stop(end + 0.01);
  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
};

/** Synthesizes lifecycle chimes without loading any audio assets. */
export class GameSounds {
  private context: AudioContext | undefined;
  private master: GainNode | undefined;
  private enabled = true;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    const context = this.context;
    const master = this.master;
    if (!context || !master) return;
    try {
      const now = context.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(enabled ? 1 : 0, now + MUTE_TIME);
    } catch {
      // Ignore partial Web Audio implementations.
    }
  }

  /** Creates or resumes audio from a user gesture, before a sound is needed. */
  unlock(): void {
    const context = this.audioContext();
    if (!context) return;
    this.resume(context);
  }

  play(sound: GameSound): void {
    if (!this.enabled) return;
    try {
      const context = this.audioContext();
      const master = this.master;
      if (!context || !master) return;
      this.resume(context);
      const start = context.currentTime + 0.01;
      for (const note of notes[sound]) {
        scheduleNote(context, master, note, start);
      }
    } catch {
      // Synthesis must never interrupt gameplay.
    }
  }

  private audioContext(): AudioContext | undefined {
    if (this.context && this.master) return this.context;
    if (typeof AudioContext === 'undefined') return undefined;
    try {
      const context = new AudioContext();
      const master = context.createGain();
      master.gain.value = this.enabled ? 1 : 0;
      master.connect(context.destination);
      this.context = context;
      this.master = master;
      return context;
    } catch {
      return undefined;
    }
  }

  private resume(context: AudioContext): void {
    if (context.state !== 'suspended') return;
    void context.resume().catch(() => {
      // Autoplay policy may still block; sounds are a nice-to-have.
    });
  }
}

export const gameSounds = new GameSounds();
