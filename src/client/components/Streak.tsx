import type { StreakDay, StreakView } from '../../shared/streak';
import { Card, SectionTitle } from './ui';

const WEEKDAY_INITIALS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const weekdayInitial = (date: string): string => {
  const time = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(time)) return '';
  return WEEKDAY_INITIALS[new Date(time).getUTCDay()] ?? '';
};

const streakCopy = (streak: StreakView): string => {
  if (streak.playedToday) {
    return 'Today’s game is done. Come back tomorrow to keep it going.';
  }
  if (streak.currentStreak > 0) {
    return 'Play today to extend your streak.';
  }
  if (streak.bestStreak > 0) {
    return 'Play today to start a new streak.';
  }
  return 'Complete a game to start your streak.';
};

const ariaLabel = (streak: StreakView): string =>
  `Current streak ${streak.currentStreak} ${
    streak.currentStreak === 1 ? 'day' : 'days'
  }. Best streak ${streak.bestStreak} ${
    streak.bestStreak === 1 ? 'day' : 'days'
  }.`;

/** Compact indicator for the game header. */
export const StreakBadge = ({ streak }: { streak: StreakView | null }) => {
  if (streak === null) return null;
  const active = streak.currentStreak > 0;
  return (
    <span
      title={`Best streak: ${streak.bestStreak}`}
      aria-label={ariaLabel(streak)}
      className={
        'inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full ' +
        'border px-2.5 py-1 text-xs font-bold tabular-nums ' +
        (active
          ? 'border-brand/30 bg-brand-tint text-ink ' +
            'dark:border-brand/30 dark:bg-brand-tint-dark ' +
            'dark:text-neutral-50'
          : 'border-neutral-200 bg-neutral-100 text-neutral-500 ' +
            'dark:border-neutral-800 dark:bg-neutral-900 ' +
            'dark:text-neutral-400')
      }
    >
      <span aria-hidden="true">🔥</span>
      <span>{streak.currentStreak}</span>
    </span>
  );
};

const DayDot = ({ day, today }: { day: StreakDay; today: boolean }) => (
  <li
    title={`${day.date} · ${day.played ? 'played' : 'no game'}`}
    aria-label={`${day.date}: ${day.played ? 'played' : 'no game'}`}
    className={
      'flex size-7 items-center justify-center rounded-full text-[10px] ' +
      'font-bold uppercase ' +
      (day.played
        ? 'bg-brand text-ink'
        : 'bg-neutral-100 text-neutral-400 dark:bg-neutral-800 ' +
          'dark:text-neutral-500') +
      (today
        ? ' ring-2 ring-brand/50 ring-offset-1 ' +
          'dark:ring-offset-neutral-900'
        : '')
    }
  >
    {weekdayInitial(day.date)}
  </li>
);

type Props = {
  streak: StreakView | null;
  loading: boolean;
  error: boolean;
};

/** Stats card that sits beside the game on larger screens. */
export const StreakCard = ({ streak, loading, error }: Props) => (
  <Card className="p-3 sm:p-4">
    <div className="mb-2 flex items-center gap-2">
      <span aria-hidden="true" className="text-sm">
        🔥
      </span>
      <SectionTitle>Daily streak</SectionTitle>
    </div>
    {streak === null ? (
      <p
        className={
          'text-xs leading-relaxed text-neutral-500 ' +
          'dark:text-neutral-400'
        }
      >
        {loading
          ? 'Loading your streak…'
          : error
            ? 'Streak stats are temporarily unavailable.'
            : 'Complete a game to start your streak.'}
      </p>
    ) : (
      <>
        <div className="flex items-baseline gap-3">
          <p
            className={
              'text-2xl font-black tabular-nums text-ink ' +
              'dark:text-neutral-50'
            }
            aria-label={ariaLabel(streak)}
          >
            <span aria-hidden="true" className="mr-1">
              🔥
            </span>
            {streak.currentStreak}
            <span
              className={
                'ml-1 text-xs font-bold uppercase tracking-wider ' +
                'text-neutral-500 dark:text-neutral-400'
              }
            >
              {streak.currentStreak === 1 ? 'day' : 'days'}
            </span>
          </p>
          <p
            className={
              'ml-auto text-[11px] font-semibold text-neutral-500 ' +
              'dark:text-neutral-400'
            }
          >
            Best streak{' '}
            <span className="tabular-nums text-ink dark:text-neutral-100">
              {streak.bestStreak}
            </span>
          </p>
        </div>
        <p
          className={
            'mt-1 text-xs leading-relaxed text-neutral-500 ' +
            'dark:text-neutral-400'
          }
        >
          {streakCopy(streak)}
        </p>
        <p
          className={
            'mt-3 text-[10px] font-bold uppercase tracking-wider ' +
            'text-neutral-400 dark:text-neutral-500'
          }
        >
          Last 7 days
        </p>
        <ul
          aria-label="Activity over the last seven days"
          className="mt-1.5 flex items-center justify-between gap-1"
        >
          {streak.days.map((day) => (
            <DayDot
              key={day.date}
              day={day}
              today={day.date === streak.today}
            />
          ))}
        </ul>
      </>
    )}
  </Card>
);
