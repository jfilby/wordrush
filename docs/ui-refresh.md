# Game UI refresh

## Goal

Make the expanded game easier to scan and more inviting inside Reddit's
embedded viewport without changing gameplay, APIs, or persistence.

## Design

- Replace the crowded stat chips with a navy race panel for both scores,
  elapsed time, turn number, and a concise turn status.
- Give the puzzle header a stronger WordRush mark, clearer authorship, an
  Easy/Medium/Hard switcher, and always-visible help and restart actions.
- Place a more tactile board and five-slot letter rack directly beneath the
  active clue.
- Keep the orange/navy palette, dark mode, and judging animations.
- Show clue direction and answer length in the active clue bar.
- Make active clues and current-user leaderboard rows easier to identify.
- Stack the board above clues until there is room for a comfortable two-column
  layout.
- Fit the board to the viewport: its width is capped so the clue bar above it
  and the end-turn (or swap) row below it stay visible together. The cap is
  measured from the real clue, card and action heights and re-measured on
  resize, so the hard grid shrinks first. Boards never drop below 160px wide;
  past that the page scrolls.
- Improve loading, error, and inline splash states with the same visual system.
- Preserve keyboard access, focus outlines, ARIA labels, and live status text.
- Respect reduced-motion preferences.

## Constraints

- No new dependencies, network fonts, image assets, or API changes.
- Keep dragology's draggable SVG group structure intact.
- Keep the splash entrypoint lightweight.

## Regression checks

- TypeScript build, ESLint, unit tests, and component smoke tests.
- App smoke test verifies the race panel, absent grid progress, restart, and
  the how-to-play dialog.
- `boardLayout.test.ts` checks the fitted width keeps the clue, board and
  end-turn row inside one viewport for every tier, honours the minimum and
  stays tight when space is short.
