# Weekly tournaments

## Goal

Run fully automatic weekly competitions that aggregate Human vs Human
performance across the daily WordRush games. Tournaments create, score, close,
and archive themselves, and every player can see the current standings, their
own position, and previous winners.

## Implementation status

Implemented. The match-completion transaction writes an immutable H2H handoff
record with both player scores, the completed-match index, and the tournament
inbox. Tournaments use that record; the public Human vs Human leaderboard and
ELO remain out of scope and stay locked. The shared rules, server store,
scheduler, API, card, overlay, and tests are in place.

## Non-goals

- A combined Easy, Medium, and Hard tournament, or a cross-difficulty total.
- Human vs AI tournament points.
- Manual tournament creation, closing, scoring, or repair.
- Knockout brackets, entry fees, prizes, or a separate tournament game mode.
- Real-time matchmaking, chat, spectators, or live score pushes.
- Backfilling tournament weeks that ended before the feature launched.

## Decisions at a glance

- **Three tournaments run at once**, one per difficulty. Easy scores are never
  compared with Medium or Hard scores. The UI follows the game's difficulty and
  lets the player switch.
- **A tournament week is a UTC calendar week**: Monday `00:00:00.000` through
  the next Monday `00:00:00.000`, exclusive. The last playable instant is Sunday
  `23:59:59.999` UTC.
- **Only completed Human vs Human matches count.** AI games, abandoned
  matches, unfinished matches, and forfeits without a solved board are
  excluded.
- **A daily game is one UTC date and difficulty.** It is the same puzzle on
  every post, so matches from different posts contribute to one daily board.
  Each difficulty tournament scores that daily game separately, so a player
  can have one scoring result per date in each of Easy, Medium, and Hard.
- **Each player's best match on a daily game counts once.** Additional matches
  that day can replace the score but cannot add a second entry.
- **Tournament points come from the player's final position on that daily
  game's H2H placement board**, not from the match result. The board ranks each
  player's best game score.
- **Closed tournaments are immutable and kept permanently.** No TTL removes
  tournament metadata, entries, or game results.
- **Aggregates are derived, never incremented.** `TournamentGameResult` rows
  are the source of truth, so replaying a match or recalculating a board cannot
  double-count points.
- **Scoring is asynchronous but durable.** The match completion transaction
  writes an inbox entry; the tournament worker writes the result rows and
  aggregates in one transaction. A match response never fails because
  tournament scoring failed.
- **Tournament ties share a rank.** Competition ranking is used: `1, 2, 2, 4`.
  The next row after a tie keeps its ordinal position.

## Lifecycle

### Week boundaries

Every boundary is computed on the server in UTC. Clients never send a start
date, end date, or "now".

```text
weekStart = Monday UTC date in YYYY-MM-DD form
startAt   = weekStart at 00:00:00.000 UTC
endAt     = startAt + 7 * 24 * 60 * 60 * 1000
weekEnd   = Sunday UTC date
```

`endAt` is exclusive. A tournament is open while `now < endAt`. A match is
eligible only when its completion timestamp is before `endAt`. The stored week
is a calendar week, not a rolling seven-day window. Reuse
`leaderboardWeekStart()` from `src/shared/leaderboard.ts` so tournaments, the
AI weekly board, and the H2H weekly board cannot drift apart.

### Creation

`ensureTournament(weekStart, difficulty)` is idempotent:

1. Build the deterministic id `wt-{weekStart}-{difficulty}`.
2. Build the deterministic name
   `Weekly Tournament · <Mon DD>–<Mon DD>, <YYYY> · <Difficulty>`. Include
   both years when the week crosses a year boundary.
3. `SET NX` the tournament metadata. If it already exists, return it without
   touching the indexes.
4. On creation only, add the id to the difficulty's history index and the
   open-tournament index.

The scheduled job calls this for all three difficulties. The cron fires at
minute 0 of each ten-minute block, so the first scheduled opportunity is Monday
`00:00`; a delayed or failed run is caught by the next one.
`GET /api/tournament` also calls it for the requested difficulty, so a player
opening the game at Monday `00:00` never sees a missing tournament while waiting
for the scheduler. The tournament's `startAt` is still Monday midnight; creation
time is not part of the competition.

