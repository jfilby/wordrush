import { redis } from '@devvit/web/server';
import {
  isRack,
  type JudgedWord,
  type Judgement,
  type JudgedWrongLetter,
  type LeaderboardRow,
  type OpponentView,
  type RackTile,
} from '../../shared/api';
import type { Difficulty } from '../../shared/difficulty';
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

const PREFIX = 'wordrush';
const LEADERBOARD_SIZE = 10;
const AI_ID = 'wordrush-ai';
const AI_NAME = 'WordRush AI';

export type Attempt = {
  letters: string[];
  rack: RackTile[];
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
    };

const attemptKey = (
  postId: string,
  difficulty: Difficulty,
  userId: string
): string => `${PREFIX}:${postId}:${difficulty}:attempt:${userId}`;
const boardKey = (postId: string, difficulty: Difficulty): string =>
  `${PREFIX}:${postId}:${difficulty}:board`;
const scoresKey = (postId: string, difficulty: Difficulty): string =>
  `${PREFIX}:${postId}:${difficulty}:scores`;
const namesKey = (postId: string, difficulty: Difficulty): string =>
  `${PREFIX}:${postId}:${difficulty}:names`;
const playersKey = (postId: string, difficulty: Difficulty): string =>
  `${PREFIX}:${postId}:${difficulty}:players`;
const lockKey = (postId: string, difficulty: Difficulty): string =>
  `${PREFIX}:${postId}:${difficulty}:lock`;

/** Turns mutate one shared board, so they must be serialized. */
const LOCK_TTL_SECONDS = 10;

const acquireLock = async (
  postId: string,
  difficulty: Difficulty
): Promise<string | null> => {
  const key = lockKey(postId, difficulty);
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  if ((await redis.hSetNX(key, 'owner', token)) !== 1) return null;
  await redis.expire(key, LOCK_TTL_SECONDS);
  return token;
};

const releaseLock = async (
  postId: string,
  difficulty: Difficulty,
  token: string
): Promise<void> => {
  const key = lockKey(postId, difficulty);
  if ((await redis.hGet(key, 'owner')) === token) await redis.del(key);
};

