import { DraggableRenderer, translate, type Draggable } from 'dragology';
import { useEffect, useMemo, useRef } from 'react';
import type { RackTile } from '../../shared/api';
import type { CellPos, PuzzleView } from '../../shared/crossword';
import { BLOCK, EMPTY, cellKey } from '../../shared/crossword';
import type { Cursor } from '../hooks/useGame';

type BoardTile = {
  id: string;
  letter: string;
  /** -1 puts the tile in the rack; otherwise it sits on the board. */
  row: number;
  col: number;
};

type BoardState = { tiles: BoardTile[] };

type Props = {
  puzzle: PuzzleView;
  letters: string[];
  rack: RackTile[];
  placements: Readonly<Record<string, string>>;
  cursor: Cursor | null;
  activeCells: ReadonlySet<string>;
  disabled: boolean;
  onSelectCell: (pos: CellPos) => void;
  onPlaceTile: (tileId: string, pos: CellPos) => void;
  onReturnTile: (tileId: string) => void;
};

const CELL = 64;
const GAP = 4;
const BOARD_X = 12;
const BOARD_Y = 8;
const RACK_TILE = 54;
const RACK_GAP = 10;

const cellX = (col: number): number => BOARD_X + col * (CELL + GAP);
const cellY = (row: number): number => BOARD_Y + row * (CELL + GAP);

/** Moves a rack tile onto a cell, replacing anything already there. */
const placeTile = (
  state: BoardState,
  tileId: string,
  pos: CellPos
): BoardState => ({
  tiles: state.tiles
    .filter((tile) => tile.row !== pos.row || tile.col !== pos.col)
    .map((tile) =>
      tile.id === tileId ? { ...tile, row: pos.row, col: pos.col } : tile
    ),
});

/** Moves a tile from the board back into the rack. */
const returnTile = (state: BoardState, tileId: string): BoardState => ({
  tiles: state.tiles.map((tile) =>
    tile.id === tileId ? { ...tile, row: -1, col: 0 } : tile
  ),
});

const buildTiles = (
  letters: readonly string[],
  rack: readonly RackTile[],
  placements: Readonly<Record<string, string>>
): BoardTile[] => {
  const tiles: BoardTile[] = [];
  letters.forEach((line, row) => {
    line.split('').forEach((letter, col) => {
      if (letter === EMPTY || letter === BLOCK) return;
      const key = cellKey({ row, col });
      tiles.push({
        id: placements[key] ?? `board-${row}-${col}`,
        letter,
        row,
        col,
      });
    });
  });
  for (const tile of rack) {
    tiles.push({ id: tile.id, letter: tile.letter, row: -1, col: 0 });
  }
  return tiles;
};

