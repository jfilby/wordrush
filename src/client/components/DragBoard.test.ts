// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCrossword, emptyGrid } from '../../shared/crossword';
import type { JudgingSide } from '../hooks/useJudging';
import {
  opponentLetterSounds,
  opponentRackSounds,
  opponentSounds,
  opponentWordSounds,
  playerLetterSounds,
  playerWordSounds,
} from '../services/buttonSounds';
import { testPuzzleSpec } from '../testPuzzle';
import { DragBoard } from './DragBoard';
import {
  dropAction,
  openDropCells,
  type BoardTile,
} from './dragDrop';

vi.mock('../services/buttonSounds', () => ({
  gridSounds: { playRelease: vi.fn() },
  rackSounds: { playRelease: vi.fn() },
  opponentSounds: { playRelease: vi.fn() },
  opponentRackSounds: { playRelease: vi.fn() },
  playerLetterSounds: { playRelease: vi.fn() },
  playerWordSounds: { playRelease: vi.fn() },
  opponentLetterSounds: { playRelease: vi.fn() },
  opponentWordSounds: { playRelease: vi.fn() },
}));

const puzzle = buildCrossword(testPuzzleSpec);
const noop = () => {};
const noCells = new Set<string>();

const boardProps = (
  overrides: Partial<Parameters<typeof DragBoard>[0]> = {}
) => ({
  puzzle,
  letters: emptyGrid(puzzle),
  rack: [],
  placements: {},
  cursor: null,
  activeCells: noCells,
  correctCells: noCells,
  wrongCells: noCells,
  wordCells: null,
  flying: [],
  dealing: [],
  disabled: true,
  onSelectCell: noop,
  onPlaceTile: noop,
  onMoveTile: noop,
  onReturnTile: noop,
  ...overrides,
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

describe('DragBoard motion', () => {
  it('omits SVG flyers when reduced motion is requested', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        h(DragBoard, {
          puzzle,
          letters: emptyGrid(puzzle),
          rack: [],
          placements: {},
          cursor: null,
          activeCells: new Set<string>(),
          correctCells: noCells,
          wrongCells: noCells,
          wordCells: null,
          flying: [
            {
              id: 'wrong',
              letter: 'X',
              from: { row: 1, col: 1 },
              order: 0,
              toRack: true,
            },
          ],
          dealing: [
            {
              id: 'ai-1:2',
              letter: 'E',
              to: { row: 1, col: 2 },
              order: 0,
            },
          ],
          disabled: true,
          onSelectCell: noop,
          onPlaceTile: noop,
          onMoveTile: noop,
          onReturnTile: noop,
        })
      );
    });

    expect(container.querySelector('animate')).toBeNull();
    expect(container.querySelector('animateTransform')).toBeNull();
    expect(container.querySelector('.animate-ai-deal')).toBeNull();
    expect(
      container.querySelector('[id="dealt-ai-1:2"]')?.getAttribute('transform')
    ).toContain('translate(148,76)');
    await act(async () => root.unmount());
  });

  it('times opponent sounds to deal and reclaim landings', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        h(
          DragBoard,
          boardProps({
            dealing: [
              {
                id: 'ai-1:1',
                letter: 'A',
                to: { row: 1, col: 1 },
                order: 0,
              },
              {
                id: 'ai-1:2',
                letter: 'B',
                to: { row: 1, col: 2 },
                order: 1,
              },
            ],
          })
        )
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(opponentSounds.playRelease).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(70);
    });
    expect(opponentSounds.playRelease).toHaveBeenCalledTimes(2);

    await act(async () => {
      root.render(
        h(
          DragBoard,
          boardProps({
            flying: [
              {
                id: 'ai-wrong',
                letter: 'X',
                from: { row: 1, col: 1 },
                order: 0,
                toRack: false,
              },
            ],
          })
        )
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    expect(opponentRackSounds.playRelease).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
  });

  it('plays judging sounds by side and completion type', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const renderFrame = async (
      judgingSide: JudgingSide,
      correctCells: Set<string>,
      wordCells: Set<string> | null
    ) => {
      await act(async () => {
        root.render(
          h(DragBoard, boardProps({ judgingSide, correctCells, wordCells }))
        );
      });
    };

    await renderFrame('player', new Set(['1:1']), null);
    expect(playerLetterSounds.playRelease).toHaveBeenCalledTimes(1);
    await renderFrame('player', new Set(['1:1']), new Set(['1:1', '1:2']));
    expect(playerWordSounds.playRelease).toHaveBeenCalledTimes(1);
    expect(playerLetterSounds.playRelease).toHaveBeenCalledTimes(1);

    await renderFrame('opponent', new Set(['2:1']), null);
    expect(opponentLetterSounds.playRelease).toHaveBeenCalledTimes(1);
    await renderFrame('opponent', new Set(['2:1']), new Set(['2:1', '2:2']));
    expect(opponentWordSounds.playRelease).toHaveBeenCalledTimes(1);
    expect(opponentLetterSounds.playRelease).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
  });

  it('glows wrong cells red during judging', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        h(DragBoard, {
          ...boardProps(),
          wrongCells: new Set(['1:1']),
        })
      );
    });

    const glow = container.querySelector('.animate-judge-wrong');
    expect(glow).not.toBeNull();
    expect(glow?.getAttribute('stroke-width')).toBe('3');
    expect(
      container.querySelectorAll('.animate-judge-cell')
    ).toHaveLength(0);

    await act(async () => root.unmount());
  });

  it('tints correct glows by judging side', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const renderSide = async (judgingSide: JudgingSide) => {
      await act(async () => {
        root.render(
          h(
            DragBoard,
            boardProps({
              judgingSide,
              correctCells: new Set(['1:1']),
              wordCells: new Set(['1:1', '1:2']),
            })
          )
        );
      });
    };
    const classes = () => ({
      svg: container.querySelector('svg')?.getAttribute('class') ?? '',
      cell: container
        .querySelector('.animate-judge-cell')
        ?.getAttribute('class'),
      word: container
        .querySelector('.animate-judge-word')
        ?.getAttribute('class'),
    });

    await renderSide('player');
    expect(classes().svg).toContain('text-emerald-500');
    expect(classes().cell).toContain('stroke-current');
    expect(classes().word).toContain('stroke-current');

    await renderSide('opponent');
    expect(classes().svg).toContain('text-blue-500');
    expect(classes().svg).not.toContain('text-emerald-500');
    expect(classes().cell).toContain('stroke-current');
    expect(classes().word).toContain('stroke-current');

    await act(async () => root.unmount());
  });

  it('keeps dragology classes stable across state changes', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const render = async (props: Parameters<typeof DragBoard>[0]) => {
      await act(async () => root.render(h(DragBoard, props)));
    };
    const cellClasses = () =>
      [...container.querySelectorAll('[id^="cell-"]')].map((node) =>
        node.getAttribute('class')
      );
    const rackClasses = () =>
      [...container.querySelectorAll('#rack rect')].map((node) =>
        node.getAttribute('class')
      );

    await render(boardProps());
    const disabledCells = cellClasses();
    const cell = container.querySelector('[id="cell-1-1"]');
    expect(cell?.getAttribute('pointer-events')).toBe('none');

    await render(boardProps({ disabled: false }));
    expect(cellClasses()).toEqual(disabledCells);
    expect(cell?.getAttribute('pointer-events')).toBeNull();

    const rack = [{ id: 'sel-1', letter: 'A' }];
    await render(
      boardProps({
        rack,
        swapMode: true,
        selectedTiles: new Set(['sel-1']),
      })
    );
    const selectedClasses = rackClasses();
    await render(
      boardProps({ rack, swapMode: true, selectedTiles: new Set() })
    );
    expect(rackClasses()).toEqual(selectedClasses);

    await act(async () => root.unmount());
  });

  it('matches tile child structure across rack and grid', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const letters = [...emptyGrid(puzzle)];
    letters[1] = `.A${(letters[1] ?? '').slice(2)}`;

    await act(async () => {
      root.render(
        h(
          DragBoard,
          boardProps({
            letters,
            rack: [{ id: 'tile-rack', letter: 'B' }],
            placements: { '1:1': 'tile-board' },
            disabled: false,
          })
        )
      );
    });

    const structure = (id: string) =>
      [...(container.querySelector(`[id="${id}"]`)?.children ?? [])].map(
        (node) => node.tagName.toLowerCase()
      );
    const onBoard = structure('tile-board');
    expect(onBoard).toEqual(['rect', 'rect', 'text']);
    expect(structure('tile-rack')).toEqual(onBoard);

    await act(async () => root.unmount());
  });
});

