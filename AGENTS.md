# Instructions

## Project

This is Reddword, a competitive Reddit crossword game built with Devvit.


## Design notes

- Move complexity down where possible.
- Pass data structures instead of using private fields to improve determinism.


## Libraries

Make use of:
- Vercel's AI SDK
- Prisma for the ORM


## Forms

- Only use one component per row for form components (1 column).
- The alert (for errors) should be at the top of the form.


## Data model

Don't use @default in the Prisma schema file except for created date/time
fields. Defaults should be implemented in the code.

Use model classes to abstract data calls, never call Prisma functions directly
from service-level code.


## Tree structure

Notable Next.js project dirs:
- src
  - client
    - components: React components
    - services: service classes
    - types: most types used across the client
  - server
    - models: model classes
    - services: service classes
      - batch: batch execution
      - generating: all services that generate with AI
    - types: most types used across the server


## Style

Use backtick quotes when writing long text, especially prompts.
Code and comments should be max 80 chars across.


## List of do's

- Do write your specs to the docs dir.
- Do write concise comments, try to make them single-line.


## List of dont's

- Don't try to do anything that would require secrets you don't have.
- Don't edit env files, ask the user to do this for you.
- Don't look in archived files, they are assumed to be irrelevant.
- Don't look in the data directory unless you have prompted confirmation.
- Don't write to this AGENTS.md file or the private-docs dir


## Vercel AI SDK

The optional/nullish types aren't used because Claude via OpenRouter has had an
issue with them.


## Terminology and game-play basics

Each game has a grid of tiles. Each player has an inventory of of up to 5
letters.

A letter can be dragged onto an empty tile, but not one already occupied. If a
letter was dragged onto a tile, then within the same turn, it can be dragged
back to the player's inventory or onto another empty tile.

At the end of each player's turn the letters they added are judged.

Full game-play rules are available in the specs.

Scoring:
- Each tile that gains a correct letter gives +1 point.
- Each crossword entry (an across or down clue answer) whose cells are all
  correctly filled pays +its length. Overlapping cells can count for both an
  across and a down entry.
- Every wrong letter ever reclaimed from the board is -1 point.


## Specs

Specs are under the docs directory.
