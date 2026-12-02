# WordRush

A competitive daily crossword for Reddit, built with
[Devvit Web](https://developers.reddit.com/docs) and React.

Solves are timed on the server: the clock starts when a player opens the
puzzle and stops when a correct grid is submitted. Fastest solvers appear on
the post's leaderboard.

## Features

- Inline splash entry point with an expanded, playable game view.
- Daily easy (6x6), medium (7x7), and hard (9x9) crosswords — the same puzzle
  for every player, generated deterministically from a curated answer/clue
  corpus.
- A rolling four-date UTC horizon is generated in advance. Historical games
  remain available for 14 calendar dates.
- No answer appears in another daily game for 10 days, across all difficulties.
  A moderator action can wipe and rebuild every retained and upcoming game.
- New installations automatically post one game per difficulty each UTC day;
  those posts are auto-approved by the app account. Moderators can turn this
  on or off with the **Daily posts** menu item.
- Every post gets a name, such as `The Drowsy Cartographer`. Moderators can
  choose one at creation or leave the field blank for a generated name.
- Crosswords with clue lists and drag-and-drop letter tiles. Each turn gives
  you up to five letters; ending a turn refills the rack. Restart clears the
  board and timer without removing leaderboard scores.
- An AI opponent moves on the player's own board after every player turn. Its
  score and last move are shown in the game view.
- Human matchmaking pairs waiting players on the same post and difficulty for
  an alternating-turn game on a private board, with live opponent updates.
- Automatic weekly Human vs Human tournaments, one per difficulty, with
  best-result scoring, live standings, shared ranks, and permanent archives.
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
leave it blank), and pick a difficulty. Posts carry a difficulty-colored
banner: green for Easy, blue for Medium and red for Hard. New posts use the
compact height; for posts made by older versions, the **Compact this post**
menu action shrinks them in place. The **Daily posts** menu item controls
automatic daily posting; installations upgraded from an earlier version are
opted out until enabled.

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
- `src/server/` — Hono routes, Redis-backed game state, the versioned corpus,
  and the pure procedural crossword generator.
- `src/client/` — splash and game React entry points, the Dragology-powered
  board and rack, clue lists, leaderboard, and the `useGame` state hook.

### Data

Puzzles are generated ahead of time and stored by UTC date and difficulty.
Player requests only read today's stored game; they never generate or borrow
another date's puzzle.

- Post data: `{ name, difficulty }` for new posts; older posts default to easy.
- `wordrush:names` — hash of claimed game names, so posts never collide.
- `posts:enabled` — moderator toggle for automatic daily posts.
- `posts:{date}:{difficulty}` — daily post marker holding the created post ID.
- `games:{date}:{difficulty}` — complete validated game, including its solution.
- `games:upcoming` — sorted set of ready date/difficulty variants.
- `games:generation:{date}:{difficulty}` and `games:lock:{date}:{difficulty}` —
  retry status and atomic generation locks.
- `corpus:*` — versioned answers, clues, and length/category indexes. Devvit
  sorted sets emulate plain sets.
- Redis game-state keys, namespaced per date and difficulty. Solo game state
  is also namespaced per player:
  - `games:state:{date}:{difficulty}:user:{userId}:board` — private hash with
    `letters`, `owners`, `completers`, and the `inventory` the player and AI
    draw from.
  - `games:state:{date}:{difficulty}:user:{userId}:attempt` — hash with `rack`,
    `pending`, `turn`, `misses`, `score`, `startedAt`, `elapsedMs`,
    `completedAt`.
  - `games:state:{date}:{difficulty}:user:{userId}:attempt:wordrush-ai` — the
    player's AI opponent state.
  - `games:state:{date}:{difficulty}:user:{userId}:lock` — per-player lock.
  - `games:state:{date}:{difficulty}:scores` — sorted set of `userId` by time.
  - `games:state:{date}:{difficulty}:names` — hash of `userId` to username.
- Matchmaking state:
  - `matches:active:{postId}:{userId}` — the current ticket or match for
    reconnect.
  - `matches:queue:{postId}:{date}:{difficulty}` and its ordered index — waiting
    players, oldest first.
  - `matches:game:{matchId}` — match metadata; `games:match:{matchId}:...` —
    the private board and the two player attempts.
- Weekly tournament state:
  - `tour:meta:{id}`, `tour:entries:{id}`, `tour:board:{id}` — one tournament's
    metadata, entries, and lexicographic standings.
  - `tour:game:{id}:{date}` — each player's best result on a daily game.
  - `tour:open`, `tour:index:{difficulty}`, `tour:inbox`, `tour:seen:{matchId}`
    — lifecycle and recovery indexes.
  - `lb:h2h:match:{matchId}` and `lb:h2h:completed` — the match-completion
    handoff and tournament recovery index.

### Daily generation and corpus

The bundled corpus has 14,969 answers and 38,994 reviewed clues from Open
Crossword Bank, with wordfreq familiarity metadata. The procedural generator
uses independent answer and clue difficulty gates, a seeded PRNG, intersecting
placements, backtracking, and strict validation. No external AI API or secret
is required.

See `docs/daily-game-generation.md` for the four-day horizon, atomic publication
state machine, retention, and recovery behavior. See `docs/daily-posts.md` for
the hourly posting job, its idempotency markers, and the moderator toggle. See
`docs/crossword-corpus.md` for corpus attribution, rebuilding, and updates.
Gameplay rules remain in `docs/opponent-turns.md` and
`docs/ai-player-heuristics.md`. Human queues, private matches, and reconnect
behavior are specified in `docs/human-matchmaking.md`. Automatic weekly Human
vs Human tournaments are specified in `docs/weekly-tournaments.md`.
