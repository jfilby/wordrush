import type { LeaderboardRow } from '../../shared/api';
import { formatTime } from '../lib/format';

type Props = {
  rows: readonly LeaderboardRow[];
};

export const Leaderboard = ({ rows }: Props) => (
  <section className="rounded-xl border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900">
    <h2 className="mb-2 text-xs font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
      Fastest solves
    </h2>
    {rows.length === 0 ? (
      <p className="text-sm text-neutral-500 dark:text-neutral-400">
        No solves yet — be the first.
      </p>
    ) : (
      <ol className="flex flex-col">
        {rows.map((row) => (
          <li
            key={`${row.rank}-${row.username}`}
            className={`flex items-center gap-2 rounded px-2 py-1 text-sm ${
              row.isCurrentUser
                ? 'bg-orange-100 font-semibold dark:bg-orange-950'
                : ''
            }`}
          >
            <span className="w-5 text-right text-neutral-500 dark:text-neutral-400">
              {row.rank}
            </span>
            <span className="flex-1 truncate">{row.username}</span>
            <span className="font-mono tabular-nums">
              {formatTime(row.elapsedMs)}
            </span>
          </li>
        ))}
      </ol>
    )}
  </section>
);
