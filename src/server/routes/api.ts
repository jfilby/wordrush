import { Hono, type Context } from 'hono';
import { context, reddit, redis } from '@devvit/web/server';
import {
  isRack,
  type EndTurnResponse,
  type ErrorResponse,
  type GameResponse,
  type MatchmakingResponse,
  moveRequiredMessage,
  type RackTile,
  type SaveLettersResponse,
  type SubmitResponse,
} from '../../shared/api';
import {
  isLetterGrid,
  isValidGrid,
  RACK_SIZE,
  toPuzzleView,
  type Crossword,
} from '../../shared/crossword';
import {
  type DailyGame,
  isUtcDate,
  retentionStart,
  utcDate,
} from '../../shared/dailyGame';
import type { Difficulty } from '../../shared/difficulty';
import { isDifficulty, postDifficulty } from '../../shared/difficulty';
import {
  endTurn,
  type TurnResult,
  getLeaderboard,
  getOpponent,
  loadSoloAttempt,
  restartAttempt,
  saveState,
  soloAttemptExists,
  submitAttempt,
} from '../core/game';
import { isMatchMember, readMatch } from '../core/match';
import { flagRecovery, loadDailyGame } from '../services/dailyGames/storage';
import {
  aiDailyRank,
  getAiDailyLeaderboard,
  readAiResult,
} from '../services/leaderboard/store';
import {
  isLeaderboardCategory,
  isLeaderboardPeriod,
  leaderboardWeekStart,
  type GlobalLeaderboardResponse,
} from '../../shared/leaderboard';
import type { TournamentResponse } from '../../shared/tournament';
import { isValidTimeZone, type StreakView } from '../../shared/streak';
import { getTournamentResponse } from '../services/tournament/store';
import { loadStreak, rememberTimeZone } from '../services/streaks/store';
import {
  cancelMatchmaking,
  getActiveMatchmaking,
  joinMatchmaking,
  loadMatchmakingGame,
} from '../services/matchmaking/store';

export const api = new Hono();

type SaveBody = {
  letters?: unknown;
  rack?: unknown;
  difficulty?: unknown;
  date?: unknown;
  swapIds?: unknown;
  matchId?: unknown;
};
type LetterBody = {
  letters?: unknown;
  difficulty?: unknown;
  date?: unknown;
  matchId?: unknown;
};
type RestartBody = { difficulty?: unknown; date?: unknown };

const readBody = async <T>(c: Context) =>
  await c.req.json<T>().catch(() => null);

const requestedDifficulty = (
  body: {
    difficulty?: unknown;
  } | null
): Difficulty =>
  isDifficulty(body?.difficulty)
    ? body.difficulty
    : postDifficulty(context.postData);

const requestedDate = (value: unknown): string | undefined =>
  isUtcDate(value) ? value : undefined;

/** The browser sends its IANA timezone on every game request. */
const requestTimeZone = (c: Context): string | undefined => {
  const value = c.req.header('x-timezone');
  return isValidTimeZone(value) ? value : undefined;
};

/**
 * The puzzle a solo mutation belongs to. A client may keep playing the game
 * it loaded across UTC midnight, but only while that player already has an
 * attempt for the requested date; otherwise the current date wins.
 */
const soloDate = async (
  userId: string,
  difficulty: Difficulty,
  requested: string | undefined
): Promise<string> => {
  const today = utcDate();
  if (requested === undefined || requested === today) return today;
  if (requested > today) return today;
  if (requested < retentionStart(new Date())) return today;
  return (await soloAttemptExists(requested, difficulty, userId))
    ? requested
    : today;
};

const dailyGame = async (
  date: string,
  difficulty: Difficulty
): Promise<DailyGame | null> => {
  try {
    return await loadDailyGame(redis, date, difficulty);
  } catch (error) {
    console.error(`Daily game load failed for ${date}:${difficulty}`, error);
    return null;
  }
};

const dailyPuzzle = async (
  date: string,
  difficulty: Difficulty
): Promise<Crossword | null> =>
  (await dailyGame(date, difficulty))?.crossword ?? null;

const gameUnavailable = async (
  c: Context,
  date: string,
  difficulty: Difficulty
) => {
  try {
    await flagRecovery(redis, { date, difficulty }, Date.now());
  } catch (error) {
    console.error('Could not flag daily game recovery', error);
  }
  console.warn('Daily game unavailable', { date, difficulty });
  return c.json<ErrorResponse>(
    {
      type: 'error',
      message:
        "Today's game is temporarily unavailable. Please check back soon.",
    },
    503
  );
};

