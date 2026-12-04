# Leaderboard

## Goal

Make qualifying WordRush results comparable across every post. The leaderboard
is global: it is never scoped to one Reddit post, one game session, or one
player's browser.

Human vs AI and Human vs Human are separate competitions with separate
boards. Their results are never combined, averaged, or shown in one ranking.

## Implementation status

Phase 1 is implemented: Daily Human vs AI, the first-open clock, the immutable
result record, the daily board, `/api/leaderboard`, the header trophy, the
teaser card, the result action, and the `?view=leaderboard` deep link. Weekly
and All-time are visible but disabled in the overlay until Phase 2. Human vs
Human is hidden until Phase 3.

## Non-goals

- A combined AI and human ranking, an overall difficulty, or a total score
  across Easy, Medium, and Hard.
- A per-post or per-subreddit board.
- A casual Human vs Human queue or a rematch-specific rating.
- Live polling, chat, or spectator views in the overlay.
- Importing the old `games:state` score lists.

## Decisions at a glance

- **Phase 1** ships the Daily Human vs AI board only. **Phase 2** adds Weekly
  and All-time AI. **Phase 3** adds Human vs Human after matchmaking is live;
  the category stays locked while it collects enough activity.
- Every statistic is per difficulty. Easy, Medium, and Hard never share a row,
  rating, streak, or tie-breaker.
- **Daily** is one UTC date. **Weekly** is the current Monday-Sunday UTC
  calendar week, not a rolling seven-day window. **All-time** starts at
  leaderboard launch and only loses results when a variant is force-replaced.
- Human vs AI ranks **wins**. Daily is a speed board ordered by completion
  time; Weekly and All-time rank by wins, then best time, then current streak.
  Only a win over the player's live AI opponent enters a win board.
- The official AI opponent is the AI on that player's board. The server reads
  its final score from the stored AI attempt, so the leaderboard outcome always
  matches the race result on screen.
- In Human vs AI, a player gets one result per daily game, meaning per UTC
  date and difficulty. The first completed attempt is final.
- The leaderboard clock starts when the attempt is created, not when the
  result is submitted. Restarting an unfinished attempt starts a fresh clock;
  a stored result is never replaced.
- Human vs Human is deferred to Phase 3. No Human vs Human rating or record is
  written before then, and earlier matches are not backfilled.
- A draw is not a win. A loss or draw breaks a win streak; a skipped date does
  not.

## Entry points

The trophy control is always available, including while waiting for an
opponent, during a human match, and after a result.

1. **Game header.** A persistent trophy button sits beside the sound and
   restart controls. On narrow screens it is icon-only with an accessible
   label.
2. **Reddit post.** The post includes a **View leaderboard** link or button.
   It opens the game with `?view=leaderboard` so the overlay is selected on
   load. The link never requires a second navigation after the game mounts.
3. **Game results.** Once `completion` is set, the result area includes a
   **View leaderboard** action. It opens the overlay without restarting the
   game, changing difficulty, or leaving the post.

`?view=leaderboard` accepts optional `category`, `period`, and `difficulty`
parameters. Invalid values fall back to the current difficulty, the current
period, and the category that matches the game mode. A category that is not
available falls back to Human vs AI. Closing the overlay removes `view` from
the URL while keeping the game mounted.

## Leaderboard UI

The leaderboard is an accessible modal overlay, not a new page. On mobile it
uses a full-height sheet; on desktop it is a centered dialog with a fixed
header and a scrolling list.

### Controls

The controls appear in this order:

1. **Category** - `Human vs AI` and `Human vs Human`, as a segmented control.
   This is a category switch, not a filter on one combined list. Human vs Human
   is hidden until Phase 3; once it ships, it stays visible and shows the
   locked card until its gate opens.
2. **Period** - `Daily`, `Weekly`, `All-time`.
3. **Difficulty** - `Easy`, `Medium`, `Hard`. This filters the board only; it
   never changes the difficulty of the game behind the overlay.

The default difficulty matches the game. The default period is Daily. The
default category is Human vs AI, except when the overlay is opened from a
completed human match or a human result during Phase 3.

