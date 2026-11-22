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
- `animate-judge-cell` / `animate-judge-word` — pulsing green judging glows.
- `animate-judge-score` — small pop when a score changes during judging.
- Global `:focus-visible` outline and transparent tap highlight.

Dark mode remains OS-driven via Tailwind's `dark:` variants.

## Shared primitives

`src/client/components/ui.tsx` owns the repeated patterns:

- `Button` — `primary`, `secondary`, `quiet` variants. Pill shape, disabled
  and active states, no hover effect while disabled.
- `Card` — bordered, elevated surface section.
- `Eyebrow` — small uppercase brand label.
- `SectionTitle` — small uppercase neutral heading.
- `Alert` — `success` / `error` banner with the correct ARIA role.

## Components

- `game.tsx` — stat chips in header, gradient wash, brand mark, animated
  entrance, shared buttons/alerts, board framed in a `Card`.
- `Clues.tsx` — tinted clue bar with rounded arrow controls and a number
  badge; clue lists sit in a `Card` with brand-dotted group headings.
- `Leaderboard.tsx` — `Card` surface, rank badges, "you" tag, dashed
  empty state.
- `DragBoard.tsx` — brand-tinted highlights, larger radii and clearer clue
  numbers. The DOM structure is intentionally identical to the original:
  dragology is sensitive to extra elements and props on draggables, so only
  visual attribute values are changed here.
- `splash.tsx` — compact hero with brand mark, accent headline and the
  shared primary button. Kept light for the inline feed view.

## Regression tests

- `smoke.test.ts` renders every shared primitive and component.
- `app-smoke.test.ts` mounts the full ready screen under jsdom.

These caught a `dragology` constraint: SVG groups must not have a React
`key` prop. Use `id` or `dragologyKey` for matching instead.

## Non-goals

No behaviour, API or state changes. No new dependencies and no custom
fonts loaded over the network.
