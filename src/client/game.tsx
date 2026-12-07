import './index.css';

import {
  StrictMode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import type { CellPos } from '../shared/crossword';
import { cellKey } from '../shared/crossword';
import { isDifficulty, type Difficulty } from '../shared/difficulty';
import { ClueBar, ClueLists } from './components/Clues';
import { DragBoard } from './components/DragBoard';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GameHeader } from './components/GameHeader';
import { GameResult } from './components/GameResult';
import { HelpOverlay } from './components/HelpOverlay';
import { Leaderboard } from './components/Leaderboard';
import { LeaderboardOverlay } from './components/LeaderboardOverlay';
import { StreakCard } from './components/Streak';
import { Tournament } from './components/Tournament';
import { TournamentOverlay } from './components/TournamentOverlay';
import {
  GameModeSwitch,
  MatchEndedPanel,
  MatchmakingPanel,
} from './components/Matchmaking';
import { RacePanel } from './components/RacePanel';
import { Alert, BrandMark, Button, Card } from './components/ui';
import { useBoardFit, type BoardFitRefs } from './hooks/useBoardFit';
import { useGame } from './hooks/useGame';
import { useGameSounds } from './hooks/useGameSounds';
import { useScrollToTop } from './hooks/useScrollToTop';
import { useStreak } from './hooks/useStreak';
import { formatTime } from './lib/format';
import { preloadButtonSounds } from './services/buttonSounds';

const noCells = new Set<string>();