The overlay fetches on open and whenever category, period, or difficulty
changes. It does not poll; a completed game refreshes the current view once.

### Columns

| Board | Columns |
| ----- | ------- |
| Daily Human vs AI | Rank, player, time |
| Weekly and All-time Human vs AI | Rank, player, wins, best time, streak |
| Human vs Human (Phase 3) | Rank, player, W-L-D, win %, rating |

Daily Human vs AI is a speed board. It shows the solve time, not a wins column
where every player has one. Weekly and All-time show the win count first.

Rows show `u/username`, with the leading `u/` owned by the row component so
the server only stores the Reddit username. The current player is marked with
a `You` tag, not only colour. Rank badges 1-3 use the existing brand tokens.
The viewer's row is pinned below the top ten with its true rank when the viewer
is ranked outside the visible rows; it is not repeated when already visible.

### States

- **Loading** - keep the previous rows visible while refreshing the same view;
  show a skeleton when switching category, period, or difficulty.
- **Empty** - explain the qualification: `No qualifying wins yet. Beat the AI
  to claim the day.` or `No ranked matches yet.`
- **Locked** - before the Human vs Human gate opens, show a short card:
  `Human vs Human rankings open when enough players are matchmaking.`
- **Error** - keep the last valid rows, show an error alert, and offer Retry.
- **No result** - an AI player who is not ranked sees their own outcome below
  the board, with their score, time, and the AI's final score: draw, loss, or
  not finished. This row is informational and is never ranked.

### Accessibility

The overlay uses `role="dialog"` with `aria-modal="true"`, a labelled title,
initial focus on Close, a focus trap, Escape to close, and focus returned to
the trophy button. Period and category controls use `role="tablist"` and
arrow-key navigation. Changes announce through a polite live region. The list
uses table semantics on desktop and labelled rows on mobile. Rank, outcome,
and `You` are always conveyed in text, not only by colour.

## Qualifying results and scores

A stored result is immutable once written. It is stored independently of the
game session, board, attempt, and post. Leaderboard keys never include a post
id: every post showing the same UTC date and difficulty writes to the same
board.

### Common rules

- The server reads the Reddit-authenticated user id and username. Neither is
  accepted from the browser.
- The server owns the clock. An AI `elapsedMs` is `max(1, completedAt -
  firstOpenAt)`, using the key below. A Human vs Human `elapsedMs` starts when
  the match starts. Both are always at least 1 ms.
- The AI first-open timestamp is written with `SET NX` when the attempt is
  created, before the player can submit. Completion reads it; if it is somehow
  absent, completion backfills it once from the server-stored `startedAt`,
  never from the submission time. A legacy attempt is also backfilled at load
  time. Restarting deletes the attempt, its `startedAt`, and the first-open
  key, so the next attempt starts a fresh clock.
- The server calculates the score as `correct cells owned - wrong letters
  reclaimed + completed entry lengths owned`. Overlapping cells can count for
  both an across and a down entry. The client's score is never trusted.
- The AI outcome compares the player's score with the final score of the AI on
  that player's board. Completion reads the AI score from the stored AI attempt;
  the client never supplies it. The comparison is the same race the player sees
  on screen.
- An AI result requires a completed solve. A Human vs Human result requires a
  completed match, not a personal solve. An in-progress or incorrect AI
  attempt never creates a result. A restart discards the attempt and its
  clock, but an already stored result stays final.
- One AI result exists per player, UTC date, and difficulty. One Human vs
  Human result exists per match and player. A repeated submission returns the
  stored result and changes nothing.
- A result belongs to its puzzle date even if the solve finishes after
  midnight.
- Restarting before completion clears progress and the first-open timestamp,
  so the new attempt starts at 0:00. Restarting after completion does not
  remove the result and cannot replace its time or score; a later practice
  solve reports the stored time and score.
- A forced replacement of a daily game voids that date and difficulty before
  the replacement publishes. It deletes the old AI result and first-open keys,
  removes their daily index members, and, from Phase 2, recomputes the
  affected weekly and all-time stats. The new puzzle starts with a fresh AI
  clock and a fresh race. Completed Human vs Human matches stay rated because
  they were valid matches when they finished.
