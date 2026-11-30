# Expanded game window sizing

## Problem

On desktop the expanded game modal was noticeably shorter in Firefox than in
Chrome and Ladybird. The game view had no explicit modal height, so each
browser fell back to its own default.

## Design

`devvit.json` gives the `game` entrypoint `styles.height: "tall"`. Unlike the
entrypoint's `height` field, which only applies inline, `styles.height` also
applies to the modal presentation. `"tall"` is the largest supported value
(512px), so the play view opens at the same size in every browser.

The compact inline splash is unaffected: it keeps `height: "short"` and the
post's 96px style.

## Regression checks

- `devvit.json` validates against the Devvit config schema.
- Playtest the `game` entrypoint in Firefox, Chrome, and Ladybird on desktop
  and confirm the modal opens at the same height.
