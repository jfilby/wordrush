import { redis } from '@devvit/web/server';
import {
  type CompletionView,
  emptyJudgement,
  isRack,
  type JudgedWord,
  type Judgement,
  type JudgedWrongLetter,
  type LeaderboardRow,
  type MatchView,
  moveRequiredMessage,
  type OpponentView,
  type RackTile,
} from '../../shared/api';
import type { Difficulty } from '../../shared/difficulty';
import {
  aiFirstOpenKey,
  type AiLeaderboardResult,
} from '../../shared/leaderboard';
import {
  EMPTY,
  RACK_SIZE,
  cellKey,
  completedWordBonusOwned,
  correctCellsOwned,
  drawRack,
  emptyGrid,
  entryCorrect,
  isLetterGrid,
  isSolved,
  isValidGrid,
  neededLetters,
  wrongCells,
  type CellPos,
  type Crossword,
  type LetterGrid,
} from '../../shared/crossword';
import { takeAiTurn } from './ai';
import {
  aiDailyRank,
  ensureAiFirstOpen,
  recordAiResult,
} from '../services/leaderboard/store';
import {
  acquireTokenLock,
  assertTokenLock,
  releaseTokenLock,
  renewTokenLock,
} from './lock';
import {
  isMatchMember,
  matchKey,
  matchOpponent,
  MATCH_DATA_TTL_SECONDS,
  readMatch,
  toMatchView,
  writeMatch,
  type MatchPlayer,
  type StoredMatch,
} from './match';
import { recordStreakCompletion } from '../services/streaks/store';
import {
  queueCompletedMatch,
  settleTournamentMatch,
  type CompletedMatch,
} from '../services/tournament/store';

const PREFIX = 'games:state';
const LEADERBOARD_SIZE = 10;
const AI_ID = 'wordrush-ai';
const AI_NAME = 'WordRush AI';

export type Attempt = {
  letters: string[];
  rack: RackTile[];
  /** Cell key to the rack tile placed there but not yet judged. */
  pending: Record<string, string>;
  pileCount: number;
  turn: number;
  score: number;
  startedAt: number;
  elapsedMs: number | null;
};

export type TurnResult = {
  letters: string[];
  rack: RackTile[];
  pileCount: number;
  turn: number;
  score: number;
  delta: number;
  returned: number;
  opponent: OpponentView;
  judgement: Judgement;
  opponentJudgement: Judgement;
  match: MatchView | null;
  completion: CompletionView | null;
};

/** One board shared by both players, with per-cell and per-word ownership. */
type Board = {
  letters: string[];
  owners: Record<string, string>;
  completers: Record<string, string>;
  /** Unissued solution letters; both racks draw from this one pool. */
  inventory: string[];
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
      leaderboardResult: AiLeaderboardResult | null;
    };

/** An AI game is private: one player races the AI on their own board. */
const soloPrefix = (
  date: string,
  difficulty: Difficulty,
  userId: string
): string => `${PREFIX}:${date}:${difficulty}:user:${userId}`;

const matchPrefix = (matchId: string): string => `games:match:${matchId}`;

const attemptKey = (
  date: string,
  difficulty: Difficulty,
  userId: string,
  matchId?: string
): string =>
  matchId === undefined
    ? `${soloPrefix(date, difficulty, userId)}:attempt`
    : `${matchPrefix(matchId)}:attempt:${userId}`;
const aiAttemptKey = (
  date: string,
  difficulty: Difficulty,
  userId: string
): string => `${soloPrefix(date, difficulty, userId)}:attempt:${AI_ID}`;
const boardKey = (
  date: string,
  difficulty: Difficulty,
  userId: string,
  matchId?: string
): string =>
  matchId === undefined
    ? `${soloPrefix(date, difficulty, userId)}:board`
    : `${matchPrefix(matchId)}:board`;
const scoresKey = (date: string, difficulty: Difficulty): string =>
  `${PREFIX}:${date}:${difficulty}:scores`;
const namesKey = (date: string, difficulty: Difficulty): string =>
  `${PREFIX}:${date}:${difficulty}:names`;
const playersKey = (date: string, difficulty: Difficulty): string =>
  `${PREFIX}:${date}:${difficulty}:players`;
const lockKey = (
  date: string,
  difficulty: Difficulty,
  userId: string,
  matchId?: string
): string =>
  matchId === undefined
    ? `${soloPrefix(date, difficulty, userId)}:lock`
    : `${matchPrefix(matchId)}:lock`;

/** Turns mutate a board, so they must be serialized. */
const LOCK_TTL_SECONDS = 10;
/** Reads may briefly wait for a turn or save to finish. */
const LOAD_LOCK_ATTEMPTS = 20;
const LOAD_LOCK_RETRY_MS = 25;

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const acquireLock = (
  date: string,
  difficulty: Difficulty,
  userId: string,
  matchId?: string
): Promise<string | null> =>
  acquireTokenLock(
    redis,
    lockKey(date, difficulty, userId, matchId),
    LOCK_TTL_SECONDS
  );

const releaseLock = (
  date: string,
  difficulty: Difficulty,
  userId: string,
  token: string,
  matchId?: string
): Promise<void> =>
  releaseTokenLock(
    redis,
    lockKey(date, difficulty, userId, matchId),
    token
  );

/** Runs a board mutation while holding an expiring lock. */
const withLock = async <T>(
  date: string,
  difficulty: Difficulty,
  userId: string,
  run: (token: string) => Promise<T>,
  matchId?: string,
  waitAttempts = 1
): Promise<T> => {
  let token: string | null = null;
  for (let attempt = 0; attempt < waitAttempts; attempt += 1) {
    token = await acquireLock(date, difficulty, userId, matchId);
    if (token !== null) break;
    if (attempt + 1 < waitAttempts) await pause(LOAD_LOCK_RETRY_MS);
  }
  if (token === null) throw new Error('A turn is already in progress');
  const key = lockKey(date, difficulty, userId, matchId);
  try {
    await assertTokenLock(redis, key, token);
    if (!(await renewTokenLock(redis, key, token, LOCK_TTL_SECONDS))) {
      throw new Error('Lock ownership lost');
    }
    return await run(token);
  } finally {
    await releaseLock(date, difficulty, userId, token, matchId);
  }
};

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

const parseInventory = (raw: string | undefined): string[] => {
  if (raw === undefined) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isLetterGrid(parsed)) {
      return parsed.filter((letter) => /^[A-Z]$/.test(letter));
    }
  } catch {
    // Corrupt storage: start with an empty pool.
  }
  return [];
};

const parseMap = (raw: string | undefined): Record<string, string> => {
  if (raw === undefined) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
};

const positiveNumber = (raw: string | undefined): number | null => {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
};