/** Runs a shared-board mutation while holding an expiring lock. */
const withLock = async <T>(
  postId: string,
  difficulty: Difficulty,
  run: () => Promise<T>
): Promise<T> => {
  const token = await acquireLock(postId, difficulty);
  if (token === null) throw new Error('A turn is already in progress');
  try {
    return await run();
  } finally {
    await releaseLock(postId, difficulty, token);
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

const saveBoard = async (
  postId: string,
  difficulty: Difficulty,
  board: Board
): Promise<void> => {
  await redis.hSet(boardKey(postId, difficulty), {
    letters: JSON.stringify(board.letters),
    owners: JSON.stringify(board.owners),
    completers: JSON.stringify(board.completers),
    inventory: JSON.stringify(board.inventory),
  });
};

const loadBoard = async (
  postId: string,
  difficulty: Difficulty,
  puzzle: Crossword,
  fallback: LetterGrid
): Promise<Board> => {
  const stored = await redis.hGetAll(boardKey(postId, difficulty));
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
  await saveBoard(postId, difficulty, board);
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

export const getOpponent = async (
  postId: string,
  difficulty: Difficulty
): Promise<OpponentView> => {
  const stored = await redis.hGetAll(attemptKey(postId, difficulty, AI_ID));
  const placed = positiveNumber(stored.lastPlaced);
  return {
    username: AI_NAME,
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
  let board = await loadBoard(
    postId,
    difficulty,
    puzzle,
    parseLetters(stored.letters, puzzle)
  );
  const letters = overlayPending(board.letters, parsePending(stored.pending));
  const misses = missesNumber(stored.misses);
  const score = scoreFor(puzzle, board, misses, userId);
  const storedRack = parseRack(stored.rack);
  let rack = storedRack;
  if (rack === null) {
    const count = planDeal(board.inventory.length, 0, 0).player;
    const draw = drawInventory(board.inventory, count);
    rack = draw.letters.map(makeTile);
    board = { ...board, inventory: draw.remaining };
    await saveBoard(postId, difficulty, board);
  }
  const result = {
    letters,
    rack,
    pileCount: board.inventory.length,
    turn,
    score,
    startedAt: startedAt ?? Date.now(),
    elapsedMs,
  };

  if (startedAt === null) {
    const now = result.startedAt;
    await redis.hSet(playersKey(postId, difficulty), { [userId]: '1' });
    await redis.hSet(key, {
      startedAt: String(now),
      letters: JSON.stringify(board.letters),
      rack: JSON.stringify(rack),
      turn: String(turn),
      misses: String(misses),
      score: String(score),
      pending: '{}',
    });
    return result;
  }

  if (storedRack === null) {
    await redis.hSet(key, { rack: JSON.stringify(rack) });
  }
  // Keep the stored total aligned with the board so turn deltas stay honest.
  if (scoreNumber(stored.score) !== score) {
    await redis.hSet(key, { score: String(score) });
  }
  return result;
};

/** Saves unjudged placements separately from the shared board. */
const saveStateUnlocked = async (
  postId: string,
  difficulty: Difficulty,
  userId: string,
  letters: LetterGrid,
  rack: readonly RackTile[],
  puzzle: Crossword
): Promise<void> => {
  const key = attemptKey(postId, difficulty, userId);
  if ((await redis.hGet(key, 'elapsedMs')) !== undefined) return;
  const stored = await redis.hGetAll(key);
  const board = await loadBoard(postId, difficulty, puzzle, emptyGrid(puzzle));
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
  postId: string,
  difficulty: Difficulty,
  userId: string,
  letters: LetterGrid,
  rack: readonly RackTile[],
  puzzle: Crossword
): Promise<void> =>
  await withLock(postId, difficulty, () =>
    saveStateUnlocked(postId, difficulty, userId, letters, rack, puzzle)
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
  const refill = refillRack(
    rack,
    judged.returned,
    board.inventory,
    drawCount
  );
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
  postId: string,
  difficulty: Difficulty
): Promise<AiAttempt> => {
  const stored = await redis.hGetAll(attemptKey(postId, difficulty, AI_ID));
  return { stored, rack: parseRack(stored.rack) };
};

/** Gives the AI its first rack from the same pool as the player. */
const loadAiState = async (
  postId: string,
  difficulty: Difficulty,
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
    await redis.hSet(attemptKey(postId, difficulty, AI_ID), {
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
 * Judges the player's move on the shared board, then lets the AI move on the
 * updated board. Each player owns their correct letters and the words they
 * complete, so both scores stay independent.
 */
const judgeTurn = async (params: {
  postId: string;
  difficulty: Difficulty;
  userId: string;
  puzzle: Crossword;
  letters: LetterGrid;
  rack: readonly RackTile[];
  swapIds?: readonly string[];
}): Promise<TurnResult | null> => {
  const { postId, difficulty, userId, puzzle, letters, rack } = params;
  const key = attemptKey(postId, difficulty, userId);
  if ((await redis.hGet(key, 'elapsedMs')) !== undefined) return null;

  const stored = await redis.hGetAll(key);
  let board = await loadBoard(
    postId,
    difficulty,
    puzzle,
    parseLetters(stored.letters, puzzle)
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
  board = { ...board, inventory: exchanged.inventory };
  const turn = (positiveNumber(stored.turn) ?? 1) + 1;

  const aiAttempt = await readAiAttempt(postId, difficulty);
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
    postId,
    difficulty,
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
  await redis.hSet(attemptKey(postId, difficulty, AI_ID), {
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
  await saveBoard(postId, difficulty, board);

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
  };
};

export const endTurn = async (
  params: Parameters<typeof judgeTurn>[0]
): Promise<TurnResult | null> =>
  await withLock(params.postId, params.difficulty, () => judgeTurn(params));

export const restartAttempt = async (
  postId: string,
  difficulty: Difficulty,
  userId: string
): Promise<void> => {
  await withLock(postId, difficulty, async () => {
    const key = playersKey(postId, difficulty);
    const players = await redis.hKeys(key);
    // Every player shares the board, so all attempts must be reset with it.
    // Otherwise stale racks and scores survive against a fresh board.
    const ids = [...new Set([...players, userId])];
    await redis.del(
      ...ids.map((id) => attemptKey(postId, difficulty, id)),
      attemptKey(postId, difficulty, AI_ID),
      boardKey(postId, difficulty),
      key
    );
  });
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

const recordSolve = async (params: {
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
    // Never publish the client's grid to the shared board: it would hand the
    // answer to later players and reassign everyone's ownership.
    const board = await loadBoard(
      postId,
      difficulty,
      puzzle,
      emptyGrid(puzzle)
    );
    await redis.hSet(key, {
      letters: JSON.stringify(letters),
      score: String(
        scoreFor(puzzle, board, missesNumber(stored.misses), userId)
      ),
      elapsedMs: String(elapsedMs),
      completedAt: String(Date.now()),
      pending: '{}',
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

export const submitAttempt = async (
  params: Parameters<typeof recordSolve>[0]
): Promise<SubmitResult> =>
  await withLock(params.postId, params.difficulty, () => recordSolve(params));
