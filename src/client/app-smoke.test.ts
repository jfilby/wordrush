// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCrossword, emptyGrid } from '../shared/crossword';
import { buildStreakView } from '../shared/streak';
import { testPuzzleSpec } from './testPuzzle';
import type { JudgingFrame } from './hooks/useJudging';
import type { useGame } from './hooks/useGame';

const puzzle = buildCrossword(testPuzzleSpec);
const noop = async () => {};
let root: Root | null = null;
const gameState: ReturnType<typeof useGame> = {
  status: 'ready',
  error: null,
  mode: 'ai',
  match: null,
  waitingSince: 0,
  matching: false,
  puzzle,
  date: null,
  letters: emptyGrid(puzzle),
  rack: [{ id: 'r1', letter: 'A' }],
  placements: {},
  turn: 1,
  score: 0,
  lastTurn: null,
  cursor: null,
  startedAt: 0,
  username: 'tester',
  completion: null,
  leaderboard: [],
  opponent: {
    username: 'WordRush AI',
    score: 0,
    turn: 1,
    lastMove: null,
  },
  notice: null,
  judging: null,
  switchingDifficulty: false,
  canSwitchDifficulty: true,
  selectDifficulty: noop,
  submitting: false,
  submitFailed: false,
  submit: noop,
  sessionId: 0,
  endingTurn: false,
  restarting: false,
  currentEntry: puzzle.entries[0] ?? null,
  elapsedMs: 5000,
  now: 5000,
  canEndTurn: true,
  canSwap: true,
  canChangeMode: true,
  findMatch: noop,
  cancelMatch: noop,
  pileCount: 5,
  swapTurn: async () => true,
  canRestart: true,
  selectCell: noop,
  selectEntry: noop,
  nextEntry: noop,
  toggleDirection: noop,
  placeTile: noop,
  moveTile: noop,
  returnTile: noop,
  endTurn: noop,
  restart: noop,
};

vi.mock('./hooks/useGame', () => ({
  useGame: () => gameState,
}));

const getSwapButton = (): HTMLButtonElement | undefined =>
  [...document.querySelectorAll('button')].find(
    (button) => button.textContent === 'Swap'
  );

const mountApp = async (): Promise<void> => {
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
  if (!root) root = createRoot(document.getElementById('root')!);
  await act(async () => {
    await import('./game');
  });
};

// Flushes timers until the condition holds, so slow CI runs don't flake.
const flushUntil = async (condition: () => boolean): Promise<void> => {
  for (let attempt = 0; attempt < 25 && !condition(); attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

const emptyTournament = () => ({
  tournament: {
    id: 'wt-2026-11-30-easy',
    name: 'Weekly Tournament · Nov 30–Dec 6, 2026 · Easy',
    weekStart: '2026-11-30',
    weekEnd: '2026-12-06',
    difficulty: 'easy',
    startAt: 1,
    endAt: 2_000_000,
    status: 'open',
    phase: 'active',
  },
  rows: [],
  viewer: null,
  history: [],
  currentId: 'wt-2026-11-30-easy',
  serverNow: 1,
  updatedAt: 1,
});

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify(emptyTournament()), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )
  );
});

