# Crossword corpus

## Source and license

The bundled seed is derived from **Open English WordNet 2025**:

- Project: <https://github.com/globalwordnet/english-wordnet>
- Downloads and API: <https://en-word.net/>
- License: Creative Commons Attribution 4.0 International
  (<https://creativecommons.org/licenses/by/4.0/>)

The seed uses single-word alphabetic lemmas, definitions, usage examples, and
hypernym, antonym, and domain associations from distinct synsets. It contains 20,000 answers and
53,333 clues. Answers are
uppercase; clue text, difficulty (1-5), and category are stored with each entry.
Offensive terms, multiword forms, proper names, and answers outside 3-12 letters
are excluded. Selection is ranked with the CC-BY-SA-4.0 wordfreq English 25,000
list exported by Allison Parrish, derived from Robyn Speer's wordfreq project.

Open English WordNet is cited by its maintainers as:

> John P. McCrae, Alexandre Rademaker, Francis Bond, Ewa Rudnicka and
> Christiane Fellbaum (2019), English WordNet: 2019 Edition.

The generated `seed.json` combines CC-BY-4.0 WordNet-derived clues with a
CC-BY-SA-4.0 wordfreq-derived selection. The corpus data in `seed.json` is
provided under CC-BY-SA-4.0; application source code remains under its own
license. Keep this attribution with redistributions of the corpus or derived
clue data.

## Rebuild

The deterministic builder uses only Python's standard library:

```bash
curl -L https://en-word.net/static/english-wordnet-2025-json.zip \
  -o /tmp/opencode/english-wordnet-2025-json.zip
curl -L \
  https://raw.githubusercontent.com/aparrish/wordfreq-en-25000/main/wordfreq-en-25000-log.json \
  -o /tmp/opencode/wordfreq-en-25000-log.json
python3 tools/build-corpus.py /tmp/opencode/english-wordnet-2025-json.zip \
  /tmp/opencode/wordfreq-en-25000-log.json
```

It writes `src/server/services/corpus/seed.json`. The builder:

1. Normalizes and filters answers.
2. Replaces the answer in each definition with a blank.
3. Rejects short, overlong, duplicate, and highly overlapping clues.
4. Prefers clues from different categories and word senses.
5. Targets six clues for common answers, four for regular answers, three for
   uncommon answers, and two for specialist answers, using all distinct senses,
   examples, and lexical relations available for that answer.
6. Sorts answers and computes the corpus checksum used by Redis seeding.

The builder never creates complete crossword grids. Games are constructed at
runtime from the Redis-backed corpus.

## Redis representation

Devvit Redis does not provide plain sets. The corpus therefore uses sorted sets
with score zero for `corpus:answers`, `corpus:length:{length}`, and
`corpus:category:{category}`. Entry JSON lives at `corpus:entry:{answer}`.
`corpus:version` stores a manifest with status, version, count, checksum, and
seed timestamp.

A corpus must be `ready` before generation can read it. Seeding is split into
500-entry jobs so each request stays bounded. Existing byte-identical entries
are skipped. The final transaction publishes the ready manifest, making the
whole seed visible to generators at once.

## Add or update entries

`upsertCorpusEntries` in `src/server/services/corpus/store.ts` is the supported
runtime update mechanism. It:

- Normalizes answers to uppercase alphabetic characters.
- Requires 3-12 letters and at least one clue.
- Requires integer clue difficulties from 1 through 5.
- Normalizes category names for safe Redis keys.
- Rejects duplicate or insufficiently different clue text.
- Requires a corpus version greater than the current version.
- Writes changed entries and repairs answer, length, and category indexes in
  one transaction.

Updates never change already published daily games. They affect future
procedural generation. To replace an existing date deliberately, a moderator
must use the force regeneration action described in
`docs/daily-game-generation.md`.