- Force-replacement is limited to the retained game window, today minus 13
  through today plus 3, matching `docs/daily-game-generation.md`. Result
  records are kept for the life of the leaderboard, so a replacement can
  correct wins, streaks, and indexes exactly at any age.

### Human vs AI

The result qualifies when all of these are true:

- The mode is the AI game, not a human match.
- This is the player's first completion for the date and difficulty.
- The player's server-calculated score is greater than zero.
- The player's score is greater than the AI's final score on the same board.

Outcome is `win`, `draw`, or `loss`. Equal scores are a draw. The overlay shows
a draw as a tie. Only `win` enters a win board. A draw or loss is still stored
because it can break a streak. Because there is one result per date and
difficulty, an AI win is a day won, not a match won. The AI is never a
leaderboard row and never receives a win, loss, streak, or time.

The result screen and the leaderboard use the same official outcome. A visible
race win always enters the win board. A race draw or loss is stored and shown
below the board with the player's score, time, and the AI's final score.

Once a result exists, the result screen shows the stored official score and
opponent score. Restarting and replaying cannot replace them, even when the
practice race scores higher.

Results recorded before this rule was introduced keep their stored outcome.
They are immutable like every other result. A force-replacement of that
variant voids them and lets players replay the new race.

#### Stored AI benchmark

`aiBenchmark` remains a property of the published variant. The generator still
computes it with a deterministic solo playout and the publish transaction
stores it, but it no longer gates AI results. It is retained as variant
metadata for diagnostics and future use.

The benchmark is not sent to the client in an in-progress game response. It is
not part of the official outcome and does not appear as the ranking target.

### Human vs Human (Phase 3)

No Human vs Human result or rating is written before Phase 3. When it ships,
the result qualifies when all of these are true:

- The match is a real matchmade match with two authenticated members.
- The match status is `completed`, not `active` or `abandoned` without a
  forfeit decision.
- The match belongs to the same UTC date and difficulty as the result.
- Each player has exactly one result for that match id.

The higher score wins. Equal scores are a draw. A forfeit overrides the score
comparison: the opponent wins and the leaver loses. There is no score threshold
beyond completing the match, and there is no time tie-break on the match
result itself. A player may complete several ranked matches on one date and
difficulty; each match is its own result. Every completed matchmade match is
ranked; there is no separate casual queue.

#### Abandonment and forfeits

Leaving must not be a way to avoid a loss.

- A match abandoned before the first turn is void. Neither player gets a
  result or a rating change.
- After the first turn, an explicit leave is a forfeit. A disconnect with no
  turn for two minutes after the opponent's last turn, or two minutes after
  the match starts if the leaver never moved, is also a forfeit.
- A forfeit is a win for the opponent and a loss for the leaver. Both ratings
  update through the same idempotent completion path as a played match.
- If both players leave, or the server cannot identify an active opponent,
  the match is void.
- A forfeit is recorded once per match. Reconnect, retry, or match reload
  cannot reverse or duplicate it.

The forfeit timeout is a configuration constant. The matchmaking lifecycle
must expose enough state for the server to distinguish a forfeit from an
abandoned queue ticket; see `docs/human-matchmaking.md`.

### Disqualifiers

The following never create or update a result:

- An AI opponent or AI attempt.
- An abandoned match without a forfeit decision, a cancelled match, or an
  unfinished match.
- A repeated submission, retry, reload, or duplicate request.
- A restart, difficulty switch, or board reset after a stored result used to
  replace that result.
- A client-supplied score, time, outcome, user id, or username.
- A board that does not match the authenticated player's attempt.

## Tie-breakers

Ranks are unique ordinals. Ties are broken rather than shared. The final
`userId` key is only for deterministic ordering and is never displayed.

### Human vs AI

| Tab | Order |
| --- | ----- |
| Daily | Completion time ascending |
| Weekly | Wins descending |
| All-time | Wins descending |

The full chains are:

- **Daily:** `elapsedMs` asc, then `completedAt` asc, then `userId` asc.
- **Weekly and All-time:** `wins` desc, then `bestTimeMs` asc, then
  `currentStreak` desc, then `firstWinAt` asc, then `userId` asc.