A week is created even if it has no results. Empty closed weeks are archived but
are hidden from the history list until they contain at least one entry.

### Closing

A tournament ends at `endAt`, but the close job waits for a short settlement
grace of five minutes. This lets a match that finished at `23:59:59.900` be
delivered by the same match transaction and applied before the board is sealed.
The grace is operational only; it never accepts a match completed at or after
`endAt`.

The maintenance run:

1. Drains eligible inbox entries for the ending tournament.
2. Recalculates the final standings from the game result rows.
3. Writes `status = "closed"` and `closedAt`.
4. Removes the tournament from the open index.
5. Publishes nothing else: the stored final board is the publication.

If the inbox cannot be drained within the grace window, closing is deferred to
the next run. An invalid or permanently failing inbox entry is logged, skipped,
and removed after its retry limit so it cannot block the archive forever. An
entry whose match completed at or after `endAt` is discarded; it can never
change a closed board.

A read for a week whose `endAt` has passed but whose status is still `open`
returns `phase: "finalizing"`. It shows the latest stored board because no
later match can be eligible. The next maintenance run makes it `final`.

### Automatic continuation

The next week's tournament is created as soon as the server observes the new
week, independent of when the previous tournament is closed. The two operations
are separate so a failure in closing does not prevent the new competition from
starting.

## Eligibility

A match contributes only when every condition below is true:

- The mode is Human vs Human, with two authenticated Reddit users.
- The stored match status is `completed`, which means the shared board was
  solved and both attempts have final scores.
- The immutable completed-match handoff exists, and its players, date,
  difficulty, and scores agree with the match metadata.
- At least one judged turn was played. A void match that ended before the first
  turn is excluded.
- The match's daily-game date falls inside the tournament week.
- The match completion timestamp is before `endAt`.
- The match's puzzle seed is still the published seed for that date and
  difficulty. A forced replacement voids the affected day before it can mix
  scores from two different puzzles.
- The match is not already represented by a result row with an equal or better
  result for that player and daily game.

The following never create or change a tournament result:

- An AI game or an AI attempt.
- An active, abandoned, cancelled, or unfinished match.
- A forfeit with no solved board. Forfeits have no comparable final score; if
  forfeits are added later, their tournament treatment needs a separate
  decision.
- A duplicate delivery, retry, reload, or replay of the same match.
- A late completion at or after `endAt`.
- A match on a replaced puzzle seed.
- A client-supplied score, time, position, tournament id, or user id.

### Best result per daily game

For one player, one date, and one difficulty, the tournament keeps one result
row. "Best" is the result that would sort first on that day's placement board:

1. Higher final game score.
2. Earlier completion time.
3. Lower `userId` as a deterministic final tie-break.

A later match can replace the row only when it is strictly better by that
order. A repeated match, a worse match, or an equal match with a later
completion time is a no-op. Replacing a result never changes the player's
`gamesCompleted` count; it can change their finishing position and points for
that day.

## Daily placement board

The existing H2H leaderboard ranks wins and ratings. A tournament needs a
different question answered: who had the best single game on this puzzle today?
The tournament therefore builds a private placement board per date and
difficulty from the stored best results.

All entries on the board have played the same puzzle. The board is ordered by:

1. Final game score, descending.
2. Completion time, ascending.
3. `userId`, ascending.

Positions are unique and start at 1. Every row is a player's best result for
that date, so a player appears at most once. The board is not the AI daily
board, is not the public H2H wins board, and never includes the AI.

The tournament table awards:

| Position | Tournament points |
| -------- | ----------------: |
| 1st      |               100 |
| 2nd      |                80 |
| 3rd      |                70 |
| 4th      |                60 |
| 5th      |                50 |
| 6th-10th |                40 |
| 11th-20th|                25 |
| 21st+    |                10 |

Every eligible daily result receives at least 10 points. A completed Human vs
Human match always has two players, so a daily board with any results has at
least two positions. There are at most seven daily games in a tournament
difficulty, so the maximum possible total is 700 points.

Points are awarded for the position at the moment the tournament closes. While
the tournament is open, positions and totals are live: a later, better score by
another player can push a player down and reduce their total. The UI labels an
open board as live standings and a closed board as final.

### Worked example

On Wednesday, Easy:

