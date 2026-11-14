# Reddword

A competitive daily crossword for Reddit, built with
[Devvit Web](https://developers.reddit.com/docs) and React.

Solves are timed on the server: the clock starts when a player opens the
puzzle and stops when a correct grid is submitted. Fastest solvers appear on
the post's leaderboard.

## Features

- Inline splash entry point with an expanded, playable game view.
- Five-by-five crossword with clue lists and drag-and-drop letter tiles. Each
  turn gives you up to five letters; ending a turn refills the rack. Restart
  clears the board and timer without removing leaderboard scores.
- Server-side answer checking; the browser never receives the solution.
- Per-post leaderboard stored in Devvit Redis.
- Daily puzzle rotation by UTC date.

## Getting started

Requires Node.js 24 and a Reddit account linked to the developer platform.

```bash
npm install
npm run login   # once
npm run dev
```

Then use the subreddit menu item **Create a new post** to publish a puzzle.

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

- `src/shared/` — pure crossword engine (`crossword.ts`) and API types.
  Builds the grid, numbers entries, validates stored grids, and checks
  solutions. Unit tested.
- `src/server/` — Hono routes, Redis-backed game state, and the puzzle
  registry. Seed puzzles live in `src/server/data/puzzles.ts`.
- `src/client/` — splash and game React entry points, the Dragology-powered
  board and rack, clue lists, leaderboard, and the `useGame` state hook.

### Data

Invalid posts fall back to the current daily puzzle.

- Post data: `{ "puzzleId": "small-talk" }`.
- Redis keys, namespaced per post:
  - `reddword:<postId>:attempt:<userId>` — hash with `letters`, `rack`, `turn`,
    `startedAt`, `elapsedMs`, `completedAt`.
  - `reddword:<postId>:scores` — sorted set of `userId` by elapsed ms.
  - `reddword:<postId>:names` — hash of `userId` to username.

### Adding puzzles

Append a `PuzzleSpec` to `src/server/data/puzzles.ts`. Rows use `A`–`Z` for
letters and `#` for blocks; clue keys must match the numbers the engine
derives (reading order, across before down for a shared cell). Mistyped
puzzles fail at server startup, and `puzzles.test.ts` validates the set.
