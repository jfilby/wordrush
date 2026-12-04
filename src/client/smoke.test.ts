import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildCrossword, emptyGrid } from '../shared/crossword';
import { DIFFICULTIES } from '../shared/difficulty';
import {
  buildStreakView,
  emptyStreakState,
  type StreakView,
} from '../shared/streak';
import { testPuzzleSpec } from './testPuzzle';
import { ClueBar, ClueLists } from './components/Clues';
import { DragBoard } from './components/DragBoard';
import { GameHeader } from './components/GameHeader';
import { GameResult } from './components/GameResult';
import { HelpOverlay } from './components/HelpOverlay';
import { Leaderboard } from './components/Leaderboard';
import { RacePanel } from './components/RacePanel';
import { SplashBanner } from './components/SplashBanner';
import { StreakBadge, StreakCard } from './components/Streak';
import { Tournament } from './components/Tournament';
import { TournamentOverlay } from './components/TournamentOverlay';
import {
  Alert,
  BrandMark,
  Button,
  Card,
  Eyebrow,
  SectionTitle,
} from './components/ui';

const puzzle = buildCrossword(testPuzzleSpec);
const streak: StreakView = buildStreakView(
  emptyStreakState(),
  Date.parse('2026-12-04T12:00:00Z'),
  'UTC'
);

const noop = () => {};
const noCells = new Set<string>();

