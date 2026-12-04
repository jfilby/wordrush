# Daily Streaks

## Goal

Reward players for completing at least one game on consecutive days.

## Rules

- A streak increments once per calendar day when a game is completed.
- Human vs AI and human vs human games both qualify.
- Winning is not required; solving the board is enough.
- More than one completed game in a day only counts once.
- Missing a calendar day resets the current streak when the next game is
  completed. Until then the API reports a current streak of zero.
- `bestStreak` is the highest current streak ever reached.
- Every player has one streak shared by all game modes and difficulties.

## Calendar days and timezones

The client sends its IANA timezone in the `x-timezone` header on every game
request. The server validates it with `Intl.DateTimeFormat` and stores the most
recent valid value on the player's streak record. When a game completes, the
server computes the calendar date from the completion timestamp in that
timezone.

Fallback order when resolving a timezone:

1. The valid timezone on the current request.
2. The player's stored timezone.
3. A valid sibling timezone when a match completes for the other player.
4. `UTC`.

Because the complete date is derived from a server timestamp, a client cannot
gain a streak by changing its own clock.

## Storage

One Redis hash per player:

| Key               | Value                                             |
| ----------------- | ------------------------------------------------- |
| `currentStreak`   | Stored current streak                             |
| `bestStreak`      | Personal best streak                              |
| `lastPlayedDate`  | Latest qualifying calendar date                   |
| `playedDates`     | JSON array of recent dates for the seven-day view |
| `timeZone`        | Last valid IANA timezone                          |
| `lastCompletedAt` | Latest completion instant, used to ignore replays |

The key is `streak:player:{userId}`. Streak data does not expire.

`playedDates` keeps 14 days so the seven-day indicator survives a reset. The
API filters it to the seven days ending today.

The completion update uses a Redis `WATCH`/`MULTI` transaction on the player's
hash. Concurrent completions for the same player retry, so a day can never be
counted twice and `bestStreak` is never lowered.

The update is keyed by the server-completed instant. Replaying a completion,
even with a different timezone that maps it to another date, cannot earn a
second day.

## Read-time reset

The stored `currentStreak` is not rewritten when a player skips a day. The
server derives the effective value for responses:

- `lastPlayedDate` is today or yesterday: keep the stored streak. Today's game
  may still extend it.
- `lastPlayedDate` is older: report `0` and keep `bestStreak`.
- `lastPlayedDate` is in the future (for example after a westward timezone
  change): keep the stored streak.

The next completion after a missed day starts a new streak at one.

## API

`GET /api/streak` returns:

```ts
type StreakView = {
  currentStreak: number;
  bestStreak: number;
  lastPlayedDate: string | null;
  today: string;
  playedToday: boolean;
  days: { date: string; played: boolean }[];
  timeZone: string;
};
```

`days` always contains seven entries, oldest first, ending with `today`.

Qualifying completions update the streak from:

- `POST /api/game/submit` for a human vs AI solve.
- `POST /api/game/turn` when a human vs human board is solved. Both players
  receive credit because the match ends for both of them.

A repeated submit for an already completed game is idempotent for the day.

## UI

- The game header shows a compact `🔥` badge with the current streak.
- A "Daily streak" stats card shows the current streak, personal best, and a
  seven-day activity row.
- The card explains whether today's game is done or still needed.

## Out of scope

- Streak freezes and recovery.
- Rewards or unlockable content.
- Winning-based streaks.
- Separate streaks per game mode.