const viewer = async (): Promise<{ userId: string; username: string }> => {
  const userId = context.userId ?? context.loid ?? 'anonymous';
  const username =
    context.username ?? (await reddit.getCurrentUsername()) ?? 'anonymous';
  return { userId, username };
};

const humanViewer = async (): Promise<{ userId: string; username: string }> => {
  const userId = context.userId;
  if (!userId) throw new Error('Sign in to play with another human');
  const current = await viewer();
  return { ...current, userId };
};

const parseMatchId = (value: unknown): string | null | undefined => {
  if (value === undefined) return undefined;
  return typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value)
    ? value
    : null;
};

const mutationTarget = async (
  matchId: string | undefined,
  userId: string,
  fallback: Difficulty,
  requested?: string
): Promise<{ date: string; difficulty: Difficulty }> => {
  if (matchId === undefined) {
    return {
      date: await soloDate(userId, fallback, requested),
      difficulty: fallback,
    };
  }
  const match = await readMatch(redis, matchId);
  if (match === null) throw new Error('Match not found');
  if (match.postId !== context.postId) {
    throw new Error('Match does not belong to this post');
  }
  if (!isMatchMember(match, userId)) {
    throw new Error('You are not in this match');
  }
  return { date: match.date, difficulty: match.difficulty };
};

const parseLetters = (
  body: LetterBody | null,
  puzzle: Crossword
): string[] | null => {
  const letters = body?.letters;
  return isLetterGrid(letters) && isValidGrid(puzzle, letters) ? letters : null;
};

const parseSave = (
  body: SaveBody | null,
  puzzle: Crossword
): { letters: string[]; rack: RackTile[] } | null => {
  const letters = body?.letters;
  const rack = body?.rack;
  if (!isLetterGrid(letters) || !isValidGrid(puzzle, letters)) return null;
  if (!isRack(rack)) return null;
  return { letters: letters, rack: rack };
};

const parseSwapIds = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) return null;
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item === '') return null;
    ids.push(item);
  }
  if (ids.length === 0 || ids.length > RACK_SIZE) return null;
  if (new Set(ids).size !== ids.length) return null;
  return ids;
};

const gamePayload = async (
  date: string,
  difficulty: Difficulty,
  userId: string,
  username: string,
  puzzle: Crossword
): Promise<GameResponse> => {
  const attempt = await loadSoloAttempt(date, difficulty, userId, puzzle);
  const leaderboard = await getLeaderboard(date, difficulty, userId);
  const result = await readAiResult(redis, date, difficulty, userId);
  const rank =
    result === null
      ? null
      : await aiDailyRank(redis, date, difficulty, result);
  return {
    type: 'game',
    difficulty: difficulty,
    date: date,
    puzzle: toPuzzleView(puzzle),
    letters: attempt.letters,
    rack: attempt.rack,
    pending: attempt.pending,
    pileCount: attempt.pileCount,
    turn: attempt.turn,
    score: attempt.score,
    startedAt: attempt.startedAt,
    username: username,
    completion:
      attempt.elapsedMs === null
        ? null
        : {
            elapsedMs: attempt.elapsedMs,
            rank,
            ...(result === null
              ? {}
              : {
                  outcome: result.outcome,
                  opponentScore: result.opponentScore,
                  score: result.score,
                }),
          },
    leaderboard: leaderboard,
    opponent: await getOpponent(date, difficulty, userId),
  };
};

const turnResponse = (result: TurnResult): EndTurnResponse => ({
  type: 'turn',
  letters: result.letters,
  rack: result.rack,
  pileCount: result.pileCount,
  turn: result.turn,
  score: result.score,
  delta: result.delta,
  returned: result.returned,
  opponent: result.opponent,
  judgement: result.judgement,
  opponentJudgement: result.opponentJudgement,
  match: result.match,
  completion: result.completion,
});

const missingPost = (c: Context) =>
  c.json<ErrorResponse>({ type: 'error', message: 'postId is required' }, 400);

const invalidMoves = new Set([
  'Too many letters placed in one turn',
  moveRequiredMessage,
  'Rack contains duplicate tiles',
  'Rack contains a tile that was not issued',
  'Rack tile letter does not match the issued tile',
  'Placements do not match the rack',
  'Placed letter is not in the rack',
  'Swap contains duplicate tiles',
  'Swap tile was not issued',
  'Not enough letters in the shared pile',
]);

