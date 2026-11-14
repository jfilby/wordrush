import { useRef, type PointerEvent } from 'react';
import type { CellView, CellPos, PuzzleView } from '../../shared/crossword';
import { EMPTY, cellKey } from '../../shared/crossword';
import type { Cursor } from '../hooks/useGame';

type Props = {
  puzzle: PuzzleView;
  letters: string[];
  cursor: Cursor | null;
  activeCells: ReadonlySet<string>;
  disabled: boolean;
  onSelectCell: (pos: CellPos) => void;
  onToggleDirection: (pos: CellPos) => void;
};

/** Max gap between taps that counts as a double click. */
const DOUBLE_TAP_MS = 320;

export const CrosswordGrid = ({
  puzzle,
  letters,
  cursor,
  activeCells,
  disabled,
  onSelectCell,
  onToggleDirection,
}: Props) => {
  const lastTap = useRef<{ key: string; at: number } | null>(null);

  const handlePointerDown = (
    event: PointerEvent<HTMLButtonElement>,
    cell: CellView
  ) => {
    if (cell.block) return;
    // Stop the button taking focus away from the hidden keyboard input.
    event.preventDefault();
    const key = cellKey(cell);
    const at = event.timeStamp;
    const previous = lastTap.current;
    if (previous && previous.key === key && at - previous.at <= DOUBLE_TAP_MS) {
      lastTap.current = null;
      onToggleDirection(cell);
      return;
    }
    lastTap.current = { key, at };
    onSelectCell(cell);
  };

  return (
    <div
      className="grid w-full gap-px overflow-hidden rounded-xl border border-neutral-300 bg-neutral-300 dark:border-neutral-700 dark:bg-neutral-700"
      style={{ gridTemplateColumns: `repeat(${puzzle.size}, minmax(0, 1fr))` }}
    >
      {puzzle.cells.map((cell) => {
        const key = cellKey(cell);
        const selected = cursor?.row === cell.row && cursor.col === cell.col;
        const inEntry = activeCells.has(key);
        const letter = letters[cell.row]?.[cell.col] ?? EMPTY;
        const background = cell.block
          ? 'bg-neutral-800 dark:bg-neutral-900'
          : selected
            ? 'bg-orange-300 ring-2 ring-inset ring-[#d93900] dark:bg-orange-800'
            : inEntry
              ? 'bg-orange-100 dark:bg-orange-950/70'
              : 'bg-white dark:bg-neutral-900';
        return (
          <button
            key={key}
            type="button"
            tabIndex={-1}
            disabled={disabled || cell.block}
            aria-label={
              cell.block
                ? 'Block'
                : `Row ${cell.row + 1}, column ${cell.col + 1}`
            }
            onPointerDown={(event) => handlePointerDown(event, cell)}
            className={`relative flex aspect-square select-none items-center justify-center text-[clamp(13px,4.2vw,24px)] font-semibold uppercase leading-none text-neutral-900 outline-none dark:text-neutral-50 ${background}`}
          >
            {cell.number !== null && (
              <span className="pointer-events-none absolute left-0.5 top-0.5 text-[9px] font-medium leading-none text-neutral-500 dark:text-neutral-400">
                {cell.number}
              </span>
            )}
            {cell.block || letter === EMPTY ? '' : letter}
          </button>
        );
      })}
    </div>
  );
};