export const App = () => {
  const game = useGame();
  const streakRefresh = `${game.completion !== null ? 'done' : 'play'}:${
    game.match?.status ?? 'none'
  }`;
  const {
    streak,
    loading: streakLoading,
    error: streakError,
  } = useStreak(streakRefresh);
  const judging = game.judging;
  const showResult = game.completion !== null && judging === null;
  const officialOutcome = game.completion?.outcome;
  const tied =
    officialOutcome !== undefined
      ? officialOutcome === 'draw'
      : game.score === game.opponent.score;
  const playerWon =
    officialOutcome !== undefined
      ? officialOutcome === 'win'
      : game.score > game.opponent.score;
  const resultTone = tied ? 'tie' : playerWon ? 'win' : 'lose';
  const resultText = tied ? 'It’s a tie!' : playerWon ? 'You win!' : 'You lose';
  const gameId =
    game.status === 'ready' && game.puzzle
      ? (game.match?.id ?? `ai:${game.startedAt}:${game.sessionId}`)
      : null;
  const { soundEnabled, toggleSound } = useGameSounds({
    gameId,
    resultTone: showResult ? resultTone : null,
  });
  const matchEnded =
    game.mode === 'human' &&
    game.match !== null &&
    game.match.status !== 'active' &&
    judging === null;
  useScrollToTop(showResult || matchEnded);

  useEffect(() => {
    preloadButtonSounds();
  }, []);
  const [swapMode, setSwapMode] = useState(false);
  const [swapIds, setSwapIds] = useState<Set<string>>(() => new Set());
  const [leaveMatchId, setLeaveMatchId] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('view') === 'leaderboard'
  );
  const [tournamentOpen, setTournamentOpen] = useState(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('view') === 'tournament'
  );
  const [tournamentWeek, setTournamentWeek] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('week');
  });
  const [leaderboardDifficulty, setLeaderboardDifficulty] =
    useState<Difficulty | null>(() => {
      if (typeof window === 'undefined') return null;
      const requested = new URLSearchParams(window.location.search).get(
        'difficulty'
      );
      return isDifficulty(requested) ? requested : null;
    });
  const overlayDifficulty =
    leaderboardDifficulty ?? game.puzzle?.difficulty ?? 'easy';

  const openLeaderboard = useCallback(() => {
    const level = game.puzzle?.difficulty ?? overlayDifficulty;
    const url = new URL(window.location.href);
    url.searchParams.set('view', 'leaderboard');
    url.searchParams.set('category', 'ai');
    url.searchParams.set('period', 'daily');
    url.searchParams.set('difficulty', level);
    url.searchParams.delete('week');
    window.history.replaceState(null, '', url);
    setLeaderboardDifficulty(level);
    setTournamentOpen(false);
    setLeaderboardOpen(true);
  }, [game.puzzle?.difficulty, overlayDifficulty]);

  const closeLeaderboard = useCallback(() => {
    setLeaderboardOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete('view');
    url.searchParams.delete('category');
    url.searchParams.delete('period');
    url.searchParams.delete('difficulty');
    url.searchParams.delete('week');
    window.history.replaceState(null, '', url);
  }, []);

  const openHelp = useCallback(() => setHelpOpen(true), []);
  const closeHelp = useCallback(() => setHelpOpen(false), []);

  const openTournament = useCallback(
    (week: string | null) => {
      const level = game.puzzle?.difficulty ?? overlayDifficulty;
      const url = new URL(window.location.href);
      url.searchParams.set('view', 'tournament');
      url.searchParams.set('difficulty', level);
      url.searchParams.delete('category');
      url.searchParams.delete('period');
      if (week === null) url.searchParams.delete('week');
      else url.searchParams.set('week', week);
      window.history.replaceState(null, '', url);
      setLeaderboardDifficulty(level);
      setTournamentWeek(week);
      setLeaderboardOpen(false);
      setTournamentOpen(true);
    },
    [game.puzzle?.difficulty, overlayDifficulty]
  );

  const closeTournament = useCallback(() => {
    setTournamentOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete('view');
    url.searchParams.delete('category');
    url.searchParams.delete('period');
    url.searchParams.delete('difficulty');
    url.searchParams.delete('week');
    window.history.replaceState(null, '', url);
  }, []);

  const clearSwap = useCallback(() => {
    setSwapMode(false);
    setSwapIds(new Set());
  }, []);

  const selectMode = useCallback(
    (mode: 'ai' | 'human') => {
      if (!game.canChangeMode || game.matching) return;
      if (mode === game.mode || (mode === 'human' && game.mode === 'waiting')) {
        return;
      }
      if (
        mode === 'ai' &&
        game.mode === 'human' &&
        game.match?.status === 'active'
      ) {
        setLeaveMatchId(game.match.id);
        return;
      }
      setLeaveMatchId(null);
      clearSwap();
      if (mode === 'human') void game.findMatch();
      else void game.cancelMatch();
    },
    [game, clearSwap]
  );

  const toggleSwapTile = useCallback((tileId: string) => {
    setSwapIds((previous) => {
      const next = new Set(previous);
      if (next.has(tileId)) next.delete(tileId);
      else next.add(tileId);
      return next;
    });
  }, []);

  const confirmSwap = async () => {
    const ids = game.rack
      .filter((tile) => swapIds.has(tile.id))
      .map((tile) => tile.id);
    if (ids.length === 0) return;
    const swapped = await game.swapTurn(ids);
    if (swapped) clearSwap();
  };

  const clueBarRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const boardFitRefs = useMemo<BoardFitRefs>(
    () => ({ clueBar: clueBarRef, card: cardRef, controls: controlsRef }),
    []
  );
  const boardMaxWidth = useBoardFit(
    game.puzzle?.size ?? 0,
    boardFitRefs,
    game.status === 'ready'
  );

  const activeCells = useMemo(
    () =>
      new Set((game.currentEntry?.cells ?? []).map((cell) => cellKey(cell))),
    [game.currentEntry]
  );

  const { cursor, selectCell: selectCellAt, toggleDirection } = game;
  const selectCell = useCallback(
    (pos: CellPos) => {
      if (cursor?.row === pos.row && cursor.col === pos.col) {
        toggleDirection(pos);
      } else {
        selectCellAt(pos);
      }
    },
    [cursor, selectCellAt, toggleDirection]
  );

  if (game.status === 'loading') {
    return (
      <div
        className={
          'flex min-h-screen flex-col items-center justify-center gap-4 ' +
          'bg-neutral-50 px-6 text-center dark:bg-neutral-950'
        }
      >
        <BrandMark className="animate-pulse" />
        <div>
          <p className="font-bold text-ink dark:text-neutral-100">
            Setting up your crossword…
          </p>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Racking up your letters.
          </p>
        </div>
      </div>
    );
  }

  if (game.status === 'error' || !game.puzzle) {
    return (
      <div
        role="alert"
        className={
          'flex min-h-screen items-center justify-center bg-neutral-50 ' +
          'p-6 dark:bg-neutral-950'
        }
      >
        <Card className="max-w-sm p-6 text-center">
          <BrandMark className="mx-auto" />
          <p className="mt-4 font-bold text-ink dark:text-neutral-100">
            Couldn&apos;t load the puzzle
          </p>
          <p
            className={
              'mt-1 text-sm leading-relaxed text-neutral-500 ' +
              'dark:text-neutral-400'
            }
          >
            {game.error ?? 'Something went wrong.'}
          </p>
        </Card>
      </div>
    );
  }

  if (game.mode === 'waiting' && game.puzzle) {
    return (
      <div
        className={
          'flex min-h-screen items-center justify-center bg-neutral-50 ' +
          'p-4 dark:bg-neutral-950'
        }
      >
        <main className="w-full max-w-lg animate-rise">
          <MatchmakingPanel
            difficulty={game.puzzle.difficulty}
            joinedAt={game.waitingSince}
            now={game.now}
            cancelling={game.matching}
            onCancel={() => {
              clearSwap();
              void game.cancelMatch();
            }}
            onBackToAi={() => {
              clearSwap();
              void game.cancelMatch();
            }}
          />
        </main>
      </div>
    );
  }

  const puzzle = game.puzzle;
  const letters = judging?.letters ?? game.letters;
  const rack = judging?.rack ?? game.rack;
  const showingOfficial =
    showResult && game.completion?.outcome !== undefined;
  const score = showingOfficial
    ? (game.completion?.score ?? game.score)
    : (judging?.score ?? game.score);
  const opponentScore = showingOfficial
    ? (game.completion?.opponentScore ?? game.opponent.score)
    : (judging?.opponentScore ?? game.opponent.score);
  const waitingForOpponent =
    game.mode === 'human' &&
    game.match?.status === 'active' &&
    !game.match.yourTurn;
  const boardLocked =
    game.mode === 'human' &&
    (game.match?.status !== 'active' || !game.match.yourTurn);
  const selectedSwapTiles = game.rack.filter((tile) => swapIds.has(tile.id));
  const swapTooLarge = selectedSwapTiles.length > game.pileCount;
  const canConfirmSwap =
    selectedSwapTiles.length > 0 &&
    !swapTooLarge &&
    game.canEndTurn &&
    judging === null;

  return (
    <div
      className={
        'relative min-h-screen overflow-hidden bg-neutral-50 ' +
        'text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100'
      }
    >
      <div
        aria-hidden="true"
        className={
          'pointer-events-none absolute inset-x-0 top-0 h-80 ' +
          'bg-gradient-to-b from-ink/8 to-transparent dark:from-ink/30'
        }
      />
      <main
        className={
          'relative mx-auto flex w-full max-w-6xl animate-rise flex-col ' +
          'gap-4 p-4 pb-10 sm:gap-5 sm:p-6'
        }
      >
        <GameHeader
          title={puzzle.title}
          author={puzzle.author}
          username={game.username}
          difficulty={puzzle.difficulty}
          switchingDifficulty={game.switchingDifficulty}
          canSwitchDifficulty={game.canSwitchDifficulty}
          onSelectDifficulty={(difficulty) => {
            clearSwap();
            void game.selectDifficulty(difficulty);
          }}
          restarting={game.restarting}
          canRestart={game.canRestart && judging === null}
          onRestart={() => {
            clearSwap();
            void game.restart();
          }}
          soundEnabled={soundEnabled}
          onToggleSound={toggleSound}
          onOpenLeaderboard={openLeaderboard}
          onOpenHelp={openHelp}
          streak={streak}
        />

        <div className="flex justify-end">
          <GameModeSwitch
            mode={game.mode}
            disabled={!game.canChangeMode}
            switching={game.matching}
            onSelect={selectMode}
          />
        </div>

        {leaveMatchId !== null &&
          leaveMatchId === game.match?.id &&
          game.match?.status === 'active' && (
            <Card className="p-4">
              <p className="text-sm font-bold text-ink dark:text-neutral-50">
                Leave this match?
              </p>
              <p
                className={
                  'mt-1 text-xs leading-relaxed text-neutral-500 ' +
                  'dark:text-neutral-400'
                }
              >
                Your opponent will see that you left and the match will end.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    setLeaveMatchId(null);
                    clearSwap();
                    void game.cancelMatch();
                  }}
                  disabled={game.matching}
                >
                  Leave match
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setLeaveMatchId(null)}
                  disabled={game.matching}
                >
                  Stay
                </Button>
              </div>
            </Card>
          )}

        {game.notice && <Alert tone="error">{game.notice}</Alert>}

        {game.submitFailed && !game.completion && (
          <div className="flex justify-center">
            <Button
              variant="secondary"
              onClick={() => void game.submit()}
              disabled={game.submitting}
            >
              Retry submitting
            </Button>
          </div>
        )}

        <RacePanel
          opponentName={
            showingOfficial ? 'AI target' : game.opponent.username
          }
          opponentKind={game.mode === 'human' ? 'human' : 'ai'}
          score={score}
          opponentScore={opponentScore}
          elapsedMs={game.elapsedMs}
          turn={game.turn}
          isJudging={judging !== null}
          isDealing={(judging?.dealing.length ?? 0) > 0}
          isEndingTurn={game.endingTurn}
          waitingForOpponent={waitingForOpponent}
          completed={
            judging === null &&
            (game.completion !== null || game.match?.status === 'completed')
          }
        />

        {showResult && <GameResult text={resultText} tone={resultTone} />}
        {showResult && (
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="secondary" onClick={openLeaderboard}>
              View leaderboard
            </Button>
            <Button variant="secondary" onClick={() => openTournament(null)}>
              View tournament
            </Button>
          </div>
        )}

        {matchEnded &&
          game.match !== null &&
          game.match.status !== 'active' && (
            <MatchEndedPanel
              status={game.match.status}
              opponentName={game.opponent.username}
              onFindAgain={() => {
                clearSwap();
                void game.findMatch();
              }}
              onBackToAi={() => {
                clearSwap();
                void game.cancelMatch();
              }}
              disabled={!game.canChangeMode}
            />
          )}

        {!judging && game.completion && (
          <Alert tone="success">
            <span className="block">
              Solved in {formatTime(game.completion.elapsedMs)}
              {game.completion.rank !== null &&
                ` · rank #${game.completion.rank}`}
              {game.completion.outcome !== undefined &&
                ` · leaderboard ${game.completion.outcome}`}
              {game.completion.score !== undefined &&
                ` · you ${game.completion.score}`}
              {game.completion.opponentScore !== undefined &&
                ` · target ${game.completion.opponentScore}`}
            </span>
            <span className="mt-1 block text-xs font-normal opacity-80">
              Only your first completed game per difficulty each day counts.
            </span>
          </Alert>
        )}

        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          <div
            className={
              'mx-auto flex w-full max-w-[440px] flex-col gap-3 ' +
              'lg:mx-0 lg:max-w-none lg:w-[460px]'
            }
          >
            <div ref={clueBarRef}>
              <ClueBar
                entry={game.currentEntry}
                onPrevious={() => game.nextEntry(-1)}
                onNext={() => game.nextEntry(1)}
              />
            </div>
            <Card ref={cardRef} className="board-surface p-3 sm:p-4">
              <DragBoard
                puzzle={puzzle}
                letters={letters}
                rack={rack}
                placements={game.placements}
                cursor={game.cursor}
                activeCells={activeCells}
                correctCells={judging?.correct ?? noCells}
                wrongCells={judging?.wrong ?? noCells}
                wordCells={judging?.word ?? null}
                judgingSide={judging?.side ?? null}
                flying={judging?.flying ?? []}
                dealing={judging?.dealing ?? []}
                swapMode={swapMode}
                selectedTiles={swapIds}
                onToggleTile={toggleSwapTile}
                disabled={
                  judging !== null ||
                  boardLocked ||
                  game.completion !== null ||
                  game.endingTurn ||
                  game.submitting ||
                  game.restarting ||
                  game.switchingDifficulty
                }
                onSelectCell={selectCell}
                onPlaceTile={game.placeTile}
                onMoveTile={game.moveTile}
                onReturnTile={game.returnTile}
                maxWidth={boardMaxWidth}
              />
            </Card>
            <div
              ref={controlsRef}
              className="flex flex-col gap-2.5"
            >
              {!game.completion &&
                !boardLocked &&
                (swapMode ? (
                  <div
                    className={
                      'rounded-card border border-brand/20 bg-brand-tint ' +
                      'p-3 dark:border-brand/25 dark:bg-brand-tint-dark'
                    }
                  >
                    {swapTooLarge && (
                      <p
                        role="alert"
                        className={
                          'mb-2 text-xs font-semibold text-rose-600 ' +
                          'dark:text-rose-400'
                        }
                      >
                        Only {game.pileCount}{' '}
                        {game.pileCount === 1
                          ? 'letter remains'
                          : 'letters remain'}{' '}
                        in the pile. Deselect{' '}
                        {selectedSwapTiles.length - game.pileCount} to swap.
                      </p>
                    )}
                    <p
                      className={
                        'text-xs font-medium text-ink ' + 'dark:text-neutral-50'
                      }
                    >
                      Tap rack letters to swap.{' '}
                      <span className="font-bold">
                        {selectedSwapTiles.length} selected
                      </span>
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        variant="quiet"
                        onClick={clearSwap}
                        disabled={game.endingTurn}
                      >
                        Cancel
                      </Button>
                      <Button
                        className="flex-1"
                        onClick={() => void confirmSwap()}
                        disabled={!canConfirmSwap}
                      >
                        Swap {selectedSwapTiles.length} & end turn
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      className="flex-1 sm:flex-none"
                      onClick={() => void game.endTurn()}
                      disabled={!game.canEndTurn || judging !== null}
                    >
                      {game.endingTurn
                        ? 'Ending turn…'
                        : judging !== null
                          ? 'Judging…'
                          : 'End turn'}
                      <span aria-hidden="true">→</span>
                    </Button>
                    <span className="group relative inline-flex">
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setSwapIds(new Set());
                          setSwapMode(true);
                        }}
                        disabled={!game.canSwap}
                        aria-describedby={
                          game.canSwap ? undefined : 'swap-unavailable-hint'
                        }
                      >
                        Swap
                      </Button>
                      {!game.canSwap && (
                        <span
                          id="swap-unavailable-hint"
                          role="tooltip"
                          className={
                            'pointer-events-none absolute bottom-full ' +
                            'left-1/2 ' +
                            'z-10 mb-2 w-max max-w-56 -translate-x-1/2 ' +
                            'rounded-lg bg-ink px-3 py-2 text-center text-xs ' +
                            'font-medium text-white opacity-0 shadow-lg ' +
                            'transition-opacity group-hover:opacity-100 ' +
                            'group-focus-within:opacity-100 ' +
                            'dark:bg-neutral-100 dark:text-neutral-900'
                          }
                        >
                          {game.pileCount === 0
                            ? 'No letters left in the pile to swap.'
                            : 'Swapping is unavailable right now.'}
                        </span>
                      )}
                    </span>
                  </div>
                ))}
              {waitingForOpponent && !judging && (
                <div
                  role="status"
                  className={
                    'rounded-card border border-brand/20 bg-brand-tint ' +
                    'px-4 py-3 text-sm font-semibold text-ink ' +
                    'dark:border-brand/25 dark:bg-brand-tint-dark ' +
                    'dark:text-neutral-50'
                  }
                >
                  Waiting for {game.opponent.username} to finish their turn.
                </div>
              )}
              {!judging && (game.lastTurn || game.opponent.lastMove) && (
                <div
                  role="status"
                  className={
                    'rounded-lg border border-neutral-200 bg-white ' +
                    'px-3 py-2 text-xs dark:border-neutral-800 ' +
                    'dark:bg-neutral-900'
                  }
                >
                  {!game.completion && game.lastTurn && (
                    <p className="text-neutral-600 dark:text-neutral-300">
                      Last turn:{' '}
                      <span
                        className={`font-bold ${
                          game.lastTurn.delta >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {game.lastTurn.delta > 0 ? '+' : ''}
                        {game.lastTurn.delta}
                      </span>
                      {game.lastTurn.returned > 0 &&
                        ` · ${game.lastTurn.returned} ${
                          game.lastTurn.returned === 1 ? 'letter' : 'letters'
                        } sent back`}
                      {game.lastTurn.swapped > 0 &&
                        ` · ${game.lastTurn.swapped} swapped`}
                    </p>
                  )}
                  {game.opponent.lastMove && (
                    <p className="text-neutral-600 dark:text-neutral-300">
                      Opponent: {game.opponent.lastMove.placed} letters
                      {game.opponent.lastMove.completed > 0 &&
                        ` · ${game.opponent.lastMove.completed} words`}
                      {' · '}
                      <span className="font-bold">
                        {game.opponent.lastMove.delta > 0 ? '+' : ''}
                        {game.opponent.lastMove.delta} pts
                      </span>
                    </p>
                  )}
                </div>
              )}
              {!game.completion && (
                <p
                  className={
                    'px-1 text-xs leading-relaxed text-neutral-500 ' +
                    'dark:text-neutral-400'
                  }
                >
                  Drag letters into empty squares, then end your turn to judge
                  them and refill your rack. Use Swap to exchange rack letters
                  and end your turn.
                  <span className="hidden sm:inline">
                    {' '}
                    Tap a square again to switch direction.
                  </span>
                </p>
              )}
            </div>
          </div>
          <div className="flex w-full flex-1 flex-col gap-4">
            <ClueLists
              entries={puzzle.entries}
              activeKey={game.currentEntry?.key ?? null}
              onSelect={game.selectEntry}
            />
            <StreakCard
              streak={streak}
              loading={streakLoading}
              error={streakError}
            />
            {game.mode === 'human' ? (
              <Card className="p-4">
                <h2 className="text-sm font-bold text-ink dark:text-neutral-50">
                  Human match
                </h2>
                <p
                  className={
                    'mt-1 text-xs leading-relaxed text-neutral-500 ' +
                    'dark:text-neutral-400'
                  }
                >
                  Turns alternate on this private board. Completed human
                  matches count toward the weekly tournament.
                </p>
              </Card>
            ) : (
              <Leaderboard onOpen={openLeaderboard} />
            )}
            <Tournament
              difficulty={puzzle.difficulty}
              refreshKey={game.match?.status === 'completed' ? 1 : 0}
              onOpen={() => openTournament(null)}
            />
          </div>
        </div>
      </main>
      <HelpOverlay open={helpOpen} onClose={closeHelp} />
      <LeaderboardOverlay
        open={leaderboardOpen}
        difficulty={overlayDifficulty}
        onDifficultyChange={(level) => setLeaderboardDifficulty(level)}
        onClose={closeLeaderboard}
      />
      <TournamentOverlay
        key={`${tournamentOpen}-${tournamentWeek ?? ''}`}
        open={tournamentOpen}
        difficulty={overlayDifficulty}
        initialWeek={tournamentWeek}
        onDifficultyChange={(level) => setLeaderboardDifficulty(level)}
        onClose={closeTournament}
      />
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