| Player | Best score | Completed at | Position | Points |
| ------ | ---------: | -----------: | -------: | -----: |
| u/ada  |         92 | 18:02        |        1 |    100 |
| u/bo   |         90 | 19:40        |        2 |     80 |
| u/cy   |         84 | 17:15        |        3 |     70 |

If u/bo later completes another match with a score of 95, u/bo moves to 1st,
u/ada moves to 2nd, and u/cy stays 3rd. The Thursday, Friday, and other daily
boards are separate. A player's tournament total is the sum of their points
across the week's daily boards.

## Standings and tie-breaks

`TournamentEntry` rows are sorted by:

1. `totalPoints`, descending.
2. `firstPlaceFinishes`, descending.
3. `secondPlaceFinishes`, descending.
4. `gamesCompleted`, descending.
5. Shared rank if all four values are equal.

`firstPlaceFinishes` and `secondPlaceFinishes` count daily placement-board
positions, not match wins. A player can win a match and finish 2nd on the daily
board, or lose a match and finish 1st.

Shared ranks use competition ranking. If the first two entries have equal
values, both are rank 1 and the next entry is rank 3. The viewer's row shows the
same shared rank. The UI adds a textual "Tied" label so rank is never conveyed
by number alone for screen readers.

### Encoding the order

The standings board is a sorted set with score `0` whose members encode the
sort key in fixed-width ASCII digits. The member is:

```text
<desc totalPoints, 6><desc firsts, 3><desc seconds, 3><desc games, 3>|<userId>
```

`desc(value, width)` stores `10^width - 1 - value`, zero-padded. Higher values
therefore sort earlier in byte order. Values are clamped to the field maximum.
Equal tuple prefixes are adjacent, which makes shared ranks deterministic.
`userId` is the final unique ordering key and is stripped before serialization.
`rank` is also stored in the entry hash so the viewer's rank is a direct read;
it is derived on every recalculation, never accepted from a client.

## Data model

```ts
type TournamentStatus = 'open' | 'closed';
type TournamentPhase = 'active' | 'finalizing' | 'final';

type Tournament = {
  id: string;
  weekStart: string;
  weekEnd: string;
  difficulty: Difficulty;
  name: string;
  startAt: number;
  endAt: number;
  status: TournamentStatus;
  createdAt: number;
  closedAt: number | null;
  updatedAt: number;
  version: number;
};

type TournamentEntry = {
  tournamentId: string;
  userId: string;
  username: string;
  rank: number;
  totalPoints: number;
  gamesCompleted: number;
  firstPlaceFinishes: number;
  secondPlaceFinishes: number;
  updatedAt: number;
};

type TournamentGameResult = {
  tournamentId: string;
  gameId: string; // UTC date within the tournament's difficulty
  difficulty: Difficulty;
  userId: string;
  username: string;
  matchId: string;
  score: number;
  completedAt: number;
  gameSeed: string;
  finishingPosition: number;
  pointsAwarded: number;
  updatedAt: number;
};
```

Uniqueness is enforced by storage:

- One `Tournament` per `(weekStart, difficulty)`.
- One `TournamentEntry` per `(tournamentId, userId)`.
- One `TournamentGameResult` per `(tournamentId, gameId, userId)`.

`finishingPosition` and `pointsAwarded` are derived audit fields. Recalculation
recomputes them from scores and never trusts a stored value. `gamesCompleted` is
the number of game result rows for the entry, at most seven. `rank` is derived
from the four tie-break values.

## Redis keys

Devvit Redis cannot scan keys, so every traversal uses an explicit index.
Tournament archives never expire. The lock, match handoff, seen markers, and
completed-match index expire as noted; processed inbox entries are deleted.

| Key | Value |
| --- | ----- |
| `tour:meta:{id}` | `Tournament` JSON |
| `tour:entries:{id}` | Hash: `userId` to `TournamentEntry` JSON |
| `tour:board:{id}` | Lexicographic standings members, score `0` |
| `tour:game:{id}:{date}` | Hash: `userId` to `TournamentGameResult` JSON |
| `tour:open` | Sorted set of open tournament ids, score `startAt` |
| `tour:index:{difficulty}` | All tournament ids, score `startAt` |
| `tour:inbox` | Sorted set of completed match ids, score `completedAt` |
| `tour:lock:{id}` | Scoring lock token, 10-second expiry |
| `tour:seen:{matchId}` | Applied/skipped marker; 35-day retention |
| `lb:h2h:completed` | H2H match ids by `completedAt`; 35-day retention |
| `lb:h2h:match:{matchId}` | H2H completion handoff JSON; 35-day retention |