describe('drag drop resolution', () => {
  const tile = (
    id: string,
    letter: string,
    row: number,
    col: number
  ): BoardTile => ({ id, letter, row, col });

  it('places a rack tile on the resolved cell', () => {
    const before = [tile('rack', 'C', -1, 0)];
    const after = [tile('rack', 'C', 0, 0)];

    expect(dropAction(before, after, 'rack')).toEqual({
      kind: 'place',
      pos: { row: 0, col: 0 },
    });
  });

  it('moves a placed tile to another empty cell', () => {
    const before = [tile('turn', 'C', 0, 0)];
    const after = [tile('turn', 'C', 0, 1)];

    expect(dropAction(before, after, 'turn')).toEqual({
      kind: 'move',
      pos: { row: 0, col: 1 },
    });
  });

  it('returns a placed tile to the rack', () => {
    const before = [tile('turn', 'C', 0, 0)];
    const after = [tile('turn', 'C', -1, 0)];

    expect(dropAction(before, after, 'turn')).toEqual({ kind: 'return' });
  });

  it('ignores a rack tile dropped back in the rack', () => {
    const before = [tile('rack', 'C', -1, 0)];
    const after = [tile('rack', 'C', -1, 0)];

    expect(dropAction(before, after, 'rack')).toEqual({ kind: 'none' });
  });

  it('ignores a drop that resolves to the same cell', () => {
    const before = [tile('turn', 'C', 0, 0)];
    const after = [tile('turn', 'C', 0, 0)];

    expect(dropAction(before, after, 'turn')).toEqual({ kind: 'none' });
  });

  it('offers only open cells, including the dragged tile cell', () => {
    const cells = openDropCells(
      puzzle,
      [tile('turn', 'C', 0, 0), tile('other', 'A', 0, 1)],
      'turn'
    );

    expect(cells).toContainEqual({ row: 0, col: 0 });
    expect(cells).not.toContainEqual({ row: 0, col: 1 });
    expect(cells).not.toContainEqual({ row: 0, col: 5 });
  });
});
