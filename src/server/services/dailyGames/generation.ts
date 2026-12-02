import {
  DAILY_GAME_VERSION,
  dailyGameId,
  parseDailyGame,
  type DailyGame,
  type DailyGameTarget,
} from '../../../shared/dailyGame';
import type { Difficulty } from '../../../shared/difficulty';
import {
  acquireGenerationLock,
  gameSeed,
  loadDailyGame,
  markFailed,
  markGenerating,
  publishDailyGame,
  releaseGenerationLock,
  type DailyGameRedis,
} from './storage';

export const GENERATION_TIMEOUT_MS = 25_000;
const MAX_PUBLISH_ATTEMPTS = 3;

export type GenerationOutcome =
  | { status: 'generated'; game: DailyGame }
  | { status: 'exists'; game: DailyGame }
  | { status: 'locked' }
  | { status: 'failed'; error: string };

type GenerateDailyGameOptions = {
  store: DailyGameRedis;
  target: DailyGameTarget;
  seed?: string;
  force?: boolean;
  now?: () => number;
  generate: (date: string, seed: string) => Promise<DailyGame>;
  voidTournamentDay?: (date: string, difficulty: Difficulty) => Promise<void>;
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Generation failed';

const withTimeout = async <T>(promise: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Generation timed out')),
          GENERATION_TIMEOUT_MS
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

const validateCandidate = (
  value: unknown,
  target: DailyGameTarget,
  seed: string
): DailyGame => {
  const candidate = parseDailyGame(
    typeof value === 'string' ? value : JSON.stringify(value)
  );
  if (
    candidate === null ||
    candidate.date !== target.date ||
    candidate.difficulty !== target.difficulty ||
    candidate.seed !== seed ||
    candidate.id !== dailyGameId(target.date, target.difficulty) ||
    candidate.version !== DAILY_GAME_VERSION
  ) {
    throw new Error('Generator returned an invalid game for this target');
  }
  return candidate;
};

/** One locked, bounded, idempotent generation attempt. */
export const generateDailyGame = async (
  options: GenerateDailyGameOptions
): Promise<GenerationOutcome> => {
  const { store, target } = options;
  const now = options.now ?? Date.now;
  const seed = options.seed ?? gameSeed(target);
  let token: string | null = null;
  let publishing = false;
  let existing: DailyGame | null = null;
  try {
    token = await acquireGenerationLock(store, target, now());
    if (token === null) return { status: 'locked' };

    existing = await loadDailyGame(store, target.date, target.difficulty);
    if (existing !== null && !options.force) {
      await releaseGenerationLock(store, target, token);
      return { status: 'exists', game: existing };
    }

    const state = await markGenerating(store, target, token, now());
    if (state === null) {
      await releaseGenerationLock(store, target, token).catch(
        () => undefined
      );
      return { status: 'locked' };
    }
    for (let attempt = 0; attempt < MAX_PUBLISH_ATTEMPTS; attempt += 1) {
      const attemptSeed = attempt === 0 ? seed : `${seed}:retry:${attempt}`;
      const candidate = validateCandidate(
        await withTimeout(options.generate(target.date, attemptSeed)),
        target,
        attemptSeed
      );

      publishing = true;
      const result = await publishDailyGame(store, candidate, token, now());
      if (result === 'published') {
        if (existing !== null && options.voidTournamentDay !== undefined) {
          await options
            .voidTournamentDay(target.date, target.difficulty)
            .catch((error) => {
              console.error('Tournament day void failed', error);
            });
        }
        console.info('Daily game generated', {
          date: target.date,
          difficulty: target.difficulty,
          version: candidate.version,
        });
        return { status: 'generated', game: candidate };
      }

      // A forced replacement keeps the old game live until the swap lands.
      // Only accept a winner that is actually newer than the old game.
      const winner = await loadDailyGame(store, target.date, target.difficulty);
      if (
        winner !== null &&
        (existing === null || winner.seed !== existing.seed)
      ) {
        await releaseGenerationLock(store, target, token);
        return { status: 'exists', game: winner };
      }
    }
    throw new Error('Game publication conflicted');
  } catch (error) {
    if (token !== null) {
      if (publishing) {
        const committed = await loadDailyGame(
          store,
          target.date,
          target.difficulty
        ).catch(() => null);
        if (
          committed !== null &&
          (existing === null || committed.seed !== existing.seed)
        ) {
          await releaseGenerationLock(store, target, token).catch(
            () => undefined
          );
          return { status: 'exists', game: committed };
        }
      }
      await markFailed(store, target, token, error, now()).catch(
        () => undefined
      );
      await releaseGenerationLock(store, target, token).catch(() => undefined);
    }
    const message = errorMessage(error);
    console.error('Daily game generation failed', {
      date: target.date,
      difficulty: target.difficulty,
      error: message,
    });
    return { status: 'failed', error: message };
  }
};