const mutationFailed = (c: Context, error: unknown) => {
  if (
    error instanceof Error &&
    error.message === 'A turn is already in progress'
  ) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Another move is in progress' },
      409
    );
  }
  if (error instanceof Error && invalidMoves.has(error.message)) {
    return c.json<ErrorResponse>(
      { type: 'error', message: error.message },
      400
    );
  }
  if (
    error instanceof Error &&
    (error.message === 'Wait for your opponent to finish their turn' ||
      error.message === 'This match has ended' ||
      error.message === 'Shared board is not complete yet' ||
      error.message === 'Matchmaking is already in progress' ||
      error.message === 'Lock ownership lost')
  ) {
    return c.json<ErrorResponse>(
      { type: 'error', message: error.message },
      409
    );
  }
  if (error instanceof Error && error.message === 'Match not found') {
    return c.json<ErrorResponse>(
      { type: 'error', message: error.message },
      404
    );
  }
  if (
    error instanceof Error &&
    (error.message === 'You are not in this match' ||
      error.message === 'Match does not belong to this puzzle' ||
      error.message === 'Match does not belong to this post')
  ) {
    return c.json<ErrorResponse>(
      { type: 'error', message: error.message },
      403
    );
  }
  if (error instanceof Error && error.message === 'Puzzle unavailable') {
    return c.json<ErrorResponse>(
      {
        type: 'error',
        message:
          "Today's game is temporarily unavailable. Please check back soon.",
      },
      503
    );
  }
  console.error('Move failed:', error);
  return c.json<ErrorResponse>(
    { type: 'error', message: 'Could not complete the move' },
    500
  );
};

api.get('/match', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  // Guests still play the AI game; they just have no human match state.
  if (!context.userId) {
    return c.json<MatchmakingResponse>({ type: 'idle' });
  }
  try {
    const { userId, username } = await humanViewer();
    let cached: {
      date: string;
      difficulty: Difficulty;
      game: DailyGame | null;
    } | null = null;
    const loadFor = async (date: string, difficulty: Difficulty) => {
      if (
        cached !== null &&
        cached.date === date &&
        cached.difficulty === difficulty
      ) {
        return cached.game;
      }
      const game = await dailyGame(date, difficulty);
      cached = { date, difficulty, game };
      return game;
    };
    const active = await getActiveMatchmaking(
      redis,
      postId,
      userId,
      Date.now(),
      async (date, difficulty) => (await loadFor(date, difficulty))?.seed
    );
    if (active === null) return c.json<MatchmakingResponse>({ type: 'idle' });
    if (active.kind === 'waiting') {
      return c.json<MatchmakingResponse>({
        type: 'waiting',
        ticketId: active.ticket.ticketId,
        joinedAt: active.ticket.joinedAt,
        difficulty: active.ticket.difficulty,
      });
    }
    const game = await loadFor(active.date, active.difficulty);
    if (game === null) {
      return await gameUnavailable(c, active.date, active.difficulty);
    }
    return c.json<MatchmakingResponse>({
      type: 'game',
      game: await loadMatchmakingGame(active, userId, username, game.crossword),
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Sign in')) {
      return c.json<ErrorResponse>(
        { type: 'error', message: error.message },
        401
      );
    }
    return mutationFailed(c, error);
  }
});

api.post('/match/join', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const body = await readBody<RestartBody>(c);
  if (!isDifficulty(body?.difficulty)) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid difficulty' },
      400
    );
  }
  const date = utcDate();
  const difficulty = body.difficulty;
  try {
    const { userId, username } = await humanViewer();
    await rememberTimeZone(redis, userId, requestTimeZone(c));
    const game = await dailyGame(date, difficulty);
    if (game === null) return await gameUnavailable(c, date, difficulty);
    return c.json<MatchmakingResponse>(
      await joinMatchmaking({
        store: redis,
        postId,
        date,
        difficulty,
        userId,
        username,
        gameSeed: game.seed,
        puzzle: game.crossword,
        loadPuzzle: dailyPuzzle,
        now: Date.now(),
      })
    );
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Sign in')) {
      return c.json<ErrorResponse>(
        { type: 'error', message: error.message },
        401
      );
    }
    return mutationFailed(c, error);
  }
});

api.post('/match/cancel', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  try {
    const { userId } = await humanViewer();
    await cancelMatchmaking(redis, postId, userId);
    return c.json<MatchmakingResponse>({ type: 'idle' });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Sign in')) {
      return c.json<ErrorResponse>(
        { type: 'error', message: error.message },
        401
      );
    }
    return mutationFailed(c, error);
  }
});

