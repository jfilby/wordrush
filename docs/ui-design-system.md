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
- `Eyebrow` — small uppercase brand label.
- `SectionTitle` — small uppercase neutral heading.
- `Alert` — `success` / `error` banner with the correct ARIA role.

## Components

- `GameHeader.tsx` — brand mark, puzzle metadata, Easy/Medium/Hard switcher,
  and restart control.
- `RacePanel.tsx` — navy scoreboard with both players, elapsed time, turn,
  lead status and a live turn indicator.
- `GameResult.tsx` — final result shown above the solve summary once judging
  finishes. Wins are gold with a gleaming trophy, losses are blue, and ties
  use a neutral surface. The board is never covered.
- `game.tsx` — gradient wash, animated entrance, shared buttons/alerts and a
  responsive board-first layout.
- `Clues.tsx` — tinted clue bar with direction and answer length, rounded
  arrow controls and a number badge; clue lists use clear active rows.
- `Leaderboard.tsx` — `Card` surface, rank badges, "you" tag and dashed
  empty state.
- `DragBoard.tsx` — raised letter tiles, five rack slots, stronger selection
  and red reclaimed-letter animation. Draggable groups and IDs stay stable;
  decorative definitions and slots are non-draggable. Board and rack tiles
  share one class definition because dragology animates `className` while a
  tile floats between them. Reclaimed letters target their final rack slots,
  and reduced-motion preferences suppress SVG flyers. Swap mode turns rack
  tiles into accessible toggle buttons and pauses dragging.
- `splash.tsx` — compact navy hero with the brand mark and primary button.
  Kept light for the inline feed view.

## Regression tests

- `smoke.test.ts` renders every shared primitive and component, and guards
  tile classes, reclaimed-letter destinations, and the on-dark eyebrow.
- `DragBoard.test.ts` verifies reduced-motion behavior for SVG flyers.
- `app-smoke.test.ts` mounts the full ready screen under jsdom and checks
  win, loss, tie, placement, and post-judging visibility.

These caught a `dragology` constraint: SVG groups must not have a React
`key` prop. Use `id` or `dragologyKey` for matching instead.

## Non-goals

No behaviour, API or state changes. No new dependencies and no custom
fonts loaded over the network.
