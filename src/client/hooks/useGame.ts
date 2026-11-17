import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  EndTurnResponse,
  ErrorResponse,
  GameResponse,
  LeaderboardRow,
  OpponentView,
  RackTile,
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
  RACK_SIZE,
  cellKey,
  orderedEntries,
} from '../../shared/crossword';
import { DEFAULT_DIFFICULTY, type Difficulty } from '../../shared/difficulty';

export type Cursor = CellPos & { direction: Direction };

type PuzzleIndex = {
  cells: Map<string, CellView>;
  entries: Map<string, { across?: EntryView; down?: EntryView }>;
};

type State = {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  difficulty: Difficulty;
  puzzle: PuzzleView | null;
  letters: string[];
  rack: RackTile[];
  /** Cell key to the rack tile that filled it, for stable drag ids. */
  placements: Record<string, string>;
  turn: number;
  score: number;
  /** Points earned and letters reclaimed by the last turn, if any. */
  lastTurn: { delta: number; returned: number } | null;
  cursor: Cursor | null;
  startedAt: number;
  username: string;
  completion: { elapsedMs: number; rank: number | null } | null;
  leaderboard: LeaderboardRow[];
  opponent: OpponentView;
  notice: string | null;
  submitting: boolean;
  endingTurn: boolean;
  restarting: boolean;
};

