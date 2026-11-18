# Opponent turns

## Goal

Every player turn is followed by one AI turn on the **same shared board**.
The AI races the human for correct letters and completed words, but avoids
leaving an easy finish for the next player.

## Board and ownership

The committed grid lives in a shared Redis hash:
`reddword:<postId>:<difficulty>:board`. It stores three structures:

- `letters` — the grid every player sees.
- `owners` — cell key to player id, for the player who placed that letter.
- `completers` — entry key to player id, for the player who filled a word's
  last cell.
- `inventory` — shuffled solution letters not yet issued to either rack.

Both players draw their starting rack and every refill from this one pool, so
the number of tiles in play can never exceed the number of empty squares. A
wrong letter goes back to the player who placed it. A square that already has
a letter is locked: tiles can only be dropped on empty squares, and the server
ignores any attempt to replace a filled one. A tile dropped this turn can be
dragged to another empty square or back to the rack before the turn ends;
committed letters cannot.

Each attempt keeps its own rack, misses, score, and turn count. A player is
scored only on letters they placed and words they completed, so both scores
stay independent on one board.

Unjudged drag placements are saved as a separate `pending` map in the attempt.
They are overlaid on the shared board when the game loads, and cleared when a
turn is judged.

## Turn flow

1. The client sends its working grid and rack to `POST /api/game/turn`.
2. `endTurn` attributes changed cells to the human, reclaims wrong letters,
   and credits any newly finished words.
3. The AI takes its turn on the updated board.
4. The final board and both summaries return in `EndTurnResponse`.

Turns, submits, and restarts hold one lock per post and difficulty, so two
requests cannot read and rewrite the same shared board. A contested request
is answered with 409. A turn may place at most `RACK_SIZE` letters; the
rack's letters are not otherwise verified against the grid.

Restart clears the shared board, the AI attempt, and every player's attempt
so no stale rack or score survives against the fresh board. Leaderboard
times are untouched.

## AI heuristics

`src/server/core/ai.ts` implements the rules in
`docs/ai-player-heuristics.md`, in priority order:

1. Place a random count of letters from 1 to 5, drawn from the AI rack.
   Only correct letters are placed.
2. Complete a word whenever possible. A completion that leaves the next
   player a **longer** word one letter short is rejected.
3. Otherwise avoid leaving any word one letter short, with a heavier penalty
   for words longer than four letters.

The AI samples 150 random placements per turn and keeps the highest-scoring
one. Sampling keeps the search bounded on larger grids; the scoring function
is pure and takes an injectable random source so tests are deterministic.

The AI is never added to the leaderboard and never receives a solve time. Its
username, score, turn, and last move summary are exposed as `opponent` on the
game and turn responses.
