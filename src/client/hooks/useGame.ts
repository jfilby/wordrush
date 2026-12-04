import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CompletionView,
  EndTurnResponse,
  ErrorResponse,
  GameResponse,
  LeaderboardRow,
  MatchmakingResponse,
  MatchView,
  OpponentView,
  RackTile,
  SubmitResponse,
} from '../../shared/api';
import { moveRequiredMessage } from '../../shared/api';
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
import { apiFetch } from '../lib/api';
import {
  useJudging,
  type JudgementStart,
  type JudgingInput,
} from './useJudging';
import { scrollToTop } from './useScrollToTop';

export type Cursor = CellPos & { direction: Direction };
export type GameMode = 'ai' | 'waiting' | 'human';

type PuzzleIndex = {
  cells: Map<string, CellView>;
  entries: Map<string, { across?: EntryView; down?: EntryView }>;
};

type State = {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  mode: GameMode;
  match: MatchView | null;
  waitingSince: number;
  matching: boolean;
  puzzle: PuzzleView | null;
  date: string | null;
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
  completion: CompletionView | null;
  leaderboard: LeaderboardRow[];
  opponent: OpponentView;
  notice: string | null;
  submitting: boolean;
  submitFailed: boolean;
  endingTurn: boolean;
  restarting: boolean;
  switchingDifficulty: boolean;
};