describe('App', () => {
  afterEach(() => {
    if (root) {
      act(() => root?.unmount());
      root = null;
    }
    document.body.innerHTML = '';
    gameState.mode = 'ai';
    gameState.match = null;
    gameState.waitingSince = 0;
    gameState.matching = false;
    gameState.canChangeMode = true;
    gameState.findMatch = noop;
    gameState.cancelMatch = noop;
    gameState.opponent.username = 'WordRush AI';
    gameState.canSwap = true;
    gameState.pileCount = 5;
    gameState.completion = null;
    gameState.judging = null;
    gameState.score = 0;
    gameState.opponent.score = 0;
    gameState.rack = [{ id: 'r1', letter: 'A' }];
    gameState.swapTurn = async () => true;
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('renders the ready screen', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await mountApp();
    expect(document.body.textContent).toContain(puzzle.title);
    expect(document.body.textContent).toContain('Daily leaderboard');
    expect(document.querySelector('[aria-label="Race status"]')).not.toBeNull();
    expect(
      document.querySelectorAll('[aria-label="Difficulty"] button')
    ).toHaveLength(3);
    expect(document.body.textContent).not.toContain('Crossword grid');
    expect(document.querySelector('[aria-label="Grid progress"]')).toBeNull();
    expect(
      document.querySelector('[aria-label="Restart puzzle"]')
    ).toHaveProperty('disabled', false);

    const swapButton = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Swap'
    );
    await act(async () => swapButton?.click());
    expect(document.body.textContent).toContain('0 selected');
    const rackTile = document.querySelector('[aria-label^="Swap letter"]');
    await act(async () => {
      rackTile?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(document.body.textContent).toContain('1 selected');
    expect(document.body.textContent).toContain('Swap 1 & end turn');
  }, 15_000);

  it('opens the how-to-play dialog from the header', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await mountApp();

    const helpButton =
      document.querySelector<HTMLButtonElement>('[aria-label="How to play"]');
    await act(async () => helpButton?.click());

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('How to play');
    expect(dialog?.textContent).toContain('Each correct letter is +1.');

    const closeButton =
      document.querySelector<HTMLButtonElement>('[aria-label="Close help"]');
    await act(async () => closeButton?.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('shows the daily streak card', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const view = buildStreakView(
      {
        currentStreak: 3,
        bestStreak: 5,
        lastPlayedDate: '2026-12-03',
        playedDates: ['2026-12-01', '2026-12-02', '2026-12-03'],
        timeZone: 'UTC',
        lastCompletedAt: null,
      },
      Date.parse('2026-12-04T12:00:00Z'),
      'UTC'
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        new Response(
          JSON.stringify(
            String(input) === '/api/streak' ? view : emptyTournament()
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );
    await mountApp();
    await flushUntil(
      () => document.body.textContent?.includes('Daily streak') ?? false
    );

    expect(document.body.textContent).toContain('Play today to extend');
    expect(document.body.textContent).toContain('Best');
    expect(
      document.querySelector('[aria-label="Activity over the last seven days"]')
    ).not.toBeNull();
    expect(
      document.querySelector('[aria-label^="Current streak 3"]')
    ).not.toBeNull();
  });

  it('opens the leaderboard overlay from the header', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          category: 'ai',
          period: 'daily',
          difficulty: 'easy',
          enabled: true,
          rows: [
            {
              rank: 1,
              username: 'alice',
              isCurrentUser: true,
              stats: { wins: 1, bestTimeMs: 5000, streak: 1 },
            },
          ],
          viewerRow: null,
          viewerResult: {
            outcome: 'win',
            elapsedMs: 5000,
            score: 10,
            opponentScore: 5,
            rank: 1,
          },
          updatedAt: 1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);
    await mountApp();
    const trigger = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Leaderboard'
    );
    if (!trigger) throw new Error('leaderboard trigger missing');
    await act(async () => {
      trigger.click();
    });
    await flushUntil(() => fetchMock.mock.calls.length > 0);
    await flushUntil(
      () => document.body.textContent?.includes('u/alice') ?? false
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/leaderboard?category=ai&period=daily&difficulty=easy'
    );
    expect(document.body.textContent).toContain('Global rankings');
    expect(document.body.textContent).toContain('u/alice');
    vi.unstubAllGlobals();
  });

  it('opens the weekly tournament overlay from the card', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const response = {
      tournament: {
        id: 'wt-2026-11-30-easy',
        name: 'Weekly Tournament · Nov 30–Dec 6, 2026 · Easy',
        weekStart: '2026-11-30',
        weekEnd: '2026-12-06',
        difficulty: 'easy',
        startAt: 1,
        endAt: 2_000_000,
        status: 'open',
        phase: 'active',
      },
      rows: [
        {
          rank: 1,
          username: 'alice',
          totalPoints: 100,
          gamesCompleted: 1,
          firstPlaceFinishes: 1,
          secondPlaceFinishes: 0,
          isCurrentUser: true,
        },
      ],
      viewer: {
        rank: 1,
        username: 'alice',
        totalPoints: 100,
        gamesCompleted: 1,
        firstPlaceFinishes: 1,
        secondPlaceFinishes: 0,
        isCurrentUser: true,
      },
      history: [],
      currentId: 'wt-2026-11-30-easy',
      serverNow: 1,
      updatedAt: 1,
    };
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify(response), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    await mountApp();

    const trigger = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'View standings'
    );
    if (!trigger) throw new Error('tournament trigger missing');
    await act(async () => {
      trigger.click();
    });
    await flushUntil(() => fetchMock.mock.calls.length > 0);
    await flushUntil(
      () => document.body.textContent?.includes('Live standings') ?? false
    );

    expect(fetchMock).toHaveBeenCalledWith('/api/tournament?difficulty=easy');
    expect(document.body.textContent).toContain('Weekly tournament');
    expect(document.body.textContent).toContain('u/alice');
    vi.unstubAllGlobals();
  });

  it('offers human mode and starts matchmaking', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const findMatch = vi.fn(async () => {});
    gameState.findMatch = findMatch;
    await mountApp();

    const human = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'VS HUMAN'
    );
    await act(async () => human?.click());
    expect(findMatch).toHaveBeenCalledTimes(1);
  });

  it('renders the waiting screen instead of the board', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    gameState.mode = 'waiting';
    gameState.waitingSince = 0;
    gameState.now = 5000;
    await mountApp();

    expect(document.body.textContent).toContain('Finding a human opponent');
    expect(document.body.textContent).toContain('Waiting for 0:05');
    expect(document.body.textContent).not.toContain('Crossword grid');
  });

  it('locks the board while a human opponent plays', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    gameState.mode = 'human';
    gameState.opponent.username = 'bob';
    gameState.match = {
      id: 'match-1',
      status: 'active',
      revision: 1,
      yourTurn: false,
      startedAt: 0,
    };
    await mountApp();

    expect(document.body.textContent).toContain('RIVAL');
    expect(document.body.textContent).toContain('bob is playing');
    expect(document.body.textContent).toContain(
      'Waiting for bob to finish their turn.'
    );
    expect(document.body.textContent).not.toContain('Daily leaderboard');
    expect(
      [...document.querySelectorAll('button')].some(
        (button) => button.textContent === 'End turn→'
      )
    ).toBe(false);
  });

  it('asks before leaving an active match', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const cancelMatch = vi.fn(async () => {});
    gameState.mode = 'human';
    gameState.cancelMatch = cancelMatch;
    gameState.match = {
      id: 'match-1',
      status: 'active',
      revision: 1,
      yourTurn: true,
      startedAt: 0,
    };
    await mountApp();

    const ai = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'VS AI'
    );
    await act(async () => ai?.click());
    expect(cancelMatch).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Leave this match?');

    const stay = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Stay'
    );
    await act(async () => stay?.click());
    expect(cancelMatch).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('Leave this match?');

    await act(async () => ai?.click());
    const leave = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Leave match'
    );
    await act(async () => leave?.click());
    expect(cancelMatch).toHaveBeenCalledTimes(1);
  });

  it('offers a new search after an opponent leaves', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    gameState.mode = 'human';
    gameState.match = {
      id: 'match-1',
      status: 'abandoned',
      revision: 2,
      yourTurn: false,
      startedAt: 0,
    };
    await mountApp();

    expect(document.body.textContent).toContain('Your opponent left the match');
    expect(document.body.textContent).toContain('Find another opponent');
  });

  it('submits the selected tiles from the swap-and-end button', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const swapTurn = vi.fn(async () => true);
    gameState.swapTurn = swapTurn;
    await mountApp();

    await act(async () => getSwapButton()?.click());
    const rackTile = document.querySelector('[aria-label^="Swap letter"]');
    await act(async () => {
      rackTile?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const submit = [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('& end turn')
    );
    expect(submit).toHaveProperty('disabled', false);
    await act(async () => submit?.click());

    expect(swapTurn).toHaveBeenCalledWith(['r1']);
  });

  it('blocks swaps larger than the remaining pile', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const swapTurn = vi.fn(async () => true);
    gameState.swapTurn = swapTurn;
    gameState.rack = [
      { id: 'r1', letter: 'A' },
      { id: 'r2', letter: 'B' },
    ];
    gameState.pileCount = 1;
    await mountApp();

    await act(async () => getSwapButton()?.click());
    const rackTiles = document.querySelectorAll('[aria-label^="Swap letter"]');
    for (const tile of rackTiles) {
      await act(async () => {
        tile.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
    }
    const submit = [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('& end turn')
    );
    expect(submit).toHaveProperty('disabled', true);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'Only 1 letter remains in the pile.'
    );
    await act(async () => submit?.click());
    expect(swapTurn).not.toHaveBeenCalled();
  });

  it('disables swap with an empty-pile hint', async () => {
    vi.resetModules();
    gameState.canSwap = false;
    gameState.pileCount = 0;
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await mountApp();

    expect(document.body.textContent).toContain('No letters left in the pile');
    expect(getSwapButton()?.getAttribute('aria-describedby')).toBe(
      'swap-unavailable-hint'
    );
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      'No letters left in the pile to swap.'
    );

    await act(async () => getSwapButton()?.click());
    expect(document.body.textContent).not.toContain('0 selected');
  });

  it('replaces turn controls with a gleaming gold win result', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    gameState.completion = { elapsedMs: 5000, rank: 1 };
    gameState.score = 12;
    gameState.opponent.score = 8;
    await mountApp();

    const result = document.querySelector('[aria-label="Game result"]');
    expect(result?.textContent).toBe('You win!');
    expect(result?.className).toContain('text-amber-700');
    expect(result?.querySelector('.animate-award-gleam')).not.toBeNull();
    const solved = [...document.querySelectorAll('[role="status"]')].find(
      (element) => element.textContent?.includes('Solved in')
    );
    if (!result || !solved) throw new Error('result or solved bar missing');
    expect(
      result.compareDocumentPosition(solved) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    const labels = [...document.querySelectorAll('button')].map(
      (button) => button.textContent
    );
    expect(labels).not.toContain('End turn→');
    expect(labels).not.toContain('Swap');
  });

  it('shows the official result over the live race score', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    gameState.completion = {
      elapsedMs: 5000,
      rank: null,
      outcome: 'loss',
      score: 38,
      opponentScore: 41,
    };
    gameState.score = 38;
    gameState.opponent.score = 30;
    await mountApp();

    const result = document.querySelector('[aria-label="Game result"]');
    expect(result?.textContent).toBe('You lose');
    expect(document.body.textContent).toContain(
      'leaderboard loss · you 38 · target 41'
    );
    expect(
      document.querySelector('[aria-label="Your score: 38 points"]')
    ).not.toBeNull();
    expect(
      document.querySelector('[aria-label="AI target score: 41 points"]')
    ).not.toBeNull();
    expect(document.body.textContent).toContain('AI target leads by 3');
    expect(document.body.textContent).toContain(
      'Only your first completed game per difficulty each day counts.'
    );
  });

  it('shows a blue loss result without an award', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    gameState.completion = { elapsedMs: 5000, rank: 2 };
    gameState.score = 8;
    gameState.opponent.score = 12;
    await mountApp();

    const result = document.querySelector('[aria-label="Game result"]');
    expect(result?.textContent).toBe('You lose');
    expect(result?.className).toContain('text-blue-700');
    expect(result?.querySelector('svg')).toBeNull();
  });

  it('shows a neutral result when the final scores are tied', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    gameState.completion = { elapsedMs: 5000, rank: 1 };
    gameState.score = 8;
    gameState.opponent.score = 8;
    await mountApp();

    const result = document.querySelector('[aria-label="Game result"]');
    expect(result?.textContent).toBe('It’s a tie!');
    expect(result?.className).toContain('text-ink');
    expect(result?.querySelector('svg')).toBeNull();
  });

  it('waits for the final judging before showing the result', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    gameState.completion = { elapsedMs: 5000, rank: 1 };
    gameState.score = 12;
    gameState.opponent.score = 8;
    const frame: JudgingFrame = {
      durationMs: 650,
      side: 'player',
      letters: gameState.letters,
      rack: gameState.rack,
      score: 3,
      opponentScore: 2,
      correct: new Set(['1:1']),
      wrong: new Set(),
      word: null,
      flying: [],
      dealing: [],
    };
    gameState.judging = frame;
    await mountApp();

    expect(document.querySelector('[aria-label="Game result"]')).toBeNull();
  });
});