api.get('/game', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const difficulty = postDifficulty(context.postData);
  const date = utcDate();
  try {
    const puzzle = await dailyPuzzle(date, difficulty);
    if (puzzle === null) return await gameUnavailable(c, date, difficulty);
    const { userId, username } = await viewer();
    return c.json<GameResponse>(
      await gamePayload(date, difficulty, userId, username, puzzle)
    );
  } catch (error) {
    console.error(`Game load failed for post ${postId}:`, error);
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Failed to load game' },
      500
    );
  }
});

api.get('/streak', async (c) => {
  try {
    const { userId } = await viewer();
    return c.json<StreakView>(
      await loadStreak(redis, userId, requestTimeZone(c))
    );
  } catch (error) {
    console.error('Streak load failed', error);
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Failed to load streak' },
      500
    );
  }
});

api.get('/leaderboard', async (c) => {
  const category = c.req.query('category') ?? 'ai';
  if (!isLeaderboardCategory(category) || category !== 'ai') {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Leaderboard category is not available' },
      400
    );
  }
  const period = c.req.query('period') ?? 'daily';
  if (!isLeaderboardPeriod(period) || period !== 'daily') {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Leaderboard period is not available' },
      400
    );
  }
  const requested = c.req.query('difficulty');
  const difficulty = isDifficulty(requested)
    ? requested
    : postDifficulty(context.postData);
  try {
    const { userId } = await viewer();
    return c.json<GlobalLeaderboardResponse>(
      await getAiDailyLeaderboard({
        store: redis,
        date: utcDate(),
        difficulty,
        viewerId: userId,
      })
    );
  } catch (error) {
    console.error('Leaderboard load failed', error);
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Failed to load leaderboard' },
      500
    );
  }
});

api.get('/tournament', async (c) => {
  const requested = c.req.query('difficulty');
  if (requested !== undefined && !isDifficulty(requested)) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid tournament difficulty' },
      400
    );
  }
  const difficulty = isDifficulty(requested)
    ? requested
    : postDifficulty(context.postData);
  const requestedWeek = c.req.query('week');
  if (
    requestedWeek !== undefined &&
    (!isUtcDate(requestedWeek) ||
      leaderboardWeekStart(requestedWeek) !== requestedWeek)
  ) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid tournament week' },
      400
    );
  }
  const weekStart = requestedWeek ?? leaderboardWeekStart(utcDate());
  try {
    const { userId } = await viewer();
    const result = await getTournamentResponse({
      store: redis,
      difficulty,
      weekStart,
      viewerId: userId,
    });
    if (result === null) {
      return c.json<ErrorResponse>(
        { type: 'error', message: 'Tournament not found' },
        404
      );
    }
    return c.json<TournamentResponse>(result);
  } catch (error) {
    console.error('Tournament load failed', error);
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Failed to load tournament' },
      500
    );
  }
});

api.post('/game/difficulty', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const body = await readBody<RestartBody>(c);
  if (!isDifficulty(body?.difficulty)) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid difficulty' },
      400
    );
  }
  const difficulty = body.difficulty;
  const date = utcDate();
  try {
    const puzzle = await dailyPuzzle(date, difficulty);
    if (puzzle === null) return await gameUnavailable(c, date, difficulty);
    const { userId, username } = await viewer();
    return c.json<GameResponse>(
      await gamePayload(date, difficulty, userId, username, puzzle)
    );
  } catch (error) {
    console.error(`Difficulty load failed for post ${postId}:`, error);
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Failed to load difficulty' },
      500
    );
  }
});

api.post('/game/restart', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const body = await readBody<RestartBody>(c);
  const difficulty = requestedDifficulty(body);
  try {
    const { userId, username } = await viewer();
    const date = await soloDate(
      userId,
      difficulty,
      requestedDate(body?.date)
    );
    const puzzle = await dailyPuzzle(date, difficulty);
    if (puzzle === null) return await gameUnavailable(c, date, difficulty);
    await restartAttempt(date, difficulty, userId);
    return c.json<GameResponse>(
      await gamePayload(date, difficulty, userId, username, puzzle)
    );
  } catch (error) {
    return mutationFailed(c, error);
  }
});

api.post('/game/letters', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const body = await readBody<SaveBody>(c);
  const matchId = parseMatchId(body?.matchId);
  if (matchId === null) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid match id' },
      400
    );
  }
  try {
    const { userId } = await viewer();
    const { date, difficulty } = await mutationTarget(
      matchId,
      userId,
      requestedDifficulty(body),
      requestedDate(body?.date)
    );
    const puzzle = await dailyPuzzle(date, difficulty);
    if (puzzle === null) return await gameUnavailable(c, date, difficulty);
    const parsed = parseSave(body, puzzle);
    if (parsed === null) {
      return c.json<ErrorResponse>(
        { type: 'error', message: 'Invalid grid' },
        400
      );
    }
    await saveState(
      date,
      difficulty,
      userId,
      parsed.letters,
      parsed.rack,
      puzzle,
      matchId
    );
    return c.json<SaveLettersResponse>({ type: 'saved' });
  } catch (error) {
    return mutationFailed(c, error);
  }
});

