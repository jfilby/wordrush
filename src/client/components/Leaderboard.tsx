import type { LeaderboardRow } from '../../shared/api';
import { formatTime } from '../lib/format';
import { Card, SectionTitle } from './ui';

type Props = {
  rows: readonly LeaderboardRow[];
  label?: string;
};

export const Leaderboard = ({ rows, label = 'Fastest solves' }: Props) => (
  <Card className="p-3 sm:p-4">
    <div className="mb-2 flex items-center justify-between gap-2">
      <SectionTitle>{label}</SectionTitle>
      <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
        top {rows.length}
      </span>
    </div>
    {rows.length === 0 ? (
      <p className="rounded-lg border border-dashed border-neutral-300 px-3 py-4 text-center text-sm text-neutral-500 dark:border-neutral-700 dark:text-neutral-400">
        No solves yet — be the first.
      </p>
    ) : (
      <ol className="flex flex-col gap-0.5">
        {rows.map((row) => (
          <li
            key={`${row.rank}-${row.username}`}
            className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors ${
              row.isCurrentUser
                ? 'bg-brand-tint font-semibold text-neutral-900 dark:bg-brand-tint-dark dark:text-neutral-50'
                : 'text-neutral-700 dark:text-neutral-300'
            }`}
          >
            <span
              className={`flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-bold ${
                row.rank === 1
                  ? 'bg-brand text-ink'
                  : row.rank <= 3
                    ? 'bg-brand/10 text-brand-text dark:bg-brand/20 ' +
                      'dark:text-brand-soft'
                    : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              {row.rank}
            </span>
            <span className="flex-1 truncate">{row.username}</span>
            {row.isCurrentUser && (
              <span
                className={
                  'rounded-full bg-brand/10 px-1.5 py-0.5 text-[10px] ' +
                  'font-bold uppercase tracking-wide text-brand-text ' +
                  'dark:bg-brand/20 dark:text-brand-soft'
                }
              >
                you
              </span>
            )}
            <span className="font-mono text-xs tabular-nums">
              {formatTime(row.elapsedMs)}
            </span>
          </li>
        ))}
      </ol>
    )}
  </Card>
);
