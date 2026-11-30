# Judging animation

## Goal

Ending a turn replays both judgements visually before the next move. Each side
gets wrong letters glowing red before being pulled off the board, green squares
on correct letters, and green rectangles on completed words. Both scores change
as each beat plays.

The committed game state is never delayed. The animation is a display-only
layer: `useGame` still applies the whole `EndTurnResponse` at once, while
`useJudging` exposes temporary frames that `game.tsx` renders in its place.

## Server payload

`judgeMove` already knows every cell it changed. It now returns a `Judgement`
alongside the totals:

- `correct` — cells that went from empty to a surviving letter.
- `wrong` — reclaimed cells paired with the exact tile id and letter.
- `words` — newly completed entries with their cells and point value.

`EndTurnResponse` carries the human `judgement` and `opponentJudgement`. The
human detail describes the board before the AI moved; the AI detail describes
its move on the updated board. Human matches return an empty
`opponentJudgement`, so only the player's move is animated. `OpponentView`
keeps only the summary counts.

Because score is `correctCellsOwned - misses + completedWordBonusOwned`, a
turn's `delta` decomposes exactly into `correct.length - wrong.length` plus the
sum of `words[].points`. The client uses that identity to animate each score.

## Timeline

`buildJudgingFrames` turns one response into ordered display frames. Every
frame already carries the board, rack, both scores, and the glow state, so the
renderer needs no game logic. Phases run in server order:

1. Human wrong letters gain a red square, then travel to the rack together;
   the score drops by one per letter.
2. Human correct letters gain a green square together; the score rises by one
   per letter and the rack refills.
3. Each human word gains a green rectangle in turn, adding its length.
4. AI wrong letters gain a red square, then move to the opposite side of the
   board and fade out.
5. AI correct letters are dealt down from above the grid, then gain green
   squares together.
6. Each AI word gains a green rectangle in turn.

The hook advances one frame per duration (`600ms` wrong glow, `700ms` wrong
reclaim, `900ms` dealing, `650ms` correct, `500ms` per word), then returns
`null` and the committed state takes over. A new turn response or a restart
replaces the timeline immediately.

## Rendering

- `game.tsx` prefers frame values over committed ones and passes them to
  `DragBoard`. The board stays disabled while a frame is active.
- `DragBoard` draws green and red glow rectangles inside the existing cell
  groups, so dragology sees no new draggable nodes. One word rectangle spans
  the entry's bounding box. Reclaimed letters and dealt AI letters are separate
  SVG groups outside the draggable tree. Reclaimed letters use SVG animation;
  AI letters use a CSS transform animation with a short stagger. Reduced-motion
  preferences place AI letters directly in their cells.
- `index.css` defines `animate-judge-cell`, `animate-judge-wrong`,
  `animate-judge-word`, and `animate-judge-score` for the pulses.
- Judgement summary text is hidden while the timeline plays so it cannot
  spoil the result.

## Regression tests

- `src/server/routes/api.test.ts` checks the returned cells, tile ids, word
  points, and score decomposition for both sides.
- `src/client/hooks/useJudging.test.ts` checks frame ordering, opponent
  letter destinations and dealing, idle responses, and timer progression.
- `src/client/smoke.test.ts` still renders both empty and populated boards.