`{id}` is `wt-{weekStart}-{difficulty}`. `{date}` is the UTC daily-game date.
The H2H handoff is owned by the match completion path, not by tournaments. It
is written with the match result transaction and contains both player
snapshots. The completed-match index lets the tournament job find completed
matches that never reached the inbox. The inbox is written in every
match-completion transaction and is removed only after the corresponding
result rows and aggregates commit. Failed entries remain for recovery;
processed entries are deleted. The seen marker prevents a completed match from
being re-enqueued after it was applied or rejected.

## Scoring flow and exactly-once behavior

### 1. Match completion

The existing Human vs Human completion transaction remains the source of
truth. In the same transaction that records the completed-match handoff, add
the match id to `tour:inbox`:

```text
ZADD tour:inbox {score: completedAt} {member: matchId}
```

A match that is void, abandoned, or missing a result never enters the inbox.
If the transaction fails, nothing is enqueued; there is no half-scored match.

### 2. Immediate settlement

After the match transaction commits, the handler makes a best-effort call to
`settleTournamentMatch(matchId)`. All tournament errors are caught and logged.
They never change the match response, the match status, the player's score, or
the ability to keep playing. If settlement does not finish, the inbox entry
remains for the scheduled worker.

The settlement is idempotent:

1. Read the completed-match handoff and its two player snapshots.
2. Validate eligibility, including status, completion time, and puzzle seed.
3. Derive the tournament id from the match date and difficulty.
4. Ensure that tournament exists, creating it if the match belongs to the
   current week.
5. Acquire `tour:lock:{id}`. If the lock is held, leave the inbox entry for the
   next run.
6. Re-read the tournament metadata inside the lock. If it is closed or past
   `endAt`, discard the entry.
7. Read the affected day's result hash. Keep the player's existing row when it
   is equal or better.
8. Recalculate the tournament from all seven game-result hashes.
9. Write changed game rows, entries, the standings board, and metadata in one
   `WATCH`/`MULTI`/`EXEC` transaction.
10. Mark the match seen and remove the inbox entry only after `EXEC` succeeds.

A crash between step 9 and step 10 replays the same match. The result rows
already exist and are equal or better, so the replay is a no-op. A crash after
removing a game row but before the entry update cannot happen inside a
successful transaction; if a runtime failure after `EXEC` leaves partial data,
the next recalculation rebuilds the tournament from its valid game rows.

### 3. Recalculation

`recalculateTournament(tournamentId)` is a pure derivation from the week's
seven `tour:game:{id}:{date}` hashes (empty for future dates):

1. Read each day's hash. Skip and delete corrupt rows and rows whose seed no
   longer matches the published daily game.
2. For each day, sort the best results by score, completion time, and user id.
3. Assign finishing positions and table points.
4. Sum each player's points, games, firsts, and seconds.
5. Sort entries by the full tie-break chain and assign shared ranks.
6. Encode the standings board and write only changed values.

Because entries are never incremented, a repeated settlement, a duplicated
inbox member, or a periodic rebuild cannot add points twice. The unique
`(tournamentId, gameId, userId)` row is the only place a daily result exists.

### 4. Periodic maintenance

`runTournamentMaintenance` is bounded and safe to run concurrently:

1. Ensure the current week's three tournaments exist.
2. Drain at most 100 inbox entries in completion order.
3. Compare each open and ending week's `lb:h2h:completed` entries with the
   inbox and game rows, and enqueue any missing match that passes eligibility.
4. Recalculate a bounded batch of open tournaments from their game rows.
5. Close tournaments whose end plus grace has passed and whose inbox is
   sufficiently drained.

Failures are logged and left for the next run. A failed run never creates a
second tournament, awards duplicate points, or closes a week before its
eligible inbox entries are applied. Closed archives are immutable and are not
recalculated.

### Locks and ordering

Tournament scoring takes only its own per-tournament lock. It must never hold a
match lock, player lock, or daily-game lock while waiting for the tournament
lock. The existing lock order remains: match, then players, then tournament.
The tournament lock has a short TTL and a token check so a slow worker cannot
write after losing ownership.

