import { useCallback, useEffect, useRef, useState } from 'react';
import type { Difficulty } from '../../shared/difficulty';
import { DIFFICULTIES, DIFFICULTY_LABELS } from '../../shared/difficulty';
import type {
  TournamentResponse,
  TournamentRow,
} from '../../shared/tournament';
import {
  isTournamentResponse,
  tournamentDateRange,
} from '../../shared/tournament';
import { formatRemaining } from '../lib/format';

type Props = {
  open: boolean;
  difficulty: Difficulty;
  initialWeek: string | null;
  onDifficultyChange: (difficulty: Difficulty) => void;
  onClose: () => void;
};

const TrophyIcon = () => (
  <svg
    aria-hidden="true"
    className="size-5 text-brand-text dark:text-brand-soft"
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

const CloseIcon = () => (
  <svg
    aria-hidden="true"
    className="size-4"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
  >
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>
);

const rankClass = (rank: number): string =>
  rank === 1
    ? 'bg-brand text-ink shadow-sm'
    : rank <= 3
      ? 'bg-brand/10 text-brand-text dark:bg-brand/20 dark:text-brand-soft'
      : 'text-neutral-500 dark:text-neutral-400';

const Row = ({ row, tied }: { row: TournamentRow; tied: boolean }) => (
  <tr
    className={
      'border-t border-neutral-100 dark:border-neutral-800 ' +
      (row.isCurrentUser
        ? 'bg-brand-tint font-semibold text-ink dark:bg-brand-tint-dark ' +
          'dark:text-neutral-50'
        : 'text-neutral-600 dark:text-neutral-300')
    }
  >
    <td className="px-2 py-2.5">
      <span
        className={
          'flex size-6 items-center justify-center rounded-md font-mono ' +
          `text-xs font-bold ${rankClass(row.rank)}`
        }
      >
        {row.rank}
      </span>
    </td>
    <td className="px-2 py-2.5">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate">u/{row.username}</span>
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
        {tied && (
          <span
            className={
              'rounded-full bg-neutral-100 px-1.5 py-0.5 text-[10px] ' +
              'font-bold uppercase tracking-wide text-neutral-500 ' +
              'dark:bg-neutral-800 dark:text-neutral-400'
            }
          >
            Tied
          </span>
        )}
        <span className="sr-only">
          {row.firstPlaceFinishes} first-place finishes and{' '}
          {row.secondPlaceFinishes} second-place finishes.
        </span>
      </span>
    </td>
    <td className="px-2 py-2.5 text-right font-mono text-xs tabular-nums">
      {row.totalPoints}
    </td>
    <td className="px-2 py-2.5 text-right font-mono text-xs tabular-nums">
      {row.gamesCompleted}/7
    </td>
  </tr>
);

export const TournamentOverlay = ({
  open,
  difficulty,
  initialWeek,
  onDifficultyChange,
  onClose,
}: Props) => {
  const [data, setData] = useState<TournamentResponse | null>(null);
  const [week, setWeek] = useState<string | null>(initialWeek);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [serverOffset, setServerOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [retry, setRetry] = useState(0);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const requestRef = useRef(0);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const load = useCallback(
    async (level: Difficulty, targetWeek: string | null, silent: boolean) => {
      const request = requestRef.current + 1;
      requestRef.current = request;
      if (!silent) {
        setLoading(true);
        setData(null);
      }
      setError(null);
      try {
        const params = new URLSearchParams({ difficulty: level });
        if (targetWeek !== null) params.set('week', targetWeek);
        const response = await fetch(`/api/tournament?${params.toString()}`);
        const body: unknown = await response.json();
        if (requestRef.current !== request) return;
        if (response.status === 404) {
          setError('That tournament week was not found.');
          return;
        }
        if (!response.ok || !isTournamentResponse(body)) {
          setError('Could not load the tournament.');
          return;
        }
        setData(body);
        setServerOffset(body.serverNow - Date.now());
      } catch (failure) {
        if (requestRef.current !== request) return;
        console.error('Tournament load failed', failure);
        setError('Could not load the tournament.');
      } finally {
        if (requestRef.current === request) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      void load(difficulty, week, false);
    }, 0);
    return () => clearTimeout(timer);
  }, [difficulty, load, open, retry, week]);

  useEffect(() => {
    if (!open) return;
    restoreRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const panel = panelRef.current;
      if (panel === null) return;
      const focusable = [...panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input, select, textarea, ' +
          '[tabindex]:not([tabindex="-1"])'
      )].filter((element) => !element.hasAttribute('aria-hidden'));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (first === undefined || last === undefined) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      restoreRef.current?.focus();
    };
  }, [onClose, open]);

  useEffect(() => {
    if (
      !open ||
      (data?.tournament.phase !== 'active' &&
        data?.tournament.phase !== 'finalizing')
    ) {
      return;
    }
    const timer = setInterval(() => {
      if (document.hidden) return;
      void load(difficulty, week, true);
    }, 60_000);
    return () => clearInterval(timer);
  }, [data?.tournament.phase, difficulty, load, open, week]);

  if (!open) return null;

  const rows = data?.rows ?? [];
  const viewer = data?.viewer ?? null;
  const viewerInRows =
    viewer === null ? false : rows.some((row) => row.isCurrentUser);
  const rankCounts = new Map<number, number>();
  for (const row of rows) {
    rankCounts.set(row.rank, (rankCounts.get(row.rank) ?? 0) + 1);
  }
  if (viewer !== null && !viewerInRows) {
    rankCounts.set(viewer.rank, (rankCounts.get(viewer.rank) ?? 0) + 1);
  }
  const remaining =
    data === null ? 0 : data.tournament.endAt - (now + serverOffset);
  const history = data?.history ?? [];
  const weekOptions = history.map((item) => ({
    value: item.tournament.weekStart,
    label: tournamentDateRange(
      item.tournament.weekStart,
      item.tournament.weekEnd
    ),
  }));
  if (week !== null && !weekOptions.some((item) => item.value === week)) {
    weekOptions.unshift({ value: week, label: week });
  }
  const phaseText =
    data?.tournament.phase === 'active'
      ? `Live standings · ends in ${formatRemaining(remaining)}`
      : data?.tournament.phase === 'finalizing'
        ? 'Finalizing final standings…'
        : data?.tournament.phase === 'final'
          ? 'Final standings'
          : '';
  const announcement =
    data === null
      ? ''
      : `${data.tournament.name}. ` +
        (data.tournament.phase === 'active'
          ? 'Live standings'
          : data.tournament.phase === 'finalizing'
            ? 'Finalizing final standings'
            : 'Final standings') +
        ` Updated ${new Date(data.updatedAt).toLocaleTimeString()}.`;

  return (
    <div
      className={
        'fixed inset-0 z-50 flex items-end justify-center bg-ink/50 ' +
        'backdrop-blur-sm sm:items-center sm:p-4'
      }
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tournament-title"
        className={
          'flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden ' +
          'rounded-t-2xl border border-neutral-200 bg-white shadow-card ' +
          'sm:rounded-card dark:border-neutral-800 dark:bg-neutral-900'
        }
      >
        <div
          className={
            'flex items-center gap-3 border-b border-neutral-200 px-4 ' +
            'py-3 dark:border-neutral-800'
          }
        >
          <TrophyIcon />
          <div className="min-w-0 flex-1">
            <p
              className={
                'text-[10px] font-bold uppercase tracking-[0.2em] ' +
                'text-brand-text dark:text-brand-soft'
              }
            >
              Human vs Human
            </p>
            <h2
              id="tournament-title"
              className={
                'text-lg font-black tracking-tight text-ink ' +
                'dark:text-neutral-50'
              }
            >
              Weekly tournament
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close tournament"
            className={
              'inline-flex min-h-9 items-center justify-center rounded-full ' +
              'px-3 text-neutral-500 transition-colors ' +
              'hover:bg-neutral-100 hover:text-neutral-900 ' +
              'dark:text-neutral-400 dark:hover:bg-neutral-800 ' +
              'dark:hover:text-neutral-100'
            }
          >
            <CloseIcon />
          </button>
        </div>

        <div className="flex flex-col gap-3 px-4 py-3">
          <div
            role="group"
            aria-label="Tournament difficulty"
            className="flex items-center gap-1"
          >
            {DIFFICULTIES.map((level) => {
              const active = level === difficulty;
              return (
                <button
                  key={level}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onDifficultyChange(level)}
                  className={
                    'flex-1 rounded-full px-2.5 py-1.5 text-[11px] ' +
                    'font-semibold transition-colors ' +
                    (active
                      ? 'bg-ink text-white dark:bg-neutral-100 ' +
                        'dark:text-neutral-900'
                      : 'bg-neutral-100 text-neutral-500 ' +
                        'hover:text-neutral-900 dark:bg-neutral-950 ' +
                        'dark:text-neutral-400 ' +
                        'dark:hover:text-neutral-100')
                  }
                >
                  {DIFFICULTY_LABELS[level]}
                </button>
              );
            })}
          </div>

          <label
            className={
              'flex items-center gap-2 text-[11px] font-semibold ' +
              'text-neutral-500 dark:text-neutral-400'
            }
          >
            Week
            <select
              value={week ?? ''}
              onChange={(event) =>
                setWeek(event.target.value === '' ? null : event.target.value)
              }
              className={
                'min-h-8 flex-1 rounded-lg border border-neutral-200 ' +
                'bg-white px-2 text-xs text-neutral-800 ' +
                'dark:border-neutral-700 dark:bg-neutral-950 ' +
                'dark:text-neutral-100'
              }
            >
              <option value="">Current week</option>
              {weekOptions.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>

          {data !== null && (
            <div>
              <p className="text-sm font-bold text-ink dark:text-neutral-50">
                {data.tournament.name}
              </p>
              <p
                className={
                  'mt-0.5 text-[11px] font-medium text-neutral-500 ' +
                  'dark:text-neutral-400'
                }
              >
                {phaseText}
              </p>
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5">
          {error !== null && (
            <div
              role="alert"
              className={
                'mb-3 rounded-lg border border-red-300 bg-red-50 px-3 ' +
                'py-2 text-sm text-red-800 dark:border-red-800 ' +
                'dark:bg-red-950 dark:text-red-100'
              }
            >
              {error}
              <button
                type="button"
                onClick={() => setRetry((value) => value + 1)}
                className="ml-2 font-bold underline"
              >
                Retry
              </button>
            </div>
          )}

          {loading && data === null ? (
            <div aria-hidden="true" className="flex flex-col gap-2">
              {Array.from({ length: 5 }, (_, index) => (
                <div
                  key={index}
                  className={
                    'h-11 animate-pulse rounded-lg bg-neutral-100 ' +
                    'dark:bg-neutral-800'
                  }
                />
              ))}
            </div>
          ) : data === null ? null : rows.length === 0 ? (
            <p
              className={
                'rounded-lg border border-dashed border-neutral-300 px-4 ' +
                'py-8 text-center text-sm text-neutral-500 ' +
                'dark:border-neutral-700 dark:text-neutral-400'
              }
            >
              {data.tournament.phase === 'final'
                ? 'No qualifiers this week.'
                : 'No qualifying human matches yet. Play vs human to join.'}
            </p>
          ) : (
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr
                  className={
                    'text-[10px] font-bold uppercase tracking-widest ' +
                    'text-neutral-400 dark:text-neutral-500'
                  }
                >
                  <th scope="col" className="px-2 pb-1 text-left">
                    #
                  </th>
                  <th scope="col" className="px-2 pb-1 text-left">
                    Player
                  </th>
                  <th scope="col" className="px-2 pb-1 text-right">
                    Points
                  </th>
                  <th scope="col" className="px-2 pb-1 text-right">
                    Games
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <Row
                    key={`${row.rank}-${row.username}`}
                    row={row}
                    tied={(rankCounts.get(row.rank) ?? 0) > 1}
                  />
                ))}
                {viewer !== null && !viewerInRows && (
                  <>
                    <tr>
                      <td
                        colSpan={4}
                        className={
                          'pt-3 text-[10px] font-bold uppercase ' +
                          'tracking-widest text-neutral-400 ' +
                          'dark:text-neutral-500'
                        }
                      >
                        Your position
                      </td>
                    </tr>
                    <Row
                      row={viewer}
                      tied={(rankCounts.get(viewer.rank) ?? 0) > 1}
                    />
                  </>
                )}
              </tbody>
            </table>
          )}

          {viewer === null && data !== null && !loading && (
            <p
              role="status"
              className={
                'mt-3 rounded-lg border border-neutral-200 bg-neutral-50 ' +
                'px-3 py-2 text-xs font-semibold text-neutral-600 ' +
                'dark:border-neutral-800 dark:bg-neutral-950 ' +
                'dark:text-neutral-300'
              }
            >
              {data.tournament.phase === 'final'
                ? 'No entry in this tournament.'
                : 'Play a human match to enter this tournament.'}
            </p>
          )}

          {history.length > 0 && (
            <div
              className={
                'mt-4 border-t border-neutral-200 pt-3 ' +
                'dark:border-neutral-800'
              }
            >
              <p
                className={
                  'mb-2 text-[10px] font-bold uppercase tracking-widest ' +
                  'text-neutral-400 dark:text-neutral-500'
                }
              >
                Previous weeks
              </p>
              <div className="flex flex-col gap-1">
                {history.map((item) => {
                  const winners = item.winners
                    .map(
                      (winner) =>
                        `u/${winner.username} · ${winner.totalPoints} pts`
                    )
                    .join(', ');
                  return (
                    <button
                      key={item.tournament.id}
                      type="button"
                      aria-current={
                        week === item.tournament.weekStart
                          ? 'page'
                          : undefined
                      }
                      onClick={() => setWeek(item.tournament.weekStart)}
                      className={
                        'flex items-center justify-between gap-2 rounded-lg ' +
                        'px-2 py-2 text-left text-xs text-neutral-600 ' +
                        'hover:bg-neutral-100 dark:text-neutral-300 ' +
                        'dark:hover:bg-neutral-800'
                      }
                    >
                      <span className="font-semibold">
                        {tournamentDateRange(
                          item.tournament.weekStart,
                          item.tournament.weekEnd
                        )}
                      </span>
                      <span
                        className={
                          'truncate text-neutral-500 ' +
                          'dark:text-neutral-400'
                        }
                      >
                        {winners}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <p role="status" aria-live="polite" className="sr-only">
            {announcement}
          </p>
          <p
            className={
              'mt-3 text-[11px] text-neutral-400 dark:text-neutral-500'
            }
          >
            {data === null
              ? ''
              : `Updated ${new Date(data.updatedAt).toLocaleTimeString()}`}
          </p>
        </div>
      </div>
    </div>
  );
};
