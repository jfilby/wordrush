import { RACK_SIZE, type CellPos, type PuzzleView } from './crossword';
import type { Difficulty } from './difficulty';
import type { AiOutcome } from './leaderboard';

export type LeaderboardRow = {
  rank: number;
  username: string;
  elapsedMs: number;
  isCurrentUser: boolean;
};

export type CompletionView = {
  elapsedMs: number;
  rank: number | null;
  outcome?: AiOutcome;
  /** Final score of the race opponent for an official AI result. */
  opponentScore?: number;
  score?: number;
};

export type MatchStatus = 'active' | 'completed' | 'abandoned';

/** Match state safe to expose to one of its players. */
export type MatchView = {
  id: string;
  status: MatchStatus;
  /** Changes whenever both players need to refresh the shared board. */
  revision: number;
  yourTurn: boolean;
  startedAt: number;
};

export type MatchmakingResponse =
  | { type: 'idle' }
  | {
      type: 'waiting';
      ticketId: string;
      joinedAt: number;
      difficulty: Difficulty;
    }
  | { type: 'game'; game: GameResponse };

/** Public summary of the current opponent after their latest turn. */
export type OpponentView = {
  username: string;
  score: number;
  turn: number;
  lastMove: {
    placed: number;
    completed: number;
    delta: number;
  } | null;
};

/** A wrong letter pulled off the board during judging. */
export type JudgedWrongLetter = {
  readonly pos: CellPos;
  readonly id: string;
  readonly letter: string;
};

/** A word credited to a player during judging. */
export type JudgedWord = {
  readonly key: string;
  readonly cells: readonly CellPos[];
  readonly points: number;
};

/** Per-cell feedback from one judged move, used to animate the result. */
export type Judgement = {
  readonly correct: readonly CellPos[];
  readonly wrong: readonly JudgedWrongLetter[];
  readonly words: readonly JudgedWord[];
};

/** Empty feedback, shared by the hook and the tests. */
export const emptyJudgement: Judgement = {
  correct: [],
  wrong: [],
  words: [],
};

/** Server rejection for a turn with no placement and no swap. */
export const moveRequiredMessage =
  'Place a letter or swap a tile to end your turn';

/** A draggable letter in the player's rack. */
export type RackTile = {
  readonly id: string;
  readonly letter: string;
};

const isRackTile = (value: unknown): value is RackTile => {
  if (typeof value !== 'object' || value === null) return false;
  if (!('id' in value) || typeof value.id !== 'string' || value.id === '') {
    return false;
  }
  if (!('letter' in value) || typeof value.letter !== 'string') return false;
  return /^[A-Z]$/.test(value.letter);
};

/** Validates a rack from storage or a request body. */
export const isRack = (value: unknown): value is RackTile[] =>
  Array.isArray(value) &&
  value.length <= RACK_SIZE &&
  value.every((tile) => isRackTile(tile));

export type GameResponse = {
  type: 'game';
  mode?: 'ai' | 'human';
  difficulty: Difficulty;
  /** Puzzle date; clients send it back so a solve can cross UTC midnight. */
  date?: string;
  puzzle: PuzzleView;
  /** Rows of `A`-`Z` letters, `.` empty, `#` block. */
  letters: string[];
  /** How many unissued letters remain in the shared pile. */
  pileCount: number;
  /** Up to five letters the player can drag onto the board. */
  rack: RackTile[];
  /** Unjudged placements: cell key to the rack tile that fills it. */
  pending?: Record<string, string>;
  /** Starts at 1 and increments whenever a turn ends. */
  turn: number;
  /** Cumulative score: correct letters, completed words, and misses. */
  score: number;
  /** Server timestamp when this attempt opened. */
  startedAt: number;
  username: string;
  completion: CompletionView | null;
  leaderboard: LeaderboardRow[];
  opponent: OpponentView;
  match?: MatchView | null;
};

export type SaveLettersRequest = {
  letters: string[];
  rack: RackTile[];
  difficulty?: Difficulty;
  date?: string;
  matchId?: string;
};

export type RestartRequest = {
  difficulty?: Difficulty;
  date?: string;
};

export type SaveLettersResponse = {
  type: 'saved';
};

export type EndTurnRequest = {
  letters: string[];
  rack: RackTile[];
  difficulty?: Difficulty;
  date?: string;
  matchId?: string;
};

export type SwapRequest = {
  letters: string[];
  /** The full unplaced rack, including tiles selected for swapping. */
  rack: RackTile[];
  swapIds: string[];
  difficulty?: Difficulty;
  date?: string;
  matchId?: string;
};

export type EndTurnResponse = {
  type: 'turn';
  /** Board after wrong letters were pulled back into the rack. */
  letters: string[];
  rack: RackTile[];
  turn: number;
  /** Cumulative score after judging this turn's letters. */
  score: number;
  /** Points earned this turn, including completed-word bonuses. */
  delta: number;
  /** How many wrong letters went back to the rack. */
  returned: number;
  opponent: OpponentView;
  /** Per-cell feedback for the player's move, before any opponent move. */
  judgement: Judgement;
  /** How many unissued letters remain in the shared pile. */
  pileCount: number;
  /** Empty in human matches; per-cell feedback for an AI move otherwise. */
  opponentJudgement: Judgement;
  match?: MatchView | null;
  completion?: CompletionView | null;
};

export type SubmitRequest = {
  letters: string[];
  difficulty?: Difficulty;
  date?: string;
  matchId?: string;
};

export type SubmitResponse =
  | {
      type: 'solved';
      elapsedMs: number;
      rank: number | null;
      leaderboard: LeaderboardRow[];
      outcome?: AiOutcome;
      opponentScore?: number;
      score?: number;
    }
  | {
      type: 'incorrect';
      wrongCount: number;
    };

export type ErrorResponse = {
  type: 'error';
  message: string;
};

export type { CellPos, PuzzleView };
