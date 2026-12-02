import { useEffect, useState } from 'react';
import type { Difficulty } from '../../shared/difficulty';
import { DIFFICULTY_LABELS } from '../../shared/difficulty';
import type { TournamentResponse } from '../../shared/tournament';
import { isTournamentResponse } from '../../shared/tournament';
import { formatRemaining } from '../lib/format';
import { Button, Card, SectionTitle } from './ui';

type Props = {
  difficulty: Difficulty;
  refreshKey: number;
  onOpen: () => void;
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

const phaseLabel = (data: TournamentResponse, remaining: number): string => {
  if (data.tournament.phase === 'final') return 'Final standings';
  if (data.tournament.phase === 'finalizing') return 'Finalizing…';
  return formatRemaining(remaining);
};

/** Compact entry point for the weekly Human vs Human tournament. */
export const Tournament = ({ difficulty, refreshKey, onOpen }: Props) => {
  const [data, setData] = useState<TournamentResponse | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [serverOffset, setServerOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch(
          `/api/tournament?difficulty=${difficulty}`
        );
        const body: unknown = await response.json();
        if (cancelled) return;
        if (!response.ok || !isTournamentResponse(body)) {
          setError(true);
          return;
        }
        setData(body);
        setServerOffset(body.serverNow - Date.now());
        setError(false);
      } catch (failure) {
        if (cancelled) return;
        console.error('Tournament card load failed', failure);
        setError(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [difficulty, refreshKey, retry]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const remaining =
    data === null ? 0 : data.tournament.endAt - (now + serverOffset);

  return (
    <Card className="p-3 sm:p-4">
      <div className="mb-2 flex items-center gap-2">
        <TrophyIcon />
        <SectionTitle>Weekly tournament</SectionTitle>
      </div>
      {data === null ? (
        <p
          className={
            'text-xs leading-relaxed text-neutral-500 ' +
            'dark:text-neutral-400'
          }
        >
          {error
            ? 'Tournament standings are temporarily unavailable.'
            : 'Loading this week’s Human vs Human tournament…'}
        </p>
      ) : (
        <>
          <p
            className={
              'text-xs font-semibold leading-relaxed text-neutral-700 ' +
              'dark:text-neutral-200'
            }
          >
            {data.tournament.name}
          </p>
          <p
            className={
              'mt-1 text-[11px] font-medium text-neutral-500 ' +
              'dark:text-neutral-400'
            }
          >
            {data.tournament.phase === 'final'
              ? 'Final standings'
              : data.tournament.phase === 'finalizing'
                ? 'Finalizing…'
                : `Ends in ${phaseLabel(data, remaining)}`}
            <span aria-hidden="true"> · </span>
            {DIFFICULTY_LABELS[data.tournament.difficulty]} · Human vs human
          </p>
          <p
            className={
              'mt-2 text-xs font-semibold text-ink dark:text-neutral-100'
            }
          >
            {data.viewer === null
              ? 'Play a human match to enter.'
              : `Your rank #${data.viewer.rank} · ` +
                `${data.viewer.totalPoints} pts · ` +
                `${data.viewer.gamesCompleted} ` +
                (data.viewer.gamesCompleted === 1 ? 'game' : 'games')}
          </p>
        </>
      )}
      {error && data !== null && (
        <p
          className={
            'mt-1 text-[11px] text-neutral-500 dark:text-neutral-400'
          }
        >
          Could not refresh the tournament.
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={onOpen}>
          View standings
        </Button>
        {error && (
          <Button
            variant="quiet"
            onClick={() => setRetry((value) => value + 1)}
          >
            Retry
          </Button>
        )}
      </div>
    </Card>
  );
};