## API

```text
GET /api/tournament?difficulty=easy
GET /api/tournament?difficulty=easy&week=2026-11-30
```

`difficulty` defaults to the post's difficulty. `week` must be a Monday in
`YYYY-MM-DD` form. An invalid difficulty or week returns `400`; a week with no
tournament returns `404`. The viewer is always the Reddit-authenticated user.

```ts
type TournamentSummary = {
  id: string;
  name: string;
  weekStart: string;
  weekEnd: string;
  difficulty: Difficulty;
  startAt: number;
  endAt: number;
  status: TournamentStatus;
  phase: TournamentPhase;
};

type TournamentRow = {
  rank: number;
  username: string;
  totalPoints: number;
  gamesCompleted: number;
  firstPlaceFinishes: number;
  secondPlaceFinishes: number;
  isCurrentUser: boolean;
};

type TournamentHistoryItem = {
  tournament: TournamentSummary;
  winners: {
    rank: number;
    username: string;
    totalPoints: number;
  }[];
};

type TournamentResponse = {
  tournament: TournamentSummary;
  rows: TournamentRow[];
  viewer: TournamentRow | null;
  history: TournamentHistoryItem[];
  currentId: string;
  serverNow: number;
  updatedAt: number;
};
```

`rows` contains the top ten entries in standings order. `viewer` is the
viewer's row whenever they are ranked, even when they are also in `rows`, so the
UI can show their points and rank without inferring them. A viewer with no game
result has `viewer: null`. `history` lists the most recent closed tournaments
with at least one entry, newest first, capped at eight. Each history item
includes every rank-1 entry because a closed week can end in a tie. A closed
week's response is read-only and cannot change.

The endpoint never writes scores. It may ensure the current tournament exists,
which is an idempotent create only.

## User interface

### Entry points

- A **Weekly tournament** card in the game's right column. It appears in both
  AI and Human vs Human modes because the tournament is global, but it explains
  that only human matches count. It shows the current name, date range, time
  remaining, and the viewer's rank and points.
- `?view=tournament` opens the tournament overlay. Optional `difficulty` and
  `week` parameters deep-link to a board. Closing removes those parameters
  without unmounting the game.
- The result panel after a human match offers **View tournament** alongside the
  existing leaderboard action. The card refreshes once when a match completes.

The weekly tournament is separate from the existing Human vs AI **Weekly**
leaderboard period. It never combines AI rows, ratings, wins, or times with
tournament points.

### Card

The compact card shows:

- Title `Weekly tournament` and a trophy mark.
- `Weekly Tournament · Nov 30–Dec 6, 2026 · Easy`.
- `Ends in 3d 04h 12m` while active, `Finalizing…` after the end but before
  closing, and `Final` for an archive.
- `Your rank #12 · 240 pts · 4 games`, or `Play a human match to enter`.
- A **View standings** button.

The countdown is computed from the server offset captured at load, not from
the browser's wall clock. It updates once a minute; seconds are not shown. The
card fetches on mount, when difficulty changes, and when a match completes. It
does not poll.

### Overlay

The overlay is an accessible dialog, not a new page. On mobile it is a
full-height sheet; on desktop it is a centered dialog with a fixed header and a
scrolling body.

Controls, in order:

1. **Difficulty** - `Easy`, `Medium`, `Hard`. Switching loads that difficulty's
   tournament. It never changes the game's difficulty behind the overlay.
2. **Week** - the current week, plus previous weeks from the history list.
   Selecting a previous week shows its final board and its winners. A
   **Current week** control returns to the live board.

The header shows the tournament name, the date range, and the phase. The
current board header also shows the countdown and a `Live standings` label.
An archived board shows `Final standings` and the close date.

Columns:

| Column | Meaning |
| ------ | ------- |
| Rank | Shared competition rank, with a textual `Tied` label |
| Player | `u/username`, with the viewer tagged `You` |
| Points | Total tournament points |
| Games | Daily games completed, out of seven |

First- and second-place finish counts are not separate columns; they are in the
row's screen-reader description so the four required columns stay readable.
The viewer's row is pinned below the top ten with its true rank when outside
the top ten. It is not repeated when already visible.

