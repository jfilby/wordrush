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
import type { Difficulty } from '../../shared/difficulty';
import {
  useJudging,
  type JudgementStart,
  type JudgingInput,
} from './useJudging';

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
  rack: RackTile[];
  pileCount: number;
  /** Cell key to the rack tile that filled it, for stable drag ids. */
  placements: Record<string, string>;
  turn: number;
  score: number;
  /** Points earned and letters reclaimed by the last turn, if any. */
  lastTurn: { delta: number; returned: number; swapped: number } | null;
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
  switchingDifficulty: boolean;
};

const initialState: State = {
  status: 'loading',
  error: null,
  puzzle: null,
  letters: [],
  rack: [],
  pileCount: 0,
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
    username: 'WordRush AI',
    score: 0,
    turn: 1,
    lastMove: null,
  },
  notice: null,
  submitting: false,
  endingTurn: false,
  restarting: false,
  switchingDifficulty: false,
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

const stateFromGame = (data: GameResponse): State => ({
  status: 'ready',
  error: null,
  puzzle: data.puzzle,
  letters: data.letters,
  rack: data.rack,
  pileCount: data.pileCount,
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
  switchingDifficulty: false,
});

export const useGame = () => {
  const [state, setState] = useState<State>(initialState);
  const savedRef = useRef<string>('');
  const submittedRef = useRef<string>('');
  const lettersRef = useRef(state.letters);
  const rackRef = useRef(state.rack);
  const scoreRef = useRef(state.score);
  const opponentScoreRef = useRef(state.opponent.score);
  const epochRef = useRef(0);
  const turnInFlightRef = useRef(false);
  const saveRef = useRef<Promise<void> | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [judgingInput, setJudgingInput] = useState<JudgingInput | null>(null);
  const judging = useJudging(judgingInput);

  useEffect(() => {
    lettersRef.current = state.letters;
    rackRef.current = state.rack;
    scoreRef.current = state.score;
    opponentScoreRef.current = state.opponent.score;
  }, [state.letters, state.rack, state.score, state.opponent.score]);

  const index = useMemo(() => indexPuzzle(state.puzzle), [state.puzzle]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch('/api/game');
        const data: GameResponse | ErrorResponse = await response.json();
        if (cancelled) return;
        if (data.type !== 'game') {
          setState({
            ...initialState,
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
        setJudgingInput(null);
        setState(stateFromGame(data));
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
    if (
      state.status !== 'ready' ||
      state.completion ||
      state.endingTurn ||
      state.switchingDifficulty ||
      !state.puzzle
    ) {
      return;
    }
    const snapshot = `${state.letters.join('/')}|${rackSnapshot(state.rack)}`;
    if (snapshot === savedRef.current) return;
    const timer = setTimeout(() => {
      savedRef.current = snapshot;
      const save = fetch('/api/game/letters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          letters: state.letters,
          rack: state.rack,
          difficulty: state.puzzle?.difficulty,
        }),
      })
        .catch((error: unknown) => {
          console.error('Failed to save progress', error);
        })
        .then(() => {
          if (saveRef.current === save) saveRef.current = null;
        });
      saveRef.current = save;
    }, 600);
    return () => clearTimeout(timer);
  }, [
    state.letters,
    state.rack,
    state.status,
    state.completion,
    state.endingTurn,
    state.puzzle,
    state.switchingDifficulty,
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

  const applyTurn = useCallback(
    (
      data: EndTurnResponse,
      swapped: number,
      before: JudgementStart
    ): void => {
      setJudgingInput({ response: data, before });
      savedRef.current = `${data.letters.join('/')}|${rackSnapshot(data.rack)}`;
      setState((prev) => ({
        ...prev,
        letters: data.letters,
        rack: data.rack,
        pileCount: data.pileCount,
        // Every surviving letter is now committed, so no tile is movable.
        placements: {},
        turn: data.turn,
        score: data.score,
        lastTurn: { delta: data.delta, returned: data.returned, swapped },
        opponent: data.opponent,
        endingTurn: false,
      }));
    },
    []
  );

  const endTurn = useCallback(async () => {
    if (
      turnInFlightRef.current ||
      !state.puzzle ||
      state.completion ||
      state.endingTurn ||
      state.submitting ||
      state.restarting ||
      state.switchingDifficulty ||
      judging !== null
    ) {
      return;
    }
    turnInFlightRef.current = true;
    setState((prev) => ({ ...prev, endingTurn: true, notice: null }));
    const epoch = epochRef.current;
    await saveRef.current;
    if (epoch !== epochRef.current) return;
    const letters = state.letters;
    const rack = state.rack;
    try {
      const response = await fetch('/api/game/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          letters,
          rack,
          difficulty: state.puzzle.difficulty,
        }),
      });
      const data: EndTurnResponse | ErrorResponse = await response.json();
      if (epoch !== epochRef.current) return;
      if (data.type === 'turn') {
        applyTurn(data, 0, {
          letters,
          rack,
          score: state.score,
          opponentScore: state.opponent.score,
        });
      } else {
        setState((prev) => ({
          ...prev,
          endingTurn: false,
          notice: data.message,
        }));
      }
    } catch (error) {
      if (epoch !== epochRef.current) return;
      console.error('Failed to end turn', error);
      setState((prev) => ({
        ...prev,
        endingTurn: false,
        notice: 'Could not end your turn. Try again.',
      }));
    } finally {
      turnInFlightRef.current = false;
    }
  }, [
    state.puzzle,
    state.completion,
    state.endingTurn,
    state.submitting,
    state.restarting,
    state.switchingDifficulty,
    state.letters,
    state.rack,
    state.score,
    state.opponent.score,
    judging,
    applyTurn,
  ]);

  const swapTurn = useCallback(
    async (swapIds: readonly string[]): Promise<boolean> => {
      if (
        turnInFlightRef.current ||
        !state.puzzle ||
        state.completion ||
        state.endingTurn ||
        state.restarting ||
        state.switchingDifficulty ||
        state.submitting ||
        judging !== null ||
        state.pileCount === 0 ||
        swapIds.length === 0 ||
        swapIds.length > state.pileCount
      ) {
        return false;
      }
      turnInFlightRef.current = true;
      setState((prev) => ({ ...prev, endingTurn: true, notice: null }));
      const epoch = epochRef.current;
      await saveRef.current;
      if (epoch !== epochRef.current) return false;
      const letters = state.letters;
    const rack = state.rack;
      try {
        const response = await fetch('/api/game/swap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            letters,
            rack,
            swapIds,
            difficulty: state.puzzle.difficulty,
          }),
        });
        const data: EndTurnResponse | ErrorResponse = await response.json();
        if (epoch !== epochRef.current) return false;
        if (data.type === 'turn') {
          applyTurn(data, swapIds.length, {
            letters,
            rack,
            score: state.score,
            opponentScore: state.opponent.score,
          });
          return true;
        }
        setState((prev) => ({
          ...prev,
          endingTurn: false,
          notice: data.message,
        }));
        return false;
      } catch (error) {
        if (epoch !== epochRef.current) return false;
        console.error('Failed to swap letters', error);
        setState((prev) => ({
          ...prev,
          endingTurn: false,
          notice: 'Could not swap letters. Try again.',
        }));
        return false;
      } finally {
        turnInFlightRef.current = false;
      }
    },
    [
      state.puzzle,
      state.completion,
      state.endingTurn,
      state.restarting,
      state.switchingDifficulty,
      state.submitting,
      state.pileCount,
      state.letters,
      state.rack,
      state.score,
      state.opponent.score,
      judging,
      applyTurn,
    ]
  );

  const restart = useCallback(async () => {
    if (
      state.status !== 'ready' ||
      state.restarting ||
      state.submitting ||
      state.endingTurn ||
      state.switchingDifficulty
    ) {
      return;
    }
    setState((prev) => ({ ...prev, restarting: true, notice: null }));
    epochRef.current += 1;
    const epoch = epochRef.current;
    try {
      const response = await fetch('/api/game/restart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ difficulty: state.puzzle?.difficulty }),
      });
      const data: GameResponse | ErrorResponse = await response.json();
      if (epoch !== epochRef.current) return;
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
      setJudgingInput(null);
      setState(stateFromGame(data));
    } catch (error) {
      if (epoch !== epochRef.current) return;
      console.error('Failed to restart crossword', error);
      setState((prev) => ({
        ...prev,
        restarting: false,
        notice: 'Could not restart. Try again.',
      }));
    }
  }, [
    state.status,
    state.puzzle,
    state.restarting,
    state.submitting,
    state.endingTurn,
    state.switchingDifficulty,
  ]);

  const selectDifficulty = useCallback(
    async (difficulty: Difficulty) => {
      if (
        state.status !== 'ready' ||
        !state.puzzle ||
        state.puzzle.difficulty === difficulty ||
        state.switchingDifficulty ||
        state.submitting ||
        state.endingTurn ||
        state.restarting ||
        judging !== null
      ) {
        return;
      }
      setState((prev) => ({
        ...prev,
        switchingDifficulty: true,
        notice: null,
      }));
      epochRef.current += 1;
      const epoch = epochRef.current;
      const snapshot = `${lettersRef.current.join('/')}|${rackSnapshot(
        rackRef.current
      )}`;
      try {
        if (!state.completion && snapshot !== savedRef.current) {
          const saved = await fetch('/api/game/letters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              letters: lettersRef.current,
              rack: rackRef.current,
              difficulty: state.puzzle.difficulty,
            }),
          });
          if (!saved.ok) throw new Error('Could not save progress');
          savedRef.current = snapshot;
        }
        const response = await fetch('/api/game/difficulty', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ difficulty }),
        });
        const data: GameResponse | ErrorResponse = await response.json();
        if (epoch !== epochRef.current) return;
        if (data.type !== 'game') {
          setState((prev) => ({
            ...prev,
            switchingDifficulty: false,
            notice: data.message,
          }));
          return;
        }
        savedRef.current = `${data.letters.join('/')}|${rackSnapshot(
          data.rack
        )}`;
        submittedRef.current = '';
        setNow(Date.now());
        setJudgingInput(null);
        setState(stateFromGame(data));
      } catch (error) {
        if (epoch !== epochRef.current) return;
        console.error('Failed to switch difficulty', error);
        setState((prev) => ({
          ...prev,
          switchingDifficulty: false,
          notice: 'Could not switch difficulty. Try again.',
        }));
      }
    },
    [
      state.status,
      state.puzzle,
      state.completion,
      state.switchingDifficulty,
      state.submitting,
      state.endingTurn,
      state.restarting,
      judging,
    ]
  );

  const submit = useCallback(async () => {
    if (
      !state.puzzle ||
      state.completion ||
      state.submitting ||
      state.restarting ||
      state.switchingDifficulty
    ) {
      return;
    }
    if (!isFilled(state.puzzle, lettersRef.current)) {
      setState((prev) => ({ ...prev, notice: 'Fill every square first.' }));
      return;
    }
    setState((prev) => ({ ...prev, submitting: true, notice: null }));
    const epoch = epochRef.current;
    try {
      const response = await fetch('/api/game/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          letters: lettersRef.current,
          difficulty: state.puzzle.difficulty,
        }),
      });
      const data: SubmitResponse | ErrorResponse = await response.json();
      if (epoch !== epochRef.current) return;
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
      if (epoch !== epochRef.current) return;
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
    state.restarting,
    state.switchingDifficulty,
  ]);

  // Tiles placed this turn have not been judged yet. A full grid made of
  // pending placements must wait for the turn result before it is submitted.
  const hasPending = Object.keys(state.placements).length > 0;
  const filledSnapshot =
    state.status === 'ready' &&
    !state.completion &&
    !state.switchingDifficulty &&
    !hasPending &&
    isFilled(state.puzzle, state.letters)
      ? state.letters.join('/')
      : null;

  // A judged full grid checks itself once; editing it allows another check.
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
    judging,
    canEndTurn:
      state.status === 'ready' &&
      !state.completion &&
      !state.submitting &&
      !state.endingTurn &&
      !state.restarting &&
      !state.switchingDifficulty,
    canRestart:
      state.status === 'ready' &&
      !state.restarting &&
      !state.submitting &&
      !state.endingTurn &&
      !state.switchingDifficulty,
    canSwap:
      state.status === 'ready' &&
      !state.completion &&
      !state.submitting &&
      !state.endingTurn &&
      !state.restarting &&
      !state.switchingDifficulty &&
      judging === null &&
      state.pileCount > 0 &&
      state.rack.length > 0,
    canSwitchDifficulty:
      state.status === 'ready' &&
      !state.switchingDifficulty &&
      !state.submitting &&
      !state.endingTurn &&
      !state.restarting &&
      judging === null,
    selectCell,
    selectEntry,
    nextEntry,
    toggleDirection,
    placeTile,
    moveTile,
    returnTile,
    endTurn,
    swapTurn,
    restart,
    selectDifficulty,
  };
};
