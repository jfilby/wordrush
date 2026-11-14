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
  endTurn,
  getLeaderboard,
  loadAttempt,
  rankOf,
  restartAttempt,
  saveState,
  submitAttempt,
} from '../core/game';
import { getPuzzle } from '../core/puzzles';

export const api = new Hono();

const puzzleFromPost = (): Crossword => {
  const data = context.postData;
  const id = typeof data?.puzzleId === 'string' ? data.puzzleId : undefined;
  return getPuzzle(id);
};

const viewer = async (): Promise<{ userId: string; username: string }> => {
  const userId = context.userId ?? context.loid ?? 'anonymous';
  const username =
    context.username ?? (await reddit.getCurrentUsername()) ?? 'anonymous';
  return { userId, username };
};

const readLetters = async (
  c: Context,
  puzzle: Crossword
): Promise<string[] | null> => {
  const body = await c.req.json<{ letters?: unknown }>().catch(() => null);
  const letters = body?.letters;
  if (!isLetterGrid(letters) || !isValidGrid(puzzle, letters)) return null;
  return letters;
};

const readSaveBody = async (
  c: Context,
  puzzle: Crossword
): Promise<{ letters: string[]; rack: RackTile[] } | null> => {
  const body = await c.req
    .json<{ letters?: unknown; rack?: unknown }>()
    .catch(() => null);
  const letters = body?.letters;
  const rack = body?.rack;
  if (!isLetterGrid(letters) || !isValidGrid(puzzle, letters)) return null;
  if (!isRack(rack)) return null;
  return { letters, rack };
};

const gamePayload = async (
  postId: string,
  userId: string,
  username: string,
  puzzle: Crossword
): Promise<GameResponse> => {
  const attempt = await loadAttempt(postId, userId, puzzle);
  const leaderboard = await getLeaderboard(postId, userId);
  const rank = attempt.elapsedMs === null ? null : await rankOf(postId, userId);
  return {
    type: 'game',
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
  };
};

api.get('/game', async (c) => {
  const postId = context.postId;
  if (!postId) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'postId is required' },
      400
    );
  }
  try {
    const puzzle = puzzleFromPost();
    const { userId, username } = await viewer();
    return c.json<GameResponse>(
      await gamePayload(postId, userId, username, puzzle)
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
  if (!postId) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'postId is required' },
      400
    );
  }
  try {
    const puzzle = puzzleFromPost();
    const { userId, username } = await viewer();
    await restartAttempt(postId, userId);
    return c.json<GameResponse>(
      await gamePayload(postId, userId, username, puzzle)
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
  if (!postId) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'postId is required' },
      400
    );
  }
  const puzzle = puzzleFromPost();
  const body = await readSaveBody(c, puzzle);
  if (body === null) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid grid' },
      400
    );
  }
  const { userId } = await viewer();
  await saveState(postId, userId, body.letters, body.rack);
  return c.json<SaveLettersResponse>({ type: 'saved' });
});

api.post('/game/turn', async (c) => {
  const postId = context.postId;
  if (!postId) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'postId is required' },
      400
    );
  }
  const puzzle = puzzleFromPost();
  const body = await readSaveBody(c, puzzle);
  if (body === null) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid grid' },
      400
    );
  }
  const { userId } = await viewer();
  const result = await endTurn({
    postId,
    userId,
    puzzle,
    letters: body.letters,
    rack: body.rack,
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
  });
});

api.post('/game/submit', async (c) => {
  const postId = context.postId;
  if (!postId) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'postId is required' },
      400
    );
  }
  const puzzle = puzzleFromPost();
  const letters = await readLetters(c, puzzle);
  if (letters === null) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid grid' },
      400
    );
  }
  const { userId, username } = await viewer();
  const result = await submitAttempt({
    postId,
    userId,
    username,
    puzzle,
    letters,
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
