# Difficulty levels

## Goal

A single post offers three puzzle tiers, chosen by the player at any time:

- **Easy** — 5x5 grid.
- **Medium** — 7x7 grid.
- **Hard** — 9x9 grid.

Everyone playing the same tier in the same post gets the same puzzle.

## Design

`src/shared/difficulty.ts` owns the `Difficulty` type, the ordered
`DIFFICULTIES` list, `GRID_SIZES`, `DEFAULT_DIFFICULTY`, and the
`isDifficulty` validator. Defaults are implemented in code.

Each `PuzzleSpec` carries a `difficulty`; the value is copied into
`PuzzleView` so the client can label the puzzle. The grid dimension stays
derived from `rows.length`; `GRID_SIZES` is only used for validation and
tests.

## Deterministic selection

Posts no longer carry a `puzzleId`. `getPuzzle(postId, difficulty)` hashes
`${postId}:${difficulty}` (FNV-1a) and uses the result to index into that
tier's puzzle list. The same post and tier always resolve to the same
puzzle, with no dependency on the current date or on client input beyond
the tier name. Legacy posts that still carry a valid `puzzleId` keep using
it when its tier matches.

## Requests and storage

The client sends the selected difficulty on every API call, as a query
parameter on `GET /api/game` and in every POST body. Invalid values fall
back to `DEFAULT_DIFFICULTY`.

Redis keys include the tier so attempts and leaderboards never mix:

- `reddword:<postId>:<difficulty>:attempt:<userId>`
- `reddword:<postId>:<difficulty>:scores`
- `reddword:<postId>:<difficulty>:names`

The timer, score, completion state, and leaderboard are therefore separate
per tier. Switching tiers loads that tier's own attempt from scratch.

## Post creation

The moderator menu item and the app-install trigger both create one plain
post with no puzzle-specific data. There is no form. The game view renders
three tier buttons; selecting one reloads the puzzle and leaderboard for
that tier. `DragBoard` computes its SVG geometry from `puzzle.size` so all
three sizes share one component.
