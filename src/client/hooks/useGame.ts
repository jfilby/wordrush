import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ErrorResponse,
  GameResponse,
  LeaderboardRow,
  SubmitResponse,
} from '../../shared/api';
import type {
  CellPos,
  CellView,
  Direction,
  EntryView,
  PuzzleView,
} from '../../shared/crossword';
import {
  BLOCK,
  EMPTY,
  cellKey,
  nextEmptyInEntry,
  orderedEntries,
  stepInEntry,
} from '../../shared/crossword';

export type Cursor = CellPos & { direction: Direction };

type PuzzleIndex = {
  cells: Map<string, CellView>;
  entries: Map<string, { across?: EntryView; down?: EntryView }>;
};

type State = {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  puzzle: PuzzleView | null;
  letters: string[];
  cursor: Cursor | null;
  startedAt: number;
  username: string;
  completion: { elapsedMs: number; rank: number | null } | null;
  leaderboard: LeaderboardRow[];
  notice: string | null;
  submitting: boolean;
};

const initialState: State = {
  status: 'loading',
  error: null,
  puzzle: null,
  letters: [],
  cursor: null,
  startedAt: 0,
  username: '',
  completion: null,
  leaderboard: [],
  notice: null,
  submitting: false,
};

const indexPuzzle = (puzzle: PuzzleView | null): PuzzleIndex => {
  const cells = new Map<string, CellView>();
  const entries = new Map<string, { across?: EntryView; down?: EntryView }>();
  if (!puzzle) return { cells, entries };
  for (const cell of puzzle.cells) {
    cells.set(cellKey(cell), cell);
  }
  for (const entry of puzzle.entries) {
    for (const cell of entry.cells) {
      const key = cellKey(cell);
      const current = entries.get(key) ?? {};
      entries.set(key, { ...current, [entry.direction]: entry });
    }
  }
  return { cells, entries };
};

const firstCursor = (puzzle: PuzzleView): Cursor | null => {
  const first = puzzle.cells.find((cell) => !cell.block);
  if (!first) return null;
  const entries = puzzle.entries.filter(
    (entry) => entry.row === first.row && entry.col === first.col
  );
  const direction: Direction = entries.some((e) => e.direction === 'across')
    ? 'across'
    : 'down';
  return { row: first.row, col: first.col, direction };
};

const withLetter = (
  letters: readonly string[],
  pos: CellPos,
  char: string
): string[] => {
  const rows = [...letters];
  const line = rows[pos.row] ?? '';
  rows[pos.row] = line.slice(0, pos.col) + char + line.slice(pos.col + 1);
  return rows;
};

const isFilled = (
  puzzle: PuzzleView | null,
  letters: readonly string[]
): boolean => {
  if (!puzzle) return false;
  return puzzle.cells.every((cell) => {
    if (cell.block) return true;
    const char = letters[cell.row]?.[cell.col] ?? EMPTY;
    return char !== EMPTY && char !== BLOCK;
  });
};

