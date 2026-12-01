# Opponent turns

## Goal

In an AI game, every player turn is followed by one AI turn on that player's
**own private board**. The AI races the human for correct letters and completed
words, but avoids leaving an easy finish for the human. Every player gets a
separate board and a separate AI opponent, so one player's progress never
reaches another player. Human matches use a separate private board and
alternate turns instead; see `docs/human-matchmaking.md`.

## Board and ownership

The committed grid lives in a per-player Redis hash:
`games:state:<date>:<difficulty>:user:<userId>:board`. It stores four
structures:

- `letters` — the grid the player and their AI see.
- `owners` — cell key to player id, for the player who placed that letter.
- `completers` — entry key to player id, for the player who filled a word's
  last cell.
- `inventory` — shuffled solution letters not yet issued to either rack.

The player and their AI draw their starting racks and every refill from this
one pool, so the number of tiles in play can never exceed the number of empty
squares. A deal gives a player up to five letters. Once fewer than ten remain,
the pool is split evenly between the two players; an odd letter goes to whoever
holds fewer tiles, and stays in the pool when the racks are level. A single
letter goes to the next player dealt to. A player may also swap unplaced rack
tiles: the selected letters return to the pool after replacements are drawn. A
wrong letter goes back to the player who placed it. A square that already has a
letter is locked: tiles can only be dropped on empty squares, and the server
ignores any attempt to replace a filled one. A tile dropped this turn can be
dragged to another empty square or back to the rack before the turn ends;
committed letters cannot.

Each attempt keeps its own rack, misses, score, and turn count. A player is
scored only on letters they placed and words they completed, so the human and
AI scores stay independent on their board.

The server issues every tile from the shared inventory and stores the rack in
the attempt. The rack sent by the client only states which issued tiles remain:
each newly filled cell must consume one of those tiles with a matching letter.
Fabricated tiles, unused tiles dropped from the rack, altered letters on an
issued tile, and letters that match no issued tile are rejected with 400. A
wrong letter returns with the same tile that placed it.

Unjudged drag placements are saved as a separate `pending` map in the attempt.
Each entry records the cell key and the tile placed there, so tile identity
survives a save. The map is overlaid on the player's board when the game loads
and returned to the client, which keeps those tiles movable and never
auto-submits while any are present. The map is cleared when a turn is judged.
A submit is rejected unless the committed board is solved, so a client cannot
score letters that were never judged.

## Turn flow

1. The client sends its working grid and rack to `POST /api/game/turn`, or adds
   selected rack ids and uses `POST /api/game/swap`.
2. `endTurn` requires a move: at least one newly filled cell or at least one
   swapped tile. An unchanged grid with no swap is rejected with 400. It then
   validates the rack, exchanges any selected tiles, attributes changed cells
   to the human, reclaims wrong letters, and credits any newly finished words.
3. The AI takes its turn on the updated board, even when that move completes
   it, so both sides have taken their final turn.
4. The final board, both summaries, and per-cell judgement detail return in
   `EndTurnResponse`; see `docs/judging-animation.md`.
5. The client submits only after that judged response. Filling the grid by
   placing a tile never submits on its own; pending tiles are unjudged.

Turns, saves, submits, and restarts hold one lock per player, date, and
difficulty, so two requests cannot read and rewrite the same board or attempt.
A contested request is answered with 409. Every turn must place at least one
letter or swap at least one tile. A turn may place at most `RACK_SIZE` letters
as well.

Solo mutations carry the loaded puzzle date. The server honours it only while
that player already has an attempt for the date, so a turn or solve that
starts before UTC midnight is judged against its own puzzle. Any other
requested date falls back to today.

Restart clears only the calling player's board, attempt, and AI attempt so no
stale rack or score survives against the fresh board. Other players and
leaderboard times are untouched.

## Migration from the shared board

Before per-player scoping, a date and difficulty had one board, one AI attempt,
and one lock shared by every player, plus `attempt:<userId>` hashes. Those keys
are never read again. Any republish of a variant deletes them, and the
six-hourly maintenance job deletes them once for every retained date, then
records `games:state:legacy-solo-purge:v1` so the sweep does not repeat.
New `...:user:<userId>:...` keys are never matched by that sweep.

## AI heuristics

`src/server/core/ai.ts` implements the rules in
`docs/ai-player-heuristics.md`. It samples every viable turn size across 150
turns and chooses the best-scoring count and placements:

1. Compete: maximise the AI's own letters and completed-word points.
2. Block: prefer cells in entries the human has already advanced, especially
   the final cell of a nearly finished word.
3. Deny: minimise entries left one letter short for the human. This is a soft
   penalty, so a strong scoring move can still leave one open.

Blocking and denial are weighted secondary terms, never hard rejections. The
AI still takes its own scoring opportunities instead of blocking every shared
word. If its rack is empty when its turn starts, it draws its share from the
pile before moving; that draw serves as its refill. Sampling keeps the search
bounded; the scoring function is pure and its random source is injectable so
tests are deterministic.

The AI is never added to the leaderboard and never receives a solve time. Its
username, score, turn, and last move summary are exposed as `opponent` on the
game and turn responses.
