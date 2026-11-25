import { DraggableRenderer, translate, type Draggable } from 'dragology';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RackTile } from '../../shared/api';
import type { CellPos, PuzzleView } from '../../shared/crossword';
import { BLOCK, EMPTY, RACK_SIZE, cellKey } from '../../shared/crossword';
import type { Cursor } from '../hooks/useGame';
import type {
  DealtLetter,
  FlyingLetter,
  JudgingSide,
} from '../hooks/useJudging';
import {
  gridSounds,
  opponentLetterSounds,
  opponentRackSounds,
  opponentSounds,
  opponentWordSounds,
  playerLetterSounds,
  playerWordSounds,
  rackSounds,
} from '../services/buttonSounds';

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
  /** Cell keys glowing green after this turn's judging. */
  correctCells: ReadonlySet<string>;
  /** Cell keys glowing red before wrong letters are reclaimed. */
  wrongCells: ReadonlySet<string>;
  /** Cell keys of the one word currently glowing, if any. */
  wordCells: ReadonlySet<string> | null;
  /** Who owns the current judging frame, if judging. */
  judgingSide?: JudgingSide | null;
  /** Wrong letters moving to the rack or off the board. */
  flying: readonly FlyingLetter[];
  /** AI letters falling from above into their cells. */
  dealing: readonly DealtLetter[];
  swapMode?: boolean;
  selectedTiles?: ReadonlySet<string>;
  onToggleTile?: (tileId: string) => void;
  disabled: boolean;
  onSelectCell: (pos: CellPos) => void;
  onPlaceTile: (tileId: string, pos: CellPos) => void;
  onMoveTile: (tileId: string, pos: CellPos) => void;
  onReturnTile: (tileId: string) => void;
};

const CELL = 64;
const GAP = 4;
const BOARD_X = 12;
const BOARD_Y = 8;
const RACK_TILE = 54;
const RACK_GAP = 10;
const RACK_SLOT_WIDTH = RACK_SIZE * RACK_TILE + (RACK_SIZE - 1) * RACK_GAP;
const DEAL_STAGGER_MS = 70;
const DEAL_ANIMATION_MS = 500;
const FLY_ANIMATION_MS = 700;

const rackSlotStart = (width: number): number => (width - RACK_SLOT_WIDTH) / 2;

const rackTileX = (width: number, rackCount: number, index: number): number => {
  const offset = Math.floor((RACK_SIZE - rackCount) / 2);
  return rackSlotStart(width) + (offset + index) * (RACK_TILE + RACK_GAP);
};

const blockCellClass =
  'fill-neutral-800 stroke-neutral-300 ' +
  'dark:fill-neutral-900 dark:stroke-neutral-700';
// Dragology lerps className between blended frames, so this must stay
// constant. Interactivity is gated with pointerEvents, which it skips.
const openCellClass =
  'fill-white stroke-neutral-300 transition-colors ' +
  'dark:fill-neutral-900 dark:stroke-neutral-700 ' +
  'cursor-pointer hover:stroke-brand/60';
const selectedRackClass = 'fill-brand stroke-ink dark:fill-brand';
const judgeCellClass =
  'animate-judge-cell fill-none stroke-emerald-500 ' +
  'dark:stroke-emerald-400';
const judgeWrongClass =
  'animate-judge-wrong fill-none stroke-rose-500 ' +
  'dark:stroke-rose-400';
const judgeWordClass =
  'animate-judge-word fill-none stroke-emerald-500 ' +
  'dark:stroke-emerald-400';
const cellNumberClass =
  'pointer-events-none fill-neutral-600 dark:fill-neutral-300';
const rackTrayClass =
  'fill-neutral-100 stroke-neutral-200/80 ' +
  'dark:fill-neutral-800 dark:stroke-neutral-700';
const rackSlotClass =
  'fill-white/60 stroke-neutral-300/80 ' +
  'dark:fill-neutral-900/60 dark:stroke-neutral-700';
const letterTileClass = 'fill-white stroke-brand dark:fill-neutral-100';
const flyingTileClass = 'fill-rose-50 stroke-rose-400 dark:fill-rose-950';
const flyingLetterClass =
  'pointer-events-none fill-rose-700 dark:fill-rose-200';