`bestTimeMs` is the fastest qualifying win in the period. `firstWinAt` is the
earliest qualifying win in the period. `currentStreak` is the player's current
run of consecutive daily wins, ordered by puzzle date and carried across weeks.
A skipped date does not break it; a draw or loss does. A player with no
qualifying win in the period is not on that AI board.

### Human vs Human (Phase 3)

These chains apply only after the Human vs Human board ships.

| Tab | Order |
| --- | ----- |
| Daily | Wins descending |
| Weekly | Wins descending |
| All-time | ELO rating descending |

The full chains are:

- **Daily and Weekly:** `wins` desc, then `losses` asc, then `winPct` desc,
  then `rating` desc, then `firstWinAt` asc, then `userId` asc.
- **All-time:** `rating` desc, then `wins` desc, then `winPct` desc, then
  `losses` asc, then `firstMatchAt` asc, then `userId` asc.

`winPct` is `wins / (wins + losses)`. Draws are excluded from the denominator
and are shown separately. Daily and Weekly W-L-D and win percentage are scoped
to the period; rating is always the player's current per-difficulty rating. A
player with no decided matches shows `-` and sorts after players with a
defined percentage at the same win count. Ratings are stored to two decimals
and displayed rounded to a whole number; the exact stored value is used for
ordering.

## How ordering is stored

A sorted set with only `wins` or `elapsedMs` as its score cannot express these
chains, and a float cannot hold wins, milliseconds, streaks, timestamps, and a
user id at full precision. The board therefore uses an exact lexicographic
sort key.

- Every member has sorted-set score `0`. Ordering comes entirely from the
  member string.
- The member is `<fields>|<userId>`. Fields are fixed-width ASCII digits in
  tie-break order, so byte order equals the specified order. A descending
  field is stored as `max - value`, zero-padded to its width. The `|` is the
  only non-digit in the encoded prefix, so it cannot be confused with a field
  boundary.
- The trailing `userId` is the final tie-break. It is stripped before any row
  is serialized.
- The stats hash stores the player's current `indexMember`, so an update can
  remove the stale member and add the new one in the same transaction.
- `zRange(key, '-', '+', { by: 'lex', limit: { offset: 0, count: 10 } })`
  returns the top ten in final order. The viewer's rank is `zRank` of their
  current member plus one; `undefined` means unranked.
- Only the ten returned members plus the viewer are hydrated. No candidate
  scan, tie-band read, or in-memory re-sort is needed.

| Board | Fields, in order |
| --- | --- |
| Daily AI | `elapsedMs`, `completedAt` |
| Weekly/All-time AI | `wins`, `bestTimeMs`, `currentStreak`, `firstWinAt` |
| Daily/Weekly H2H | `wins`, `losses`, `rating`, `firstWinAt` |
| All-time H2H | `rating`, `wins`, `losses`, `firstMatchAt` |

Directions follow the chains above.

Widths are 9 digits for milliseconds, 13 for epoch milliseconds, 4 for win,
loss, and streak counts, and 7 for `rating * 100`. Values are clamped to the
field maximum before encoding. `firstWinAt` is absent for a Human vs Human
player with no wins; it encodes as the field maximum so players with a win sort
first. `winPct` is not encoded: when `wins` are equal, a higher percentage
means exactly fewer losses, so `losses` asc carries the same decision without
rounding drift. A player with no decided matches encodes `losses` as the field
maximum, so they follow decided players with the same win count.

## Periods and aggregation

All boundaries use the server's UTC clock. Clients never send a date, week, or
period start.

| Scope | Window | AI ranking | H2H ranking |
| --- | --- | --- | --- |
| Daily | UTC date | Wins, by time | Matches, by wins |
| Weekly | Mon-Sun UTC | Wins, max 7 | Matches, by wins |
| All-time | Since launch | All wins | W-L-D, by ELO |

A player is on a Daily or Weekly AI board only after a win in that window. A
player is on a Daily or Weekly Human vs Human board only after a match in that
window. All-time boards use the full history; the H2H rating is never
window-scoped.

### Daily

- The current UTC date.
- An AI result belongs to the date of its puzzle. A Human vs Human result
  belongs to the UTC date on which the match started.
