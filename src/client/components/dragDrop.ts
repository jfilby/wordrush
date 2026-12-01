import type { CellPos, PuzzleView } from '../../shared/crossword';
import { cellKey } from '../../shared/crossword';

export type BoardTile = {
  id: string;
  letter: string;
  /** -1 puts the tile in the rack; otherwise it sits on the board. */
  row: number;
  col: number;
};

export type DropAction =
  | { kind: 'place'; pos: CellPos }
  | { kind: 'move'; pos: CellPos }
  | { kind: 'return' }
  | { kind: 'none' };

/** The game action implied by where Dragology resolved the drop. */
export const dropAction = (
  before: readonly BoardTile[],
  after: readonly BoardTile[],
  tileId: string
): DropAction => {
  const from = before.find((tile) => tile.id === tileId);
  const to = after.find((tile) => tile.id === tileId);
  if (!from || !to) return { kind: 'none' };
  if (to.row < 0) {
    return from.row < 0 ? { kind: 'none' } : { kind: 'return' };
  }
  if (from.row === to.row && from.col === to.col) return { kind: 'none' };
  const pos = { row: to.row, col: to.col };
  return from.row >= 0 ? { kind: 'move', pos } : { kind: 'place', pos };
};

/** Open squares for a dragged tile, excluding blocks and other tiles. */
export const openDropCells = (
  puzzle: PuzzleView,
  tiles: readonly BoardTile[],
  tileId: string
): CellPos[] => {
  const occupied = new Set(
    tiles
      .filter((tile) => tile.row >= 0 && tile.id !== tileId)
      .map((tile) => cellKey({ row: tile.row, col: tile.col }))
  );
  return puzzle.cells
    .filter((cell) => !cell.block && !occupied.has(cellKey(cell)))
    .map((cell) => ({ row: cell.row, col: cell.col }));
};