api.post('/game/turn', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const body = await readBody<SaveBody>(c);
  const matchId = parseMatchId(body?.matchId);
  if (matchId === null) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid match id' },
      400
    );
  }
  try {
    const { userId } = await viewer();
    const { date, difficulty } = await mutationTarget(
      matchId,
      userId,
      requestedDifficulty(body),
      requestedDate(body?.date)
    );
    const puzzle = await dailyPuzzle(date, difficulty);
    if (puzzle === null) return await gameUnavailable(c, date, difficulty);
    const parsed = parseSave(body, puzzle);
    if (parsed === null) {
      return c.json<ErrorResponse>(
        { type: 'error', message: 'Invalid grid' },
        400
      );
    }
    const result = await endTurn({
      date,
      difficulty,
      userId,
      puzzle,
      letters: parsed.letters,
      rack: parsed.rack,
      matchId,
      timeZone: requestTimeZone(c),
    });
    if (result === null) {
      return c.json<ErrorResponse>(
        { type: 'error', message: 'This puzzle is already solved' },
        409
      );
    }
    return c.json<EndTurnResponse>(turnResponse(result));
  } catch (error) {
    return mutationFailed(c, error);
  }
});

api.post('/game/swap', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const body = await readBody<SaveBody>(c);
  const matchId = parseMatchId(body?.matchId);
  if (matchId === null) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid match id' },
      400
    );
  }
  try {
    const { userId } = await viewer();
    const { date, difficulty } = await mutationTarget(
      matchId,
      userId,
      requestedDifficulty(body),
      requestedDate(body?.date)
    );
    const puzzle = await dailyPuzzle(date, difficulty);
    if (puzzle === null) return await gameUnavailable(c, date, difficulty);
    const parsed = parseSave(body, puzzle);
    const swapIds = parseSwapIds(body?.swapIds);
    if (parsed === null || swapIds === null) {
      return c.json<ErrorResponse>(
        { type: 'error', message: 'Invalid swap request' },
        400
      );
    }
    const result = await endTurn({
      date,
      difficulty,
      userId,
      puzzle,
      letters: parsed.letters,
      rack: parsed.rack,
      swapIds,
      matchId,
      timeZone: requestTimeZone(c),
    });
    if (result === null) {
      return c.json<ErrorResponse>(
        { type: 'error', message: 'This puzzle is already solved' },
        409
      );
    }
    return c.json<EndTurnResponse>(turnResponse(result));
  } catch (error) {
    return mutationFailed(c, error);
  }
});

api.post('/game/submit', async (c) => {
  const postId = context.postId;
  if (!postId) return missingPost(c);
  const body = await readBody<LetterBody>(c);
  const matchId = parseMatchId(body?.matchId);
  if (matchId === null) {
    return c.json<ErrorResponse>(
      { type: 'error', message: 'Invalid match id' },
      400
    );
  }
  try {
    const { userId, username } = await viewer();
    const { date, difficulty } = await mutationTarget(
      matchId,
      userId,
      requestedDifficulty(body),
      requestedDate(body?.date)
    );
    const puzzle = await dailyPuzzle(date, difficulty);
    if (puzzle === null) return await gameUnavailable(c, date, difficulty);
    const letters = parseLetters(body, puzzle);
    if (letters === null) {
      return c.json<ErrorResponse>(
        { type: 'error', message: 'Invalid grid' },
        400
      );
    }
    const result = await submitAttempt({
      date,
      difficulty,
      userId,
      username,
      puzzle,
      letters,
      matchId,
      timeZone: requestTimeZone(c),
    });
    if (!result.correct) {
      return c.json<SubmitResponse>({
        type: 'incorrect',
        wrongCount: result.wrongCount,
      });
    }
    const leaderboardResult = result.leaderboardResult;
    return c.json<SubmitResponse>({
      type: 'solved',
      elapsedMs: result.elapsedMs,
      rank: result.rank,
      leaderboard: result.leaderboard,
      ...(leaderboardResult === null
        ? {}
        : {
            outcome: leaderboardResult.outcome,
            opponentScore: leaderboardResult.opponentScore,
            score: leaderboardResult.score,
          }),
    });
  } catch (error) {
    return mutationFailed(c, error);
  }
});
