import { buildCrossword, type Crossword } from '../../shared/crossword';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  isDifficulty,
  type Difficulty,
} from '../../shared/difficulty';
import { PUZZLES } from '../data/puzzles';

const built = new Map<string, Crossword>();
const byDifficulty = new Map<Difficulty, Crossword[]>();
for (const difficulty of DIFFICULTIES) byDifficulty.set(difficulty, []);
for (const spec of PUZZLES) {
  if (built.has(spec.id)) {
    throw new Error(`Duplicate puzzle id: ${spec.id}`);
  }
  const crossword = buildCrossword(spec);
  built.set(spec.id, crossword);
  byDifficulty.get(spec.difficulty)?.push(crossword);
}
for (const difficulty of DIFFICULTIES) {
  if ((byDifficulty.get(difficulty)?.length ?? 0) === 0) {
    throw new Error(`No puzzles configured for ${difficulty}`);
  }
}

/** Stable FNV-1a hash so a post and tier always pick the same puzzle. */
const hash = (value: string): number => {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
};

/**
 * Resolves the puzzle for a post and tier. A legacy `preferredId` is kept
 * when it belongs to the requested tier; otherwise the tier is picked by
 * the post hash.
 */
export const getPuzzle = (
  postId: string,
  difficulty: Difficulty,
  preferredId?: string
): Crossword => {
  const tier = isDifficulty(difficulty)
    ? (byDifficulty.get(difficulty) ?? [])
    : (byDifficulty.get(DEFAULT_DIFFICULTY) ?? []);
  if (tier.length === 0) throw new Error('No puzzles configured');

  const preferred =
    preferredId === undefined ? undefined : built.get(preferredId);
  if (preferred && preferred.difficulty === difficulty) return preferred;

  const index = hash(`${postId}:${difficulty}`) % tier.length;
  const puzzle = tier[index];
  if (!puzzle) throw new Error('No puzzles configured');
  return puzzle;
};
