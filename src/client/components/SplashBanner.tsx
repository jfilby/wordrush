import type { MouseEvent } from 'react';
import type { Difficulty } from '../../shared/difficulty';
import { DIFFICULTY_LABELS } from '../../shared/difficulty';
import { difficultyBannerStyles } from '../lib/difficulty';
import { BrandMark, Button, Eyebrow } from './ui';

type Props = {
  difficulty: Difficulty;
  onPlay: (event: MouseEvent<HTMLButtonElement>) => void;
};

/** Compact feed banner for one post difficulty. */
export const SplashBanner = ({ difficulty, onPlay }: Props) => (
  <div
    className={
      'relative flex h-full w-full touch-pan-y items-center gap-3 ' +
      'overflow-hidden px-4 py-3 text-left text-white ' +
      'sm:gap-4 sm:px-5 ' +
      difficultyBannerStyles[difficulty]
    }
  >
    <div
      aria-hidden="true"
      className={
        'pointer-events-none absolute -right-10 -top-16 size-48 ' +
        'rounded-full bg-white/10 blur-3xl'
      }
    />
    <BrandMark className="relative ring-1 ring-white/25" />
    <div className="relative min-w-0 flex-1">
      <Eyebrow tone="light">
        {`WordRush · ${DIFFICULTY_LABELS[difficulty]}`}
      </Eyebrow>
      <h1
        className={'truncate text-base font-black leading-tight tracking-tight'}
      >
        The crossword race
      </h1>
      <p className="truncate text-xs text-white/70">
        Race the clock. Challenge AI or a human.
      </p>
    </div>
    <Button
      className="relative shrink-0 px-4 text-xs ring-1 ring-white/25"
      onClick={onPlay}
    >
      Play <span aria-hidden="true">→</span>
    </Button>
  </div>
);
