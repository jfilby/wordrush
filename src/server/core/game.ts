import { redis } from '@devvit/web/server';
import { isRack, type LeaderboardRow, type RackTile } from '../../shared/api';
import type { Difficulty } from '../../shared/difficulty';
import {
  EMPTY,
  RACK_SIZE,
  completedWordBonus,
  correctCells,
  drawRack,
  emptyGrid,
  isLetterGrid,
  isSolved,
  isValidGrid,
  wrongCells,
  type Crossword,
  type LetterGrid,
} from '../../shared/crossword';

const PREFIX = 'reddword';
const LEADERBOARD_SIZE = 10;

export type Attempt = {
  letters: string[];
  rack: RackTile[];
  turn: number;
  score: number;
  startedAt: number;
  elapsedMs: number | null;
};

export type TurnResult = {
  letters: string[];
  rack: RackTile[];
  turn: number;
  score: number;
  delta: number;
  returned: number;
};

let tileSequence = 0;

/** Rack tiles need stable ids for dragging, including duplicate letters. */
const makeTile = (letter: string): RackTile => {
  tileSequence += 1;
  const stamp = Date.now().toString(36);
  const salt = Math.random().toString(36).slice(2, 6);
  return {
    id: `tile-${stamp}-${tileSequence.toString(36)}-${salt}`,
    letter,
  };
};

export type SubmitResult =
  | { correct: false; wrongCount: number }
  | {
      correct: true;
      elapsedMs: number;
      rank: number | null;
      leaderboard: LeaderboardRow[];
    };

const attemptKey = (
  postId: string,
  difficulty: Difficulty,
  userId: string
): string => `${PREFIX}:${postId}:${difficulty}:attempt:${userId}`;
const scoresKey = (postId: string, difficulty: Difficulty): string =>
  `${PREFIX}:${postId}:${difficulty}:scores`;
const namesKey = (postId: string, difficulty: Difficulty): string =>
  `${PREFIX}:${postId}:${difficulty}:names`;

const parseLetters = (raw: string | undefined, puzzle: Crossword): string[] => {
  if (raw === undefined) return emptyGrid(puzzle);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isLetterGrid(parsed) && isValidGrid(puzzle, parsed)) return parsed;
  } catch {
    // Corrupt storage: fall back to an empty grid.
  }
  return emptyGrid(puzzle);
};

const positiveNumber = (raw: string | undefined): number | null => {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
};

/** Scores can be negative, so any stored integer is valid. */
const scoreNumber = (raw: string | undefined): number => {
  const value = Number(raw);
  return raw !== undefined && Number.isInteger(value) ? value : 0;
};

/** Wrong placements are counted in the score, so they must persist. */
const missesNumber = (raw: string | undefined): number => {
  const value = Number(raw);
  return raw !== undefined && Number.isInteger(value) && value >= 0
    ? value
    : 0;
};

const parseRack = (raw: string | undefined): RackTile[] | null => {
  if (raw === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRack(parsed)) return parsed;
  } catch {
    // Corrupt storage: draw a fresh rack.
  }
  return null;
};

export const loadAttempt = async (
  postId: string,
  difficulty: Difficulty,
  userId: string,
  puzzle: Crossword
): Promise<Attempt> => {
  const key = attemptKey(postId, difficulty, userId);
  const stored = await redis.hGetAll(key);
  const startedAt = positiveNumber(stored.startedAt);
  const turn = positiveNumber(stored.turn) ?? 1;
  const elapsedMs = positiveNumber(stored.elapsedMs);
  const letters = parseLetters(stored.letters, puzzle);
  const score =
    correctCells(puzzle, letters) -
    missesNumber(stored.misses) +
    completedWordBonus(puzzle, letters);
  const storedRack = parseRack(stored.rack);
  const rack = storedRack ?? drawRack(puzzle, letters, RACK_SIZE).map(makeTile);

  if (startedAt === null) {
    const now = Date.now();
    await redis.hSet(key, {
      startedAt: String(now),
      letters: JSON.stringify(letters),
      rack: JSON.stringify(rack),
      turn: String(turn),
      misses: String(missesNumber(stored.misses)),
      score: String(score),
    });
    return { letters, rack, turn, score, startedAt: now, elapsedMs };
  }

  if (storedRack === null) {
    await redis.hSet(key, { rack: JSON.stringify(rack) });
  }
  // Keep the stored total aligned with the board so turn deltas stay honest.
  if (scoreNumber(stored.score) !== score) {
    await redis.hSet(key, { score: String(score) });
  }
  return { letters, rack, turn, score, startedAt, elapsedMs };
};

export const saveState = async (
  postId: string,
  difficulty: Difficulty,
  userId: string,
  letters: LetterGrid,
  rack: readonly RackTile[]
): Promise<void> => {
  const key = attemptKey(postId, difficulty, userId);
  const completed = await redis.hGet(key, 'elapsedMs');
  if (completed !== undefined) return;
  await redis.hSet(key, {
    letters: JSON.stringify(letters),
    rack: JSON.stringify(rack),
  });
};

