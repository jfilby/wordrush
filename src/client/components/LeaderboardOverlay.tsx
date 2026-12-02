import { useCallback, useEffect, useRef, useState } from 'react';
import type { Difficulty } from '../../shared/difficulty';
import { DIFFICULTIES, DIFFICULTY_LABELS } from '../../shared/difficulty';
import type {
  GlobalLeaderboardResponse,
  GlobalLeaderboardRow,
  ViewerResult,
} from '../../shared/leaderboard';
import { isGlobalLeaderboardResponse } from '../../shared/leaderboard';
import { formatTime } from '../lib/format';

type Props = {
  open: boolean;
  difficulty: Difficulty;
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

const Row = ({
  row,
  compact = false,
}: {
  row: GlobalLeaderboardRow;
  compact?: boolean;
}) => (
  <li
    className={
      'flex items-center gap-2.5 rounded-lg px-2 py-2 text-sm ' +
      (row.isCurrentUser
        ? 'bg-brand-tint font-semibold text-ink ring-1 ring-brand/15 ' +
          'ring-inset dark:bg-brand-tint-dark dark:text-neutral-50'
        : 'text-neutral-600 dark:text-neutral-300') +
      (compact ? ' mt-1' : '')
    }
  >
    <span
      className={
        'flex size-6 shrink-0 items-center justify-center rounded-md ' +
        'font-mono text-xs font-bold ' +
        (row.rank === null ? 'text-neutral-400' : rankClass(row.rank))
      }
    >
      {row.rank ?? '–'}
    </span>
    <span className="min-w-0 flex-1 truncate">u/{row.username}</span>
    {row.isCurrentUser && (
      <span
        className={
          'rounded-full bg-brand/10 px-1.5 py-0.5 text-[10px] font-bold ' +
          'uppercase tracking-wide text-brand-text dark:bg-brand/20 ' +
          'dark:text-brand-soft'
        }
      >
        You
      </span>
    )}
    <span className="font-mono text-xs tabular-nums">
      {formatTime(row.stats.bestTimeMs)}
    </span>
  </li>
);

const outcomeCopy = (viewer: ViewerResult): string => {
  if (viewer.outcome === 'unfinished') return 'Not finished yet';
  const label =
    viewer.outcome === 'win'
      ? 'Win'
      : viewer.outcome === 'draw'
        ? 'Draw'
        : 'Loss';
  const score = viewer.score === null ? '' : ` · you ${viewer.score}`;
  const time =
    viewer.elapsedMs === null ? '' : ` · ${formatTime(viewer.elapsedMs)}`;
  const target =
    viewer.opponentScore === null
      ? ''
      : ` · target ${viewer.opponentScore}`;
  return `${label}${score}${time}${target}`;
};

/** Global Human vs AI leaderboard overlay. */
export const LeaderboardOverlay = ({
  open,
  difficulty,
  onDifficultyChange,
  onClose,
}: Props) => {
  const [data, setData] = useState<GlobalLeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async (level: Difficulty) => {
    const request = requestRef.current + 1;
    requestRef.current = request;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        category: 'ai',
        period: 'daily',
        difficulty: level,
      });
      const response = await fetch(`/api/leaderboard?${params.toString()}`);
      const body: unknown = await response.json();
      if (requestRef.current !== request) return;
      if (!response.ok || !isGlobalLeaderboardResponse(body)) {
        setError('Could not load the leaderboard.');
        return;
      }
      setData(body);
    } catch (failure) {
      if (requestRef.current !== request) return;
      console.error('Leaderboard load failed', failure);
      setError('Could not load the leaderboard.');
    } finally {
      if (requestRef.current === request) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      setData(null);
      void load(difficulty);
    }, 0);
    return () => clearTimeout(timer);
  }, [difficulty, load, open]);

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

  if (!open) return null;

  const rows = data?.rows ?? [];
  const viewerRow = data?.viewerRow ?? null;
  const viewerResult = data?.viewerResult ?? null;
  const viewerInRows =
    viewerRow === null
      ? false
      : rows.some((row) => row.isCurrentUser);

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
        aria-labelledby="leaderboard-title"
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
              Global rankings
            </p>
            <h2
              id="leaderboard-title"
              className={
                'text-lg font-black tracking-tight text-ink ' +
                'dark:text-neutral-50'
              }
            >
              Human vs AI
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close leaderboard"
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
            aria-label="Leaderboard period"
            className="flex items-center gap-1"
          >
            <span
              className={
                'rounded-full bg-ink px-3 py-1 text-[11px] font-bold ' +
                'text-white dark:bg-neutral-100 dark:text-neutral-900'
              }
            >
              Daily
            </span>
            {['Weekly', 'All-time'].map((period) => (
              <button
                key={period}
                type="button"
                disabled
                title="Coming soon"
                className={
                  'rounded-full px-3 py-1 text-[11px] font-semibold ' +
                  'text-neutral-400 opacity-60 dark:text-neutral-500'
                }
              >
                {period}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Leaderboard difficulty"
            className={
              'flex items-center gap-0.5 rounded-full border ' +
              'border-neutral-200 bg-neutral-100 p-0.5 ' +
              'dark:border-neutral-800 dark:bg-neutral-950'
            }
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
                      ? 'bg-white text-ink shadow-sm dark:bg-neutral-800 ' +
                        'dark:text-neutral-50'
                      : 'text-neutral-500 hover:text-neutral-900 ' +
                        'dark:text-neutral-400 ' +
                        'dark:hover:text-neutral-100')
                  }
                >
                  {DIFFICULTY_LABELS[level]}
                </button>
              );
            })}
          </div>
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
                onClick={() => void load(difficulty)}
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
          ) : error !== null ? null : rows.length === 0 ? (
            <p
              className={
                'rounded-lg border border-dashed border-neutral-300 px-4 ' +
                'py-8 text-center text-sm text-neutral-500 ' +
                'dark:border-neutral-700 dark:text-neutral-400'
              }
            >
              No qualifying wins yet. Beat the AI to claim the day.
            </p>
          ) : (
            <>
              <div
                className={
                  'mb-1 flex items-center gap-2.5 px-2 text-[10px] ' +
                  'font-bold uppercase tracking-widest text-neutral-400 ' +
                  'dark:text-neutral-500'
                }
              >
                <span className="w-6 text-center">#</span>
                <span className="flex-1">Player</span>
                <span>Time</span>
              </div>
              <ol className="flex flex-col gap-1">
                {rows.map((row) => (
                  <Row
                    key={`${row.rank ?? 'x'}-${row.username}`}
                    row={row}
                  />
                ))}
              </ol>
            </>
          )}

          {viewerRow !== null && !viewerInRows && (
            <>
              <div
                aria-hidden="true"
                className={
                  'my-2 border-t border-dashed border-neutral-300 ' +
                  'dark:border-neutral-700'
                }
              />
              <p
                className={
                  'mb-1 px-2 text-[10px] font-bold uppercase ' +
                  'tracking-widest text-neutral-400 dark:text-neutral-500'
                }
              >
                Your position
              </p>
              <ol>
                <Row row={viewerRow} compact />
              </ol>
            </>
          )}

          {viewerResult !== null &&
            (viewerResult.outcome !== 'win' || viewerResult.rank === null) && (
              <p
                role="status"
                aria-live="polite"
                className={
                  'mt-3 rounded-lg border border-neutral-200 bg-neutral-50 ' +
                  'px-3 py-2 text-xs font-semibold text-neutral-600 ' +
                  'dark:border-neutral-800 dark:bg-neutral-950 ' +
                  'dark:text-neutral-300'
                }
              >
                Your result: {outcomeCopy(viewerResult)}
                <span className="mt-1 block text-[11px] font-normal">
                  Only your first completed game per difficulty each day counts.
                </span>
              </p>
            )}
        </div>
      </div>
    </div>
  );
};
