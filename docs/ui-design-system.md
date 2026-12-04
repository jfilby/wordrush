# UI design system

Spec for the visual polish pass across the client entrypoints.

## Tokens

Defined in `src/client/index.css` under Tailwind 4 `@theme`:

The palette is sampled from the WordRush logo: navy and orange.

- `ink` `#10294d` — logo navy for brand marks, headings and the top wash.
- `brand` `#f26620` and `brand-hover` `#ff7a38` — action surfaces.
- `brand-text` `#c4470e` — logo orange for text on light surfaces.
- `brand-soft` `#ff9d54` — bright orange for text on navy surfaces.
- `brand-tint` / `brand-tint-dark` — low-contrast orange and navy surfaces
  for selected clues, the clue bar, leaderboard highlights and letter tiles.
- `radius-card` — shared 14px radius for cards, banners and stat chips.
- `shadow-card` / `shadow-brand` — quiet elevation for surfaces and an
  orange lift for primary actions.
- `animate-rise` — short entrance animation for page content and alerts.
- `animate-award-gleam` — highlight sweeping across the gold win trophy.
- `animate-judge-cell` / `animate-judge-word` — pulsing green judging glows.
- `animate-judge-wrong` — pulsing red glow on wrong letters before reclaim.
- `animate-judge-score` — small pop when a score changes during judging.
- Global `:focus-visible` outline and transparent tap highlight.
- Reduced-motion fallback for animations and transitions.

Dark mode remains OS-driven via Tailwind's `dark:` variants.

## Shared primitives

`src/client/components/ui.tsx` owns the repeated patterns:

- `Button` — `primary`, `secondary`, `quiet` variants. Pill shape, disabled
  and active states, no hover effect while disabled.
- `BrandMark` — compact crossword-grid logo used across all entrypoints.
- `Card` — bordered, elevated surface section.
- `Eyebrow` — small uppercase brand label in `brand`, `dark` or `light`
  tones.
- `SectionTitle` — small uppercase neutral heading.
- `Alert` — `success` / `error` banner with the correct ARIA role.

## Components

- `GameHeader.tsx` — brand mark, puzzle metadata, streak badge,
  Easy/Medium/Hard switcher (green, blue and red), and compact leaderboard,
  help, restart, and sound actions. Icon-only actions share a row with the
  difficulty switcher on narrow screens.
- `HelpOverlay.tsx` — accessible quick-guide dialog opened from the header
  question-mark action.
- `RacePanel.tsx` — navy scoreboard with both players, elapsed time, turn,
  lead status and a live turn indicator for AI or human opponents.
- `Matchmaking.tsx` — AI/human mode switch, waiting screen with live wait time,
  and match-ended actions for finding another opponent or returning to AI.
- `GameResult.tsx` — final result shown above the solve summary once judging
  finishes. Wins are gold with a gleaming trophy, losses are blue, and ties
  use a neutral surface. The board is never covered.
- `game.tsx` — gradient wash, animated entrance, shared buttons/alerts and a
  responsive board-first layout. Finishing a game or getting the move-required
  error scrolls back to the top so its message is in view.
- `Clues.tsx` — tinted clue bar with direction and answer length, rounded
  arrow controls and a number badge; clue lists use clear active rows.
- `Leaderboard.tsx` — `Card` surface, rank badges, "you" tag and dashed
  empty state.
- `DragBoard.tsx` — raised letter tiles, five rack slots, stronger selection
  and red reclaimed-letter animation. Draggable groups and IDs stay stable;
  decorative definitions and slots are non-draggable. Board and rack tiles
  share one class definition because dragology animates `className` while a
  tile floats between them. Blocked cells use a darker fill and a lighter
  stroke in dark mode so they stand out from the board surface. Reclaimed
  letters target their final rack slots, and reduced-motion preferences
  suppress SVG flyers. Swap mode turns rack tiles into accessible toggle
  buttons and pauses dragging.
- `splash.tsx` — compact inline hero with the brand mark and primary button.
  The banner is tinted by the post's stored difficulty: green for Easy, blue
  for Medium and red for Hard. The difficulty is also named in the eyebrow so
  color is never the only signal. Kept light for the inline feed view.

## Regression tests

- `smoke.test.ts` renders every shared primitive and component, and guards
  tile classes (including blocked cells in dark mode), reclaimed-letter
  destinations, eyebrow tones, and per-difficulty post banners.
- `useScrollToTop.test.ts` checks that finishing a game scrolls up once, with
  reduced-motion and already-finished games handled.
- `DragBoard.test.ts` verifies reduced-motion behavior for SVG flyers.
- `Matchmaking.test.ts` checks mode toggles, waiting copy, and ended states.
- `app-smoke.test.ts` mounts the full ready screen under jsdom and checks
  win, loss, tie, placement, and post-judging visibility.

These caught a `dragology` constraint: SVG groups must not have a React
`key` prop. Use `id` or `dragologyKey` for matching instead.

## Non-goals

The original visual polish pass made no behaviour, API, or state changes.
Human matchmaking behaviour is specified in `docs/human-matchmaking.md`. The
global leaderboard overlay, tabs, and qualification rules are specified in
`docs/leaderboard.md`. No new dependencies or custom fonts are loaded over the
network.