const countNumber = (raw: string | undefined): number | null => {
  const value = Number(raw);
  return raw !== undefined && Number.isInteger(value) && value >= 0
    ? value
    : null;
};

/** Scores can be negative, so any stored integer is valid. */
const scoreNumber = (raw: string | undefined): number => {
  const value = Number(raw);
  return raw !== undefined && Number.isInteger(value) ? value : 0;
};

/** Wrong placements are counted in the score, so they must persist. */
const missesNumber = (raw: string | undefined): number => {
  const value = Number(raw);
  return raw !== undefined && Number.isInteger(value) && value >= 0 ? value : 0;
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

/** Cell key to the tile placed there this turn. */
type PendingMap = Readonly<Record<string, RackTile>>;

/** Parses pending placements; legacy letter-only values get fresh tiles. */
const parsePending = (raw: string | undefined): PendingMap => {
  if (raw === undefined) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {};
    }
    const result: Record<string, RackTile> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!/^\d+:\d+$/.test(key)) continue;
      if (typeof value === 'string' && /^[A-Z]$/.test(value)) {
        result[key] = makeTile(value);
        continue;
      }
      if (
        typeof value === 'object' &&
        value !== null &&
        'id' in value &&
        'letter' in value &&
        typeof value.id === 'string' &&
        typeof value.letter === 'string' &&
        /^[A-Z]$/.test(value.letter)
      ) {
        result[key] = { id: value.id, letter: value.letter };
      }
    }
    return result;
  } catch {
    return {};
  }
};

/**
 * Maps newly filled cells to the issued tiles that supply their letters.
 * The client's rack is only a statement of which tiles remain; every tile
 * must already have been issued, and every placed letter must match one.
 */
const resolvePlacements = (
  board: LetterGrid,
  letters: LetterGrid,
  issued: readonly RackTile[],
  remaining: readonly RackTile[]
): { placements: Record<string, RackTile>; rack: RackTile[] } => {
  const remainingIds = new Set(remaining.map((tile) => tile.id));
  if (remainingIds.size !== remaining.length) {
    throw new Error('Rack contains duplicate tiles');
  }
  const held: RackTile[] = [];
  for (const tile of remaining) {
    const issuedTile = issued.find((item) => item.id === tile.id);
    if (issuedTile === undefined) {
      throw new Error('Rack contains a tile that was not issued');
    }
    if (issuedTile.letter !== tile.letter) {
      throw new Error('Rack tile letter does not match the issued tile');
    }
    held.push(issuedTile);
  }

  const used = issued.filter((tile) => !remainingIds.has(tile.id));
  const cells: { key: string; letter: string }[] = [];
  for (let row = 0; row < board.length; row += 1) {
    for (let col = 0; col < (board[row]?.length ?? 0); col += 1) {
      const char = letters[row]?.[col] ?? EMPTY;
      const previous = board[row]?.[col] ?? EMPTY;
      if (char === previous || /[A-Z]/.test(previous)) continue;
      if (!/^[A-Z]$/.test(char)) continue;
      cells.push({ key: cellKey({ row, col }), letter: char });
    }
  }
  if (cells.length !== used.length) {
    throw new Error('Placements do not match the rack');
  }

  const pool = [...used];
  const placements: Record<string, RackTile> = {};
  for (const cell of cells) {
    const index = pool.findIndex((tile) => tile.letter === cell.letter);
    if (index < 0) throw new Error('Placed letter is not in the rack');
    const [tile] = pool.splice(index, 1);
    if (!tile) throw new Error('Placed letter is not in the rack');
    placements[cell.key] = tile;
  }
  return { placements, rack: held };
};

/** Shuffled solution letters for every cell that still needs one. */
const initialInventory = (puzzle: Crossword, letters: LetterGrid): string[] => {
  const needed = neededLetters(puzzle, letters);
  return drawRack(puzzle, letters, needed.length);
};

const DEAL_LIMIT = 5;
const EVEN_SPLIT_BELOW = 10;

type DealPlan = { player: number; opponent: number };

/** Splits a dwindling pile evenly; the short rack takes the odd letter. */
const planDeal = (
  pile: number,
  playerRack: number,
  opponentRack: number
): DealPlan => {
  if (pile >= EVEN_SPLIT_BELOW) {
    return { player: DEAL_LIMIT, opponent: DEAL_LIMIT };
  }
  if (pile === 1) {
    return playerRack >= RACK_SIZE
      ? { player: 0, opponent: 1 }
      : { player: 1, opponent: 0 };
  }
  const share = Math.floor(pile / 2);
  const odd = pile % 2 === 1;
  return {
    player: Math.min(
      DEAL_LIMIT,
      share + (odd && playerRack < opponentRack ? 1 : 0)
    ),
    opponent: Math.min(
      DEAL_LIMIT,
      share + (odd && opponentRack < playerRack ? 1 : 0)
    ),
  };
};

/** Deals from the shared pile, capped at five letters. */
const drawInventory = (
  inventory: readonly string[],
  count: number
): { letters: string[]; remaining: string[] } => {
  const limit = Math.min(Math.max(0, count), DEAL_LIMIT);
  const taken = inventory.slice(0, limit);
  return { letters: taken, remaining: inventory.slice(taken.length) };
};

const boardValues = (board: Board): Record<string, string> => ({
  letters: JSON.stringify(board.letters),
  owners: JSON.stringify(board.owners),
  completers: JSON.stringify(board.completers),
  inventory: JSON.stringify(board.inventory),
});

/** Identifies the exact puzzle an attempt or board belongs to. */
const puzzleKey = (puzzle: Crossword): string => puzzle.solution.join('/');

const saveBoard = async (
  date: string,
  difficulty: Difficulty,
  userId: string,
  board: Board,
  matchId?: string
): Promise<void> => {
  await redis.hSet(
    boardKey(date, difficulty, userId, matchId),
    boardValues(board)
  );
};

const loadBoard = async (
  date: string,
  difficulty: Difficulty,
  userId: string,
  puzzle: Crossword,
  fallback: LetterGrid,
  matchId?: string
): Promise<Board> => {
  const stored = await redis.hGetAll(
    boardKey(date, difficulty, userId, matchId)
  );
  if (stored.letters !== undefined) {
    return {
      letters: parseLetters(stored.letters, puzzle),
      owners: parseMap(stored.owners),
      completers: parseMap(stored.completers),
      inventory: parseInventory(stored.inventory),
    };
  }
  const letters =
    isLetterGrid(fallback) && isValidGrid(puzzle, fallback)
      ? [...fallback]
      : emptyGrid(puzzle);
  const board: Board = {
    letters,
    owners: {},
    completers: {},
    inventory: initialInventory(puzzle, letters),
  };
  await saveBoard(date, difficulty, userId, board, matchId);
  return board;
};