A history panel below the board lists previous weeks and their winners, for
example `Nov 23–29 · u/ada · 540 pts`. When all rank-1 entries tie, show every
winner with a shared rank rather than choosing one arbitrarily.

While the overlay is open on an active week, it refreshes at most once per
minute so another player's result appears without a reload. The refresh pauses
when the document is hidden, stops when the overlay closes or the week becomes
final, and never runs during active gameplay because the overlay is modal. A
refresh keeps the current rows visible while it loads and announces the new
standings through the polite live region. Archived weeks do not poll.

### States

- **Loading** - skeleton rows on first load; keep the previous board visible
  while refreshing the same week.
- **Empty** - `No qualifying human matches yet. Play vs human to join.` for an
  open week. For a closed week with no results, `No qualifiers this week.`
- **Unranked viewer** - the viewer is signed in but has no result: show their
  zero state below the board without inventing a rank.
- **Guest** - the board is readable; the viewer area prompts them to play a
  human match, which requires signing in.
- **Finalizing** - the board is visible and read-only, with `Finalizing final
  standings…`.
- **Error** - keep the last valid board, show an error alert, and offer Retry.
- **Not found** - an archived week that does not exist shows a short
  explanation and a **Current week** action.

All boards are read-only. There is no join button, entry fee, or manual submit:
completing a human match is the entry.

### Accessibility

Use `role="dialog"`, `aria-modal="true"`, a labelled title, initial focus on
Close, a focus trap, Escape to close, and focus returned to the triggering
control. Difficulty and week controls use labelled groups with `aria-pressed`
or tab semantics. The standings use table semantics on desktop and labelled
rows on mobile. Rank, tie status, live/final status, and `You` are always text,
not colour alone. The countdown is not a live region; it must not announce
every minute. A polite live region announces week changes and refreshed
standings.

## Automation and reliability

- Add one recurring `tournament-maintenance` scheduler task in `devvit.json`
  with cron `*/10 * * * *`. It calls the bounded maintenance function above.
- Add its endpoint to `src/server/routes/scheduler.ts`. No menu action, form, or
  moderator endpoint is added. There is no manual tournament administration.
- The current week is also ensured on `GET /api/tournament`, so scheduler delay
  cannot make the section return 404 at a week boundary.
- Every scheduled run must be safe to repeat and safe to overlap. Idempotent
  creation, the per-tournament lock, and derived aggregates provide that.
- All timestamps are server-generated epoch milliseconds. All date strings are
  UTC `YYYY-MM-DD`.
- The maintenance function is bounded so one slow inbox entry or one large
  tournament cannot exceed the scheduler timeout. Work continues next run.
- Tournament reads and scoring never take a gameplay lock for their full
  duration, never wait on a match lock, and never change a game board, attempt,
  rack, score, or match status.
- A failure to load the tournament card does not affect game loading. A failure
  to score a match does not fail the match or the player's turn.
- The inbox entry is written with the match result transaction. If that
  transaction rolls back, no tournament work can see the match. If it commits,
  the entry is durable even when the immediate settlement call times out.
- Periodic recalculation repairs missing entries, stale ranks, corrupt
  aggregates, and a standings board that disagrees with its game rows. It runs
  only for open tournaments; a closed archive accepts no new result.

## Edge cases

- **Midnight crossing** - a match belongs to its match date's daily game. It
  counts only if it completes before that week's `endAt`.
- **Exact end** - a match completed at or after `endAt` is excluded.
  `completedAt < endAt` is required.
- **Sunday final instant** - a match completed at `23:59:59.999` is eligible;
  settlement grace applies.
- **Two matches in one day** - the best result replaces the row; there is no
  second entry and no additional points.
- **Daily score tie** - earlier completion wins; `userId` breaks an exact tie.
- **Full standings tie** - entries share a competition rank.
- **Force-replacement, week open** - the generation path voids the day after
  the replacement publishes, and every recalculation drops rows whose seed no
  longer matches. New matches on the new seed can build a new board. Closed
  weeks are never changed.
- **Force-replacement, week closed** - archived standings stay as they were
  when the week closed.
- **Scheduler misses a run** - on-read creation and the next maintenance run
  catch up. Inbox entries wait durably and the completed-match index finds any
  match that never reached the inbox.
