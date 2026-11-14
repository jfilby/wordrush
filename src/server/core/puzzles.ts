import { buildCrossword, type Crossword } from '../../shared/crossword';
import { PUZZLES } from '../data/puzzles';

const DAY_MS = 86_400_000;

const built = new Map<string, Crossword>();
for (const spec of PUZZLES) {
  if (built.has(spec.id)) {
    throw new Error(`Duplicate puzzle id: ${spec.id}`);
  }
  built.set(spec.id, buildCrossword(spec));
}

const ids = [...built.keys()];

/** Falls back to the daily puzzle for unknown or missing ids. */
export const getPuzzle = (id: string | undefined): Crossword => {
  const found = id === undefined ? undefined : built.get(id);
  if (found) return found;
  return dailyPuzzle(new Date());
};

export const dailyPuzzle = (now: Date): Crossword => {
  const day = Math.floor(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / DAY_MS
  );
  const id = ids[((day % ids.length) + ids.length) % ids.length];
  const puzzle = id === undefined ? undefined : built.get(id);
  if (!puzzle) throw new Error('No puzzles configured');
  return puzzle;
};
