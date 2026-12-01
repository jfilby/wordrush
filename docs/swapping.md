# Swapping letters

## Goal

Let a player exchange any number of unplaced rack letters for new letters from
the shared inventory. A swap ends the turn, so placed letters are judged. The
AI responds immediately in AI games; a human opponent receives the next turn.

## Flow

1. The player presses **Swap** beside **End turn**.
2. Rack tiles become toggle buttons. Dragging and board selection pause while
   the player chooses one or more letters.
3. **Swap n & end turn** sends the working grid, the full unplaced rack, and the
   selected tile ids to `POST /api/game/swap`.
4. The server validates that every selected id belongs to the player's issued
   rack and that the shared inventory has enough letters.
5. Selected tiles leave the rack. Their letters are appended to the shared
   inventory after the replacement letters are drawn, so a swap does not
   immediately redraw the same tiles when other letters are available.
6. The normal turn judgement runs with the exchanged rack, followed by the AI
   turn or the next human turn. The response uses the existing
   `EndTurnResponse` shape.

## Rules

- A swap requires at least one selected tile.
- Swapping all rack tiles is allowed when the inventory has enough letters.
- Placed tiles are not part of the rack and cannot be selected for swapping.
- Swapping does not add a miss or other score penalty.
- An empty or undersized shared pile rejects the swap with 400.
- A deal issues at most five letters; with fewer than ten in the pile it is
  split evenly, and the selected letters return to the pool afterward.
- The player's board lock serializes swaps with turns, saves, and restarts.

## UI states

- Normal mode shows **End turn** and **Swap** side by side.
- Swap mode shows the selected count, **Cancel**, and the confirmation button.
- Selecting more tiles than the pile contains disables confirmation and shows
  how many tiles must be deselected.
- Selected tiles use the orange brand surface and expose `aria-pressed`.
- Keyboard users can focus rack tiles and toggle them with Enter or Space.
- Judging, turn submission, restart, completion, and difficulty changes clear
  swap mode.
