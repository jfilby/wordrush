import { formatTime } from '../lib/format';

type Props = {
  opponentName: string;
  opponentKind?: 'ai' | 'human';
  score: number;
  opponentScore: number;
  elapsedMs: number;
  turn: number;
  isJudging: boolean;
  isDealing: boolean;
  isEndingTurn: boolean;
  waitingForOpponent?: boolean;
  completed: boolean;
};

type PlayerScoreProps = {
  name: string;
  score: number;
  opponent?: boolean;
  opponentKind?: 'ai' | 'human';
  isJudging?: boolean;
};

const PlayerScore = ({
  name,
  score,
  opponent = false,
  opponentKind = 'ai',
  isJudging = false,
}: PlayerScoreProps) => {
  const label = opponent ? `${name} score` : 'Your score';
  const badge = opponent ? (opponentKind === 'human' ? 'RIVAL' : 'AI') : 'YOU';
  return (
    <div
      role="group"
      aria-label={`${label}: ${score} points`}
      className={`flex min-w-0 items-center gap-2.5 ${
        opponent ? 'justify-end text-right' : 'text-left'
      }`}
    >
      <span
        aria-hidden="true"
        className={
          'hidden size-8 shrink-0 items-center justify-center rounded-full ' +
          `text-[10px] font-black sm:flex ${
            opponent
              ? 'bg-white/10 text-brand-soft ring-1 ring-white/10'
              : 'bg-brand text-ink'
          }`
        }
      >
        {badge}
      </span>
      <div className="min-w-0">
        <p className="truncate text-[11px] font-medium text-white/60">{name}</p>
        <p className="font-mono leading-none">
          <span
            key={score}
            className={
              'text-2xl font-bold tabular-nums sm:text-3xl ' +
              (isJudging ? 'animate-judge-score' : '')
            }
          >
            {score}
          </span>
          <span className="ml-1 text-[10px] font-semibold text-white/50">
            pts
          </span>
        </p>
      </div>
    </div>
  );
};

const ClockIcon = () => (
  <svg
    aria-hidden="true"
    className="size-3"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);

export const RacePanel = ({
  opponentName,
  opponentKind = 'ai',
  score,
  opponentScore,
  elapsedMs,
  turn,
  isJudging,
  isDealing,
  isEndingTurn,
  waitingForOpponent = false,
  completed,
}: Props) => {
  const difference = score - opponentScore;
  const lead =
    difference === 0
      ? 'Scores are tied'
      : difference > 0
        ? `You lead by ${difference}`
        : `${opponentName} leads by ${Math.abs(difference)}`;
  const status = completed
    ? 'Puzzle solved'
    : isDealing && opponentKind === 'ai'
      ? 'AI is dealing…'
      : isJudging
        ? 'Judging your turn…'
        : isEndingTurn
          ? opponentKind === 'ai'
            ? 'Opponent is moving…'
            : 'Ending your turn…'
          : waitingForOpponent
            ? `${opponentName} is playing…`
            : 'Your move';

  return (
    <section
      aria-label="Race status"
      className={
        'race-card relative overflow-hidden rounded-card ' +
        'text-white shadow-card'
      }
    >
      <div
        className={
          'relative grid grid-cols-[1fr_auto_1fr] items-center gap-2 ' +
          'px-3 py-3 sm:gap-4 sm:px-5 sm:py-4'
        }
      >
        <PlayerScore name="You" score={score} isJudging={isJudging} />
        <div
          role="group"
          aria-label={`Elapsed time ${formatTime(elapsedMs)}, turn ${turn}`}
          className={
            'flex min-w-[4.75rem] flex-col items-center border-x ' +
            'border-white/10 px-2.5 sm:min-w-[6.5rem] sm:px-5'
          }
        >
          <span
            className={
              'flex items-center gap-1 text-[9px] font-bold uppercase ' +
              'tracking-[0.16em] text-white/50'
            }
          >
            <ClockIcon />
            Time
          </span>
          <span
            className={
              'mt-1 font-mono text-lg font-bold tabular-nums sm:text-xl'
            }
          >
            {formatTime(elapsedMs)}
          </span>
          <span
            className={
              'mt-0.5 text-[9px] font-semibold uppercase tracking-wider ' +
              'text-brand-soft'
            }
          >
            Turn {String(turn).padStart(2, '0')}
          </span>
        </div>
        <PlayerScore
          name={opponentName}
          score={opponentScore}
          opponent
          opponentKind={opponentKind}
          isJudging={isJudging}
        />
      </div>
      <div
        className={
          'relative flex items-center justify-between gap-3 border-t ' +
          'border-white/10 bg-black/10 px-3 py-2 text-[11px] sm:px-5'
        }
      >
        <span
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="flex items-center gap-1.5 font-semibold"
        >
          <span
            aria-hidden="true"
            className={`size-1.5 rounded-full ${
              completed
                ? 'bg-emerald-400'
                : isJudging || isEndingTurn || waitingForOpponent
                  ? 'animate-pulse bg-brand-soft'
                  : 'bg-emerald-400'
            }`}
          />
          {status}
        </span>
        <span className="truncate text-white/55">{lead}</span>
      </div>
    </section>
  );
};
