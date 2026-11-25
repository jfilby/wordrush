# AI player heuristics

## Goal

The AI races the human for correct letters and completed words. It should take
cells the human needs and avoid setting up an easy reply, but it must keep
scoring for itself instead of blocking every shared word.

## Inputs

`src/server/core/ai.ts` evaluates one turn from:

- the puzzle and its solution;
- the grid before the AI moves;
- the AI rack;
- cell owners and the human's player id, to identify live human words;
- an injectable random source for deterministic tests.

Only solution-correct letters are considered. The AI never tries a wrong tile.

## Sampling

The evaluator samples every viable turn size from one letter up to the rack
size, capped at five. Across 150 samples it cycles counts and rotates the
shuffled candidate order so each count sees varied placements. Each sample uses
distinct tiles and cells. The highest-scoring sample wins; equal scores keep
the first sample found. Chance affects placement sampling only, never the
chosen count.

## Evaluation

Each sample gets:

`value = ownPoints * 12 + blocking * 2 - opportunity * 6`

- `ownPoints` is the number of placed letters plus the lengths of entries the
  AI completes this turn. This is the primary objective.
- `blocking` rewards cells in entries with correct human-owned letters. An
  entry with a larger human stake and fewer remaining gaps scores higher. This
  makes the AI take the last cell of a human word when its own score is tied.
- `opportunity` sums the lengths of all entries one solution letter short after
  the move. A smaller value means fewer obvious replies for the human. Taking
  the final cell of an existing one-gap entry also reduces this cost.

Denial is a soft penalty, not a hard rejection. A completion that leaves a
longer word one letter short can still win when its own-score gain is large
enough. This keeps the AI competitive while discouraging needless gifts.

## Regression tests

`src/server/core/ai.test.ts` checks chosen turn sizes, denial penalties,
stealing human-staked words, and that a scoring completion can outweigh a soft
denial penalty.