export const useGame = () => {
  const [state, setState] = useState<State>(initialState);
  const savedRef = useRef<string>('');
  const [now, setNow] = useState(() => Date.now());

  const index = useMemo(() => indexPuzzle(state.puzzle), [state.puzzle]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch('/api/game');
        const data: GameResponse | ErrorResponse = await response.json();
        if (cancelled) return;
        if (data.type !== 'game') {
          setState({ ...initialState, status: 'error', error: data.message });
          return;
        }
        savedRef.current = data.letters.join('/');
        setState({
          status: 'ready',
          error: null,
          puzzle: data.puzzle,
          letters: data.letters,
          cursor: firstCursor(data.puzzle),
          startedAt: data.startedAt,
          username: data.username,
          completion: data.completion,
          leaderboard: data.leaderboard,
          notice: null,
          submitting: false,
        });
      } catch (error) {
        if (cancelled) return;
        console.error('Failed to load crossword', error);
        setState({
          ...initialState,
          status: 'error',
          error: 'Could not load the puzzle. Try refreshing.',
        });
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (state.status !== 'ready' || state.completion) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [state.status, state.completion]);

  // Persist progress after a short idle period.
  useEffect(() => {
    if (state.status !== 'ready' || state.completion) return;
    const snapshot = state.letters.join('/');
    if (snapshot === savedRef.current) return;
    const timer = setTimeout(() => {
      savedRef.current = snapshot;
      void fetch('/api/game/letters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ letters: state.letters }),
      }).catch((error: unknown) => {
        console.error('Failed to save progress', error);
      });
    }, 600);
    return () => clearTimeout(timer);
  }, [state.letters, state.status, state.completion]);

  const selectCell = useCallback(
    (pos: CellPos) => {
      setState((prev) => {
        if (prev.completion || !prev.puzzle) return prev;
        const entries = index.entries.get(cellKey(pos));
        if (!entries) return prev;
        const direction: Direction =
          prev.cursor && entries[prev.cursor.direction]
            ? prev.cursor.direction
            : entries.across
              ? 'across'
              : 'down';
        return {
          ...prev,
          cursor: { row: pos.row, col: pos.col, direction },
          notice: null,
        };
      });
    },
    [index]
  );

  const selectEntry = useCallback((entry: EntryView) => {
    setState((prev) => {
      if (prev.completion) return prev;
      const first = entry.cells[0];
      if (!first) return prev;
      return {
        ...prev,
        cursor: { ...first, direction: entry.direction },
        notice: null,
      };
    });
  }, []);

  const toggleDirection = useCallback(
    (pos?: CellPos) => {
      setState((prev) => {
        const target = pos ?? prev.cursor;
        if (!target || prev.completion) return prev;
        const entries = index.entries.get(cellKey(target));
        if (!entries?.across || !entries.down) return prev;
        const direction: Direction =
          prev.cursor?.direction === 'across' ? 'down' : 'across';
        return {
          ...prev,
          cursor: { ...target, direction },
          notice: null,
        };
      });
    },
    [index]
  );

  const writeLetter = useCallback(
    (letter: string) => {
      setState((prev) => {
        if (!prev.cursor || !prev.puzzle || prev.completion) return prev;
        const key = cellKey(prev.cursor);
        const cell = index.cells.get(key);
        if (!cell || cell.block) return prev;
        const entries = index.entries.get(key);
        const entry = entries?.[prev.cursor.direction];
        const letters = withLetter(prev.letters, prev.cursor, letter);
        const next = entry
          ? nextEmptyInEntry(entry, prev.cursor, letters)
          : undefined;
        return {
          ...prev,
          letters,
          cursor: next
            ? { ...next, direction: prev.cursor.direction }
            : prev.cursor,
          notice: null,
        };
      });
    },
    [index]
  );

  const backspace = useCallback(() => {
    setState((prev) => {
      if (!prev.cursor || prev.completion) return prev;
      const current = prev.letters[prev.cursor.row]?.[prev.cursor.col] ?? EMPTY;
      if (current !== EMPTY) {
        return {
          ...prev,
          letters: withLetter(prev.letters, prev.cursor, EMPTY),
          notice: null,
        };
      }
      const entry = index.entries.get(cellKey(prev.cursor))?.[
        prev.cursor.direction
      ];
      const previous = entry ? stepInEntry(entry, prev.cursor, -1) : undefined;
      if (!previous) return prev;
      return {
        ...prev,
        letters: withLetter(prev.letters, previous, EMPTY),
        cursor: { ...previous, direction: prev.cursor.direction },
        notice: null,
      };
    });
  }, [index]);

  const moveCursor = useCallback(
    (rowDelta: number, colDelta: number) => {
      setState((prev) => {
        if (!prev.cursor || prev.completion) return prev;
        const direction: Direction = rowDelta === 0 ? 'across' : 'down';
        const target = {
          row: prev.cursor.row + rowDelta,
          col: prev.cursor.col + colDelta,
        };
        const cell = index.cells.get(cellKey(target));
        if (!cell || cell.block) {
          return { ...prev, cursor: { ...prev.cursor, direction } };
        }
        return { ...prev, cursor: { ...target, direction } };
      });
    },
    [index]
  );

  const nextEntry = useCallback(
    (offset: number) => {
      setState((prev) => {
        if (!prev.puzzle || prev.completion) return prev;
        const entries = orderedEntries(prev.puzzle);
        if (entries.length === 0) return prev;
        const active = prev.cursor
          ? index.entries.get(cellKey(prev.cursor))?.[prev.cursor.direction]
          : undefined;
        const currentIndex = entries.findIndex(
          (entry) => entry.key === active?.key
        );
        const nextIndex =
          (currentIndex + offset + entries.length * 2) % entries.length;
        const entry = entries[nextIndex];
        const first = entry?.cells[0];
        if (!entry || !first) return prev;
        return {
          ...prev,
          cursor: { ...first, direction: entry.direction },
          notice: null,
        };
      });
    },
    [index]
  );

  const submit = useCallback(async () => {
    if (!state.puzzle || state.completion || state.submitting) return;
    if (!isFilled(state.puzzle, state.letters)) {
      setState((prev) => ({ ...prev, notice: 'Fill every square first.' }));
      return;
    }
    setState((prev) => ({ ...prev, submitting: true, notice: null }));
    try {
      const response = await fetch('/api/game/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ letters: state.letters }),
      });
      const data: SubmitResponse | ErrorResponse = await response.json();
      if (data.type === 'solved') {
        setState((prev) => ({
          ...prev,
          submitting: false,
          completion: { elapsedMs: data.elapsedMs, rank: data.rank },
          leaderboard: data.leaderboard,
          notice: null,
        }));
      } else if (data.type === 'incorrect') {
        setState((prev) => ({
          ...prev,
          submitting: false,
          notice: `${data.wrongCount} ${
            data.wrongCount === 1 ? 'square is' : 'squares are'
          } wrong.`,
        }));
      } else {
        setState((prev) => ({
          ...prev,
          submitting: false,
          notice: data.message,
        }));
      }
    } catch (error) {
      console.error('Failed to submit crossword', error);
      setState((prev) => ({
        ...prev,
        submitting: false,
        notice: 'Could not submit. Try again.',
      }));
    }
  }, [state.puzzle, state.completion, state.submitting, state.letters]);

  const handleKey = useCallback(
    (key: string, shiftKey: boolean): boolean => {
      if (state.completion) return false;
      if (key === 'Tab') {
        nextEntry(shiftKey ? -1 : 1);
        return true;
      }
      if (key === 'Backspace' || key === 'Delete') {
        backspace();
        return true;
      }
      if (key === 'ArrowLeft') {
        moveCursor(0, -1);
        return true;
      }
      if (key === 'ArrowRight') {
        moveCursor(0, 1);
        return true;
      }
      if (key === 'ArrowUp') {
        moveCursor(-1, 0);
        return true;
      }
      if (key === 'ArrowDown') {
        moveCursor(1, 0);
        return true;
      }
      if (key === ' ' || key === 'Enter') {
        toggleDirection();
        return true;
      }
      if (/^[A-Za-z]$/.test(key)) {
        writeLetter(key.toUpperCase());
        return true;
      }
      return false;
    },
    [
      state.completion,
      nextEntry,
      backspace,
      moveCursor,
      toggleDirection,
      writeLetter,
    ]
  );

  const currentEntry = useMemo(() => {
    if (!state.cursor) return null;
    const entries = index.entries.get(cellKey(state.cursor));
    return (
      entries?.[state.cursor.direction] ??
      entries?.across ??
      entries?.down ??
      null
    );
  }, [index, state.cursor]);

  const elapsedMs =
    state.completion?.elapsedMs ?? Math.max(0, now - state.startedAt);

  return {
    ...state,
    currentEntry,
    elapsedMs,
    canSubmit:
      state.status === 'ready' &&
      !state.completion &&
      !state.submitting &&
      isFilled(state.puzzle, state.letters),
    selectCell,
    selectEntry,
    nextEntry,
    toggleDirection,
    writeLetter,
    submit,
    handleKey,
  };
};