const scoreFor = (
  puzzle: Crossword,
  board: Board,
  misses: number,
  playerId: string
): number =>
  correctCellsOwned(puzzle, board.letters, board.owners, playerId) -
  misses +
  completedWordBonusOwned(puzzle, board.letters, board.completers, playerId);

/** Restores unsaved placements without overwriting letters already judged. */
const overlayPending = (letters: LetterGrid, pending: PendingMap): string[] => {
  const result = [...letters];
  for (const [key, tile] of Object.entries(pending)) {
    const [row, col] = key.split(':').map(Number);
    if (row === undefined || col === undefined) continue;
    const line = result[row] ?? '';
    if (line[col] !== EMPTY || !/^[A-Z]$/.test(tile.letter)) continue;
    result[row] = line.slice(0, col) + tile.letter + line.slice(col + 1);
  }
  return result;
};

const opponentFromStored = (
  username: string,
  stored: Record<string, string>
): OpponentView => {
  const placed = countNumber(stored.lastPlaced);
  return {
    username,
    score: scoreNumber(stored.score),
    turn: positiveNumber(stored.turn) ?? 1,
    lastMove:
      placed === null
        ? null
        : {
            placed,
            completed: positiveNumber(stored.lastCompleted) ?? 0,
            delta: scoreNumber(stored.lastDelta),
          },
  };
};

export const getOpponent = async (
  date: string,
  difficulty: Difficulty,
  userId: string
): Promise<OpponentView> =>
  opponentFromStored(
    AI_NAME,
    await redis.hGetAll(aiAttemptKey(date, difficulty, userId))
  );

export const loadAttempt = async (
  date: string,
  difficulty: Difficulty,
  userId: string,
  puzzle: Crossword,
  matchId?: string
): Promise<Attempt> => {
  const key = attemptKey(date, difficulty, userId, matchId);
  let stored = await redis.hGetAll(key);
  const expectedPuzzle = puzzleKey(puzzle);
  // A forced replacement can race a load. Reset solo state that belongs to
  // the old puzzle instead of carrying its rack and score onto a new one.
  if (
    matchId === undefined &&
    stored.puzzle !== undefined &&
    stored.puzzle !== expectedPuzzle
  ) {
    await redis.del(
      key,
      aiAttemptKey(date, difficulty, userId),
      boardKey(date, difficulty, userId)
    );
    stored = {};
  }
  const startedAt = positiveNumber(stored.startedAt);
  const createdAt = startedAt ?? Date.now();
  const turn = positiveNumber(stored.turn) ?? 1;
  const elapsedMs = positiveNumber(stored.elapsedMs);
  let board = await loadBoard(
    date,
    difficulty,
    userId,
    puzzle,
    parseLetters(stored.letters, puzzle),
    matchId
  );
  const storedPendings = parsePending(stored.pending);
  const pending: Record<string, string> = {};
  for (const [cell, tile] of Object.entries(storedPendings)) {
    pending[cell] = tile.id;
  }
  const letters = overlayPending(board.letters, storedPendings);
  const misses = missesNumber(stored.misses);
  const score = scoreFor(puzzle, board, misses, userId);
  const storedRack = parseRack(stored.rack);
  let rack = storedRack;
  if (rack === null) {
    const count = planDeal(board.inventory.length, 0, 0).player;
    const draw = drawInventory(board.inventory, count);
    rack = draw.letters.map(makeTile);
    board = { ...board, inventory: draw.remaining };
    await saveBoard(date, difficulty, userId, board, matchId);
  }
  const result = {
    letters,
    rack,
    pending,
    pileCount: board.inventory.length,
    turn,
    score,
    startedAt: createdAt,
    elapsedMs,
  };

  if (startedAt === null) {
    const now = createdAt;
    if (matchId === undefined) {
      await redis.hSet(playersKey(date, difficulty), { [userId]: '1' });
    }
    await redis.hSet(key, {
      startedAt: String(now),
      letters: JSON.stringify(board.letters),
      rack: JSON.stringify(rack),
      turn: String(turn),
      misses: String(misses),
      score: String(score),
      pending: '{}',
      puzzle: expectedPuzzle,
    });
    const firstOpenAt =
      matchId === undefined
        ? await ensureAiFirstOpen(
            redis,
            date,
            difficulty,
            userId,
            createdAt
          )
        : createdAt;
    return { ...result, startedAt: firstOpenAt };
  }

  if (storedRack === null) {
    await redis.hSet(key, { rack: JSON.stringify(rack) });
  }
  if (stored.puzzle === undefined) {
    await redis.hSet(key, { puzzle: expectedPuzzle });
  }
  // Keep the stored total aligned with the board so turn deltas stay honest.
  if (scoreNumber(stored.score) !== score) {
    await redis.hSet(key, { score: String(score) });
  }
  const firstOpenAt =
    matchId === undefined
      ? await ensureAiFirstOpen(redis, date, difficulty, userId, createdAt)
      : createdAt;
  return { ...result, startedAt: firstOpenAt };
};

/**
 * Loads and initializes a solo attempt under the player lock. Two concurrent
 * requests would otherwise deal different racks for the same attempt.
 */
export const loadSoloAttempt = async (
  date: string,
  difficulty: Difficulty,
  userId: string,
  puzzle: Crossword
): Promise<Attempt> =>
  await withLock(
    date,
    difficulty,
    userId,
    () => loadAttempt(date, difficulty, userId, puzzle),
    undefined,
    LOAD_LOCK_ATTEMPTS
  );

/** True when this player already opened the given solo game. */
export const soloAttemptExists = async (
  date: string,
  difficulty: Difficulty,
  userId: string
): Promise<boolean> => {
  const stored = await redis.hGetAll(attemptKey(date, difficulty, userId));
  return positiveNumber(stored.startedAt) !== null;
};

const requireMatchMember = (
  match: StoredMatch | null,
  userId: string
): StoredMatch => {
  if (match === null) throw new Error('Match not found');
  if (!isMatchMember(match, userId)) {
    throw new Error('You are not in this match');
  }
  return match;
};

const requireHumanTurn = async (
  matchId: string,
  userId: string
): Promise<StoredMatch> => {
  const match = requireMatchMember(await readMatch(redis, matchId), userId);
  if (match.status !== 'active') throw new Error('This match has ended');
  if (match.turnUserId !== userId) {
    throw new Error('Wait for your opponent to finish their turn');
  }
  return match;
};

