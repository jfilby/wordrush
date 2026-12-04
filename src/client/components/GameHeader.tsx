import type { ReactNode } from 'react';
import type { Difficulty } from '../../shared/difficulty';
import type { StreakView } from '../../shared/streak';
import { DIFFICULTIES, DIFFICULTY_LABELS } from '../../shared/difficulty';
import { difficultyBadgeStyles } from '../lib/difficulty';
import { StreakBadge } from './Streak';
import { BrandMark } from './ui';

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
  onOpenHelp: () => void;
  streak: StreakView | null;
};

type HeaderActionProps = {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
};

const HeaderAction = ({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: HeaderActionProps) => (
  <button
    type="button"
    title={label}
    aria-label={label}
    aria-pressed={pressed}
    disabled={disabled}
    onClick={onClick}
    className={
      'inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center ' +
      'gap-1.5 rounded-full px-2 text-sm font-semibold transition-all ' +
      'duration-150 active:scale-[0.98] enabled:hover:bg-neutral-100 ' +
      'enabled:hover:text-neutral-900 disabled:cursor-not-allowed ' +
      'disabled:opacity-40 sm:min-w-0 sm:px-3 lg:px-4 ' +
      'motion-reduce:transition-none dark:text-neutral-400 ' +
      'dark:enabled:hover:bg-neutral-800 ' +
      'dark:enabled:hover:text-neutral-100'
    }
  >
    {children}
  </button>
);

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

const HelpIcon = () => (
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
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9a2.5 2.5 0 1 1 4 2c-.8.6-1.5 1-1.5 2" />
    <path d="M12 17h.01" />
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
  onOpenHelp,
  streak,
}: Props) => (
  <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <BrandMark />
      <div className="min-w-0 flex-1">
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
      <StreakBadge streak={streak} />
    </div>
    <div
      className={
        'flex basis-full flex-wrap items-center justify-between gap-2 ' +
        'sm:justify-end xl:basis-auto'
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
                'rounded-full px-2 py-1 text-[11px] font-semibold ' +
                'transition-colors sm:px-2.5 disabled:cursor-not-allowed ' +
                'disabled:opacity-50 ' +
                (active
                  ? `${difficultyBadgeStyles[level]} ring-1 ring-inset`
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
      <div className="ml-auto flex items-center gap-0.5 sm:gap-1">
        <HeaderAction label="View leaderboard" onClick={onOpenLeaderboard}>
          <TrophyIcon />
          <span className="hidden sm:inline">Leaderboard</span>
        </HeaderAction>
        <HeaderAction
          label={restarting ? 'Restarting puzzle' : 'Restart puzzle'}
          disabled={!canRestart}
          onClick={onRestart}
        >
          <RestartIcon />
          <span className="hidden sm:inline">
            {restarting ? 'Restarting…' : 'Restart'}
          </span>
        </HeaderAction>
        <HeaderAction label="How to play" onClick={onOpenHelp}>
          <HelpIcon />
          <span className="hidden sm:inline">Help</span>
        </HeaderAction>
        <HeaderAction
          label={soundEnabled ? 'Mute sounds' : 'Unmute sounds'}
          pressed={soundEnabled}
          onClick={onToggleSound}
        >
          <SoundIcon muted={!soundEnabled} />
          <span className="hidden sm:inline">
            {soundEnabled ? 'Sound on' : 'Sound off'}
          </span>
        </HeaderAction>
      </div>
    </div>
  </header>
);