- **Immediate settlement fails** - the inbox entry remains; the next run
  retries. The player sees their match result normally.
- **Aggregates deleted or corrupt** - maintenance recalculates them from game
  rows.
- **Empty week** - the tournament still closes and is archived; history hides
  it until it has an entry.
- **Guest viewer** - the board is readable; no viewer row is shown.
- **Unknown difficulty or week** - `400` for malformed values; `404` for a
  valid week with no tournament.

## Anti-abuse

- Identity, match membership, scores, and completion time come only from the
  server and Reddit authentication; client values are ignored.
- The one best result per daily game prevents repeated matches from multiplying
  points. A worse or duplicate result cannot change a row.
- AI opponents are excluded by mode, not by username matching.
- Unfinished and abandoned matches never create rows.
- Late completions cannot change a closed board; the close transaction checks
  the completion timestamp, not the processing timestamp.
- A closed tournament accepts no new result. Replaying an inbox entry cannot
  alter it.
- Only rank-1 entries are called winners; a tie does not promote a lower row.
- Collusion and deliberately low-scoring opponents are not detected in this
  phase. The one-best-result rule limits the attack, and the server-owned score
  prevents a client from fabricating a result.

## Rollout

1. **Handoff** - the match completion path writes the completed-match handoff,
   `lb:h2h:completed`, and `tour:inbox` in its existing transaction. The public
   H2H leaderboard and ELO remain out of scope.
2. **Backend** - shared types, pure week/name/points/tie-break helpers, the
   tournament store, maintenance job, and API are implemented.
3. **Integration** - immediate best-effort settlement is called after the match
   commits; the inbox and completed-match index cover failures.
4. **UI** - the card, overlay, history, and deep link are implemented.
5. **Launch** - the first maintenance run or API read creates the current week's
   three tournaments. Only matches completed after the handoff ships are
   recovered; earlier weeks are not backfilled. The first visible tournament
   can therefore be partial; the first full one starts the following Monday.
6. **Hardening** - run a full week in playtest, verify the close/archive path
   and the time boundary, then enable the card for everyone.

## Regression coverage

- A tournament is created once per difficulty at Monday midnight UTC, and
  ensuring it repeatedly returns the same id.
- The previous tournament ends at `endAt`, closes after grace, and the next one
  starts at the same boundary; no match can belong to two weeks.
- AI, active, abandoned, void, and forfeit matches never create a tournament
  result.
- A completed H2H match creates one result per player, and repeated settlement
  changes nothing.
- Two matches by one player on one daily game keep the best score only and do
  not increase `gamesCompleted` twice.
- A better result replaces the row, changes daily positions, and adjusts totals
  exactly once.
- The points table is correct at 1, 2, 3, 4, 5, 6, 10, 11, 20, and 21+.
- Standings order ties break on firsts, seconds, and games, then share a rank;
  the next row uses competition ranking.
- A viewer outside the top ten gets a pinned row with their true shared rank;
  an unranked viewer gets no fabricated rank.
- A match completed at `endAt - 1 ms` counts; one at or after `endAt` does not.
- A force-replaced puzzle voids an open day's tournament rows but does not
  change a closed archive.
- A scheduler failure or immediate settlement failure leaves the inbox entry
  intact and is repaired on the next run.
- A missing inbox write is recovered from `lb:h2h:completed` by the next
  maintenance run.
- Deleting entry aggregates and recalculating restores the same totals and
  ranks from game rows.
- Tournament scoring failure leaves the match response, board, score, and turn
  state unchanged.
- The API validates difficulty and week, returns `400` or `404` correctly, and
  never accepts a client user id.
- The card countdown uses server time and reaches zero at the UTC boundary.
- An open active-week overlay refreshes no more than once per minute, pauses
  while hidden, and stops when closed or final.
- The overlay supports difficulty and week switching, history winners, deep
  links, Escape, focus return, and screen-reader labels for ties and `You`.

## Success criteria

- Tournaments run indefinitely without a manual create, score, close, or repair
  step.
- Only completed Human vs Human games contribute, and each player's best result
  on each daily game counts once.
- Current and previous standings are always available, and closed results stay
  permanently readable.
- Duplicate, late, or replayed results cannot create additional points.
- Tournament loading and scoring never interfere with normal gameplay.
