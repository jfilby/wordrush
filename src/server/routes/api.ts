import { Hono, type Context } from 'hono';
import { context, reddit } from '@devvit/web/server';
import {
  isRack,
  type EndTurnResponse,
  type ErrorResponse,
  type GameResponse,
  type RackTile,
  type SaveLettersResponse,
  type SubmitResponse,
} from '../../shared/api';
import {
  isLetterGrid,
  isValidGrid,
  toPuzzleView,
  type Crossword,
} from '../../shared/crossword';
import {
  DEFAULT_DIFFICULTY,
  isDifficulty,
  type Difficulty,
} from '../../shared/difficulty';
import {
  endTurn,
  getLeaderboard,
  getOpponent,
  loadAttempt,
  rankOf,
  restartAttempt,
  saveState,
  submitAttempt,
} from '../core/game';
import { getPuzzle } from '../core/puzzles';

export const api = new Hono();

type DifficultyBody = { difficulty?: unknown };
type SaveBody = DifficultyBody & { letters?: unknown; rack?: unknown };
type LetterBody = DifficultyBody & { letters?: unknown };

const difficultyFrom = (body: DifficultyBody | null): Difficulty => {
  const raw = body?.difficulty;
  return isDifficulty(raw) ? raw : DEFAULT_DIFFICULTY;
};

const readBody = async <T extends DifficultyBody>(c: Context) =>
  await c.req.json<T>().catch(() => null);

const puzzleFromPost = (postId: string, difficulty: Difficulty): Crossword => {
  const data = context.postData;
  const preferredId =
    typeof data?.puzzleId === 'string' ? data.puzzleId : undefined;
  return getPuzzle(postId, difficulty, preferredId);
};

const viewer = async (): Promise<{ userId: string; username: string }> => {
  const userId = context.userId ?? context.loid ?? 'anonymous';
  const username =
    context.username ?? (await reddit.getCurrentUsername()) ?? 'anonymous';
  return { userId, username };
};

const parseLetters = (
  body: LetterBody | null,
  puzzle: Crossword
): { letters: string[]; difficulty: Difficulty } | null => {
  const letters = body?.letters;
  if (!isLetterGrid(letters) || !isValidGrid(puzzle, letters)) return null;
  return { letters, difficulty: difficultyFrom(body) };
};

const parseSave = (
  body: SaveBody | null,
  puzzle: Crossword
): {
  letters: string[];
  rack: RackTile[];
  difficulty: Difficulty;
} | null => {
  const letters = body?.letters;
  const rack = body?.rack;
  if (!isLetterGrid(letters) || !isValidGrid(puzzle, letters)) return null;
  if (!isRack(rack)) return null;
  return { letters, rack, difficulty: difficultyFrom(body) };
};

const gamePayload = async (
  postId: string,
  difficulty: Difficulty,
  userId: string,
  username: string,
  puzzle: Crossword
): Promise<GameResponse> => {
  const attempt = await loadAttempt(postId, difficulty, userId, puzzle);
  const leaderboard = await getLeaderboard(postId, difficulty, userId);
  const rank =
    attempt.elapsedMs === null
      ? null
      : await rankOf(postId, difficulty, userId);
  return {
    type: 'game',
    difficulty,
    puzzle: toPuzzleView(puzzle),
    letters: attempt.letters,
    rack: attempt.rack,
    turn: attempt.turn,
    score: attempt.score,
    startedAt: attempt.startedAt,
    username,
    completion:
      attempt.elapsedMs === null
        ? null
        : { elapsedMs: attempt.elapsedMs, rank },
    leaderboard,
    opponent: await getOpponent(postId, difficulty),
  };
};

const missingPost = (c: Context) =>
  c.json<ErrorResponse>({ type: 'error', message: 'postId is required' }, 400);

api.get('/game', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const requested = c.req.query('difficulty');
  const difficulty = isDifficulty(requested) ? requested : DEFAULT_DIFFICULTY;
  try {
    const puzzle = puzzleFromPost(postId, difficulty);
    const { userId, username } = await viewer();
    return c.json<GameResponse>(
      await gamePayload(postId, difficulty, userId, username, puzzle)
    );
  } catch (error) {
    console.error(`Game load failed for post ${postId}:`, error);
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Failed to load game' },
      500
    );
  }
});

api.post('/game/restart', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const difficulty = difficultyFrom(await readBody<DifficultyBody>(c));
  try {
    const puzzle = puzzleFromPost(postId, difficulty);
    const { userId, username } = await viewer();
    await restartAttempt(postId, difficulty, userId);
    return c.json<GameResponse>(
      await gamePayload(postId, difficulty, userId, username, puzzle)
    );
  } catch (error) {
    console.error(`Restart failed for post ${postId}:`, error);
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Failed to restart game' },
      500
    );
  }
});

api.post('/game/letters', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const body = await readBody<SaveBody>(c);
  const difficulty = difficultyFrom(body);
  const puzzle = puzzleFromPost(postId, difficulty);
  const parsed = parseSave(body, puzzle);
  if (parsed === null) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid grid' },
      400
    );
  }
  const { userId } = await viewer();
  await saveState(
    postId,
    parsed.difficulty,
    userId,
    parsed.letters,
    parsed.rack,
    puzzle
  );
  return c.json<SaveLettersResponse>({ type: 'saved' });
});

api.post('/game/turn', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const body = await readBody<SaveBody>(c);
  const difficulty = difficultyFrom(body);
  const puzzle = puzzleFromPost(postId, difficulty);
  const parsed = parseSave(body, puzzle);
  if (parsed === null) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid grid' },
      400
    );
  }
  const { userId } = await viewer();
  const result = await endTurn({
    postId,
    difficulty: parsed.difficulty,
    userId,
    puzzle,
    letters: parsed.letters,
    rack: parsed.rack,
  });
  if (result === null) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'This puzzle is already solved' },
      409
    );
  }
  return c.json<EndTurnResponse>({
    type: 'turn',
    letters: result.letters,
    rack: result.rack,
    turn: result.turn,
    score: result.score,
    delta: result.delta,
    returned: result.returned,
    opponent: result.opponent,
  });
});

api.post('/game/submit', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const body = await readBody<LetterBody>(c);
  const difficulty = difficultyFrom(body);
  const puzzle = puzzleFromPost(postId, difficulty);
  const parsed = parseLetters(body, puzzle);
  if (parsed === null) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid grid' },
      400
    );
  }
  const { userId, username } = await viewer();
  const result = await submitAttempt({
    postId,
    difficulty: parsed.difficulty,
    userId,
    username,
    puzzle,
    letters: parsed.letters,
  });
  if (!result.correct) {
    return c.json<SubmitResponse>({
      type: 'incorrect',
      wrongCount: result.wrongCount,
    });
  }
  return c.json<SubmitResponse>({
    type: 'solved',
    elapsedMs: result.elapsedMs,
    rank: result.rank,
    leaderboard: result.leaderboard,
  });
});
