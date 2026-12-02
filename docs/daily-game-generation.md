# Daily game generation

## Scope and UTC boundaries

WordRush has three games per UTC date: easy (6x6), medium (7x7), and hard
(9x9). All WordRush posts display the current UTC date. A post's difficulty is
only the initially selected variant; players can still switch difficulty.

The rolling horizon is **four inclusive dates**, not three:

```text
[today, today + 1, today + 2, today + 3]
```

For example, at `2026-11-28T18:30:00Z`, the horizon is November 28 through
December 1. At `2026-11-29T00:00:00Z`, it is November 29 through December 2.
Maintenance therefore maintains 12 games: four dates times three difficulties.
The horizon moves only at UTC midnight, regardless of server or player timezone.

Historical retention is independent of that horizon. The 14 retained calendar
dates are today and the previous 13 dates. On November 28, November 15 through
November 28 remain available; November 14 and older are removed. Dates older
than today minus 13 are never substituted for a missing current game.

## Corpus

The bundled seed contains 14,969 unique alphabetic answers and 38,994
reviewed clues from Open Crossword Bank 1.0.2, with wordfreq familiarity
metadata. See `docs/crossword-corpus.md` for scoring, validation, attribution,
licensing, and the rebuild command.

Every entry stores answer familiarity (1-5), wordfreq Zipf frequency, and 2-5
clues with independent difficulty ratings (1-5). Easy answers require
familiarity 4-5 and Zipf >= 3.0; Medium uses familiarity 3-4; Hard uses 1-3.
Clue bands are independent: Easy 1-2, Medium 2-4, Hard 3-5.

The generator filters answers and clues separately and never falls back across
tier boundaries. It also rejects duplicate clue text and caps any one clue
category at 35% of the puzzle. Runtime updates apply the same normalization,
safety, answer-leakage, and diversity checks.

Because Devvit Redis has no plain set type, `corpus:answers`, length indexes,
and category indexes are sorted sets with score zero.

| Key                          | Value                                                                 |
| ---------------------------- | --------------------------------------------------------------------- |
| `corpus:version`             | JSON manifest: `seeding`/`ready`, version, count, checksum, timestamp |
| `corpus:answers`             | Sorted set of normalized answers                                      |
| `corpus:entry:{answer}`      | Entry JSON with answer, familiarity, frequency, and clues             |
| `corpus:length:{length}`     | Sorted set of answers with that length                                |
| `corpus:category:{category}` | Sorted set of answers having a clue in that category                  |
| `corpus:lock`                | Atomic `SET NX` seed/update token with a 10-minute expiry             |

Seeding processes 500 entries per bounded scheduler job and daisy-chains the
next batch. Existing identical JSON is not rewritten. Replacement seeds remove
stale answers and their index memberships in bounded 500-answer cleanup
batches. The manifest remains `seeding` until the final transaction commits
`ready`, so generation cannot read a partially seeded corpus. Re-running a
completed seed with the same version and checksum is a no-op.
`upsertCorpusEntries` supports additions and changes; it requires an explicitly
higher corpus version and repairs indexes in the same transaction.

## Deterministic generation

`generateGame(date, seed, corpus, excludedAnswers)` is synchronous and pure.
The loaded corpus snapshot and the excluded-answer set are explicit
dependencies, so the generator has no Devvit, Redis, network, clock,
environment, or AI-provider dependency. The scheduler loads both before
calling it.

An answer may appear in at most one daily game per 10-day window, across all
difficulties. Every stored game dated within 10 days of the target date
contributes its answers to the exclusion set; the target variant itself is
excluded so a forced replacement may reuse answers from the game it replaces.
Identical date, seed, corpus, and exclusion set still produce identical games.

Publication re-reads the same window inside the watched transaction. If the
candidate shares an answer with a game published concurrently, the publish is
abandoned and generation retries with a fresh seed suffix and the refreshed
exclusion set. Three attempts are made before the job records a failure. The
stored game key is re-read after `EXEC`, because Redis clients report a lost
`WATCH` differently; the old game always wins until a replacement is written.

