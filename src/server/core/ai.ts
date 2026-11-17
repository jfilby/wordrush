import type { RackTile } from '../../shared/api';
import {
  EMPTY,
  cellKey,
  entryCorrect,
  oneAwayEntries,
  type CellPos,
  type Crossword,
  type EntryView,
  type LetterGrid,
} from '../../shared/crossword';

/** Enough random samples to find a good move without a search explosion. */
const SAMPLES = 150;
const SHORT_WORD_PENALTY = 1;
const LONG_WORD_PENALTY = 10;
const COMPLETION_REWARD = 50;
const GIFT_PENALTY = 1000;

export type AiMove = {
  letters: string[];
  rack: RackTile[];
  placed: number;
  completed: number;
};

type Placement = { tile: RackTile; pos: CellPos };

const shuffle = <T>(items: readonly T[], random: () => number): T[] => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const first = result[i];
    const second = result[j];
    if (first === undefined || second === undefined) continue;
    result[i] = second;
    result[j] = first;
  }
  return result;
};

const withPlacements = (
  letters: LetterGrid,
  placements: readonly Placement[]
): string[] => {
  const result = [...letters];
  for (const { tile, pos } of placements) {
    const line = result[pos.row] ?? '';
    result[pos.row] =
      line.slice(0, pos.col) + tile.letter + line.slice(pos.col + 1);
  }
  return result;
};

const nearCompletePenalty = (entries: readonly EntryView[]): number =>
  entries.reduce(
    (total, entry) =>
      total +
      (entry.length > 4 ? LONG_WORD_PENALTY : SHORT_WORD_PENALTY),
    0
  );

const newlyCompleted = (
  crossword: Crossword,
  before: LetterGrid,
  after: LetterGrid
): EntryView[] =>
  crossword.entries.filter(
    (entry) =>
      !entryCorrect(crossword, before, entry) &&
      entryCorrect(crossword, after, entry)
  );

/**
 * Picks a random number of correct letters to play, then samples placements.
 * It completes words when it can, but never sets up the next player with a
 * longer word one letter short. Remaining one-letter gaps are penalized too,
 * most heavily for long words.
 */
export const takeAiTurn = (params: {
  crossword: Crossword;
  letters: LetterGrid;
  rack: readonly RackTile[];
  random?: () => number;
}): AiMove => {
  const { crossword, rack, random = Math.random } = params;
  const count = Math.min(rack.length, 1 + Math.floor(random() * 5));
  if (count === 0) {
    return {
      letters: [...params.letters],
      rack: [...rack],
      placed: 0,
      completed: 0,
    };
  }

  const candidates: Placement[] = [];
  for (const tile of rack) {
    for (const cell of crossword.cells) {
      if (cell.block) continue;
      if ((params.letters[cell.row]?.[cell.col] ?? EMPTY) !== EMPTY) continue;
      if (crossword.solution[cell.row]?.[cell.col] !== tile.letter) continue;
      candidates.push({ tile, pos: cell });
    }
  }
  if (candidates.length === 0) {
    return {
      letters: [...params.letters],
      rack: [...rack],
      placed: 0,
      completed: 0,
    };
  }

  const alreadyExposed = new Set(
    oneAwayEntries(crossword, params.letters).map((entry) => entry.key)
  );
  let best: { placements: Placement[]; value: number } | null = null;
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    const placements: Placement[] = [];
    const usedTiles = new Set<string>();
    const usedCells = new Set<string>();
    for (const candidate of shuffle(candidates, random)) {
      if (placements.length >= count) break;
      const cell = cellKey(candidate.pos);
      if (usedTiles.has(candidate.tile.id) || usedCells.has(cell)) continue;
      placements.push(candidate);
      usedTiles.add(candidate.tile.id);
      usedCells.add(cell);
    }
    const trial = withPlacements(params.letters, placements);
    const finished = newlyCompleted(crossword, params.letters, trial);
    const longestFinished = finished.reduce(
      (max, entry) => Math.max(max, entry.length),
      0
    );
    const exposed = oneAwayEntries(crossword, trial);
    const givesLongerWord = exposed.some(
      (entry) =>
        !alreadyExposed.has(entry.key) && entry.length > longestFinished
    );
    const value =
      finished.length * COMPLETION_REWARD -
      nearCompletePenalty(exposed) -
      (givesLongerWord ? GIFT_PENALTY : 0);
    if (best === null || value > best.value) best = { placements, value };
  }

  const chosen = best?.placements ?? [];
  const used = new Set(chosen.map((placement) => placement.tile.id));
  const letters = withPlacements(params.letters, chosen);
  return {
    letters,
    rack: rack.filter((tile) => !used.has(tile.id)),
    placed: chosen.length,
    completed: newlyCompleted(crossword, params.letters, letters).length,
  };
};
