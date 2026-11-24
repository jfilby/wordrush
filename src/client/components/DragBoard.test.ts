// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCrossword, emptyGrid } from '../../shared/crossword';
import { testPuzzleSpec } from '../testPuzzle';
import { DragBoard } from './DragBoard';

const puzzle = buildCrossword(testPuzzleSpec);
const noop = () => {};
const noCells = new Set<string>();

afterEach(() => {
  vi.unstubAllGlobals();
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
    await act(async () => root.unmount());
  });
});