const matchOpponentView = async (
  match: StoredMatch,
  userId: string
): Promise<OpponentView> => {
  const opponent = matchOpponent(match, userId);
  if (opponent === null) throw new Error('You are not in this match');
  const stored = await redis.hGetAll(
    attemptKey(match.date, match.difficulty, opponent.userId, match.id)
  );
  return opponentFromStored(opponent.username, stored);
};

export type MatchGameSnapshot = {
  attempt: Attempt;
  opponent: OpponentView;
  match: StoredMatch;
  puzzle: Crossword;
};

/** Reads both sides while holding the same lock used by human turns. */
export const loadMatchSnapshot = async (
  date: string,
  difficulty: Difficulty,
  matchId: string,
  userId: string,
  puzzle: Crossword
): Promise<MatchGameSnapshot> =>
  await withLock(
    date,
    difficulty,
    userId,
    async () => {
      const match = requireMatchMember(await readMatch(redis, matchId), userId);
      if (match.date !== date || match.difficulty !== difficulty) {
        throw new Error('Match does not belong to this puzzle');
      }
      const attempt = await loadAttempt(
        date,
        difficulty,
        userId,
        puzzle,
        matchId
      );
      const opponent = await matchOpponentView(match, userId);
      return { attempt, opponent, match, puzzle };
    },
    matchId
  );

/** Creates a fresh, isolated board and one rack for each matched player. */
export const createMatchGame = async (params: {
  date: string;
  difficulty: Difficulty;
  matchId: string;
  postId: string;
  gameSeed: string;
  players: readonly [MatchPlayer, MatchPlayer];
  puzzle: Crossword;
  now: number;
}): Promise<StoredMatch> => {
  const { date, difficulty, matchId, players, puzzle, now } = params;
  const letters = emptyGrid(puzzle);
  const inventory = initialInventory(puzzle, letters);
  const plan = planDeal(inventory.length, 0, 0);
  const firstDraw = drawInventory(inventory, plan.player);
  const secondDraw = drawInventory(firstDraw.remaining, plan.opponent);
  const board: Board = {
    letters,
    owners: {},
    completers: {},
    inventory: secondDraw.remaining,
  };
  const racks = [firstDraw.letters, secondDraw.letters].map((lettersDrawn) =>
    lettersDrawn.map(makeTile)
  );
  // Match boards are scoped by match id, so the player id is unused here.
  await saveBoard(date, difficulty, players[0].userId, board, matchId);
  for (let index = 0; index < players.length; index += 1) {
    const player = players[index];
    const rack = racks[index];
    if (player === undefined || rack === undefined) {
      throw new Error('Match player rack missing');
    }
    await redis.hSet(attemptKey(date, difficulty, player.userId, matchId), {
      letters: JSON.stringify(letters),
      rack: JSON.stringify(rack),
      turn: '1',
      misses: '0',
      score: '0',
      startedAt: String(now),
      pending: '{}',
      puzzle: puzzleKey(puzzle),
    });
  }
  const match: StoredMatch = {
    id: matchId,
    postId: params.postId,
    date,
    difficulty,
    gameSeed: params.gameSeed,
    players,
    turnUserId: players[0].userId,
    status: 'active',
    revision: 1,
    createdAt: now,
  };
  await writeMatch(redis, match);
  await Promise.all([
    redis.expire(
      boardKey(date, difficulty, players[0].userId, matchId),
      MATCH_DATA_TTL_SECONDS
    ),
    ...players.map((player) =>
      redis.expire(
        attemptKey(date, difficulty, player.userId, matchId),
        MATCH_DATA_TTL_SECONDS
      )
    ),
  ]);
  return match;
};

/** Removes an unpaired match if queue publication fails. */
export const deleteMatchGame = async (
  matchId: string,
  playerIds: readonly string[]
): Promise<void> => {
  await redis.del(
    matchKey(matchId),
    `${matchPrefix(matchId)}:board`,
    `${matchPrefix(matchId)}:lock`,
    ...playerIds.map((userId) => `${matchPrefix(matchId)}:attempt:${userId}`)
  );
};

/** Marks an active match abandoned without deleting its final board. */
export const abandonMatch = async (
  date: string,
  difficulty: Difficulty,
  matchId: string,
  userId: string
): Promise<StoredMatch> =>
  await withLock(
    date,
    difficulty,
    userId,
    async (lockToken) => {
      const key = matchKey(matchId);
      const matchLockKey = lockKey(date, difficulty, userId, matchId);
      const tx = await redis.watch(key, matchLockKey);
      await assertTokenLock(redis, matchLockKey, lockToken);
      const match = requireMatchMember(await readMatch(redis, matchId), userId);
      if (match.status !== 'active') {
        await tx.unwatch();
        return match;
      }
      const abandoned: StoredMatch = {
        ...match,
        status: 'abandoned',
        revision: match.revision + 1,
      };
      await tx.multi();
      await tx.set(key, JSON.stringify(abandoned));
      if ((await tx.exec()) === null) {
        throw new Error('A turn is already in progress');
      }
      return abandoned;
    },
    matchId
  );

/** Saves unjudged placements separately from the committed board. */
const saveStateUnlocked = async (
  date: string,
  difficulty: Difficulty,
  userId: string,
  letters: LetterGrid,
  rack: readonly RackTile[],
  puzzle: Crossword,
  matchId?: string
): Promise<void> => {
  const key = attemptKey(date, difficulty, userId, matchId);
  if ((await redis.hGet(key, 'elapsedMs')) !== undefined) return;
  if (matchId !== undefined) {
    const match = await requireHumanTurn(matchId, userId);
    if (match.date !== date || match.difficulty !== difficulty) {
      throw new Error('Match does not belong to this puzzle');
    }
  }
  const stored = await redis.hGetAll(key);
  const board = await loadBoard(
    date,
    difficulty,
    userId,
    puzzle,
    emptyGrid(puzzle),
    matchId
  );
  const issued = [
    ...(parseRack(stored.rack) ?? []),
    ...Object.values(parsePending(stored.pending)),
  ];
  const { placements: pending, rack: held } = resolvePlacements(
    board.letters,
    letters,
    issued,
    rack
  );
  await redis.hSet(key, {
    letters: JSON.stringify(letters),
    rack: JSON.stringify(held),
    pending: JSON.stringify(pending),
  });
};

export const saveState = async (
  date: string,
  difficulty: Difficulty,
  userId: string,
  letters: LetterGrid,
  rack: readonly RackTile[],
  puzzle: Crossword,
  matchId?: string
): Promise<void> =>
  await withLock(
    date,
    difficulty,
    userId,
    () =>
      saveStateUnlocked(
        date,
        difficulty,
        userId,
        letters,
        rack,
        puzzle,
        matchId
      ),
    matchId
  );

