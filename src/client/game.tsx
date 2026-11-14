import './index.css';

import { StrictMode, useCallback, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import type { CellPos } from '../shared/crossword';
import { cellKey } from '../shared/crossword';
import { ClueBar, ClueLists } from './components/Clues';
import { DragBoard } from './components/DragBoard';
import { Leaderboard } from './components/Leaderboard';
import { useGame } from './hooks/useGame';
import { formatTime } from './lib/format';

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
      <div className="flex min-h-screen items-center justify-center bg-neutral-50 text-sm text-neutral-500 dark:bg-neutral-950 dark:text-neutral-400">
        Loading the crossword…
      </div>
    );
  }

  if (game.status === 'error' || !game.puzzle) {
    return (
      <div
        role="alert"
        className="flex min-h-screen items-center justify-center bg-neutral-50 p-6 text-center text-neutral-700 dark:bg-neutral-950 dark:text-neutral-300"
      >
        {game.error ?? 'Something went wrong.'}
      </div>
    );
  }

  const puzzle = game.puzzle;

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4">
        <header className="flex items-start justify-between gap-4 border-b border-neutral-200 pb-3 dark:border-neutral-800">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#d93900]">
              Reddword
            </p>
            <h1 className="text-xl font-black leading-tight">{puzzle.title}</h1>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              by {puzzle.author}
            </p>
          </div>
          <div className="text-right">
            <p className="font-mono text-2xl tabular-nums">
              {formatTime(game.elapsedMs)}
            </p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Turn {game.turn}
            </p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Score {game.score}
            </p>
            <p className="max-w-[10rem] truncate text-xs text-neutral-500 dark:text-neutral-400">
              u/{game.username || 'anonymous'}
            </p>
          </div>
        </header>

        {game.completion && (
          <div
            role="status"
            className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
          >
            Solved in {formatTime(game.completion.elapsedMs)}
            {game.completion.rank !== null &&
              ` · rank #${game.completion.rank}`}
          </div>
        )}

        {game.notice && (
          <p
            role="alert"
            className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-100"
          >
            {game.notice}
          </p>
        )}

        <div className="flex flex-col gap-6 md:flex-row md:items-start">
          <div className="flex w-full flex-col gap-3 md:w-[min(48%,420px)]">
            <ClueBar
              entry={game.currentEntry}
              onPrevious={() => game.nextEntry(-1)}
              onNext={() => game.nextEntry(1)}
            />
            <DragBoard
              puzzle={puzzle}
              letters={game.letters}
              rack={game.rack}
              placements={game.placements}
              cursor={game.cursor}
              activeCells={activeCells}
              disabled={game.completion !== null}
              onSelectCell={selectCell}
              onPlaceTile={game.placeTile}
            />
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-3">
                {!game.completion && (
                  <>
                    <button
                      type="button"
                      onClick={() => void game.submit()}
                      disabled={!game.canSubmit}
                      className="rounded-full bg-[#d93900] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#b32e00] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {game.submitting ? 'Checking…' : 'Submit'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void game.endTurn()}
                      disabled={!game.canEndTurn}
                      className="rounded-full border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-800 transition-colors hover:border-neutral-400 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-100 dark:hover:border-neutral-500"
                    >
                      {game.endingTurn ? 'Refilling…' : 'End turn'}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => void game.restart()}
                  disabled={!game.canRestart}
                  className="rounded-full border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-600 transition-colors hover:border-neutral-400 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-400 dark:hover:border-neutral-500 dark:hover:text-neutral-100"
                >
                  {game.restarting ? 'Restarting…' : 'Restart'}
                </button>
              </div>
              {!game.completion && game.lastTurn !== null && (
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
              {!game.completion && (
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Drag up to five letters into the grid. End your turn to draw a
                  fresh rack. Click a square again to flip direction.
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
            <Leaderboard rows={game.leaderboard} />
          </div>
        </div>
      </main>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
