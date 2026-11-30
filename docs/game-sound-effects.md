# Game sound effects

## Goal

Four short arcade-style chimes mark the game lifecycle. They are synthesized
at runtime with oscillators and gain nodes, so no audio files or new
dependencies ship with the client.

## Sounds

| Event | Palette                                  | Length |
| ----- | ---------------------------------------- | ------ |
| Start | Two soft rising notes (D5, A5)           | 340ms  |
| Win   | Four-note rising major arpeggio to C6    | 940ms  |
| Tie   | D5 and A5 a fifth apart, played together | 520ms  |
| Lose  | Three soft descending notes              | 640ms  |

Each note glides gently between two nearby frequencies and uses a short
linear attack plus an exponential release. Only sine and triangle waves are
used to keep the result bright without a harsh, casino-like edge.

## Playback

`src/client/services/gameSounds.ts` owns a single lazily created
`AudioContext` and a master gain node. Muting ramps that gain to zero over
20ms, which stops any sound already ringing and prevents clicks. Playback
is skipped entirely while muted. Missing Web Audio support, context creation
errors, and failed `resume()` calls are all ignored.

Browsers start `AudioContext` suspended until the user interacts. The hook
listens for `pointerdown` and `keydown` on the window and resumes the context
there. Notes scheduled while suspended begin when the context resumes.

## Events

`src/client/hooks/useGameSounds.ts` derives a stable game id from the human
match id, or from `startedAt` for AI games. A ref records the last played
id for the start chime, and another records the last result key, so React
re-renders and StrictMode effects never repeat a sound. A new game id unlocks
the next start chime; the result key includes the game id and tone.

The start chime plays when a ready game first appears, unless that game was
already complete on load, which avoids a start/end pair on reload. The end
chime waits until `showResult`, the same moment `GameResult` becomes visible,
so judging sounds never overlap it.

## Controls

The header has a quiet speaker button with `aria-pressed` and an accessible
label. The preference lives in `localStorage` under `wordrush.sound.enabled`
and defaults to on. Changes apply immediately to both the synthesized chimes
and the existing tile sounds, including any tile sound already playing.

## Tests

- `gameSounds.test.ts` checks note scheduling, envelopes, unlocking, and mute.
- `useGameSounds.test.ts` checks once-per-event playback and persistence.
- `app-smoke.test.ts` and `smoke.test.ts` cover the new toggle in the UI.