- The AI board contains that date's qualifying wins, ordered by time.
- The Human vs Human board contains every ranked match with a match date of
  that date, aggregated per player.

### Weekly

- Monday `00:00:00.000` UTC through Sunday `23:59:59.999` UTC.
- This is a calendar week, not a rolling seven-day window. Standings reset at
  Monday midnight UTC.
- An AI result belongs to the week containing its puzzle date. A Human vs
  Human result belongs to the week containing its match start date.
- AI wins are counted once per date and difficulty, so the maximum is seven
  per week.
- Human vs Human wins, losses, and draws are summed across all ranked matches
  with a match date in that week.

### All-time

- Every stored result since leaderboard launch.
- It survives game retention, post deletion, and session cleanup.
- AI wins are the number of qualifying daily wins. Human vs Human record is
  the lifetime W-L-D, and the rating is the current per-difficulty ELO.
- A forced replacement voids that variant's AI results before the replacement
  publishes. It reads the retained results for that date and difficulty,
  removes their board members, and recomputes the affected wins and streaks.
  Completed Human vs Human matches are not re-rated.

### Late results

A result completed after its period closes is recorded and counts toward
All-time. It is not inserted into a Daily or Weekly board that is no longer
being served. This keeps closed standings stable and avoids a late solve
silently changing a past week.

## ELO rating

Human vs Human uses one independent rating per difficulty. A player starts at
`1200.00` in each difficulty.

```text
expected = 1 / (1 + 10 ^ ((opponentRating - rating) / 400))
newRating = max(100, round2(rating + 32 * (actual - expected)))
```

`actual` is `1` for a win, `0.5` for a draw, and `0` for a loss. `K` is `32`
for every match, including provisional matches. There is no margin-of-victory
multiplier, no rating decay, and no rematch penalty.

Both new ratings are computed from the pre-match ratings before any write, and
each result record stores `ratingBefore` and `ratingAfter`. Both records are
written before the match's `rated` marker. A retry never recomputes a present
result; if both results exist but the marker is missing, it writes only the
marker. A completed match is never re-rated after a restart or a later match.

A player is **provisional** until they have five completed ranked matches in
that difficulty. Provisional ratings update normally and appear on Daily and
Weekly boards, but the player has no All-time index member and is not given a
numbered All-time rank. The overlay shows `Provisional (3/5)` instead. Five
matches make the player eligible for the All-time board immediately; no
separate activation step is needed.

## Data and storage

### Result record

```ts
type LeaderboardResult = {
  mode: 'ai' | 'h2h';
  userId: string;
  username: string;
  difficulty: Difficulty;
  gameDate: string;
  completedAt: number;
  elapsedMs: number;
  score: number;
  opponentScore: number;
  outcome: 'win' | 'draw' | 'loss';
  matchId?: string;
  ratingBefore?: number;
  ratingAfter?: number;
};
```

`userId` is retained for identity and ordering but is never sent to another
player. `username` is a display snapshot; Reddit usernames are stable. For AI,
`opponentScore` is the final score of that player's AI opponent. Results
recorded before the live-race rule store the old benchmark value instead.
For Human vs Human, `opponentScore` is the opponent's final score and `matchId`
is required. H2H records also store `ratingBefore` and `ratingAfter`, so a
retry can finish a partial write without recomputing either rating.

### Redis keys

| Key | Value |
| --- | ----- |
| `lb:first-open:{date}:{difficulty}:{userId}` | AI first-open time, `SET NX` |
| `lb:result:ai:{date}:{difficulty}:{userId}` | Immutable AI result JSON |
| `lb:result:h2h:{matchId}:{userId}` | Immutable human result JSON |
| `lb:ai:day:{date}:{difficulty}` | Lexicographic board members |
| `lb:ai:players:{date}:{difficulty}` | Durable ids with a stored result |
| `lb:ai:week:{weekStart}:{difficulty}` | Lexicographic board members |
| `lb:ai:all:{difficulty}` | Lexicographic board members |
| `lb:ai:stats:{scope}:{difficulty}:{userId}` | Wins, best, streak, index |
| `lb:h2h:record:{difficulty}:{userId}` | Rating, W-L-D, matches, index |
| `lb:h2h:day:{date}:{difficulty}` | Lexicographic board members |
| `lb:h2h:week:{weekStart}:{difficulty}` | Lexicographic board members |
| `lb:h2h:all:{difficulty}` | Lexicographic board members |
| `lb:h2h:gate` | Gate status and trailing-seven-day counts |