A seeded PRNG controls difficulty, layout orientation, candidate order, and
clue choice. The constructor selects a compact standard block layout for the
tier, seeds it with a central word, and fills its across/down slots using length
and letter indexes, minimum-remaining-values ordering, and bounded
backtracking/restarts. It excludes duplicate answers and validates every
intersection. `generatedAt` is UTC midnight for the game date, not the wall-clock
generation time. Identical date, seed, corpus version, and exclusion set
therefore produce identical complete games.

Before publication, validation rebuilds the crossword and verifies:

- The exact tier dimensions, structural rules, connectivity, and open-cell
  ratio. Every open cell belongs to at least one entry; single-direction cells
  are allowed, but isolated unchecked cells are not.
- Every answer exists in the loaded corpus.
- Every answer matches its across/down grid placement.
- All intersection letters agree.
- No answer appears twice in one game.
- Each clue belongs to its entry's answer and has an appropriate difficulty.
- Stored `crossword.solution` and top-level `solution` agree.

Invalid output throws and is never written to a game key or availability index.
New candidates must use the current algorithm version. Stored games from earlier
positive versions remain readable throughout their retention period.

## Daily Redis keys

Three variants cannot fit unambiguously in one `games:{date}` JSON value, so
the date-only key is extended with a difficulty suffix:

| Key                                    | Value                                                               |
| -------------------------------------- | ------------------------------------------------------------------- |
| `games:{date}:{difficulty}`            | Complete validated `DailyGame` JSON, including solution             |
| `games:upcoming`                       | Ready-only sorted set; member `date:difficulty`, score UTC midnight |
| `games:lock:{date}:{difficulty}`       | Unique worker token, atomic `SET NX`, 120-second expiry             |
| `games:lock:rebuild-all`               | Unique wipe/rebuild token, atomic `SET NX`, 30-minute expiry        |
| `games:generation:{date}:{difficulty}` | JSON generation status and attempt metadata                         |
| `games:registry`                       | All known date/difficulty members, including failed generations     |
| `games:recovery`                       | Missing/invalid games flagged by maintenance or player reads        |
| `games:state:{date}:{difficulty}:...`  | Board, attempts, AI, players, scores, and names                     |

`games:registry` exists because Devvit Redis cannot scan keys. It lets retention
remove failed-generation metadata that never entered the ready-only
`games:upcoming` index.

A complete `DailyGame` also stores `aiBenchmark`, a deterministic solo-play
score. It is validated and written in the same publish transaction as the
crossword, but it no longer gates AI leaderboard results; see
`docs/leaderboard.md`.

## Publication and status transitions

```text
missing --acquire lock--> generating --validate + atomic commit--> ready
                              |                    |
                              +--failure----------> failed
                                  retry -> generating

ready --explicit moderator force--> generating
  old game remains readable until the replacement atomically becomes ready
```

- **missing**: no game key and no usable status. It is eligible for generation.
- **generating**: lock acquisition and the status write are conditional on the
  worker still owning its unique token. Attempt count and start time are stored.
- **ready**: one Redis transaction writes the game key first, then the upcoming
  and registry members, ready status, recovery clear, old state reset, and lock
  release. A failed `WATCH`/`EXEC` leaves the publish unconfirmed; the worker
  re-reads and retries. A present game key with missing derived keys is
  repaired from the game key by the next maintenance run, which also drops
  ready or recovery members that no longer match a stored game.
- **failed**: no new game or upcoming member is published. Error, finish time,
  and attempt count remain available for monitoring. The next maintenance run
  retries it automatically.
- **stale generating**: after the 120-second lock expires, another worker may
  acquire the lock and increment the attempt count. A late worker cannot commit
  because it no longer owns the token.
