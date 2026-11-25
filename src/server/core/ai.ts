import type { RackTile } from '../../shared/api';
import {
  EMPTY,
  cellCorrect,
  cellKey,
  entryCorrect,
  oneAwayEntries,
  RACK_SIZE,
  type CellPos,
  type Crossword,
  type EntryView,
  type LetterGrid,
} from '../../shared/crossword';

/** Enough random samples to find a good move without a search explosion. */
const SAMPLES = 150;
const POINT_WEIGHT = 12;
const BLOCK_WEIGHT = 2;
const DENY_WEIGHT = 6;

export type AiMove = {
  letters: string[];
  rack: RackTile[];
  placed: number;
  completed: number;
};

type Placement = { tile: RackTile; pos: CellPos };
type Owners = Readonly<Record<string, string>>;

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

const rotate = <T>(items: readonly T[], offset: number): T[] => {
  const start = offset % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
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

const remainingGaps = (
  crossword: Crossword,
  letters: LetterGrid,
  entry: EntryView
): number =>
  entry.cells.filter((cell) => !cellCorrect(crossword, letters, cell)).length;

const humanStake = (
  crossword: Crossword,
  letters: LetterGrid,
  owners: Owners,
  opponentId: string,
  entry: EntryView
): number =>
  entry.cells.filter(
    (cell) =>
      owners[cellKey(cell)] === opponentId &&
      cellCorrect(crossword, letters, cell)
  ).length;

const affectedEntries = (
  crossword: Crossword,
  placements: readonly Placement[]
): EntryView[] =>
  crossword.entries.filter((entry) =>
    placements.some(({ pos }) =>
      entry.cells.some((cell) => cellKey(cell) === cellKey(pos))
    )
  );

/** Rewards taking cells in entries the human has already advanced. */
const blockValue = (
  crossword: Crossword,
  before: LetterGrid,
  after: LetterGrid,
  owners: Owners,
  opponentId: string,
  entries: readonly EntryView[]
): number =>
  entries.reduce((total, entry) => {
    const stake = humanStake(crossword, before, owners, opponentId, entry);
    if (stake === 0) return total;
    const gaps = remainingGaps(crossword, after, entry);
    const weight = 1 + Math.min(stake, 2) * 0.25;
    return total + (entry.length * weight) / (gaps + 1);
  }, 0);

const opportunityValue = (entries: readonly EntryView[]): number =>
  entries.reduce((total, entry) => total + entry.length, 0);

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
 * Samples every viable turn size and keeps the best-scoring placements. AI
 * points lead; blocking the human's live words and limiting one-gap replies
 * are soft secondary objectives.
 */
export const takeAiTurn = (params: {
  crossword: Crossword;
  letters: LetterGrid;
  rack: readonly RackTile[];
  owners: Owners;
  opponentId: string;
  random?: () => number;
}): AiMove => {
  const { crossword, rack, owners, opponentId, random = Math.random } = params;
  const before = params.letters;
  const maxCount = Math.min(rack.length, RACK_SIZE);
  if (maxCount === 0) {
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
      if ((before[cell.row]?.[cell.col] ?? EMPTY) !== EMPTY) continue;
      if (crossword.solution[cell.row]?.[cell.col] !== tile.letter) continue;
      candidates.push({ tile, pos: cell });
    }
  }
  if (candidates.length === 0) {
    return {
      letters: [...before],
      rack: [...rack],
      placed: 0,
      completed: 0,
    };
  }

  let best: { placements: Placement[]; value: number } | null = null;
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    const count = (sample % maxCount) + 1;
    const offset = Math.floor(sample / maxCount) % candidates.length;
    const pool = rotate(shuffle(candidates, random), offset);
    const placements: Placement[] = [];
    const usedTiles = new Set<string>();
    const usedCells = new Set<string>();
    for (const candidate of pool) {
      if (placements.length >= count) break;
      const cell = cellKey(candidate.pos);
      if (usedTiles.has(candidate.tile.id) || usedCells.has(cell)) continue;
      placements.push(candidate);
      usedTiles.add(candidate.tile.id);
      usedCells.add(cell);
    }
    const trial = withPlacements(before, placements);
    const finished = newlyCompleted(crossword, before, trial);
    const ownPoints =
      placements.length +
      finished.reduce((total, entry) => total + entry.length, 0);
    const blocking = blockValue(
      crossword,
      before,
      trial,
      owners,
      opponentId,
      affectedEntries(crossword, placements)
    );
    const opportunity = opportunityValue(oneAwayEntries(crossword, trial));
    const value =
      ownPoints * POINT_WEIGHT +
      blocking * BLOCK_WEIGHT -
      opportunity * DENY_WEIGHT;
    if (best === null || value > best.value) best = { placements, value };
  }

  const chosen = best?.placements ?? [];
  const used = new Set(chosen.map((placement) => placement.tile.id));
  const letters = withPlacements(before, chosen);
  return {
    letters,
    rack: rack.filter((tile) => !used.has(tile.id)),
    placed: chosen.length,
    completed: newlyCompleted(crossword, before, letters).length,
  };
};