`{weekStart}` is the Monday UTC date in `YYYY-MM-DD` form. `{scope}` is
`day:{date}`, `week:{weekStart}`, or `all`. Each stats or record hash also
stores the username snapshot used for rows. AI stats store `firstWinAt`; H2H
records store `firstWinAt` and `firstMatchAt`.

AI and Human vs Human result records are kept for the life of the
leaderboard; they are the source of truth for all-time totals, streak repair,
and force-replacement corrections. First-open keys and the `lb:ai:players`
index expire after 35 days. All-time aggregate counters never expire. Weekly
index keys are retained for eight weeks and can be rebuilt from results. The
result record, not a game session, is the source of truth.

### Exactly once

Devvit's Redis client exposes `WATCH`, `MULTI`, and `EXEC`, but not
server-side scripts. The writer therefore validates first and uses the result
record as the idempotency gate:

1. `WATCH` the AI result key, or both H2H result keys and the match's `rated`
   marker.
2. Read them. An existing AI result is returned and nothing is written. An
   existing H2H player record is never rated again; a missing record and the
   marker are completed.
3. Validate the attempt, score, opponent score, time, and key types. Nothing is
   queued before this passes.
4. `MULTI`, queue the immutable result, the aggregate updates, and the index
   updates, then `EXEC`.

A changed watched key aborts `EXEC`; the handler re-reads and either returns the
now-stored result or retries the transaction once. Redis does not roll back
commands that fail at runtime after `EXEC` starts, so the design never relies
on rollback. A runtime failure is a bug: the result key may already exist, so a
repair task rebuilds aggregates from the retained result records, recreates a
missing result from the completed attempt, and the board read ignores a result
whose aggregate is missing. Normal duplicates, retries, and reloads never reach
step 4.

From Phase 2, completion also holds a short per-player lock; H2H holds both
players' locks in `userId` order. This stops two dates or two matches for one
player from racing on the same all-time record. Locks are taken in a fixed
order: date/difficulty or match first, then player ids ascending. The date and
difficulty lock still serializes writes to that board.

H2H match completion uses the same pattern for both players. The two result
records are the idempotency gate and are written before the match's `rated`
marker; a retry never applies ELO for an existing record.

## API

```text
GET /api/leaderboard?category=ai&period=daily&difficulty=easy
```

```ts
type AiLeaderboardStats = {
  wins: number;
  bestTimeMs: number;
  streak: number;
};

type HumanLeaderboardStats = {
  wins: number;
  losses: number;
  draws: number;
  winPct: number | null;
  rating: number;
  provisional: boolean;
};

type LeaderboardRow = {
  rank: number | null;
  username: string;
  isCurrentUser: boolean;
  stats: AiLeaderboardStats | HumanLeaderboardStats;
};

type ViewerResult = {
  outcome: 'win' | 'draw' | 'loss' | 'unfinished';
  elapsedMs: number | null;
  score: number | null;
  opponentScore: number | null;
  rank: number | null;
};

type LeaderboardResponse = {
  category: 'ai' | 'human';
  period: 'daily' | 'weekly' | 'all';
  difficulty: Difficulty;
  enabled: boolean;
  rows: LeaderboardRow[];
  viewerRow: LeaderboardRow | null;
  viewerResult: ViewerResult | null;
  updatedAt: number;
};
```

`enabled` is `false` only for the locked Human vs Human category. Before Phase
3 the category is not offered and `category=human` returns `400`; from Phase 3
it returns `enabled: false` until the gate opens. A locked response has empty
rows and no viewer data. The server validates category, period, and difficulty
and returns `400` for unknown values. The response contains at most the top ten
rows plus the viewer's row. A `null` rank means the viewer is provisional or
otherwise unranked; it is never used for a visible top-ten row.

