# Scoring

## Goal

Turns reward correct placements without drifting from the board the player
sees. Completing a clue answer also pays out that word's length.

## Formula

`score = correct letters + completed word lengths - cumulative misses`

- Each white cell holding its solution letter is worth +1 while it stays on
  the board.
- Each crossword entry (an across or down clue answer) whose cells are all
  correctly filled pays +its length. Overlapping cells can count for both an
  across and a down entry.
- Every wrong letter ever reclaimed from the board is a permanent -1.

`delta` is the change in score from the previous turn and includes any word
bonus earned that turn. Scores may be negative.

## Design

`completedWordBonus` in `src/shared/crossword.ts` derives the bonus from the
board and the server-only solution. It needs no stored flag: a word pays out
on the turn it is finished, and an unchanged board yields no further bonus.
The solution is never sent to the client.

`src/server/core/game.ts` adds the bonus in both `endTurn` and `loadAttempt`.
Keeping both calculations identical preserves the existing rule that a stale
stored `score` cannot override the board.
