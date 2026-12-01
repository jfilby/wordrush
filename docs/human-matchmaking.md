# Human matchmaking

## Goal

Let a player choose **Play vs human**, wait for another Reddit user, and enter
an alternating-turn game on the same daily crossword and difficulty.

AI games remain the default. Matchmaking never changes an AI game's board,
attempt, score, or leaderboard entry.

## Player flow

1. The player selects **Play vs human** from the game view.
2. The server creates or returns that player's queue ticket for the selected
   UTC date and difficulty. The view shows a waiting state and a **Cancel**
   action.
3. While waiting, the client polls the server. A Redis lock pairs the ticket
   with the oldest eligible ticket belonging to a different user.
4. Once paired, both clients receive the same match id and enter a fresh game.
   The first player to join the queue takes the first turn; the other waits.
5. Turns alternate. Ending a turn judges only that player's move. The opponent
   sees the updated shared board and can then act. The server never makes a
   move on behalf of a human.
6. Either player may leave the match. Before the first turn the match is void;
   after it, leaving is a forfeit. Ranked results and ratings follow
   `docs/leaderboard.md` from Phase 3. The remaining player is told that the
   opponent left and can return to matchmaking or the AI game.
7. A completed match remains readable so a player can reload or review the
   result. Each player can then choose **Find another opponent**.

The queue is scoped to the subreddit post, UTC date, and difficulty. Two people
on different posts cannot be paired accidentally.

## Server rules

- Reddit supplies the authenticated user id and username. Match requests never
  accept either identity from the browser. Guests can still play the AI game;
  their match status is idle, and joining or cancelling a human match requires
  a signed-in user.
- A user has at most one active queue ticket or match per post. Repeating
  **Play vs human** is idempotent; switching modes first leaves the old search
  or match.
- A user cannot be paired with their own ticket, including through a second
  browser session.
- Queue insertion, pairing, cancellation, turn changes, and match completion
  are serialized with Redis locks. A contested request returns 409.
- Pairing creates both player attempts and a fresh shared board before a
  transaction removes the queue ticket and publishes both active pointers. If
  creation fails, neither ticket is consumed.
- Only a member of a match can read or mutate it. A match id is not an
  authorization credential.
- A player can save unjudged placements only during their own turn. Ending a
  turn clears those placements after judging them.
- Human matches use the normal rack, inventory, scoring, wrong-letter, swap,
  and completion rules. No AI attempt or AI judgement exists in a human match.
- A human match does not add either player to the AI daily leaderboard or use
  the AI solve timer. Its result is based on the normal race score and feeds
  the separate Human vs Human record and rating from Phase 3; see
  `docs/leaderboard.md`.
- Match state records the last turn time, the leaving player, and whether a
  forfeit was decided, so expiry or reconnects cannot decide the same match
  twice.
- Match metadata, boards, attempts, both active pointers, and queue entries
  expire (16 days, the waiting-ticket lifetime, and 2 days respectively). A
  pointer whose match date leaves retention, or whose puzzle seed changed
  (forced replacement), is cleared; the match is void and the player returns
  to the AI game.
- Expired waiting tickets and abandoned matches are recoverable. Expiration
  must not let a stale player overwrite a newer ticket or match.

## Client states

The game view supports three explicit modes:

- **AI game** — the existing single-player race against the WordRush AI.
- **Waiting** — searching for an opponent, with elapsed wait time and cancel.
- **Human game** — the shared match board, both real usernames, whose turn it
  is, and a read-only state while the opponent plays. Switching to the AI game
  during an active match asks for confirmation before it ends the match.

Polling stops when the view unmounts, the mode changes, or the match ends.
Errors keep the last valid game visible and offer retry. Restart, difficulty
changes, and submitting a new matchmaking request cannot silently discard an
active match.

## Regression coverage

- Queueing twice returns the same ticket; another user pairs with it once.
- Same-user tickets never pair, concurrent pair requests produce one match,
  and queues stay separate by post and difficulty.
- Pairing initializes independent racks and one shared inventory and board.
- The first queued player moves first; the second player's turn request is
  rejected until the first player ends their turn.
- A normal human turn returns only the human judgement and the opponent's
  committed summary. No AI move occurs.
- Cancellation and opponent departure release the remaining player cleanly.
- Match access is restricted to its two authenticated members, and an active
  match stays on its original UTC date after midnight.
- Human turns commit the board, attempts, and turn metadata in one transaction.
- Reloading reconnects a player to an active or completed match even when the
  current AI puzzle is unavailable; stale polls cannot overwrite a newer turn.
- Lost join responses reconcile against server state, failed saves retry, and
  returning to AI restores the previously selected difficulty. A poll cannot
  overwrite a turn in flight, and an aborted turn releases its click lock so
  the next click still works.
- UI tests cover selecting human mode, waiting, cancellation, pairing, and the
  opponent-turn state.