export const DragBoard = ({
  puzzle,
  letters,
  rack,
  placements,
  cursor,
  activeCells,
  disabled,
  onSelectCell,
  onPlaceTile,
  onReturnTile,
}: Props) => {
  const tiles = useMemo(
    () => buildTiles(letters, rack, placements),
    [letters, rack, placements]
  );
  const state = useMemo(() => ({ tiles }), [tiles]);

  // Grid geometry follows the puzzle size so every difficulty tier fits.
  const boardSize = CELL * puzzle.size + GAP * (puzzle.size - 1);
  const rackY = BOARD_Y + boardSize + 34;
  const baseWidth = BOARD_X * 2 + boardSize;
  const baseHeight = rackY + RACK_TILE + 12;

  // Dragology keeps its callback across renders, so read live props via a ref.
  const latest = useRef({
    puzzle,
    letters,
    placements,
    cursor,
    activeCells,
    disabled,
    onSelectCell,
    onPlaceTile,
    onReturnTile,
    baseWidth,
    rackY,
  });
  useEffect(() => {
    latest.current = {
      puzzle,
      letters,
      placements,
      cursor,
      activeCells,
      disabled,
      onSelectCell,
      onPlaceTile,
      onReturnTile,
      baseWidth,
      rackY,
    };
  });

  const draggable = useMemo<Draggable<BoardState>>(() => {
    const Board: Draggable<BoardState> = ({ state: view, d, draggedId }) => {
      const {
        puzzle,
        letters,
        placements,
        cursor,
        activeCells,
        disabled,
        onSelectCell,
        baseWidth,
        rackY,
      } = latest.current;
      const rackTiles = view.tiles.filter((tile) => tile.row < 0);
      const rackWidth =
        rackTiles.length * RACK_TILE +
        Math.max(0, rackTiles.length - 1) * RACK_GAP;
      const rackStartX = (baseWidth - rackWidth) / 2;

      return (
        <g>
          <g id="board">
            {puzzle.cells.map((cell) => {
              const x = cellX(cell.col);
              const y = cellY(cell.row);
              const key = cellKey(cell);
              const selected =
                cursor?.row === cell.row && cursor.col === cell.col;
              const inEntry = activeCells.has(key);
              return (
                <g>
                  <rect
                    id={`cell-${cell.row}-${cell.col}`}
                    x={x}
                    y={y}
                    width={CELL}
                    height={CELL}
                    rx={8}
                    className={
                      cell.block
                        ? 'fill-neutral-800 stroke-neutral-300 dark:fill-neutral-900 dark:stroke-neutral-700'
                        : 'fill-white stroke-neutral-300 dark:fill-neutral-900 dark:stroke-neutral-700'
                    }
                    strokeWidth={1}
                    dragologyZIndex={-1}
                    onClick={
                      disabled || cell.block
                        ? undefined
                        : () => onSelectCell({ row: cell.row, col: cell.col })
                    }
                  />
                  {!cell.block && (
                    <g>
                      <rect
                        x={x}
                        y={y}
                        width={CELL}
                        height={CELL}
                        rx={8}
                        className="fill-brand-tint dark:fill-brand-tint-dark"
                        opacity={inEntry ? 1 : 0}
                        pointerEvents="none"
                      />
                      <rect
                        x={x}
                        y={y}
                        width={CELL}
                        height={CELL}
                        rx={8}
                        className="fill-orange-300 stroke-brand dark:fill-orange-800"
                        strokeWidth={3}
                        opacity={selected ? 1 : 0}
                        pointerEvents="none"
                      />
                    </g>
                  )}
                  {cell.number !== null && (
                    <text
                      x={x + 6}
                      y={y + 14}
                      fontSize={10}
                      fontWeight={700}
                      className="pointer-events-none fill-neutral-600 dark:fill-neutral-300"
                    >
                      {cell.number}
                    </text>
                  )}
                </g>
              );
            })}
          </g>

          {view.tiles
            .filter((tile) => tile.row >= 0)
            .map((tile) => {
              const key = cellKey({ row: tile.row, col: tile.col });
              const movable = !disabled && tile.id === placements[key];
              return (
                <g
                  id={tile.id}
                  transform={translate(cellX(tile.col), cellY(tile.row))}
                  dragologyZIndex={1}
                  pointerEvents={movable ? 'auto' : 'none'}
                  dragologyOnDrag={
                    movable
                      ? () =>
                          d
                            .closest([
                              d.dropTarget('rack', returnTile(view, tile.id)),
                              d.fixed(view),
                            ])
                            .withFloating()
                      : undefined
                  }
                >
                  <rect
                    width={CELL}
                    height={CELL}
                    rx={12}
                    className="fill-brand-tint stroke-brand dark:fill-brand-tint-dark"
                    strokeWidth={2}
                    opacity={0}
                  />
                  <text
                    x={CELL / 2}
                    y={CELL / 2}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={30}
                    fontWeight={700}
                    className="pointer-events-none fill-neutral-900 dark:fill-neutral-50"
                  >
                    {tile.letter}
                  </text>
                </g>
              );
            })}

          <g id="rack">
            <rect
              x={0}
              y={rackY - 8}
              width={baseWidth}
              height={RACK_TILE + 16}
              fill="#000000"
              opacity={0}
              pointerEvents="none"
            />
            {rackTiles.map((tile) => {
              const index = rackTiles.findIndex((item) => item.id === tile.id);
              const x = rackStartX + index * (RACK_TILE + RACK_GAP);
              return (
                <g
                  id={tile.id}
                  transform={translate(x, rackY)}
                  dragologyZIndex={draggedId === tile.id ? '/1' : 2}
                  dragologyOnDrag={
                    disabled
                      ? undefined
                      : () => {
                          const targets = puzzle.cells
                            .filter(
                              (cell) =>
                                !cell.block &&
                                letters[cell.row]?.[cell.col] === EMPTY
                            )
                            .map((cell) =>
                              d.dropTarget(
                                `cell-${cell.row}-${cell.col}`,
                                placeTile(view, tile.id, cell)
                              )
                            );
                          return d
                            .closest([...targets, d.fixed(view)])
                            .withFloating();
                        }
                  }
                >
                  <rect
                    width={RACK_TILE}
                    height={RACK_TILE}
                    rx={12}
                    className="fill-brand-tint stroke-brand dark:fill-brand-tint-dark"
                    strokeWidth={2}
                  />
                  <text
                    x={RACK_TILE / 2}
                    y={RACK_TILE / 2}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={26}
                    fontWeight={700}
                    className="pointer-events-none fill-neutral-900 dark:fill-neutral-50"
                  >
                    {tile.letter}
                  </text>
                </g>
              );
            })}
          </g>

          <text
            x={baseWidth / 2}
            y={rackY - 12}
            textAnchor="middle"
            fontSize={10}
            fontWeight={700}
            letterSpacing={1.6}
            className="fill-brand dark:fill-orange-300"
            opacity={rackTiles.length > 0 ? 1 : 0}
          >
            DRAG A LETTER ONTO THE BOARD
          </text>
          <text
            x={baseWidth / 2}
            y={rackY - 12}
            textAnchor="middle"
            fontSize={10}
            fontWeight={700}
            letterSpacing={1.6}
            className="fill-neutral-500 dark:fill-neutral-400"
            opacity={rackTiles.length > 0 ? 0 : 1}
          >
            RACK EMPTY — END YOUR TURN
          </text>
        </g>
      );
    };
    return Board;
  }, []);

  return (
    <div className="mx-auto w-full max-w-[420px]">
      <svg
        viewBox={`0 0 ${baseWidth} ${baseHeight}`}
        className="w-full touch-none select-none overflow-visible"
        role="img"
        aria-label="Crossword board and letter rack"
      >
        <DraggableRenderer
          draggable={draggable}
          state={state}
          width={baseWidth}
          height={baseHeight}
          onDropState={(next) => {
            for (const tile of next.tiles) {
              const before = state.tiles.find((item) => item.id === tile.id);
              if (!before) continue;
              if (tile.row < 0 && before.row >= 0) {
                onReturnTile(tile.id);
                return;
              }
              if (tile.row < 0 || before.row === tile.row) continue;
              if (before.col === tile.col) continue;
              onPlaceTile(tile.id, { row: tile.row, col: tile.col });
              return;
            }
          }}
        />
      </svg>
    </div>
  );
};