/**
 * Takes every wrong letter off the board and returns its tile to the rack.
 * Runs over the whole board, so wrong letters saved before this turn ends
 * are recovered too, not only the letters judged this turn.
 */
const reclaimWrongLetters = (
  puzzle: Crossword,
  letters: LetterGrid
): { letters: string[]; returned: RackTile[] } => {
  const returned: RackTile[] = [];
  const cleared = letters.map((line, row) =>
    line
      .split('')
      .map((char, col) => {
        if (!/[A-Z]/.test(char)) return char;
        if (puzzle.solution[row]?.[col] === char) return char;
        returned.push(makeTile(char));
        return EMPTY;
      })
      .join('')
  );
  return { letters: cleared, returned };
};

/**
 * Judges the board: wrong letters come off it and go back into the rack, then
 * the rack tops up to five letters. Score is correct letters (+1 each), plus
 * the length of every fully filled entry, minus every wrong letter ever
 * placed. It derives from the board, so it cannot drift.
 */
export const endTurn = async (params: {
  postId: string;
  difficulty: Difficulty;
  userId: string;
  puzzle: Crossword;
  letters: LetterGrid;
  rack: readonly RackTile[];
}): Promise<TurnResult | null> => {
  const { postId, difficulty, userId, puzzle, letters, rack } = params;
  const key = attemptKey(postId, difficulty, userId);
  const completed = await redis.hGet(key, 'elapsedMs');
  if (completed !== undefined) return null;

  const stored = await redis.hGetAll(key);
  const turn = (positiveNumber(stored.turn) ?? 1) + 1;
  const board = reclaimWrongLetters(puzzle, letters);
  const misses = missesNumber(stored.misses) + board.returned.length;
  const score =
    correctCells(puzzle, board.letters) -
    misses +
    completedWordBonus(puzzle, board.letters);
  const delta = score - scoreNumber(stored.score);
  const held = rack.length + board.returned.length;
  const room = Math.max(0, RACK_SIZE - held);
  const refill = drawRack(puzzle, board.letters, room).map(makeTile);
  const nextRack = [...rack, ...board.returned, ...refill].slice(0, RACK_SIZE);
  await redis.hSet(key, {
    letters: JSON.stringify(board.letters),
    rack: JSON.stringify(nextRack),
    turn: String(turn),
    misses: String(misses),
    score: String(score),
  });
  return {
    letters: board.letters,
    rack: nextRack,
    turn,
    score,
    delta,
    returned: board.returned.length,
  };
};

export const restartAttempt = async (
  postId: string,
  difficulty: Difficulty,
  userId: string
): Promise<void> => {
  await redis.del(attemptKey(postId, difficulty, userId));
};

export const rankOf = async (
  postId: string,
  difficulty: Difficulty,
  userId: string
): Promise<number | null> => {
  const rank = await redis.zRank(scoresKey(postId, difficulty), userId);
  return rank === undefined ? null : rank + 1;
};

export const getLeaderboard = async (
  postId: string,
  difficulty: Difficulty,
  currentUserId: string
): Promise<LeaderboardRow[]> => {
  const rows = await redis.zRange(
    scoresKey(postId, difficulty),
    0,
    LEADERBOARD_SIZE - 1,
    { by: 'rank' }
  );
  if (rows.length === 0) return [];
  const names = await redis.hMGet(
    namesKey(postId, difficulty),
    rows.map((row) => row.member)
  );
  return rows.map((row, index) => ({
    rank: index + 1,
    username: names[index] ?? 'anonymous',
    elapsedMs: row.score,
    isCurrentUser: row.member === currentUserId,
  }));
};

export const submitAttempt = async (params: {
  postId: string;
  difficulty: Difficulty;
  userId: string;
  username: string;
  puzzle: Crossword;
  letters: LetterGrid;
}): Promise<SubmitResult> => {
  const { postId, difficulty, userId, username, puzzle, letters } = params;
  if (!isSolved(puzzle, letters)) {
    return { correct: false, wrongCount: wrongCells(puzzle, letters).length };
  }

  const key = attemptKey(postId, difficulty, userId);
  const stored = await redis.hGetAll(key);
  const recorded = positiveNumber(stored.elapsedMs);
  let elapsedMs = recorded;

  if (elapsedMs === null) {
    const startedAt = positiveNumber(stored.startedAt) ?? Date.now();
    elapsedMs = Math.max(1, Date.now() - startedAt);
    const scores = scoresKey(postId, difficulty);
    const previous = await redis.zScore(scores, userId);
    await redis.hSet(key, {
      letters: JSON.stringify(letters),
      elapsedMs: String(elapsedMs),
      completedAt: String(Date.now()),
    });
    await redis.hSet(namesKey(postId, difficulty), { [userId]: username });
    if (previous === undefined || elapsedMs < previous) {
      await redis.zAdd(scores, { member: userId, score: elapsedMs });
    }
  }

  return {
    correct: true,
    elapsedMs,
    rank: await rankOf(postId, difficulty, userId),
    leaderboard: await getLeaderboard(postId, difficulty, userId),
  };
};