- **forced replacement**: normal maintenance never changes a ready game. Force
  uses a new seed and keeps the old validated game readable while the candidate
  is generated. The atomic swap deletes progress for that variant and voids its
  AI leaderboard results; see `docs/leaderboard.md`. If generation fails, the
  old game remains available and status records the failed replacement.

The existence check runs again after lock acquisition. The publish transaction
also watches the game key, so concurrent workers cannot overwrite a winner.
Only a validated candidate can reach the transaction.

## Scheduling and bounds

`daily-maintenance` runs on the Devvit Scheduler cron `0 */6 * * *`. It performs
only bounded work: register the 12 horizon members, reconcile the ready and
recovery indexes for the 17-date window, read the 12 horizon game keys, queue
missing/invalid variants, process up to 50 retention records, and delete the
pre-per-player shared solo keys once for the retained dates. The one-time purge
records `games:state:legacy-solo-purge:v1` so later runs skip it. Slow
generation happens in separate one-off `daily-game-generation` jobs with a
25-second timeout and per-date locks.

Rebuilds run one date per `daily-games-rebuild` job, so each date sees the
games already published for the others. All date jobs are queued before
anything is deleted: a failed queue leaves every game intact, and one failed
job cannot strand the dates after it. The first job starts after the wipe has
had 30 seconds to finish. A date with any failed variant is retried up to two
times, 60 seconds apart, before the rebuild gives up. The menu action refuses
to start while the corpus is not `ready`.

Install and upgrade queue corpus seeding. While the corpus is `seeding`,
maintenance defers game generation but still performs retention cleanup; the
final seed batch queues maintenance, which fills the horizon. Once the manifest
is `ready`, a queued seed no longer blocks maintenance: the current corpus keeps
generating games until the new seed commits. A content-only seed change is
reported and skipped until its version advances, and a stuck `seeding` manifest
may be superseded by any bundled version, including a rollback. Stale
generation jobs also return `deferred` instead of recording false failures.
Moderators can run **Seed crossword corpus**, **Regenerate a daily game**, and
**Wipe and rebuild all daily games** from the subreddit menu. Regeneration
requires a UTC date and difficulty; replacing an existing game requires the
explicit force toggle.

## Player retrieval and recovery

`GET /api/game` computes today's UTC date on the server, reads the selected
variant directly from Redis, and strips the solution from the client payload.
It never invokes generation and never falls back to another date or the bundled
seed.

If the game is absent or corrupt, the request flags `games:recovery`, logs the
missing date/difficulty, and returns HTTP 503 with a temporary unavailable
message. The normal six-hour maintenance job picks up the flag. Other player
mutations behave the same way when their daily game is unavailable.

## Moderator operations

- **Seed crossword corpus**: idempotently queues all seed batches and resumes
  daily maintenance after the final batch.
- **Regenerate a daily game**: queues one variant for any date from today minus
  13 through today plus 3. Without force, an existing valid game is left alone.
  With force, the form warns that progress and scores will be invalidated when
  the replacement is published.
- **Regenerate all existing games**: reads the ready-only `games:upcoming`
  index and queues forced replacements for every retained published variant.
  Jobs are staggered, use a fresh batch seed, and keep each old game live until
  its replacement is ready. A ten-minute lock prevents duplicate bulk queues.
- **Wipe and rebuild all daily games**: requires explicit confirmation. It
  queues one rebuild job per date first, then deletes the 14 retained dates and
  3 upcoming dates, including generation status, locks, player state, and AI
  leaderboard entries. Each job rebuilds one date (all three difficulties);
  the order is today, the three future dates, then previous dates
  newest-first, so today returns first. A failed wipe still leaves the queued
  rebuilds running. A 30-minute `games:lock:rebuild-all` token prevents
  duplicate rebuilds.

All menu entries are declared `forUserType: "moderator"` in `devvit.json` and
use internal endpoints.
