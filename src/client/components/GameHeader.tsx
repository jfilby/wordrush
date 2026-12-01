import type { Difficulty } from '../../shared/difficulty';
import { DIFFICULTIES, DIFFICULTY_LABELS } from '../../shared/difficulty';
import { BrandMark, Button } from './ui';

type Props = {
  title: string;
  author: string;
  username: string;
  difficulty: Difficulty;
  switchingDifficulty: boolean;
  canSwitchDifficulty: boolean;
  onSelectDifficulty: (difficulty: Difficulty) => void;
  restarting: boolean;
  canRestart: boolean;
  onRestart: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onOpenLeaderboard: () => void;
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

const TrophyIcon = () => (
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
    <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" />
    <path d="M7 6H4v2a4 4 0 0 0 4 4M17 6h3v2a4 4 0 0 1-4 4" />
  </svg>
);

const SoundIcon = ({ muted }: { muted: boolean }) => (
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
    <path d="M11 5 6 9H3v6h3l5 4V5Z" />
    {muted ? (
      <path d="m16 9 5 6m0-6-5 6" />
    ) : (
      <>
        <path d="M15.5 8.5a5 5 0 0 1 0 7" />
        <path d="M18.5 5.5a9 9 0 0 1 0 13" />
      </>
    )}
  </svg>
);

export const GameHeader = ({
  title,
  author,
  username,
  difficulty,
  switchingDifficulty,
  canSwitchDifficulty,
  onSelectDifficulty,
  restarting,
  canRestart,
  onRestart,
  soundEnabled,
  onToggleSound,
  onOpenLeaderboard,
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
    <div
      className={
        'flex basis-full flex-wrap items-center justify-between gap-2 ' +
        'sm:basis-auto sm:justify-end'
      }
    >
      <div
        role="group"
        aria-label="Difficulty"
        aria-busy={switchingDifficulty}
        className={
          'flex items-center gap-0.5 rounded-full border border-neutral-200 ' +
          'bg-neutral-100 p-0.5 dark:border-neutral-800 ' +
          'dark:bg-neutral-900'
        }
      >
        {DIFFICULTIES.map((level) => {
          const active = level === difficulty;
          return (
            <button
              key={level}
              type="button"
              aria-pressed={active}
              disabled={!canSwitchDifficulty}
              onClick={() => onSelectDifficulty(level)}
              className={
                'rounded-full px-2.5 py-1 text-[11px] font-semibold ' +
                'transition-colors disabled:cursor-not-allowed ' +
                'disabled:opacity-50 ' +
                (active
                  ? `${difficultyStyles[level]} ring-1 ring-inset`
                  : 'text-neutral-500 hover:bg-white hover:text-neutral-900 ' +
                    'dark:text-neutral-400 dark:hover:bg-neutral-800 ' +
                    'dark:hover:text-neutral-50')
              }
            >
              {DIFFICULTY_LABELS[level]}
            </button>
          );
        })}
      </div>
      <Button
        variant="quiet"
        onClick={onOpenLeaderboard}
        aria-label="View leaderboard"
      >
        <TrophyIcon />
        <span className="hidden sm:inline">Leaderboard</span>
      </Button>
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
      <Button
        variant="quiet"
        onClick={onToggleSound}
        aria-pressed={soundEnabled}
        aria-label={soundEnabled ? 'Mute sounds' : 'Unmute sounds'}
      >
        <SoundIcon muted={!soundEnabled} />
        <span className="hidden sm:inline">
          {soundEnabled ? 'Sound on' : 'Sound off'}
        </span>
      </Button>
    </div>
  </header>
);