/**
 * Takes every wrong letter off the board and returns its tile to the rack.
 * Runs over the whole board, so wrong letters saved before this turn ends
 * are recovered too, not only the letters judged this turn.
 */
const reclaimWrongLetters = (
  puzzle: Crossword,
  letters: LetterGrid,
  placements: PendingMap
): { letters: string[]; returned: RackTile[]; cleared: CellPos[] } => {
  const returned: RackTile[] = [];
  const cleared: CellPos[] = [];
  const grid = letters.map((line, row) =>
    line
      .split('')
      .map((char, col) => {
        if (!/[A-Z]/.test(char)) return char;
        if (puzzle.solution[row]?.[col] === char) return char;
        const pos = { row, col };
        returned.push(placements[cellKey(pos)] ?? makeTile(char));
        cleared.push(pos);
        return EMPTY;
      })
      .join('')
  );
  return { letters: grid, returned, cleared };
};

/** Attributes empty cells filled this move to the player who placed them. */
const applyPlacements = (
  board: Board,
  letters: LetterGrid,
  playerId: string
): { letters: string[]; owners: Record<string, string> } => {
  const owners = { ...board.owners };
  const placed = [...board.letters];
  for (let row = 0; row < board.letters.length; row += 1) {
    for (let col = 0; col < (board.letters[row]?.length ?? 0); col += 1) {
      const key = cellKey({ row, col });
      const char = letters[row]?.[col] ?? EMPTY;
      const previous = board.letters[row]?.[col] ?? EMPTY;
      if (char === previous) continue;
      // Occupied squares are locked; a stale client cannot overwrite them.
      if (/[A-Z]/.test(previous)) continue;
      if (!/[A-Z]/.test(char)) continue;
      const line = placed[row] ?? '';
      placed[row] = line.slice(0, col) + char + line.slice(col + 1);
      owners[key] = playerId;
    }
  }
  return { letters: placed, owners };
};

/** Credits a newly finished word to the player who filled its last cell. */
const updateCompleters = (
  puzzle: Crossword,
  before: LetterGrid,
  after: LetterGrid,
  completers: Readonly<Record<string, string>>,
  playerId: string
): { completers: Record<string, string>; completed: string[] } => {
  const next = { ...completers };
  const completed: string[] = [];
  for (const entry of puzzle.entries) {
    const wasComplete = entryCorrect(puzzle, before, entry);
    const isComplete = entryCorrect(puzzle, after, entry);
    if (isComplete && !wasComplete) {
      next[entry.key] = playerId;
      completed.push(entry.key);
    } else if (!isComplete && wasComplete) {
      delete next[entry.key];
    }
  }
  return { completers: next, completed };
};

const refillRack = (
  rack: readonly RackTile[],
  returned: readonly RackTile[],
  inventory: readonly string[],
  drawCount?: number
): { rack: RackTile[]; inventory: string[] } => {
  const room = Math.max(0, RACK_SIZE - rack.length - returned.length);
  const draw = drawInventory(inventory, Math.min(room, drawCount ?? room));
  return {
    rack: [...rack, ...returned, ...draw.letters.map(makeTile)].slice(
      0,
      RACK_SIZE
    ),
    inventory: draw.remaining,
  };
};

/** Exchanges selected rack tiles for unseen letters from the shared pool. */
const exchangeRack = (
  rack: readonly RackTile[],
  swapIds: readonly string[],
  inventory: readonly string[]
): { rack: RackTile[]; inventory: string[] } => {
  const selected = new Set(swapIds);
  if (selected.size !== swapIds.length) {
    throw new Error('Swap contains duplicate tiles');
  }
  const swapped = rack.filter((tile) => selected.has(tile.id));
  if (swapped.length !== selected.size) {
    throw new Error('Swap tile was not issued');
  }
  if (swapped.length === 0)
    return { rack: [...rack], inventory: [...inventory] };
  if (inventory.length < swapped.length) {
    throw new Error('Not enough letters in the shared pile');
  }
  const draw = drawInventory(inventory, swapped.length);
  return {
    rack: [
      ...rack.filter((tile) => !selected.has(tile.id)),
      ...draw.letters.map(makeTile),
    ],
    inventory: [...draw.remaining, ...swapped.map((tile) => tile.letter)],
  };
};

/** Empty cells filled with a surviving letter this move. */
const correctPlaced = (before: LetterGrid, after: LetterGrid): CellPos[] => {
  const cells: CellPos[] = [];
  for (let row = 0; row < after.length; row += 1) {
    for (let col = 0; col < (after[row]?.length ?? 0); col += 1) {
      if ((before[row]?.[col] ?? EMPTY) !== EMPTY) continue;
      if ((after[row]?.[col] ?? EMPTY) === EMPTY) continue;
      cells.push({ row, col });
    }
  }
  return cells;
};

/** Pairs reclaimed cells with the tiles that went back to the rack. */
const wrongLetters = (
  positions: readonly CellPos[],
  returned: readonly RackTile[],
  letters: LetterGrid
): JudgedWrongLetter[] =>
  positions.map((pos, index) => {
    const tile = returned[index];
    return {
      pos,
      id: tile?.id ?? `returned-${pos.row}-${pos.col}`,
      letter: tile?.letter ?? letters[pos.row]?.[pos.col] ?? EMPTY,
    };
  });

/** Completed entries with the cells and points needed for a glow. */
const wordCredits = (
  puzzle: Crossword,
  keys: readonly string[]
): JudgedWord[] =>
  keys.flatMap((key) => {
    const entry = puzzle.entries.find((item) => item.key === key);
    return entry ? [{ key, cells: entry.cells, points: entry.length }] : [];
  });

/** Judges one move and returns the board and player totals after it. */
const judgeMove = (params: {
  puzzle: Crossword;
  board: Board;
  letters: LetterGrid;
  rack: readonly RackTile[];
  placements: PendingMap;
  playerId: string;
  misses: number;
  storedScore: number;
  drawCount?: number;
}): {
  board: Board;
  rack: RackTile[];
  misses: number;
  score: number;
  delta: number;
  returned: number;
  completed: string[];
  judgement: Judgement;
} => {
  const {
    puzzle,
    board,
    letters,
    rack,
    placements,
    playerId,
    misses,
    storedScore,
    drawCount,
  } = params;
  const applied = applyPlacements(board, letters, playerId);
  const judged = reclaimWrongLetters(puzzle, applied.letters, placements);
  const owners = { ...applied.owners };
  for (const cell of judged.cleared) delete owners[cellKey(cell)];
  const completion = updateCompleters(
    puzzle,
    board.letters,
    judged.letters,
    board.completers,
    playerId
  );
  const refill = refillRack(rack, judged.returned, board.inventory, drawCount);
  const nextBoard: Board = {
    letters: judged.letters,
    owners,
    completers: completion.completers,
    inventory: refill.inventory,
  };
  const nextMisses = misses + judged.returned.length;
  const score = scoreFor(puzzle, nextBoard, nextMisses, playerId);
  const judgement: Judgement = {
    correct: correctPlaced(board.letters, judged.letters),
    wrong: wrongLetters(judged.cleared, judged.returned, letters),
    words: wordCredits(puzzle, completion.completed),
  };
  return {
    board: nextBoard,
    rack: refill.rack,
    misses: nextMisses,
    score,
    delta: score - storedScore,
    returned: judged.returned.length,
    completed: completion.completed,
    judgement,
  };
};

