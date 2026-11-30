import { useEffect, useRef, useState } from 'react';
import { setButtonSoundsEnabled } from '../services/buttonSounds';
import { gameSounds } from '../services/gameSounds';

type SoundTone = 'win' | 'tie' | 'lose';

type Props = {
  gameId: string | null;
  resultTone: SoundTone | null;
};

const STORAGE_KEY = 'wordrush.sound.enabled';

const readPreference = (): boolean => {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
};

const savePreference = (enabled: boolean): void => {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Storage may be blocked, so keep the in-memory preference.
  }
};

/** Plays each lifecycle sound once and owns the sound on/off preference. */
export const useGameSounds = ({ gameId, resultTone }: Props) => {
  const [enabled, setEnabled] = useState(readPreference);
  const playedStart = useRef<string | null>(null);
  const playedResult = useRef<string | null>(null);

  useEffect(() => {
    gameSounds.setEnabled(enabled);
    setButtonSoundsEnabled(enabled);
    savePreference(enabled);
  }, [enabled]);

  useEffect(() => {
    const unlock = () => gameSounds.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    if (gameId === null || playedStart.current === gameId) return;
    playedStart.current = gameId;
    // A completed game restored on load already had its start moment.
    if (resultTone === null) gameSounds.play('start');
  }, [gameId, resultTone]);

  useEffect(() => {
    if (gameId === null || resultTone === null) return;
    const key = `${gameId}:${resultTone}`;
    if (playedResult.current === key) return;
    playedResult.current = key;
    gameSounds.play(resultTone);
  }, [gameId, resultTone]);

  const toggleSound = () => setEnabled((previous) => !previous);

  return { soundEnabled: enabled, toggleSound };
};