describe('ui smoke', () => {
  it('renders every component', () => {
    const trees = [
      h(Button, null, 'Submit'),
      h(Card, null, 'card'),
      h(BrandMark, null),
      h(Eyebrow, null, 'label'),
      h(SectionTitle, null, 'title'),
      h(Alert, { tone: 'success', children: 'solved' }),
      h(GameHeader, {
        title: 'Test puzzle',
        author: 'Tester',
        username: 'tester',
        difficulty: 'easy',
        switchingDifficulty: false,
        canSwitchDifficulty: true,
        onSelectDifficulty: noop,
        restarting: false,
        canRestart: true,
        onRestart: noop,
        soundEnabled: true,
        onToggleSound: noop,
        onOpenLeaderboard: noop,
        onOpenHelp: noop,
        streak,
      }),
      h(StreakBadge, { streak }),
      h(StreakCard, { streak, loading: false, error: false }),
      h(StreakCard, { streak: null, loading: true, error: false }),
      h(StreakCard, { streak: null, loading: false, error: true }),
      h(GameResult, { text: 'You win!', tone: 'win' }),
      h(GameResult, { text: 'You lose', tone: 'lose' }),
      h(GameResult, { text: 'It’s a tie!', tone: 'tie' }),
      h(RacePanel, {
        opponentName: 'WordRush AI',
        score: 0,
        opponentScore: 0,
        elapsedMs: 5000,
        turn: 1,
        isJudging: false,
        isDealing: false,
        isEndingTurn: false,
        completed: false,
      }),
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
      h(Leaderboard, { onOpen: noop }),
      h(HelpOverlay, { open: true, onClose: noop }),
      h(Tournament, { difficulty: 'easy', refreshKey: 0, onOpen: noop }),
      h(TournamentOverlay, {
        open: true,
        difficulty: 'easy',
        initialWeek: null,
        onDifficultyChange: noop,
        onClose: noop,
      }),
      h(SplashBanner, { difficulty: 'medium', onPlay: noop }),
      h(DragBoard, {
        puzzle,
        letters: emptyGrid(puzzle),
        rack: [{ id: 'r1', letter: 'A' }],
        placements: {},
        cursor: null,
        activeCells: new Set<string>(),
        correctCells: noCells,
        wrongCells: noCells,
        wordCells: null,
        flying: [],
        dealing: [],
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
        wrongCells: noCells,
        wordCells: null,
        flying: [],
        dealing: [],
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

  it('supports an on-dark eyebrow tone', () => {
    const markup = renderToString(
      h(Eyebrow, { tone: 'dark', children: 'WordRush' })
    );
    expect(markup).toContain('text-brand-soft');
    expect(markup).not.toContain('text-brand-text');
  });

  it('gives each difficulty its own labeled post banner', () => {
    const banners = DIFFICULTIES.map((difficulty) =>
      renderToString(h(SplashBanner, { difficulty, onPlay: noop }))
    );

    expect(banners[0]).toContain('WordRush · Easy');
    expect(banners[0]).toContain('bg-emerald-900');
    expect(banners[1]).toContain('WordRush · Medium');
    expect(banners[1]).toContain('bg-blue-900');
    expect(banners[2]).toContain('WordRush · Hard');
    expect(banners[2]).toContain('bg-red-900');
  });

  it('keeps board and rack tile classes identical for dragging', () => {
    const letters = emptyGrid(puzzle);
    letters[1] = '.A...';
    const markup = renderToString(
      h(DragBoard, {
        puzzle,
        letters,
        rack: [{ id: 'r2', letter: 'B' }],
        placements: { '1:1': 'r1' },
        cursor: null,
        activeCells: new Set<string>(),
        correctCells: noCells,
        wrongCells: noCells,
        wordCells: null,
        flying: [],
        dealing: [],
        disabled: false,
        onSelectCell: noop,
        onPlaceTile: noop,
        onMoveTile: noop,
        onReturnTile: noop,
      })
    );
    const tileClass = 'fill-white stroke-brand dark:fill-neutral-100';
    expect(markup.match(new RegExp(`class="${tileClass}"`, 'g'))).toHaveLength(
      2
    );
  });

  it('keeps blocked cells visible in dark mode', () => {
    const markup = renderToString(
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
        flying: [],
        dealing: [],
        disabled: false,
        onSelectCell: noop,
        onPlaceTile: noop,
        onMoveTile: noop,
        onReturnTile: noop,
      })
    );
    expect(markup).toContain(
      'class="fill-neutral-800 stroke-neutral-300 ' +
        'dark:fill-neutral-950 dark:stroke-neutral-500"'
    );
  });

  it('marks rack letters selected for swapping', () => {
    const markup = renderToString(
      h(DragBoard, {
        puzzle,
        letters: emptyGrid(puzzle),
        rack: [{ id: 'r1', letter: 'A' }],
        placements: {},
        cursor: null,
        activeCells: new Set<string>(),
        correctCells: noCells,
        wrongCells: noCells,
        wordCells: null,
        flying: [],
        dealing: [],
        swapMode: true,
        selectedTiles: new Set(['r1']),
        onToggleTile: noop,
        disabled: false,
        onSelectCell: noop,
        onPlaceTile: noop,
        onMoveTile: noop,
        onReturnTile: noop,
      })
    );
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toContain('fill-brand stroke-ink');
  });

  it('deals AI letters down from above the grid', () => {
    const markup = renderToString(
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
        flying: [],
        dealing: [
          {
            id: 'ai-1:1',
            letter: 'A',
            to: { row: 1, col: 1 },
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
    expect(markup).toContain('id="dealt-ai-1:1"');
    expect(markup).toContain('class="animate-ai-deal"');
    expect(markup).toContain('transform="translate(80,76)');
    expect(markup).not.toContain('<animateTransform');
  });

  it('lands reclaimed letters in the next fixed rack slot', () => {
    const markup = renderToString(
      h(DragBoard, {
        puzzle,
        letters: emptyGrid(puzzle),
        rack: ['A', 'B', 'C', 'D'].map((letter, index) => ({
          id: `r${index}`,
          letter,
        })),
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
        dealing: [],
        disabled: true,
        onSelectCell: noop,
        onPlaceTile: noop,
        onMoveTile: noop,
        onReturnTile: noop,
      })
    );
    expect(markup).toContain('to="315 446"');
  });
});
