import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildCrossword, emptyGrid } from '../shared/crossword';
import { testPuzzleSpec } from './testPuzzle';
import { ClueBar, ClueLists } from './components/Clues';
import { DragBoard } from './components/DragBoard';
import { Leaderboard } from './components/Leaderboard';
import { Alert, Button, Card, Eyebrow, SectionTitle } from './components/ui';

const puzzle = buildCrossword(testPuzzleSpec);

const noop = () => {};
const noCells = new Set<string>();

describe('ui smoke', () => {
  it('renders every component', () => {
    const trees = [
      h(Button, null, 'Submit'),
      h(Card, null, 'card'),
      h(Eyebrow, null, 'label'),
      h(SectionTitle, null, 'title'),
      h(Alert, { tone: 'success', children: 'solved' }),
      h(ClueBar, {
        entry: puzzle.entries[0] ?? null,
        onPrevious: noop,
        onNext: noop,
      }),
      h(ClueLists, {
        entries: puzzle.entries,
        activeKey: null,
        onSelect: noop,
      }),
      h(Leaderboard, { rows: [] }),
      h(DragBoard, {
        puzzle,
        letters: emptyGrid(puzzle),
        rack: [{ id: 'r1', letter: 'A' }],
        placements: {},
        cursor: null,
        activeCells: new Set<string>(),
        correctCells: noCells,
        wordCells: null,
        flying: [],
        disabled: false,
        onSelectCell: noop,
        onPlaceTile: noop,
        onMoveTile: noop,
        onReturnTile: noop,
      }),
      h(DragBoard, {
        puzzle,
        letters: emptyGrid(puzzle),
        rack: [],
        placements: {},
        cursor: null,
        activeCells: new Set<string>(),
        correctCells: noCells,
        wordCells: null,
        flying: [],
        disabled: false,
        onSelectCell: noop,
        onPlaceTile: noop,
        onMoveTile: noop,
        onReturnTile: noop,
      }),
    ];
    for (const tree of trees) {
      expect(renderToString(tree)).toContain('<');
    }
  });
});