type AiAttempt = {
  stored: Record<string, string>;
  rack: RackTile[] | null;
};

const readAiAttempt = async (
  date: string,
  difficulty: Difficulty,
  userId: string
): Promise<AiAttempt> => {
  const stored = await redis.hGetAll(aiAttemptKey(date, difficulty, userId));
  return { stored, rack: parseRack(stored.rack) };
};

/** Gives the AI its first rack from the same pool as the player. */
const loadAiState = async (
  date: string,
  difficulty: Difficulty,
  userId: string,
  board: Board,
  ai: AiAttempt,
  drawCount: number
): Promise<{
  stored: Record<string, string>;
  rack: RackTile[];
  board: Board;
  dealt: boolean;
}> => {
  let rack = ai.rack;
  let nextBoard = board;
  let dealt = false;
  if (rack === null) {
    const draw = drawInventory(board.inventory, drawCount);
    rack = draw.letters.map(makeTile);
    nextBoard = { ...board, inventory: draw.remaining };
    await redis.hSet(aiAttemptKey(date, difficulty, userId), {
      rack: JSON.stringify(rack),
      turn: '1',
      misses: '0',
      score: '0',
    });
    dealt = true;
  }
  return { stored: ai.stored, rack, board: nextBoard, dealt };
};

/**
 * Judges the player's move on their board, then lets their AI move on the
 * updated board. Each side owns its correct letters and completed words.
 */
