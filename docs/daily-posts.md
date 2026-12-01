# Automatic daily posts

## Scope

Each UTC date has three daily games; see `docs/daily-game-generation.md`.
When enabled, WordRush creates one post per difficulty each UTC day:

- `WordRush — <name> (Easy)`
- `WordRush — <name> (Medium)`
- `WordRush — <name> (Hard)`

Names follow `docs/game-names.md` and are picked by the normal generator.
Each post stores `{ name, difficulty }` in `postData` and uses the compact
96 px style, exactly like a moderator-created post. The inline banner colors
itself from that difficulty: green Easy, blue Medium and red Hard. Players can
still switch difficulty inside a post, so the three posts are entry points
rather than separate puzzles.

## Opt-in and toggle

`posts:enabled` stores `1` or `0`. A missing key means disabled, so existing
installations keep their current behavior after an upgrade. `onAppInstall`
sets `1`, making new installations automatic. Moderators use **Daily posts**
in the subreddit menu to change the value. The form shows the current state
as its default and is registered as `dailyPostsToggle` in `devvit.json`.

## Scheduler

`daily-post` runs hourly (`0 * * * *`) through the Devvit Scheduler. Hourly
execution gives bounded retry opportunities while Redis markers guarantee
at most one post per date and difficulty. The handler exits early when
`posts:enabled` is `0`. Jobs are per installation, so
`context.subredditName` selects the target subreddit.

Each run:

1. Computes today's UTC date.
2. Skips when `posts:{date}:{difficulty}` exists.
3. Skips when `games:{date}:{difficulty}` has no valid ready game.
4. Claims the marker with `SET NX` and a 24-hour expiry.
5. Creates the post through the normal `createPost` path and approves it as
   the app account.
6. Replaces the marker with the post ID and a 14-day expiry.

A claim is released when post creation fails, so a later hourly run retries.
After a successful post the marker is never released: a crash between posting
and confirmation can suppress that day's post, but cannot create a duplicate.
Markers are small strings whose expiry handles their own retention.

## Boundaries and limits

- Post creation uses the app account via `reddit.submitCustomPost` with an
  explicit `subredditName`.
- The hourly job is one recurring action; Devvit allows ten per installation.
- No AI provider is involved. A game must already be published by
  `daily-maintenance` before a post is created.
- Batch posts are approved by the app account with `post.approve()`. Approval
  happens after submission but before the ID marker is stored, so an approval
  failure keeps the claim and cannot produce a duplicate post. A failed
  approval leaves the post visible; a moderator can still approve it manually.
- Moderator-created posts are unaffected, unapproved by this job, and never
  claimed by it.

## Testing

`posting.test.ts` uses an in-memory Redis fake with atomic `SET NX` and
expirations, plus injected `gameAvailable` and `post` callbacks. It covers
the happy path, approval, idempotency, missing games, failed post creation,
failed approval, and claim races. Route tests cover the toggle form and the
scheduler early exit.