const initialState: State = {
  status: 'loading',
  error: null,
  difficulty: DEFAULT_DIFFICULTY,
  puzzle: null,
  letters: [],
  rack: [],
  placements: {},
  turn: 1,
  score: 0,
  lastTurn: null,
  cursor: null,
  startedAt: 0,
  username: '',
  completion: null,
  leaderboard: [],
  opponent: {
    username: 'Reddword AI',
    score: 0,
    turn: 1,
    lastMove: null,
  },
  notice: null,
  submitting: false,
  endingTurn: false,
  restarting: false,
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

const rackSnapshot = (rack: readonly RackTile[]): string =>
  rack.map((tile) => `${tile.id}:${tile.letter}`).join(',');

/** Drops drag ids for cells that a turn judgment has cleared. */
const prunePlacements = (
  placements: Readonly<Record<string, string>>,
  letters: readonly string[]
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(placements).filter(([key]) => {
      const [row, col] = key.split(':').map(Number);
      const char = letters[row ?? -1]?.[col ?? -1] ?? EMPTY;
      return char !== EMPTY && char !== BLOCK;
    })
  );

const stateFromGame = (data: GameResponse): State => ({
  status: 'ready',
  error: null,
  difficulty: data.difficulty,
  puzzle: data.puzzle,
  letters: data.letters,
  rack: data.rack,
  placements: {},
  turn: data.turn,
  score: data.score,
  lastTurn: null,
  cursor: firstCursor(data.puzzle),
  startedAt: data.startedAt,
  username: data.username,
  completion: data.completion,
  leaderboard: data.leaderboard,
  opponent: data.opponent,
  notice: null,
  submitting: false,
  endingTurn: false,
  restarting: false,
});

export const useGame = () => {
  const [state, setState] = useState<State>(initialState);
  const savedRef = useRef<string>('');
  const submittedRef = useRef<string>('');
  const [now, setNow] = useState(() => Date.now());

  const index = useMemo(() => indexPuzzle(state.puzzle), [state.puzzle]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch(
          `/api/game?difficulty=${state.difficulty}`
        );
        const data: GameResponse | ErrorResponse = await response.json();
        if (cancelled) return;
        if (data.type !== 'game') {
          setState({
            ...initialState,
            difficulty: state.difficulty,
            status: 'error',
            error: data.message,
          });
          return;
        }
        savedRef.current = `${data.letters.join('/')}|${rackSnapshot(
          data.rack
        )}`;
        submittedRef.current = '';
        setNow(Date.now());
        setState(stateFromGame(data));
      } catch (error) {
        if (cancelled) return;
        console.error('Failed to load crossword', error);
        setState({
          ...initialState,
          difficulty: state.difficulty,
          status: 'error',
          error: 'Could not load the puzzle. Try refreshing.',
        });
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [state.difficulty]);

  useEffect(() => {
    if (state.status !== 'ready' || state.completion) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [state.status, state.completion]);

  /** Switches tiers; the load effect then fetches that tier's attempt. */
  const selectDifficulty = useCallback((next: Difficulty) => {
    savedRef.current = '';
    submittedRef.current = '';
    setState((prev) =>
      prev.difficulty === next
        ? prev
        : { ...initialState, difficulty: next, username: prev.username }
    );
  }, []);

  // Persist progress after a short idle period.
  useEffect(() => {
    if (state.status !== 'ready' || state.completion) return;
    const snapshot = `${state.letters.join('/')}|${rackSnapshot(state.rack)}`;
    if (snapshot === savedRef.current) return;
    const timer = setTimeout(() => {
      savedRef.current = snapshot;
      void fetch('/api/game/letters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          difficulty: state.difficulty,
          letters: state.letters,
          rack: state.rack,
        }),
      }).catch((error: unknown) => {
        console.error('Failed to save progress', error);
      });
    }, 600);
    return () => clearTimeout(timer);
  }, [
    state.letters,
    state.rack,
    state.difficulty,
    state.status,
    state.completion,
  ]);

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

  const placeTile = useCallback(
    (tileId: string, pos: CellPos) => {
      setState((prev) => {
        if (prev.completion || !prev.puzzle) return prev;
        const tile = prev.rack.find((item) => item.id === tileId);
        if (!tile) return prev;
        const cell = index.cells.get(cellKey(pos));
        if (!cell || cell.block) return prev;
        const entries = index.entries.get(cellKey(pos));
        const direction: Direction =
          prev.cursor && entries?.[prev.cursor.direction]
            ? prev.cursor.direction
            : entries?.across
              ? 'across'
              : entries?.down
                ? 'down'
                : 'across';
        return {
          ...prev,
          letters: withLetter(prev.letters, pos, tile.letter),
          rack: prev.rack.filter((item) => item.id !== tileId),
          placements: { ...prev.placements, [cellKey(pos)]: tileId },
          cursor: { row: pos.row, col: pos.col, direction },
          notice: null,
        };
      });
    },
    [index]
  );

  /** Moves a tile placed this turn to another empty square. */
  const moveTile = useCallback(
    (tileId: string, pos: CellPos) => {
      setState((prev) => {
        if (prev.completion || !prev.puzzle) return prev;
        const match = Object.entries(prev.placements).find(
          ([, id]) => id === tileId
        );
        const key = match?.[0];
        if (!key) return prev;
        const [row, col] = key.split(':').map(Number);
        if (row === undefined || col === undefined) return prev;
        const letter = prev.letters[row]?.[col] ?? EMPTY;
        if (letter === EMPTY || letter === BLOCK) return prev;
        if (row === pos.row && col === pos.col) return prev;
        if ((prev.letters[pos.row]?.[pos.col] ?? EMPTY) !== EMPTY) return prev;
        const cell = index.cells.get(cellKey(pos));
        if (!cell || cell.block) return prev;
        const placements = { ...prev.placements };
        delete placements[key];
        placements[cellKey(pos)] = tileId;
        const cleared = withLetter(prev.letters, { row, col }, EMPTY);
        return {
          ...prev,
          letters: withLetter(cleared, pos, letter),
          placements,
          notice: null,
        };
      });
    },
    [index]
  );

  /** Returns a tile placed this turn to the rack before judgment. */
  const returnTile = useCallback((tileId: string) => {
    setState((prev) => {
      if (prev.completion || prev.rack.length >= RACK_SIZE) return prev;
      const match = Object.entries(prev.placements).find(
        ([, id]) => id === tileId
      );
      const key = match?.[0];
      if (!key) return prev;
      const [row, col] = key.split(':').map(Number);
      if (row === undefined || col === undefined) return prev;
      const letter = prev.letters[row]?.[col] ?? EMPTY;
      if (letter === EMPTY || letter === BLOCK) return prev;
      const placements = { ...prev.placements };
      delete placements[key];
      return {
        ...prev,
        letters: withLetter(prev.letters, { row, col }, EMPTY),
        rack: [...prev.rack, { id: tileId, letter }],
        placements,
        notice: null,
      };
    });
  }, []);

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

  const endTurn = useCallback(async () => {
    if (!state.puzzle || state.completion || state.endingTurn) return;
    setState((prev) => ({ ...prev, endingTurn: true, notice: null }));
    try {
      const response = await fetch('/api/game/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          difficulty: state.difficulty,
          letters: state.letters,
          rack: state.rack,
        }),
      });
      const data: EndTurnResponse | ErrorResponse = await response.json();
      if (data.type === 'turn') {
        savedRef.current = `${data.letters.join('/')}|${rackSnapshot(
          data.rack
        )}`;
        setState((prev) => ({
          ...prev,
          letters: data.letters,
          rack: data.rack,
          placements: prunePlacements(prev.placements, data.letters),
          turn: data.turn,
          score: data.score,
          lastTurn: { delta: data.delta, returned: data.returned },
          opponent: data.opponent,
          endingTurn: false,
        }));
      } else {
        setState((prev) => ({
          ...prev,
          endingTurn: false,
          notice: data.message,
        }));
      }
    } catch (error) {
      console.error('Failed to end turn', error);
      setState((prev) => ({
        ...prev,
        endingTurn: false,
        notice: 'Could not end your turn. Try again.',
      }));
    }
  }, [
    state.puzzle,
    state.completion,
    state.endingTurn,
    state.letters,
    state.rack,
    state.difficulty,
  ]);

  const restart = useCallback(async () => {
    if (
      state.status !== 'ready' ||
      state.restarting ||
      state.submitting ||
      state.endingTurn
    ) {
      return;
    }
    setState((prev) => ({ ...prev, restarting: true, notice: null }));
    try {
      const response = await fetch('/api/game/restart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ difficulty: state.difficulty }),
      });
      const data: GameResponse | ErrorResponse = await response.json();
      if (data.type !== 'game') {
        setState((prev) => ({
          ...prev,
          restarting: false,
          notice: data.message,
        }));
        return;
      }
      savedRef.current = `${data.letters.join('/')}|${rackSnapshot(data.rack)}`;
      setNow(Date.now());
      setState(stateFromGame(data));
    } catch (error) {
      console.error('Failed to restart crossword', error);
      setState((prev) => ({
        ...prev,
        restarting: false,
        notice: 'Could not restart. Try again.',
      }));
    }
  }, [
    state.status,
    state.restarting,
    state.submitting,
    state.endingTurn,
    state.difficulty,
  ]);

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
        body: JSON.stringify({
          difficulty: state.difficulty,
          letters: state.letters,
        }),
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
  }, [
    state.puzzle,
    state.completion,
    state.submitting,
    state.letters,
    state.difficulty,
  ]);

  const filledSnapshot =
    state.status === 'ready' &&
    !state.completion &&
    isFilled(state.puzzle, state.letters)
      ? state.letters.join('/')
      : null;

  // A full grid checks itself once; editing it allows another check.
  useEffect(() => {
    if (filledSnapshot === null) {
      submittedRef.current = '';
      return;
    }
    if (submittedRef.current === filledSnapshot) return;
    submittedRef.current = filledSnapshot;
    void submit();
  }, [filledSnapshot, submit]);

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
    canEndTurn:
      state.status === 'ready' &&
      !state.completion &&
      !state.submitting &&
      !state.endingTurn,
    canRestart:
      state.status === 'ready' &&
      !state.restarting &&
      !state.submitting &&
      !state.endingTurn,
    selectDifficulty,
    selectCell,
    selectEntry,
    nextEntry,
    toggleDirection,
    placeTile,
    moveTile,
    returnTile,
    endTurn,
    restart,
  };
};