const initialState: State = {
  status: 'loading',
  error: null,
  mode: 'ai',
  match: null,
  waitingSince: 0,
  matching: false,
  puzzle: null,
  date: null,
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
  submitFailed: false,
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

const canEditState = (state: State): boolean =>
  !state.completion &&
  (state.mode === 'ai' ||
    (state.match?.status === 'active' && state.match.yourTurn));

const rackSnapshot = (rack: readonly RackTile[]): string =>
  rack.map((tile) => `${tile.id}:${tile.letter}`).join(',');

const stateFromGame = (data: GameResponse): State => ({
  status: 'ready',
  error: null,
  mode: data.match ? 'human' : 'ai',
  match: data.match ?? null,
  waitingSince: 0,
  matching: false,
  puzzle: data.puzzle,
  date: data.date ?? null,
  letters: data.letters,
  rack: data.rack,
  pileCount: data.pileCount,
  placements: data.pending ?? {},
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
  submitFailed: false,
  endingTurn: false,
  restarting: false,
  switchingDifficulty: false,
});

export const useGame = () => {
  const [state, setState] = useState<State>(initialState);
  const [sessionId, setSessionId] = useState(0);
  const stateRef = useRef(state);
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
  const [saveRetry, setSaveRetry] = useState(0);
  const saveAttempts = useRef(0);
  const saveRetryTimer = useRef<number | null>(null);
  const [judgingInput, setJudgingInput] = useState<JudgingInput | null>(null);
  const judging = useJudging(judgingInput);
  const judgingRef = useRef(judging);

  useEffect(() => {
    stateRef.current = state;
    lettersRef.current = state.letters;
    rackRef.current = state.rack;
    scoreRef.current = state.score;
    opponentScoreRef.current = state.opponent.score;
    judgingRef.current = judging;
  }, [state, judging]);

  const index = useMemo(() => indexPuzzle(state.puzzle), [state.puzzle]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        let matchData: MatchmakingResponse | null = null;
        let matchError: Error | null = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (cancelled) return;
          try {
            const response = await apiFetch('/api/match');
            const data: MatchmakingResponse | ErrorResponse =
              await response.json();
            if (cancelled) return;
            if (data.type !== 'error') {
              matchData = data;
              break;
            }
            matchError = new Error(data.message);
          } catch (error) {
            matchError =
              error instanceof Error ? error : new Error('Match status failed');
          }
          if (attempt < 2) {
            await new Promise<void>((resolve) => setTimeout(resolve, 200));
          }
        }
        if (cancelled) return;
        if (matchData === null) {
          throw matchError ?? new Error('Could not check matchmaking status');
        }
        let current: GameResponse;
        let waitingSince = 0;
        if (matchData.type === 'game') {
          current = matchData.game;
        } else {
          const response =
            matchData.type === 'waiting'
              ? await apiFetch('/api/game/difficulty', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ difficulty: matchData.difficulty }),
                })
              : await apiFetch('/api/game');
          const data: GameResponse | ErrorResponse = await response.json();
          if (data.type !== 'game') throw new Error(data.message);
          current = data;
          if (matchData.type === 'waiting') waitingSince = matchData.joinedAt;
        }
        if (cancelled) return;
        const restored = stateFromGame(current);
        if (waitingSince > 0) {
          restored.mode = 'waiting';
          restored.waitingSince = waitingSince;
        }
        savedRef.current = `${current.letters.join('/')}|${rackSnapshot(
          current.rack
        )}`;
        submittedRef.current = '';
        setNow(Date.now());
        setJudgingInput(null);
        setState(restored);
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
    if (state.status !== 'ready') return;
    if (state.mode !== 'waiting' && state.completion) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [state.status, state.mode, state.completion]);

  // Persist progress after a short idle period.
  useEffect(() => {
    if (
      state.status !== 'ready' ||
      state.mode === 'waiting' ||
      (state.mode === 'human' && !state.match?.yourTurn) ||
      state.completion ||
      state.endingTurn ||
      state.switchingDifficulty ||
      !state.puzzle
    ) {
      return;
    }
    if (saveRetryTimer.current !== null) {
      window.clearTimeout(saveRetryTimer.current);
      saveRetryTimer.current = null;
    }
    const snapshot = `${state.letters.join('/')}|${rackSnapshot(state.rack)}`;
    if (snapshot === savedRef.current) return;
    const timer = setTimeout(() => {
      const previous = saveRef.current ?? Promise.resolve();
      const save = previous
        .then(() =>
          apiFetch('/api/game/letters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              letters: state.letters,
              rack: state.rack,
              difficulty: state.puzzle?.difficulty,
              date: state.date ?? undefined,
              matchId: state.match?.id,
            }),
          })
        )
        .then((response) => {
          if (!response.ok) throw new Error('Could not save progress');
          saveAttempts.current = 0;
          savedRef.current = snapshot;
        })
        .catch((error: unknown) => {
          console.error('Failed to save progress', error);
          if (saveAttempts.current >= 3) return;
          saveAttempts.current += 1;
          saveRetryTimer.current = window.setTimeout(
            () => {
              saveRetryTimer.current = null;
              setSaveRetry((value) => value + 1);
            },
            1500 * saveAttempts.current
          );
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
    state.mode,
    state.match,
    state.date,
    state.completion,
    state.endingTurn,
    state.puzzle,
    state.switchingDifficulty,
    saveRetry,
  ]);

  useEffect(
    () => () => {
      if (saveRetryTimer.current !== null) {
        window.clearTimeout(saveRetryTimer.current);
      }
    },
    []
  );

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
        if (!canEditState(prev) || !prev.puzzle) return prev;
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
          submitFailed: false,
        };
      });
    },
    [index]
  );

  /** Moves a tile placed this turn to another empty square. */
  const moveTile = useCallback(
    (tileId: string, pos: CellPos) => {
      setState((prev) => {
        if (!canEditState(prev) || !prev.puzzle) return prev;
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
          submitFailed: false,
        };
      });
    },
    [index]
  );

  /** Returns a tile placed this turn to the rack before judgment. */
  const returnTile = useCallback((tileId: string) => {
    setState((prev) => {
      if (!canEditState(prev) || prev.rack.length >= RACK_SIZE) return prev;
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
        submitFailed: false,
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
    (data: EndTurnResponse, swapped: number, before: JudgementStart): void => {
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
        match: data.match ?? prev.match,
        completion: data.completion ?? null,
        submitFailed: false,
        endingTurn: false,
      }));
    },
    []
  );

  const endTurn = useCallback(async () => {
    if (
      turnInFlightRef.current ||
      !state.puzzle ||
      !canEditState(state) ||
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
    if (epoch !== epochRef.current) {
      // A restart or mode switch won, so let the next click through.
      setState((prev) => ({ ...prev, endingTurn: false }));
      turnInFlightRef.current = false;
      return;
    }
    const letters = state.letters;
    const rack = state.rack;
    try {
      const response = await apiFetch('/api/game/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          letters,
          rack,
          difficulty: state.puzzle.difficulty,
          date: state.date ?? undefined,
          matchId: state.match?.id,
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
        if (data.message === moveRequiredMessage) scrollToTop();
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
  }, [state, judging, applyTurn]);

  const swapTurn = useCallback(
    async (swapIds: readonly string[]): Promise<boolean> => {
      if (
        turnInFlightRef.current ||
        !state.puzzle ||
        !canEditState(state) ||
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
      if (epoch !== epochRef.current) {
        setState((prev) => ({ ...prev, endingTurn: false }));
        turnInFlightRef.current = false;
        return false;
      }
      const letters = state.letters;
      const rack = state.rack;
      try {
        const response = await apiFetch('/api/game/swap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            letters,
            rack,
            swapIds,
            difficulty: state.puzzle.difficulty,
            date: state.date ?? undefined,
            matchId: state.match?.id,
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
        if (data.message === moveRequiredMessage) scrollToTop();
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
    [state, judging, applyTurn]
  );

  const restart = useCallback(async () => {
    if (
      state.status !== 'ready' ||
      state.mode !== 'ai' ||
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
      const response = await apiFetch('/api/game/restart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          difficulty: state.puzzle?.difficulty,
          date: state.date ?? undefined,
        }),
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
      setSessionId((value) => value + 1);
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
    state.mode,
    state.puzzle,
    state.date,
    state.restarting,
    state.submitting,
    state.endingTurn,
    state.switchingDifficulty,
  ]);

  const selectDifficulty = useCallback(
    async (difficulty: Difficulty) => {
      if (
        state.status !== 'ready' ||
        state.mode !== 'ai' ||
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
          const saved = await apiFetch('/api/game/letters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              letters: lettersRef.current,
              rack: rackRef.current,
              difficulty: state.puzzle.difficulty,
              date: state.date ?? undefined,
            }),
          });
          if (!saved.ok) throw new Error('Could not save progress');
          savedRef.current = snapshot;
        }
        const response = await apiFetch('/api/game/difficulty', {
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
      state.mode,
      state.puzzle,
      state.date,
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
      state.mode === 'waiting' ||
      !state.puzzle ||
      state.completion ||
      (state.mode === 'human' && state.match?.status === 'abandoned') ||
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
      const response = await apiFetch('/api/game/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          letters: lettersRef.current,
          difficulty: state.puzzle.difficulty,
          date: state.date ?? undefined,
          matchId: state.match?.id,
        }),
      });
      const data: SubmitResponse | ErrorResponse = await response.json();
      if (epoch !== epochRef.current) return;
      if (data.type === 'solved') {
        setState((prev) => ({
          ...prev,
          submitting: false,
          submitFailed: false,
          completion: {
            elapsedMs: data.elapsedMs,
            rank: data.rank,
            ...(data.outcome === undefined
              ? {}
              : { outcome: data.outcome }),
            ...(data.opponentScore === undefined
              ? {}
              : { opponentScore: data.opponentScore }),
            ...(data.score === undefined ? {} : { score: data.score }),
          },
          leaderboard: data.leaderboard,
          notice: null,
        }));
      } else if (data.type === 'incorrect') {
        setState((prev) => ({
          ...prev,
          submitting: false,
          submitFailed: false,
          notice: `${data.wrongCount} ${
            data.wrongCount === 1 ? 'square is' : 'squares are'
          } wrong.`,
        }));
      } else {
        setState((prev) => ({
          ...prev,
          submitting: false,
          submitFailed: true,
          notice: data.message,
        }));
      }
    } catch (error) {
      if (epoch !== epochRef.current) return;
      console.error('Failed to submit crossword', error);
      setState((prev) => ({
        ...prev,
        submitting: false,
        submitFailed: true,
        notice: 'Could not submit. Try again.',
      }));
    }
  }, [
    state.mode,
    state.match,
    state.puzzle,
    state.date,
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
    state.mode !== 'waiting' &&
    !(state.mode === 'human' && state.match?.status === 'abandoned') &&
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

  const findMatch = useCallback(async (): Promise<void> => {
    const current = stateRef.current;
    if (
      current.status !== 'ready' ||
      current.matching ||
      current.mode === 'waiting' ||
      (current.mode === 'human' && current.match?.status === 'active')
    ) {
      return;
    }
    const previous = current;
    epochRef.current += 1;
    const epoch = epochRef.current;
    setState((prev) => ({
      ...prev,
      mode: 'waiting',
      match: null,
      waitingSince: Date.now(),
      matching: true,
      notice: null,
    }));
    try {
      if (previous.mode === 'ai' && previous.puzzle) {
        await saveRef.current;
        const snapshot = `${lettersRef.current.join('/')}|${rackSnapshot(
          rackRef.current
        )}`;
        if (snapshot !== savedRef.current) {
          const saved = await apiFetch('/api/game/letters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              letters: lettersRef.current,
              rack: rackRef.current,
              difficulty: previous.puzzle.difficulty,
              date: previous.date ?? undefined,
            }),
          });
          if (!saved.ok) throw new Error('Could not save progress');
          savedRef.current = snapshot;
        }
      }
      const response = await apiFetch('/api/match/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ difficulty: current.puzzle?.difficulty }),
      });
      const data: MatchmakingResponse | ErrorResponse = await response.json();
      if (epoch !== epochRef.current) return;
      if (!response.ok || data.type === 'error') {
        throw new Error(
          data.type === 'error' ? data.message : 'Matchmaking request failed'
        );
      }
      if (data.type === 'game') {
        savedRef.current = `${data.game.letters.join('/')}|${rackSnapshot(
          data.game.rack
        )}`;
        submittedRef.current = '';
        setNow(Date.now());
        setJudgingInput(null);
        setState(stateFromGame(data.game));
        return;
      }
      if (data.type === 'waiting') {
        setState((prev) => ({
          ...prev,
          mode: 'waiting',
          waitingSince: data.joinedAt,
          matching: false,
        }));
        return;
      }
      if (data.type === 'idle') {
        setState({
          ...previous,
          matching: false,
          notice: 'No active match was found.',
        });
        return;
      }
    } catch (error) {
      if (epoch !== epochRef.current) return;
      console.error('Failed to find a human match', error);
      try {
        const status = await apiFetch('/api/match');
        const data: MatchmakingResponse | ErrorResponse = await status.json();
        if (epoch !== epochRef.current) return;
        if (data.type === 'game') {
          savedRef.current = `${data.game.letters.join('/')}|${rackSnapshot(
            data.game.rack
          )}`;
          submittedRef.current = '';
          setNow(Date.now());
          setJudgingInput(null);
          setState(stateFromGame(data.game));
          return;
        }
        if (data.type === 'waiting') {
          setState((prev) => ({
            ...prev,
            mode: 'waiting',
            waitingSince: data.joinedAt,
            matching: false,
            notice: 'Connected. Still waiting for an opponent.',
          }));
          return;
        }
        if (data.type === 'error') {
          setState((prev) => ({
            ...prev,
            mode: 'waiting',
            matching: false,
            notice: 'Still checking for an opponent…',
          }));
          return;
        }
      } catch (statusError) {
        if (epoch !== epochRef.current) return;
        console.error('Failed to reconcile matchmaking', statusError);
        setState((prev) => ({
          ...prev,
          mode: 'waiting',
          matching: false,
          notice: 'Connection lost. Still checking for an opponent…',
        }));
        return;
      }
      setState({
        ...previous,
        matching: false,
        notice:
          error instanceof Error
            ? error.message
            : 'Could not find an opponent. Try again.',
      });
    }
  }, []);

  const cancelMatch = useCallback(async (): Promise<void> => {
    const current = stateRef.current;
    if (current.mode === 'ai' || current.matching) return;
    epochRef.current += 1;
    const epoch = epochRef.current;
    setState((prev) => ({ ...prev, matching: true, notice: null }));
    try {
      const response = await apiFetch('/api/match/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data: MatchmakingResponse | ErrorResponse = await response.json();
      if (epoch !== epochRef.current) return;
      if (data.type === 'error') {
        setState({ ...current, matching: false, notice: data.message });
        return;
      }
      if (data.type !== 'idle') {
        setState({
          ...current,
          matching: false,
          notice: 'Could not leave matchmaking. Try again.',
        });
        return;
      }
      const gameResponse = await apiFetch('/api/game/difficulty', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ difficulty: current.puzzle?.difficulty }),
      });
      const aiGame: GameResponse | ErrorResponse = await gameResponse.json();
      if (epoch !== epochRef.current) return;
      if (aiGame.type !== 'game') {
        throw new Error(aiGame.message);
      }
      savedRef.current = `${aiGame.letters.join('/')}|${rackSnapshot(
        aiGame.rack
      )}`;
      submittedRef.current = '';
      setNow(Date.now());
      setJudgingInput(null);
      setState(stateFromGame(aiGame));
    } catch (error) {
      if (epoch !== epochRef.current) return;
      console.error('Failed to leave matchmaking', error);
      setState({
        ...current,
        matching: false,
        notice: 'Could not leave matchmaking. Try again.',
      });
    }
  }, []);

  useEffect(() => {
    if (state.mode === 'ai' || state.matching) return;
    if (state.mode === 'human' && state.match?.status !== 'active') return;
    let cancelled = false;
    let polling = false;
    const poll = async (): Promise<void> => {
      if (
        polling ||
        stateRef.current.matching ||
        turnInFlightRef.current ||
        judgingRef.current !== null
      ) {
        return;
      }
      polling = true;
      const epoch = epochRef.current;
      try {
        const response = await apiFetch('/api/match');
        const data: MatchmakingResponse | ErrorResponse = await response.json();
        if (
          cancelled ||
          epoch !== epochRef.current ||
          data.type === 'error' ||
          turnInFlightRef.current ||
          judgingRef.current !== null
        ) {
          return;
        }
        const current = stateRef.current;
        if (current.mode === 'ai') return;
        if (data.type === 'idle') {
          const gameResponse = await apiFetch('/api/game/difficulty', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ difficulty: current.puzzle?.difficulty }),
          });
          const gameData: GameResponse | ErrorResponse =
            await gameResponse.json();
          if (
            cancelled ||
            epoch !== epochRef.current ||
            turnInFlightRef.current ||
            judgingRef.current !== null
          ) {
            return;
          }
          if (gameData.type !== 'game') return;
          savedRef.current = `${gameData.letters.join('/')}|${rackSnapshot(
            gameData.rack
          )}`;
          submittedRef.current = '';
          setNow(Date.now());
          setJudgingInput(null);
          const restored = stateFromGame(gameData);
          restored.notice =
            current.mode === 'waiting'
              ? 'Your search expired. Try again.'
              : 'This match is no longer available.';
          setState(restored);
          return;
        }
        if (data.type === 'waiting') {
          if (current.mode === 'waiting') {
            setState((prev) => ({
              ...prev,
              waitingSince: data.joinedAt,
              matching: false,
            }));
          }
          return;
        }
        const next = data.game.match ?? null;
        if (next === null) return;
        if (
          current.mode === 'human' &&
          next.revision < (current.match?.revision ?? 0)
        ) {
          return;
        }
        const changed =
          current.mode === 'waiting' ||
          current.match?.revision !== next?.revision ||
          current.match?.status !== next?.status;
        if (!changed) {
          setState((prev) =>
            prev.matching ? { ...prev, matching: false } : prev
          );
          return;
        }
        savedRef.current = `${data.game.letters.join('/')}|${rackSnapshot(
          data.game.rack
        )}`;
        submittedRef.current = '';
        setNow(Date.now());
        setJudgingInput(null);
        setState({
          ...stateFromGame(data.game),
          notice:
            next?.status === 'abandoned'
              ? 'Your opponent left the match.'
              : null,
        });
      } catch (error) {
        if (!cancelled) console.error('Failed to poll match', error);
      } finally {
        polling = false;
      }
    };
    void poll();
    const id = setInterval(() => void poll(), 2000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [state.mode, state.match?.status, state.matching]);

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
  const canChangeMode =
    state.status === 'ready' &&
    !state.matching &&
    !state.endingTurn &&
    !state.submitting &&
    !state.restarting &&
    !state.switchingDifficulty &&
    judging === null;

  return {
    ...state,
    currentEntry,
    elapsedMs,
    now,
    sessionId,
    judging,
    canEndTurn:
      state.status === 'ready' &&
      canEditState(state) &&
      !state.matching &&
      !state.submitting &&
      !state.endingTurn &&
      !state.restarting &&
      !state.switchingDifficulty &&
      judging === null,
    canRestart:
      state.status === 'ready' &&
      state.mode === 'ai' &&
      !state.restarting &&
      !state.submitting &&
      !state.endingTurn &&
      !state.switchingDifficulty,
    canSwap:
      state.status === 'ready' &&
      canEditState(state) &&
      !state.matching &&
      !state.submitting &&
      !state.endingTurn &&
      !state.restarting &&
      !state.switchingDifficulty &&
      judging === null &&
      state.pileCount > 0 &&
      state.rack.length > 0,
    canSwitchDifficulty:
      state.status === 'ready' &&
      state.mode === 'ai' &&
      !state.switchingDifficulty &&
      !state.submitting &&
      !state.endingTurn &&
      !state.restarting &&
      judging === null,
    canChangeMode,
    findMatch,
    cancelMatch,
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
    submit,
  };
};
