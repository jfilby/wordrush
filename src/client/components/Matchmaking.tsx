import type { Difficulty } from '../../shared/difficulty';
import { DIFFICULTY_LABELS } from '../../shared/difficulty';
import { formatTime } from '../lib/format';
import { BrandMark, Button, Card, Eyebrow } from './ui';

type GameMode = 'ai' | 'human';

type GameModeSwitchProps = {
  mode: 'ai' | 'waiting' | 'human';
  disabled?: boolean;
  switching?: boolean;
  onSelect: (mode: GameMode) => void;
};

const modeOptions: { mode: GameMode; label: string }[] = [
  { mode: 'ai', label: 'VS AI' },
  { mode: 'human', label: 'VS HUMAN' },
];

export const GameModeSwitch = ({
  mode,
  disabled = false,
  switching = false,
  onSelect,
}: GameModeSwitchProps) => {
  const selectedMode = mode === 'ai' ? 'ai' : 'human';
  const isDisabled = disabled || switching;
  return (
    <div
      role="group"
      aria-label="Game mode"
      aria-busy={switching}
      className={
        'flex items-center gap-0.5 rounded-full border border-neutral-200 ' +
        'bg-neutral-100 p-0.5 dark:border-neutral-800 ' +
        'dark:bg-neutral-900'
      }
    >
      {modeOptions.map((option) => {
        const active = selectedMode === option.mode;
        return (
          <button
            key={option.mode}
            type="button"
            aria-pressed={active}
            disabled={isDisabled}
            onClick={() => onSelect(option.mode)}
            className={
              'rounded-full px-3 py-1.5 text-xs font-semibold ' +
              'transition-colors disabled:cursor-not-allowed ' +
              'disabled:opacity-50 ' +
              (active
                ? 'bg-white text-brand-text shadow-sm ring-1 ring-inset ' +
                  'ring-neutral-200 dark:bg-neutral-800 dark:text-brand-soft ' +
                  'dark:ring-neutral-700'
                : 'text-neutral-500 hover:bg-white hover:text-neutral-900 ' +
                  'dark:text-neutral-400 dark:hover:bg-neutral-800 ' +
                  'dark:hover:text-neutral-50')
            }
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
};

type MatchmakingPanelProps = {
  difficulty: Difficulty;
  joinedAt: number;
  now: number;
  cancelling?: boolean;
  onCancel: () => void;
  onBackToAi: () => void;
};

export const MatchmakingPanel = ({
  difficulty,
  joinedAt,
  now,
  cancelling = false,
  onCancel,
  onBackToAi,
}: MatchmakingPanelProps) => {
  const waitTime = formatTime(now - joinedAt);
  const description =
    `Another player on this post at ${DIFFICULTY_LABELS[difficulty]} ` +
    'difficulty will pair with you automatically.';
  return (
    <Card className="mx-auto w-full max-w-lg p-6 text-center sm:p-8">
      <div className="flex flex-col items-center">
        <BrandMark className="mx-auto size-12" />
        <Eyebrow className="mt-4">Human matchmaking</Eyebrow>
        <h2
          className={
            'mt-1 text-2xl font-black tracking-tight text-ink ' +
            'dark:text-neutral-50'
          }
        >
          Finding a human opponent
        </h2>
        <p
          className={
            'mx-auto mt-2 max-w-md text-sm leading-6 text-neutral-600 ' +
            'dark:text-neutral-400'
          }
        >
          {description}
        </p>
        <div className="my-6 flex items-center justify-center gap-2">
          <span
            aria-hidden="true"
            className="size-2 animate-pulse rounded-full bg-brand"
          />
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={
              'font-mono text-lg font-bold tabular-nums text-ink ' +
              'dark:text-neutral-100'
            }
          >
            {`Waiting for ${waitTime}`}
          </p>
        </div>
        <div className="flex flex-col items-center gap-1">
          <Button
            onClick={onCancel}
            disabled={cancelling}
            aria-busy={cancelling}
            className="min-w-32"
          >
            {cancelling ? 'Cancelling…' : 'Cancel'}
          </Button>
          <Button variant="quiet" onClick={onBackToAi} disabled={cancelling}>
            Back to AI game
          </Button>
        </div>
      </div>
    </Card>
  );
};

type MatchEndedPanelProps = {
  status: 'abandoned' | 'completed';
  opponentName: string;
  onFindAgain: () => void;
  onBackToAi: () => void;
  disabled?: boolean;
};

export const MatchEndedPanel = ({
  status,
  opponentName,
  onFindAgain,
  onBackToAi,
  disabled = false,
}: MatchEndedPanelProps) => {
  const abandoned = status === 'abandoned';
  const heading = abandoned ? 'Your opponent left the match' : 'Match complete';
  const description = abandoned
    ? `${opponentName} is no longer in this match.`
    : `Your match with ${opponentName} is complete.`;
  return (
    <Card className="mx-auto w-full max-w-lg p-6 text-center sm:p-8">
      <div className="flex flex-col items-center">
        <BrandMark className="mx-auto size-12" />
        <Eyebrow className="mt-4">
          {abandoned ? 'Match ended' : 'Human match'}
        </Eyebrow>
        <h2
          className={
            'mt-1 text-2xl font-black tracking-tight text-ink ' +
            'dark:text-neutral-50'
          }
        >
          {heading}
        </h2>
        <p
          className={
            'mt-2 text-sm leading-6 text-neutral-600 ' + 'dark:text-neutral-400'
          }
        >
          {description}
        </p>
        <div className="mt-6 flex flex-col items-center gap-2 sm:flex-row">
          <Button onClick={onFindAgain} disabled={disabled}>
            Find another opponent
          </Button>
          <Button variant="quiet" onClick={onBackToAi} disabled={disabled}>
            Back to AI game
          </Button>
        </div>
      </div>
    </Card>
  );
};