const judgeTurn = async (params: {
  date: string;
  difficulty: Difficulty;
  userId: string;
  puzzle: Crossword;
  letters: LetterGrid;
  rack: readonly RackTile[];
  swapIds?: readonly string[];
  matchId?: string;
  lockToken?: string;
  timeZone?: string;
}): Promise<TurnResult | null> => {
  const { date, difficulty, userId, puzzle, letters, rack } = params;
  const matchId = params.matchId;
  const lockToken = params.lockToken;
  const timeZone = params.timeZone;
  const key = attemptKey(date, difficulty, userId, matchId);
  if ((await redis.hGet(key, 'elapsedMs')) !== undefined) return null;
  const humanMatch =
    matchId === undefined ? null : await requireHumanTurn(matchId, userId);
  if (
    humanMatch !== null &&
    (humanMatch.date !== date || humanMatch.difficulty !== difficulty)
  ) {
    throw new Error('Match does not belong to this puzzle');
  }

  const stored = await redis.hGetAll(key);
  let board = await loadBoard(
    date,
    difficulty,
    userId,
    puzzle,
    parseLetters(stored.letters, puzzle),
    matchId
  );
  if (isSolved(puzzle, board.letters)) return null;

  // A rack holds at most five tiles, so no turn may place more than that.
  // Without this bound a client could fill the whole grid in one request.
  let placed = 0;
  for (let row = 0; row < puzzle.size; row += 1) {
    for (let col = 0; col < puzzle.size; col += 1) {
      const char = letters[row]?.[col] ?? EMPTY;
      if (!/[A-Z]/.test(char)) continue;
      if ((board.letters[row]?.[col] ?? EMPTY) !== EMPTY) continue;
      placed += 1;
    }
  }
  if (placed > RACK_SIZE)
    throw new Error('Too many letters placed in one turn');

  const issued = [
    ...(parseRack(stored.rack) ?? []),
    ...Object.values(parsePending(stored.pending)),
  ];
  const { placements, rack: held } = resolvePlacements(
    board.letters,
    letters,
    issued,
    rack
  );
  const exchanged = exchangeRack(held, params.swapIds ?? [], board.inventory);
  if (placed === 0 && (params.swapIds?.length ?? 0) === 0) {
    throw new Error(moveRequiredMessage);
  }
  board = { ...board, inventory: exchanged.inventory };
  const turn = (positiveNumber(stored.turn) ?? 1) + 1;

  if (humanMatch !== null && matchId !== undefined) {
    const opponent = matchOpponent(humanMatch, userId);
    if (opponent === null) throw new Error('You are not in this match');
    const opponentKey = attemptKey(date, difficulty, opponent.userId, matchId);
    const opponentStored = await redis.hGetAll(opponentKey);
    const plan = planDeal(
      board.inventory.length,
      held.length,
      parseRack(opponentStored.rack)?.length ?? 0
    );
    const human = judgeMove({
      puzzle,
      board,
      letters,
      rack: exchanged.rack,
      placements,
      playerId: userId,
      misses: missesNumber(stored.misses),
      storedScore: scoreNumber(stored.score),
      drawCount: plan.player,
    });
    board = human.board;
    const solved = isSolved(puzzle, board.letters);
    const completedAt = Date.now();
    const elapsedMs = Math.max(
      1,
      completedAt - (positiveNumber(stored.startedAt) ?? completedAt)
    );
    const attemptValues: Record<string, string> = {
      letters: JSON.stringify(board.letters),
      rack: JSON.stringify(human.rack),
      turn: String(turn),
      misses: String(human.misses),
      score: String(human.score),
      lastPlaced: String(
        human.judgement.correct.length + human.judgement.wrong.length
      ),
      lastCompleted: String(human.completed.length),
      lastDelta: String(human.delta),
      pending: '{}',
      ...(solved
        ? {
            elapsedMs: String(elapsedMs),
            completedAt: String(completedAt),
          }
        : {}),
    };
    const opponentValues: Record<string, string> | null = solved
      ? {
          elapsedMs: String(
            Math.max(
              1,
              completedAt -
                (positiveNumber(opponentStored.startedAt) ?? completedAt)
            )
          ),
          completedAt: String(completedAt),
          pending: '{}',
        }
      : null;
    const nextMatch: StoredMatch = {
      ...humanMatch,
      turnUserId: opponent.userId,
      status: solved ? 'completed' : 'active',
      revision: humanMatch.revision + 1,
    };
    const opponentElapsedMs = solved
      ? Math.max(
          1,
          completedAt -
            (positiveNumber(opponentStored.startedAt) ?? completedAt)
        )
      : null;
    const completedPlayer = (player: MatchPlayer) =>
      player.userId === userId
        ? {
            userId,
            username: player.username,
            score: human.score,
            elapsedMs,
          }
        : {
            userId: player.userId,
            username: player.username,
            score: scoreNumber(opponentStored.score),
            elapsedMs: opponentElapsedMs ?? 1,
          };
    const completedMatch: CompletedMatch | null =
      solved &&
      humanMatch.gameSeed !== undefined &&
      humanMatch.gameSeed !== ''
        ? {
            matchId,
            date,
            difficulty,
            gameSeed: humanMatch.gameSeed,
            completedAt,
            players: [
              completedPlayer(humanMatch.players[0]),
              completedPlayer(humanMatch.players[1]),
            ],
          }
        : null;
    const sharedBoardKey = boardKey(date, difficulty, userId, matchId);
    const matchLockKey = lockKey(date, difficulty, userId, matchId);
    if (lockToken === undefined) throw new Error('Lock token missing');
    if (
      !(await renewTokenLock(redis, matchLockKey, lockToken, LOCK_TTL_SECONDS))
    ) {
      throw new Error('Lock ownership lost');
    }
    const tx = await redis.watch(
      sharedBoardKey,
      key,
      opponentKey,
      matchKey(matchId),
      matchLockKey
    );
    await assertTokenLock(redis, matchLockKey, lockToken);
    await tx.multi();
    await tx.hSet(sharedBoardKey, boardValues(board));
    await tx.hSet(key, attemptValues);
    if (opponentValues !== null) await tx.hSet(opponentKey, opponentValues);
    await tx.set(matchKey(matchId), JSON.stringify(nextMatch));
    if (completedMatch !== null) {
      try {
        await queueCompletedMatch(tx, completedMatch);
      } catch (error) {
        // Never let the tournament handoff block the match completion.
        console.error('Tournament handoff failed', error);
      }
    }
    if ((await tx.exec()) === null) {
      throw new Error('A turn is already in progress');
    }
    if (completedMatch !== null) {
      try {
        await settleTournamentMatch(redis, matchId);
      } catch (error) {
        // Tournament scoring is best effort; the inbox recovers a failure.
        console.error('Tournament settlement failed', error);
      }
    }
    if (solved) {
      // Both players finish when the shared board is solved. A failure for
      // one must not stop the other from receiving credit.
      for (const player of humanMatch.players) {
        try {
          await recordStreakCompletion({
            store: redis,
            userId: player.userId,
            completedAt,
            timeZone: player.userId === userId ? timeZone : undefined,
            fallbackTimeZone: timeZone,
          });
        } catch (error) {
          console.error('Streak update failed', error);
        }
      }
    }
    return {
      letters: board.letters,
      rack: human.rack,
      pileCount: board.inventory.length,
      turn,
      score: human.score,
      delta: human.delta,
      returned: human.returned,
      opponent: opponentFromStored(opponent.username, opponentStored),
      judgement: human.judgement,
      opponentJudgement: emptyJudgement,
      match: toMatchView(nextMatch, userId),
      completion: solved ? { elapsedMs, rank: null } : null,
    };
  }

  const aiAttempt = await readAiAttempt(date, difficulty, userId);
  const plan = planDeal(
    board.inventory.length,
    held.length,
    aiAttempt.rack?.length ?? 0
  );

  const human = judgeMove({
    puzzle,
    board,
    letters,
    rack: exchanged.rack,
    placements,
    playerId: userId,
    misses: missesNumber(stored.misses),
    storedScore: scoreNumber(stored.score),
    drawCount: plan.player,
  });
  board = human.board;
  await redis.hSet(key, {
    letters: JSON.stringify(board.letters),
    rack: JSON.stringify(human.rack),
    turn: String(turn),
    misses: String(human.misses),
    score: String(human.score),
    pending: '{}',
  });

  // The AI responds on every turn, including the one that completes the
  // board, so both sides have taken their final turn before a solve.
  const ai = await loadAiState(
    date,
    difficulty,
    userId,
    board,
    aiAttempt,
    plan.opponent
  );
  board = ai.board;
  let aiPreDealt = ai.dealt;
  if (ai.rack.length === 0 && board.inventory.length > 0) {
    const draw = drawInventory(
      board.inventory,
      Math.min(plan.opponent, RACK_SIZE)
    );
    ai.rack = draw.letters.map(makeTile);
    board = { ...board, inventory: draw.remaining };
    aiPreDealt = true;
  }
  const move = takeAiTurn({
    crossword: puzzle,
    letters: board.letters,
    rack: ai.rack,
    owners: board.owners,
    opponentId: userId,
  });
  const { placements: aiPlacements, rack: aiHeld } = resolvePlacements(
    board.letters,
    move.letters,
    ai.rack,
    move.rack
  );
  const judgedAi = judgeMove({
    puzzle,
    board,
    letters: move.letters,
    rack: aiHeld,
    placements: aiPlacements,
    playerId: AI_ID,
    misses: missesNumber(ai.stored.misses),
    storedScore: scoreNumber(ai.stored.score),
    drawCount: aiPreDealt ? 0 : plan.opponent,
  });
  board = judgedAi.board;
  const aiTurn = (positiveNumber(ai.stored.turn) ?? 1) + 1;
  await redis.hSet(aiAttemptKey(date, difficulty, userId), {
    letters: JSON.stringify(board.letters),
    rack: JSON.stringify(judgedAi.rack),
    turn: String(aiTurn),
    misses: String(judgedAi.misses),
    score: String(judgedAi.score),
    lastPlaced: String(move.placed),
    lastCompleted: String(judgedAi.completed.length),
    lastDelta: String(judgedAi.delta),
  });
  const opponent: OpponentView = {
    username: AI_NAME,
    score: judgedAi.score,
    turn: aiTurn,
    lastMove: {
      placed: move.placed,
      completed: judgedAi.completed.length,
      delta: judgedAi.delta,
    },
  };
  await saveBoard(date, difficulty, userId, board);

  return {
    letters: board.letters,
    rack: human.rack,
    pileCount: board.inventory.length,
    turn,
    score: human.score,
    delta: human.delta,
    returned: human.returned,
    opponent,
    judgement: human.judgement,
    opponentJudgement: judgedAi.judgement,
    match: null,
    completion: null,
  };
};

export const endTurn = async (
  params: Parameters<typeof judgeTurn>[0]
): Promise<TurnResult | null> =>
  await withLock(
    params.date,
    params.difficulty,
    params.userId,
    (token) => judgeTurn({ ...params, lockToken: token }),
    params.matchId
  );

