# WordRush

A competitive daily crossword for Reddit, built with
[Devvit Web](https://developers.reddit.com/docs), React and TypeScript.

Built for the
<a href="https://redditgameofday2026.devpost.com/">Reddit game of the day 2026</a>
hackathon.


## Features

- Play against the AI (heuristics-based AI gameplay)
- Play against another person (must be in the queue for the same game to match)
- Leaderboard shows best times against the AI
- Human vs human games show in the weekly tournament board
- Gameplay has been carefully balanced to be fun but challenging
- Sounds for letter/tile actions, or when a game is won, lost or tied


## Rules

- Each player takes a turn and receives up to 5 letters from the shared pile
- You must place at least one letter on the board, or swap at least one letter,
per turn
- Each correctly placed tile scores +1
- Each incorrectly placed tile scores -1
- Each correctly completed word scores the number of letters in that word
