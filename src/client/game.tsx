import './index.css';

import { StrictMode, useCallback, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import type { CellPos } from '../shared/crossword';
import { cellKey } from '../shared/crossword';
import { DIFFICULTY_LABELS } from '../shared/difficulty';
import { ClueBar, ClueLists } from './components/Clues';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DragBoard } from './components/DragBoard';
import { Leaderboard } from './components/Leaderboard';
import { Alert, Button, Card } from './components/ui';
import { useGame } from './hooks/useGame';
import { formatTime } from './lib/format';

const noCells = new Set<string>();

export const App = () => {
  const game = useGame();

  const activeCells = useMemo(
    () =>
      new Set((game.currentEntry?.cells ?? []).map((cell) => cellKey(cell))),
    [game.currentEntry]
  );

  const { cursor, selectCell: selectCellAt, toggleDirection } = game;
  const selectCell = useCallback(
    (pos: CellPos) => {
      if (cursor?.row === pos.row && cursor.col === pos.col) {
        toggleDirection(pos);
      } else {
        selectCellAt(pos);
      }
    },
    [cursor, selectCellAt, toggleDirection]
  );

  if (game.status === 'loading') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-neutral-50 text-sm text-neutral-500 dark:bg-neutral-950 dark:text-neutral-400">
        <span className="size-6 animate-spin rounded-full border-2 border-brand/25 border-t-brand" />
        Loading the crossword…
      </div>
    );
  }

  if (game.status === 'error' || !game.puzzle) {
    return (
      <div
        role="alert"
        className="flex min-h-screen items-center justify-center bg-neutral-50 p-6 dark:bg-neutral-950"
      >
        <div className="max-w-sm rounded-card border border-red-200 bg-red-50 p-5 text-center text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-100">
          <p className="font-bold">Couldn&apos;t load the puzzle</p>
          <p className="mt-1">{game.error ?? 'Something went wrong.'}</p>
        </div>
      </div>
    );
  }

  const puzzle = game.puzzle;
  const judging = game.judging;
  const letters = judging?.letters ?? game.letters;
  const rack = judging?.rack ?? game.rack;
  const score = judging?.score ?? game.score;
  const opponentScore = judging?.opponentScore ?? game.opponent.score;

  return (
    <div className="relative min-h-screen overflow-hidden bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-72
          bg-gradient-to-b from-ink/8 to-transparent dark:from-ink/30"
      />
      <main className="relative mx-auto flex w-full max-w-5xl animate-rise flex-col gap-5 p-4 pb-10 sm:p-6">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-neutral-200/80 pb-2.5 dark:border-neutral-800">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-ink text-xs font-black text-white shadow-brand">
            R
          </span>
          <div className="min-w-0 flex-1">
            <h1
              className={
                'truncate text-lg font-black leading-tight tracking-tight ' +
                'text-ink sm:text-xl dark:text-neutral-100'
              }
            >
              {puzzle.title}
            </h1>
            <p className="truncate text-[11px] leading-tight text-neutral-500 dark:text-neutral-400">
              by {puzzle.author} · u/{game.username || 'anonymous'}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              aria-label="Difficulty"
              className="rounded-md bg-neutral-100 px-2 py-1 text-xs font-semibold dark:bg-neutral-800"
            >
              {DIFFICULTY_LABELS[puzzle.difficulty]}
            </span>
            <span
              aria-label="Elapsed time"
              className={
                'rounded-md bg-brand-tint px-2 py-1 font-mono text-sm ' +
                'font-semibold tabular-nums text-brand-text ' +
                'dark:bg-brand-tint-dark dark:text-brand-soft'
              }
            >
              {formatTime(game.elapsedMs)}
            </span>
            <span
              key={`score-${score}`}
              aria-label="Score"
              className={`inline-block rounded-md border border-neutral-200 px-2 py-1 font-mono text-xs font-semibold tabular-nums dark:border-neutral-800${
                judging ? ' animate-judge-score' : ''
              }`}
            >
              {score} pts
            </span>
            <span
              key={`opponent-score-${opponentScore}`}
              aria-label="Opponent score"
              className={`inline-block rounded-md border border-brand/30
                bg-brand-tint px-2 py-1 font-mono text-xs font-semibold
                tabular-nums text-brand-text dark:bg-brand-tint-dark
                dark:text-brand-soft${
                  judging ? ' animate-judge-score' : ''
                }`}
            >
              AI {opponentScore} pts
            </span>
            <span
              aria-label="Turn"
              className="rounded-md border border-neutral-200 px-2 py-1 text-xs font-semibold dark:border-neutral-800"
            >
              T{game.turn}
            </span>
          </div>
        </header>

        {!judging && game.completion && (
          <Alert tone="success">
            Solved in {formatTime(game.completion.elapsedMs)}
            {game.completion.rank !== null &&
              ` · rank #${game.completion.rank}`}
          </Alert>
        )}

        {game.notice && <Alert tone="error">{game.notice}</Alert>}

        <div className="flex flex-col gap-6 md:flex-row md:items-start">
          <div className="flex w-full flex-col gap-3 md:w-[min(48%,420px)]">
            <ClueBar
              entry={game.currentEntry}
              onPrevious={() => game.nextEntry(-1)}
              onNext={() => game.nextEntry(1)}
            />
            <Card className="p-2 sm:p-3">
              <DragBoard
                puzzle={puzzle}
                letters={letters}
                rack={rack}
                placements={game.placements}
                cursor={game.cursor}
                activeCells={activeCells}
                correctCells={judging?.correct ?? noCells}
                wordCells={judging?.word ?? null}
                flying={judging?.flying ?? []}
                disabled={
                  judging !== null ||
                  game.completion !== null ||
                  game.endingTurn ||
                  game.submitting ||
                  game.restarting
                }
                onSelectCell={selectCell}
                onPlaceTile={game.placeTile}
                onMoveTile={game.moveTile}
                onReturnTile={game.returnTile}
              />
            </Card>
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-center gap-2">
                {!game.completion && (
                  <Button
                    variant="secondary"
                    onClick={() => void game.endTurn()}
                    disabled={!game.canEndTurn}
                  >
                    {game.endingTurn ? 'Refilling…' : 'End turn'}
                    <span aria-hidden="true">→</span>
                  </Button>
                )}
                <Button
                  variant="quiet"
                  onClick={() => void game.restart()}
                  disabled={!game.canRestart}
                >
                  <span aria-hidden="true">↺</span>
                  {game.restarting ? 'Restarting…' : 'Restart'}
                </Button>
              </div>
              {!judging && !game.completion && game.lastTurn !== null && (
                <p
                  role="status"
                  className="text-xs font-semibold text-neutral-700 dark:text-neutral-300"
                >
                  Last turn judged: {game.lastTurn.delta > 0 ? '+' : ''}
                  {game.lastTurn.delta}
                  {game.lastTurn.returned > 0 &&
                    ` · ${game.lastTurn.returned} ${
                      game.lastTurn.returned === 1 ? 'letter' : 'letters'
                    } sent back`}
                </p>
              )}
              {!judging && game.opponent.lastMove && (
                <p
                  role="status"
                  className="text-xs font-semibold text-neutral-700 dark:text-neutral-300"
                >
                  Opponent: {game.opponent.lastMove.placed} letters
                  {game.opponent.lastMove.completed > 0 &&
                    ` · ${game.opponent.lastMove.completed} words`}
                  {' · '}
                  {game.opponent.lastMove.delta > 0 ? '+' : ''}
                  {game.opponent.lastMove.delta} pts
                </p>
              )}
              {!game.completion && (
                <p className="text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                  Drag up to five letters into the grid. End your turn to draw a
                  fresh rack — the AI moves next. Click a square again to flip
                  direction.
                </p>
              )}
            </div>
          </div>
          <div className="flex w-full flex-1 flex-col gap-4">
            <ClueLists
              entries={puzzle.entries}
              activeKey={game.currentEntry?.key ?? null}
              onSelect={game.selectEntry}
            />
            <Leaderboard
              rows={game.leaderboard}
              label={`${DIFFICULTY_LABELS[puzzle.difficulty]} solves`}
            />
          </div>
        </div>
      </main>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
