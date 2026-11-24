import type { Difficulty } from '../../shared/difficulty';
import { DIFFICULTY_LABELS } from '../../shared/difficulty';
import { BrandMark, Button } from './ui';

type Props = {
  title: string;
  author: string;
  username: string;
  difficulty: Difficulty;
  restarting: boolean;
  canRestart: boolean;
  onRestart: () => void;
};

const difficultyStyles: Record<Difficulty, string> = {
  easy:
    'bg-emerald-50 text-emerald-700 ring-emerald-200 ' +
    'dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900',
  medium:
    'bg-amber-50 text-amber-700 ring-amber-200 ' +
    'dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-900',
  hard:
    'bg-rose-50 text-rose-700 ring-rose-200 ' +
    'dark:bg-rose-950 dark:text-rose-300 dark:ring-rose-900',
};

const RestartIcon = () => (
  <svg
    aria-hidden="true"
    className="size-4"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
  </svg>
);

export const GameHeader = ({
  title,
  author,
  username,
  difficulty,
  restarting,
  canRestart,
  onRestart,
}: Props) => (
  <header className="flex flex-wrap items-center gap-3">
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <BrandMark />
      <div className="min-w-0">
        <p
          className={
            'text-[10px] font-bold uppercase tracking-[0.2em] ' +
            'text-brand-text dark:text-brand-soft'
          }
        >
          Crossword race
        </p>
        <h1
          className={
            'break-words text-xl font-black leading-tight tracking-tight ' +
            'text-ink sm:text-2xl dark:text-neutral-50'
          }
        >
          {title}
        </h1>
        <p
          className={
            'mt-0.5 truncate text-xs text-neutral-500 ' +
            'dark:text-neutral-400'
          }
        >
          By {author}
          <span
            aria-hidden="true"
            className="mx-1.5 text-neutral-300 dark:text-neutral-700"
          >
            •
          </span>
          u/{username || 'anonymous'}
        </p>
      </div>
    </div>
    <div className="flex items-center gap-2">
      <span
        aria-label={`Difficulty: ${DIFFICULTY_LABELS[difficulty]}`}
        className={
          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ' +
          'text-xs font-semibold ring-1 ring-inset ' +
          difficultyStyles[difficulty]
        }
      >
        <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
        {DIFFICULTY_LABELS[difficulty]}
      </span>
      <Button
        variant="quiet"
        onClick={onRestart}
        disabled={!canRestart}
        aria-label={restarting ? 'Restarting puzzle' : 'Restart puzzle'}
      >
        <RestartIcon />
        <span className="hidden sm:inline">
          {restarting ? 'Restarting…' : 'Restart'}
        </span>
      </Button>
    </div>
  </header>
);