export const restartAttempt = async (
  date: string,
  difficulty: Difficulty,
  userId: string
): Promise<void> => {
  await withLock(date, difficulty, userId, async () => {
    // Only this player's solo game is reset; matches and other players
    // keep their boards. Clearing the first-open anchor restarts the clock.
    await redis.del(
      attemptKey(date, difficulty, userId),
      aiAttemptKey(date, difficulty, userId),
      boardKey(date, difficulty, userId),
      aiFirstOpenKey(date, difficulty, userId)
    );
  });
};

export const rankOf = async (
  date: string,
  difficulty: Difficulty,
  userId: string
): Promise<number | null> => {
  const rank = await redis.zRank(scoresKey(date, difficulty), userId);
  return rank === undefined ? null : rank + 1;
};

export const getLeaderboard = async (
  date: string,
  difficulty: Difficulty,
  currentUserId: string
): Promise<LeaderboardRow[]> => {
  const rows = await redis.zRange(
    scoresKey(date, difficulty),
    0,
    LEADERBOARD_SIZE - 1,
    { by: 'rank' }
  );
  if (rows.length === 0) return [];
  const names = await redis.hMGet(
    namesKey(date, difficulty),
    rows.map((row) => row.member)
  );
  return rows.map((row, index) => ({
    rank: index + 1,
    username: names[index] ?? 'anonymous',
    elapsedMs: row.score,
    isCurrentUser: row.member === currentUserId,
  }));
};

const recordSolve = async (params: {
  date: string;
  difficulty: Difficulty;
  userId: string;
  username: string;
  puzzle: Crossword;
  letters: LetterGrid;
  matchId?: string;
  timeZone?: string;
}): Promise<SubmitResult> => {
  const { date, difficulty, userId, username, puzzle, letters } = params;
  const matchId = params.matchId;
  const timeZone = params.timeZone;
  if (!isSolved(puzzle, letters)) {
    return { correct: false, wrongCount: wrongCells(puzzle, letters).length };
  }

  const key = attemptKey(date, difficulty, userId, matchId);
  const stored = await redis.hGetAll(key);
  if (matchId !== undefined) {
    const match = requireMatchMember(await readMatch(redis, matchId), userId);
    if (match.status === 'abandoned') throw new Error('This match has ended');
    if (match.date !== date || match.difficulty !== difficulty) {
      throw new Error('Match does not belong to this puzzle');
    }
    const board = await loadBoard(
      date,
      difficulty,
      userId,
      puzzle,
      emptyGrid(puzzle),
      matchId
    );
    if (
      !isSolved(puzzle, board.letters) ||
      board.letters.some((row, index) => row !== letters[index])
    ) {
      throw new Error('Shared board is not complete yet');
    }
    const recorded = positiveNumber(stored.elapsedMs);
    const elapsedMs =
      recorded ??
      Math.max(
        1,
        Date.now() - (positiveNumber(stored.startedAt) ?? Date.now())
      );
    // The solving turn already stamped the completion. Reuse it so a retry
    // cannot credit a second calendar day.
    const completedAt = positiveNumber(stored.completedAt) ?? Date.now();
    await redis.hSet(key, {
      elapsedMs: String(elapsedMs),
      completedAt: String(completedAt),
      pending: '{}',
    });
    try {
      await recordStreakCompletion({
        store: redis,
        userId,
        completedAt,
        timeZone,
      });
    } catch (error) {
      console.error('Streak update failed', error);
    }
    return {
      correct: true,
      elapsedMs,
      rank: null,
      leaderboard: [],
      leaderboardResult: null,
    };
  }
  // The client's grid is only a claim. The committed board must be solved
  // too, so a submit cannot score letters that were never judged.
  const board = await loadBoard(
    date,
    difficulty,
    userId,
    puzzle,
    emptyGrid(puzzle)
  );
  if (!isSolved(puzzle, board.letters)) {
    return {
      correct: false,
      wrongCount: wrongCells(puzzle, board.letters).length,
    };
  }
  const recorded = positiveNumber(stored.elapsedMs);
  let elapsedMs = recorded;
  let completedAt = positiveNumber(stored.completedAt);
  let score = scoreNumber(stored.score);

  if (elapsedMs === null) {
    completedAt = Date.now();
    const startedAt = positiveNumber(stored.startedAt) ?? completedAt;
    const firstOpenAt = await ensureAiFirstOpen(
      redis,
      date,
      difficulty,
      userId,
      startedAt,
      completedAt
    );
    elapsedMs = Math.max(1, completedAt - firstOpenAt);
    const scores = scoresKey(date, difficulty);
    const previous = await redis.zScore(scores, userId);
    // Never publish the client's grid to the player's board: turns are the
    // only way letters reach it, so a submit cannot skip the race.
    score = scoreFor(puzzle, board, missesNumber(stored.misses), userId);
    await redis.hSet(key, {
      letters: JSON.stringify(letters),
      score: String(score),
      elapsedMs: String(elapsedMs),
      completedAt: String(completedAt),
      pending: '{}',
    });
    await redis.hSet(namesKey(date, difficulty), { [userId]: username });
    if (previous === undefined || elapsedMs < previous) {
      await redis.zAdd(scores, { member: userId, score: elapsedMs });
    }
  }

  const leaderboardResult = await recordAiResult({
    store: redis,
    date,
    difficulty,
    userId,
    username,
    completedAt: completedAt ?? Date.now(),
    elapsedMs,
    score,
    // The race opponent is the AI's final score on this player's board.
    opponentScore: scoreNumber(
      (await redis.hGetAll(aiAttemptKey(date, difficulty, userId))).score
    ),
  });

  const rank =
    leaderboardResult === null
      ? null
      : await aiDailyRank(redis, date, difficulty, leaderboardResult);

  // A restart can re-solve a game whose result is already immutable. Report
  // the official time, not the practice attempt's clock.
  const officialElapsedMs =
    leaderboardResult === null ? elapsedMs : leaderboardResult.elapsedMs;
  if (officialElapsedMs !== elapsedMs) {
    await redis.hSet(key, { elapsedMs: String(officialElapsedMs) });
  }

  try {
    await recordStreakCompletion({
      store: redis,
      userId,
      completedAt: completedAt ?? Date.now(),
      timeZone,
    });
  } catch (error) {
    console.error('Streak update failed', error);
  }

  return {
    correct: true,
    elapsedMs: officialElapsedMs,
    rank,
    leaderboard: await getLeaderboard(date, difficulty, userId),
    leaderboardResult,
  };
};

export const submitAttempt = async (
  params: Parameters<typeof recordSolve>[0]
): Promise<SubmitResult> =>
  await withLock(
    params.date,
    params.difficulty,
    params.userId,
    () => recordSolve(params),
    params.matchId
  );
