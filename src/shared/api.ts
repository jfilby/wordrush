import type { CellPos, PuzzleView } from './crossword';

export type LeaderboardRow = {
  rank: number;
  username: string;
  elapsedMs: number;
  isCurrentUser: boolean;
};

export type CompletionView = {
  elapsedMs: number;
  rank: number | null;
};

export type GameResponse = {
  type: 'game';
  puzzle: PuzzleView;
  /** Rows of `A`-`Z` letters, `.` empty, `#` block. */
  letters: string[];
  /** Server timestamp when this attempt opened. */
  startedAt: number;
  username: string;
  completion: CompletionView | null;
  leaderboard: LeaderboardRow[];
};

export type SaveLettersRequest = {
  letters: string[];
};

export type SaveLettersResponse = {
  type: 'saved';
};

export type SubmitRequest = {
  letters: string[];
};

export type SubmitResponse =
  | {
      type: 'solved';
      elapsedMs: number;
      rank: number | null;
      leaderboard: LeaderboardRow[];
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
