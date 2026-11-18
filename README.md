# Reddword

A competitive daily crossword for Reddit, built with
[Devvit Web](https://developers.reddit.com/docs) and React.

Solves are timed on the server: the clock starts when a player opens the
puzzle and stops when a correct grid is submitted. Fastest solvers appear on
the post's leaderboard.

## Features

- Inline splash entry point with an expanded, playable game view.
- One post per game, with a name and a fixed difficulty: easy (5x5),
  medium (7x7), or hard (9x9). A post always resolves to the same puzzle for
  everyone.
- Every post gets a name, such as `The Drowsy Cartographer`. Moderators can
  choose one at creation or leave the field blank for a generated name.
- Crosswords with clue lists and drag-and-drop letter tiles. Each turn gives
  you up to five letters; ending a turn refills the rack. Restart clears the
  board and timer without removing leaderboard scores.
- An AI opponent moves on the shared board after every player turn. Its score
  and last move are shown in the game view.
- Server-side answer checking; the browser never receives the solution.
- Separate leaderboard per tier, stored in Devvit Redis.

## Getting started

Requires Node.js 24 and a Reddit account linked to the developer platform.

```bash
npm install
npm run login   # once
npm run dev
```

Then use the subreddit menu item **Create a new post**, enter a game name (or
leave it blank), and pick a difficulty. New posts use the compact height; for
posts made by older versions, the **Compact this post** menu action shrinks
them in place.

## Commands

| Command              | Purpose                                    |
| -------------------- | ------------------------------------------ |
| `npm run dev`        | Build in watch mode and playtest on Reddit |
| `npm run build`      | Build client and server bundles            |
| `npm run test:types` | Type-check all projects                    |
| `npm run test:unit`  | Run Vitest unit tests                      |
| `npm run lint`       | ESLint                                     |
| `npm run deploy`     | Test, build, and upload a new version      |

## Architecture

- `src/shared/` — pure crossword engine (`crossword.ts`), difficulty types
  (`difficulty.ts`), and API types. Builds the grid, numbers entries,
  validates stored grids, and checks solutions. Unit tested.
- `src/server/` — Hono routes, Redis-backed game state, and the puzzle
  registry. Seed puzzles live in `src/server/data/puzzles.ts`.
- `src/client/` — splash and game React entry points, the Dragology-powered
  board and rack, clue lists, leaderboard, and the `useGame` state hook.

### Data

Puzzles are derived from `postId` and the post's difficulty, so no puzzle data
is stored on the post. Legacy posts with a `puzzleId` still use it when its
tier matches the post difficulty.

- Post data: `{ name, difficulty }` for new posts; older posts default to easy.
- `reddword:names` — hash of claimed game names, so posts never collide.
- Redis keys, namespaced per post and difficulty:
  - `reddword:<postId>:<difficulty>:board` — shared hash with `letters`,
    `owners`, `completers`, and the `inventory` both players draw from.
  - `reddword:<postId>:<difficulty>:attempt:<userId>` — hash with `rack`,
    `pending`, `turn`, `misses`, `score`, `startedAt`, `elapsedMs`,
    `completedAt`. The AI uses a reserved `reddword-ai` id.
  - `reddword:<postId>:<difficulty>:scores` — sorted set of `userId` by time.
  - `reddword:<postId>:<difficulty>:names` — hash of `userId` to username.

### Adding puzzles

Append a `PuzzleSpec` to `src/server/data/puzzles.ts` with a `difficulty`.
Rows use `A`–`Z` for letters and `#` for blocks; clue keys must match the
numbers the engine derives (reading order, across before down for a shared
cell). Row count must match `GRID_SIZES[difficulty]` (5, 7, or 9). Mistyped
puzzles fail at server startup, and `puzzles.test.ts` validates the set.
See `docs/difficulty-levels.md` for the selection flow, `docs/scoring.md` for
points, and `docs/opponent-turns.md` and `docs/ai-player-heuristics.md` for the
shared board and AI rules.