const dealtLetterClass = 'pointer-events-none fill-ink dark:fill-neutral-50';

const cellX = (col: number): number => BOARD_X + col * (CELL + GAP);
const cellY = (row: number): number => BOARD_Y + row * (CELL + GAP);

/** Bounding box of a whole entry, with a little room for the glow. */
const wordRect = (cells: readonly CellPos[]) => {
  const rows = cells.map((cell) => cell.row);
  const cols = cells.map((cell) => cell.col);
  const top = Math.min(...rows);
  const left = Math.min(...cols);
  return {
    x: cellX(left) - 5,
    y: cellY(top) - 5,
    width: (Math.max(...cols) - left + 1) * (CELL + GAP) - GAP + 10,
    height: (Math.max(...rows) - top + 1) * (CELL + GAP) - GAP + 10,
  };
};

/** Maps a pointer position to a grid square using the SVG viewBox. */
const cellAt = (
  point: { x: number; y: number },
  rect: DOMRect,
  width: number,
  height: number,
  size: number
): CellPos | null => {
  const x = ((point.x - rect.left) / rect.width) * width;
  const y = ((point.y - rect.top) / rect.height) * height;
  const col = Math.round((x - BOARD_X - CELL / 2) / (CELL + GAP));
  const row = Math.round((y - BOARD_Y - CELL / 2) / (CELL + GAP));
  if (row < 0 || col < 0 || row >= size || col >= size) return null;
  return { row, col };
};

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
  correctCells,
  wrongCells,
  wordCells,
  judgingSide = null,
  flying,
  dealing,
  swapMode = false,
  selectedTiles,
  onToggleTile,
  disabled,
  onSelectCell,
  onPlaceTile,
  onMoveTile,
  onReturnTile,
}: Props) => {
  const tiles = useMemo(
    () => buildTiles(letters, rack, placements),
    [letters, rack, placements]
  );
  const state = useMemo(() => ({ tiles }), [tiles]);
  const svg = useRef<SVGSVGElement | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const dragging = useRef<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  // Judging glows mark completed letters or a whole word.
  useEffect(() => {
    if (!judgingSide) return;
    const player = judgingSide === 'player';
    if (wordCells !== null) {
      const sounds = player ? playerWordSounds : opponentWordSounds;
      void sounds.playRelease();
    } else if (correctCells.size > 0) {
      const sounds = player ? playerLetterSounds : opponentLetterSounds;
      void sounds.playRelease();
    }
  }, [judgingSide, correctCells, wordCells]);

  // Each dealt AI letter lands when its CSS animation finishes.
  useEffect(() => {
    if (dealing.length === 0) return;
    const delays = reducedMotion
      ? [0]
      : dealing.map(
          (tile) => DEAL_ANIMATION_MS + tile.order * DEAL_STAGGER_MS
        );
    const ids = delays.map((delay) =>
      window.setTimeout(() => {
        void opponentSounds.playRelease();
      }, delay)
    );
    return () => ids.forEach((id) => window.clearTimeout(id));
  }, [dealing, reducedMotion]);

  // Reclaimed AI letters fly off together and vanish at the same time.
  useEffect(() => {
    if (!flying.some((tile) => !tile.toRack)) return;
    const id = window.setTimeout(() => {
      void opponentRackSounds.playRelease();
    }, reducedMotion ? 0 : FLY_ANIMATION_MS);
    return () => window.clearTimeout(id);
  }, [flying, reducedMotion]);

  // Grid geometry follows the puzzle size so every difficulty tier fits.
  const boardSize = CELL * puzzle.size + GAP * (puzzle.size - 1);
  const rackY = BOARD_Y + boardSize + 34;
  const baseWidth = BOARD_X * 2 + boardSize;
  const baseHeight = rackY + RACK_TILE + 12;

  /** Snapshot of open squares, kept stable for one drag gesture. */
  const dragCells = useRef<{ tileId: string; cells: Set<string> } | null>(null);

  const draggable = useMemo<Draggable<BoardState>>(() => {
    const wordCellsList = wordCells
      ? puzzle.cells.filter((cell) => wordCells.has(cellKey(cell)))
      : [];
    const wordBounds =
      wordCellsList.length > 0 ? wordRect(wordCellsList) : null;
    const Board: Draggable<BoardState> = ({ state: view, d, draggedId }) => {
      const rackTiles = view.tiles.filter((tile) => tile.row < 0);
      const rackSlotStartX = rackSlotStart(baseWidth);

      return (
        <g>
          <defs>
            <filter
              id="tile-shadow"
              x="-30%"
              y="-30%"
              width="160%"
              height="180%"
            >
              <feDropShadow
                dx="0"
                dy="3"
                stdDeviation="2.5"
                floodColor="#10294d"
                floodOpacity="0.2"
              />
            </filter>
          </defs>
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
                    className={cell.block ? blockCellClass : openCellClass}
                    strokeWidth={1.25}
                    pointerEvents={disabled ? 'none' : undefined}
                    dragologyZIndex={-1}
                    onClick={
                      disabled || swapMode || cell.block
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
                        className="fill-brand-soft stroke-brand dark:fill-brand"
                        strokeWidth={3}
                        opacity={selected ? 1 : 0}
                        pointerEvents="none"
                      />
                      {correctCells.has(key) && (
                        <rect
                          x={x}
                          y={y}
                          width={CELL}
                          height={CELL}
                          rx={10}
                          className={judgeCellClass}
                          strokeWidth={3}
                          pointerEvents="none"
                        />
                      )}
                      {wrongCells.has(key) && (
                        <rect
                          x={x}
                          y={y}
                          width={CELL}
                          height={CELL}
                          rx={10}
                          className={judgeWrongClass}
                          strokeWidth={3}
                          pointerEvents="none"
                        />
                      )}
                    </g>
                  )}
                  {cell.number !== null && (
                    <text
                      x={x + 6}
                      y={y + 14}
                      fontSize={10}
                      fontWeight={700}
                      className={cellNumberClass}
                    >
                      {cell.number}
                    </text>
                  )}
                </g>
              );
            })}
            {wordBounds && (
              <rect
                x={wordBounds.x}
                y={wordBounds.y}
                width={wordBounds.width}
                height={wordBounds.height}
                rx={12}
                className={judgeWordClass}
                strokeWidth={3}
                pointerEvents="none"
              />
            )}
          </g>

          {view.tiles
            .filter((tile) => tile.row >= 0)
            .map((tile) => {
              // Committed tiles use board-* ids; only this turn's move.
              const placedThisTurn = !tile.id.startsWith('board-');
              const movable = !disabled && !swapMode && placedThisTurn;
              return (
                <g
                  id={tile.id}
                  transform={translate(cellX(tile.col), cellY(tile.row))}
                  dragologyZIndex={1}
                  pointerEvents={movable ? 'auto' : 'none'}
                  dragologyOnDrag={
                    movable
                      ? () => {
                          const targets = puzzle.cells
                            .filter((cell) => !cell.block)
                            .map((cell) =>
                              d.dropTarget(
                                `cell-${cell.row}-${cell.col}`,
                                placeTile(view, tile.id, cell)
                              )
                            );
                          return d
                            .closest([
                              ...targets,
                              d.dropTarget('rack', returnTile(view, tile.id)),
                              d.fixed(view),
                            ])
                            .withFloating();
                        }
                      : undefined
                  }
                >
                  <rect
                    width={CELL}
                    height={CELL}
                    rx={12}
                    className={letterTileClass}
                    strokeWidth={2}
                    opacity={placedThisTurn ? 1 : 0}
                    filter={placedThisTurn ? 'url(#tile-shadow)' : undefined}
                  />
                  {/* Dragology matches tile children by index across
                      rack and grid states, so both need this slot. */}
                  <rect
                    width={CELL}
                    height={CELL}
                    rx={12}
                    className={selectedRackClass}
                    strokeWidth={3}
                    opacity={0}
                    pointerEvents="none"
                  />
                  <text
                    x={CELL / 2}
                    y={CELL / 2}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={30}
                    fontWeight={700}
                    className={`pointer-events-none ${
                      placedThisTurn
                        ? 'fill-ink'
                        : 'fill-neutral-800 dark:fill-neutral-50'
                    }`}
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
              rx={16}
              className={rackTrayClass}
              strokeWidth={1}
              pointerEvents="none"
            />
            {Array.from({ length: RACK_SIZE }, (_, index) => (
              <rect
                id={`rack-slot-${index}`}
                x={rackSlotStartX + index * (RACK_TILE + RACK_GAP)}
                y={rackY}
                width={RACK_TILE}
                height={RACK_TILE}
                rx={12}
                className={rackSlotClass}
                strokeWidth={1}
                strokeDasharray="3 3"
                pointerEvents="none"
              />
            ))}
            {rackTiles.map((tile) => {
              const index = rackTiles.findIndex((item) => item.id === tile.id);
              const x = rackTileX(baseWidth, rackTiles.length, index);
              const selected = swapMode && selectedTiles?.has(tile.id) === true;
              return (
                <g
                  id={tile.id}
                  transform={translate(x, rackY)}
                  role={swapMode && !disabled ? 'button' : undefined}
                  tabIndex={swapMode && !disabled ? 0 : undefined}
                  aria-label={
                    swapMode ? `Swap letter ${tile.letter}` : undefined
                  }
                  aria-pressed={swapMode && selected ? true : undefined}
                  dragologyZIndex={draggedId === tile.id ? '/1' : 2}
                  onClick={
                    swapMode && !disabled
                      ? () => onToggleTile?.(tile.id)
                      : undefined
                  }
                  onKeyDown={
                    swapMode && !disabled
                      ? (event) => {
                          if (event.key !== 'Enter' && event.key !== ' ') {
                            return;
                          }
                          event.preventDefault();
                          onToggleTile?.(tile.id);
                        }
                      : undefined
                  }
                  dragologyOnDrag={
                    disabled || swapMode
                      ? undefined
                      : () => {
                          // Freeze open squares once per drag. Rebuilding
                          // from previews makes targets appear and vanish.
                          let cells = dragCells.current;
                          if (!cells || cells.tileId !== tile.id) {
                            cells = {
                              tileId: tile.id,
                              cells: new Set(
                                view.tiles
                                  .filter(
                                    (item) =>
                                      item.row >= 0 && item.id !== draggedId
                                  )
                                  .map((item) =>
                                    cellKey({ row: item.row, col: item.col })
                                  )
                              ),
                            };
                            dragCells.current = cells;
                          }
                          const targets = puzzle.cells
                            .filter(
                              (cell) =>
                                !cell.block && !cells.cells.has(cellKey(cell))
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
                    className={letterTileClass}
                    strokeWidth={2}
                    opacity={disabled ? 0.65 : 1}
                    filter="url(#tile-shadow)"
                  />
                  <rect
                    width={RACK_TILE}
                    height={RACK_TILE}
                    rx={12}
                    className={selectedRackClass}
                    strokeWidth={3}
                    opacity={selected ? 1 : 0}
                    pointerEvents="none"
                  />
                  <text
                    x={RACK_TILE / 2}
                    y={RACK_TILE / 2}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={26}
                    fontWeight={700}
                    className="pointer-events-none fill-ink"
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
            className="fill-ink dark:fill-brand-soft"
            opacity={rackTiles.length > 0 ? 1 : 0}
          >
            {swapMode
              ? `TAP LETTERS TO SWAP · ${selectedTiles?.size ?? 0} SELECTED`
              : `YOUR LETTERS · ${rackTiles.length} ${
                  rackTiles.length === 1 ? 'LETTER LEFT' : 'LETTERS LEFT'
                }`}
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
  }, [
    puzzle,
    cursor,
    activeCells,
    correctCells,
    wrongCells,
    wordCells,
    disabled,
    swapMode,
    selectedTiles,
    onToggleTile,
    onSelectCell,
    baseWidth,
    rackY,
  ]);

  return (
    <div className="mx-auto w-full max-w-[420px]">
      <svg
        ref={svg}
        viewBox={`0 0 ${baseWidth} ${baseHeight}`}
        className="w-full touch-none select-none overflow-visible"
        role={swapMode ? 'group' : 'img'}
        aria-label={
          swapMode
            ? 'Crossword board and letter rack. Select letters to swap.'
            : 'Crossword board and letter rack'
        }
        onPointerDownCapture={(event) => {
          const id =
            event.target instanceof Element
              ? (event.target.closest('[id]')?.id ?? null)
              : null;
          dragging.current = tiles.some((tile) => tile.id === id) ? id : null;
          pointer.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerMoveCapture={(event) => {
          pointer.current = { x: event.clientX, y: event.clientY };
        }}
      >
        <DraggableRenderer
          draggable={draggable}
          state={state}
          width={baseWidth}
          height={baseHeight}
          onDropState={() => {
            dragCells.current = null;
            const id = dragging.current;
            dragging.current = null;
            const point = pointer.current;
            const rect = svg.current?.getBoundingClientRect();
            if (!id || !point || !rect) return;
            const tile = state.tiles.find((item) => item.id === id);
            if (!tile) return;
            const pos = cellAt(point, rect, baseWidth, baseHeight, puzzle.size);
            const cell = pos
              ? puzzle.cells[pos.row * puzzle.size + pos.col]
              : undefined;
            const open =
              pos !== null &&
              cell !== undefined &&
              !cell.block &&
              letters[pos.row]?.[pos.col] === EMPTY;
            if (open && pos) {
              if (tile.row >= 0) onMoveTile(id, pos);
              else onPlaceTile(id, pos);
              void gridSounds.playRelease();
              return;
            }
            if (tile.row >= 0) {
              const y = ((point.y - rect.top) / rect.height) * baseHeight;
              if (y >= rackY - 12) {
                onReturnTile(id);
                void rackSounds.playRelease();
              }
            }
          }}
        />
        {flying.length > 0 && !reducedMotion && (
          <g pointerEvents="none">
            {flying.map((tile) => {
              const x = cellX(tile.from.col);
              const y = cellY(tile.from.row);
              const returningCount = flying.filter(
                (item) => item.toRack
              ).length;
              const finalRackCount = Math.min(
                RACK_SIZE,
                rack.length + returningCount
              );
              const toX = tile.toRack
                ? rackTileX(baseWidth, finalRackCount, rack.length + tile.order)
                : baseWidth - CELL - x;
              const toY = tile.toRack ? rackY : y;
              const size = tile.toRack ? RACK_TILE : CELL;
              return (
                <g id={`flying-${tile.id}`} key={tile.id}>
                  <rect
                    width={size}
                    height={size}
                    rx={12}
                    className={flyingTileClass}
                    strokeWidth={2}
                    filter="url(#tile-shadow)"
                  />
                  <text
                    x={size / 2}
                    y={size / 2}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={size / 2}
                    fontWeight={700}
                    className={flyingLetterClass}
                  >
                    {tile.letter}
                  </text>
                  <animateTransform
                    attributeName="transform"
                    type="translate"
                    from={`${x} ${y}`}
                    to={`${toX} ${toY}`}
                    dur="0.7s"
                    fill="freeze"
                  />
                  <animate
                    attributeName="opacity"
                    from="1"
                    to="0"
                    dur="0.7s"
                    fill="freeze"
                  />
                </g>
              );
            })}
          </g>
        )}
        {dealing.length > 0 && (
          <g pointerEvents="none">
            {dealing.map((tile) => {
              const x = cellX(tile.to.col);
              const y = cellY(tile.to.row);
              const fromY = -CELL - 12;
              const delay = tile.order * DEAL_STAGGER_MS;
              return (
                <g
                  id={`dealt-${tile.id}`}
                  key={tile.id}
                  transform={translate(x, y)}
                >
                  <g
                    ref={(node) => {
                      node?.style.setProperty('--deal-start', `${fromY - y}px`);
                    }}
                    className={reducedMotion ? undefined : 'animate-ai-deal'}
                    style={{ animationDelay: `${delay}ms` }}
                    opacity={reducedMotion ? 1 : 0}
                  >
                    <text
                      x={CELL / 2}
                      y={CELL / 2}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={30}
                      fontWeight={700}
                      className={dealtLetterClass}
                      filter="url(#tile-shadow)"
                    >
                      {tile.letter}
                    </text>
                  </g>
                </g>
              );
            })}
          </g>
        )}
      </svg>
    </div>
  );
};