`viewerResult` is the player's own AI outcome for the requested Daily date and
difficulty. It is `null` for Weekly, All-time, and Human vs Human, whose
`viewerRow` already carries the aggregate. It is `unfinished` when an attempt
exists without a stored result, and `null` when there is no attempt. `rank`
repeats `viewerRow.rank` and is `null` when unranked. It is informational, is
never part of `rows`, and never changes the ordering. This lets a losing or
drawing AI player see their outcome without inferring it from the ranked rows.

## Human vs Human activity gate

Human vs Human results and ratings are collected from the day the Phase 3
feature ships. The category stays locked until the trailing seven UTC days
contain both:

- at least 50 completed ranked matches, and
- at least 25 distinct players with a completed ranked match.

Both thresholds are configuration constants. The gate is checked once per UTC
day. Once it opens, it stays open; a later slow week does not hide the category
again. The already-recorded results are available immediately, so the first
visible boards are populated. Until then, `/api/leaderboard` returns
`enabled: false` and the overlay shows the locked card. No backfill is needed
because ratings were already being recorded.

## Anti-abuse

- Identity comes only from Reddit authentication.
- Time and score are server-calculated; client values are ignored.
- A player's first AI completion for a daily game is terminal. Duplicate
  submissions, retries, reloads, and replays are no-ops.
- Restarts reset an unfinished attempt's clock but never remove or replace a
  stored result.
- A result is bound to the authenticated player's attempt, date, and
  difficulty. A board, match id, or user id from the client is not an
  authorization credential.
- An unfinished match changes nothing. An abandoned match changes a record
  only through the forfeit rule above.
- AI games never write H2H results; H2H matches never write AI results.
- A solved AI board cannot be replayed into a second result for the same
  player, date, and difficulty.

## Rollout

Existing `games:state:<date>:<difficulty>:scores` entries store only a time,
not the score or AI outcome needed for a win. They are not imported. All-time
starts at leaderboard launch, and the old daily keys are left untouched until
the new board replaces them. A variant already published without `aiBenchmark`
stays playable but writes no AI result, so the new Daily board can be empty
until the next eligible variant.

1. **Phase 1** - Daily Human vs AI: header trophy, post link, result action,
   overlay, first-open clock, result record, daily board, and API.
2. **Phase 2** - Weekly and All-time AI: build aggregates and streaks from the
   retained Phase 1 results, then add the viewer row and period switching.
3. **Phase 3** - Human vs Human: only after matchmaking is live. Record
   results and ratings, keep the category locked, and open it when the gate
   passes.

## Regression coverage

- A player's first AI completion creates exactly one result; retries and
  repeated submissions do not change time, score, streak, or wins.
- The first-open key is written at attempt creation and is replaced by a
  restart so the next attempt starts a fresh clock.
- A watched-key conflict or retried completion returns the stored result
  without applying an aggregate, streak, or ELO change twice.
- Restarting before completion clears the first-open clock and starts a fresh
  attempt; restarting after completion leaves the result and summary intact.
- A draw and a loss neither add a win nor keep the current streak; a skipped
  date does not break it.
- Daily, Weekly, and All-time boundaries land on UTC midnight and Monday
  midnight; a difficulty never appears on another difficulty's board.
- AI and H2H rows never share a response, rank, or aggregate.
- `viewerResult` reports a loss, draw, or unfinished attempt without adding a
  ranked row.
- A race win always enters the daily win board, even when the stored benchmark
  is higher than the player's score.
- A race loss or draw stays off the win board and records the AI's final score
  as the opponent score.
- The result screen uses the stored official outcome, so it cannot say win
  while the leaderboard says loss.
- The AI benchmark remains stored on the variant but does not gate results and
  is not present in the in-progress game response.
- Ordering matches the full chain when the primary key ties, including the
  final `userId`.
- A provisional player has no All-time rank until the fifth completed match.
- ELO updates once per completed match, handles wins, draws, and losses, and
  never rates an abandoned match without a forfeit decision.
- The header, post link, and result action all open the same overlay; Escape,
  focus return, deep-link parameters, and the pinned viewer row work.
- The H2H category stays locked below the gate and opens once the thresholds
  are met.
