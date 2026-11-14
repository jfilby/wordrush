import './index.css';

import { StrictMode, useCallback, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import type { CellPos, EntryView } from '../shared/crossword';
import { cellKey } from '../shared/crossword';
import { ClueBar, ClueLists } from './components/Clues';
import { CrosswordGrid } from './components/CrosswordGrid';
import { Leaderboard } from './components/Leaderboard';
import { useGame } from './hooks/useGame';
import { formatTime } from './lib/format';

/** Keys typed outside the crossword's hidden input must not be eaten. */
const isTextTarget = (
  target: EventTarget | null,
  input: HTMLInputElement | null
): boolean => {
  if (!(target instanceof HTMLElement) || target === input) return false;
  if (target.isContentEditable) return true;
  return /^(input|textarea|select)$/i.test(target.tagName);
};

export const App = () => {
  const game = useGame();
  const inputRef = useRef<HTMLInputElement>(null);

  const focusInput = useCallback(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  // Claim keyboard focus once the board renders.
  useEffect(() => {
    if (game.status === 'ready') focusInput();
  }, [game.status, focusInput]);

  // Window-level so typing works even if the hidden input lost focus.
  const { handleKey } = game;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTextTarget(event.target, inputRef.current)) return;
      if (handleKey(event.key, event.shiftKey)) event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleKey]);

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
  const activeCells = new Set(
    (game.currentEntry?.cells ?? []).map((cell) => cellKey(cell))
  );

  const selectCell = (pos: CellPos) => {
    game.selectCell(pos);
    focusInput();
  };

  const selectEntry = (entry: EntryView) => {
    game.selectEntry(entry);
    focusInput();
  };

  const stepEntry = (offset: number) => {
    game.nextEntry(offset);
    focusInput();
  };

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
            <p className="max-w-[10rem] truncate text-xs text-neutral-500 dark:text-neutral-400">
              u/{game.username || 'anonymous'}
            </p>
          </div>
        </header>

        <input
          ref={inputRef}
          aria-label="Crossword keyboard input"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="pointer-events-none absolute h-px w-px border-0 bg-transparent p-0 opacity-0 outline-none"
          onChange={(event) => {
            const value = event.currentTarget.value;
            event.currentTarget.value = '';
            const found = value.toUpperCase().match(/[A-Z]/g);
            if (found) {
              for (const letter of found) game.writeLetter(letter);
            }
          }}
        />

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
              onPrevious={() => stepEntry(-1)}
              onNext={() => stepEntry(1)}
            />
            <CrosswordGrid
              puzzle={puzzle}
              letters={game.letters}
              cursor={game.cursor}
              activeCells={activeCells}
              disabled={game.completion !== null}
              onSelectCell={selectCell}
              onToggleDirection={game.toggleDirection}
            />
            {!game.completion && (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void game.submit()}
                  disabled={!game.canSubmit}
                  className="rounded-full bg-[#d93900] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#b32e00] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {game.submitting ? 'Checking…' : 'Submit'}
                </button>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {game.canSubmit
                    ? 'Grid filled. Submit when ready.'
                    : 'Type letters; double-click a square to flip direction.'}
                </p>
              </div>
            )}
          </div>
          <div className="flex w-full flex-1 flex-col gap-4">
            <ClueLists
              entries={puzzle.entries}
              activeKey={game.currentEntry?.key ?? null}
              onSelect={selectEntry}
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
