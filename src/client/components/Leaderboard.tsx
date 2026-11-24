import type { LeaderboardRow } from '../../shared/api';
import { formatTime } from '../lib/format';
import { Card, SectionTitle } from './ui';

type Props = {
  rows: readonly LeaderboardRow[];
  label?: string;
};

const TrophyIcon = () => (
  <svg
    aria-hidden="true"
    className="size-3.5 text-brand-text dark:text-brand-soft"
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

export const Leaderboard = ({ rows, label = 'Fastest solves' }: Props) => (
  <Card className="p-3 sm:p-4">
    <div className="mb-3 flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <TrophyIcon />
        <SectionTitle>{label}</SectionTitle>
      </div>
      {rows.length > 0 && (
        <span
          className={
            'text-[10px] font-semibold uppercase tracking-wider ' +
            'text-neutral-500 dark:text-neutral-400'
          }
        >
          Top {rows.length}
        </span>
      )}
    </div>
    {rows.length === 0 ? (
      <p
        className={
          'rounded-lg border border-dashed border-neutral-300 px-3 ' +
          'py-5 text-center text-sm text-neutral-500 ' +
          'dark:border-neutral-700 dark:text-neutral-400'
        }
      >
        No solves yet — set the first time.
      </p>
    ) : (
      <ol className="flex flex-col gap-1">
        {rows.map((row) => (
          <li
            key={`${row.rank}-${row.username}`}
            className={
              'flex items-center gap-2.5 rounded-lg px-2 py-2 text-sm ' +
              (row.isCurrentUser
                ? 'bg-brand-tint font-semibold text-ink ' +
                  'ring-1 ring-brand/15 ring-inset ' +
                  'dark:bg-brand-tint-dark dark:text-neutral-50'
                : 'text-neutral-600 dark:text-neutral-300')
            }
          >
            <span
              className={
                'flex size-6 shrink-0 items-center justify-center ' +
                'rounded-md font-mono text-xs font-bold ' +
                `${
                  row.rank === 1
                    ? 'bg-brand text-ink shadow-sm'
                    : row.rank <= 3
                      ? 'bg-brand/10 text-brand-text dark:bg-brand/20 ' +
                        'dark:text-brand-soft'
                      : 'text-neutral-500 dark:text-neutral-400'
                }`
              }
            >
              {row.rank}
            </span>
            <span className="min-w-0 flex-1 truncate">{row.username}</span>
            {row.isCurrentUser && (
              <span
                className={
                  'rounded-full bg-brand/10 px-1.5 py-0.5 text-[10px] ' +
                  'font-bold uppercase tracking-wide text-brand-text ' +
                  'dark:bg-brand/20 dark:text-brand-soft'
                }
              >
                You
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
