# Game names

Each Reddword post is one game. At creation it gets a name that makes the game
easy to refer to and gives the post character. The name is not a theme label:
it suggests a personality, not what the crossword is about.

## Format

A name is `The <adjective> <role>`, for example `The Drowsy Cartographer`.
Adjectives and roles come from fixed lists in `src/server/core/name.ts`. A
collision fallback appends a short code, as in `The Drowsy Cartographer 4KQ`.

## Generation

- An adjective and a role are picked independently with an injectable random
  source, so generation is testable without luck.
- Names are claimed atomically in the Redis hash `reddword:names`, keyed by the
  lowercase name. A claim that loses the race is retried.
- Plain names are tried first; if none is free, coded names are tried. The
  generator fails loudly if every attempt collides.
- Moderators can enter their own name in the create form. It is claimed the
  same way, with a short code appended if it is already taken.
- The post title is `Reddword — <name> (<Difficulty>)`, and the name and
  difficulty are stored in `postData` so the game can refer to itself later.
- Posts created before this change have no `name` in their post data; they keep
  their existing title.
