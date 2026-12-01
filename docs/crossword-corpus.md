# Crossword corpus

## Sources and license

The bundled seed uses two sources:

- **Open Crossword Bank 1.0.2** — AI-assisted clues reviewed by the source
  author. The word and clue data is dedicated to **CC0-1.0**.
  <https://github.com/tamino-martinius/node-open-crossword-bank>
- **wordfreq English 25,000** — frequency metadata derived from wordfreq and
  distributed by Allison Parrish under **CC-BY-SA-4.0**.
  <https://github.com/aparrish/wordfreq-en-25000>

Raw dictionary definitions are not imported or shown to players. The current
seed contains 14,969 answers and 38,994 reviewed clues.
Answers are uppercase; every entry stores independent answer and clue ratings.
Because the seed includes wordfreq-derived metadata, redistribute the corpus
data under CC-BY-SA-4.0 and retain these attributions; application source code
remains under its own license.

## Entry model

```ts
type CrosswordEntry = {
  answer: string;
  familiarity: number; // 1-5
  frequency: number; // wordfreq Zipf, 0 when unknown
  clues: {
    text: string;
    difficulty: number; // 1-5
    category: string;
  }[];
};
```

`frequency` is `log10(frequency per billion words)`. The exported wordfreq
values are natural-log frequency fractions, so the builder converts them with
`value / ln(10) + 9`. Missing words receive frequency `0`, never an invented
frequency.

Categories describe clue style: `description`, `context`, or `association`.
They are used for puzzle-level diversity, not as semantic labels.

## Answer familiarity scoring

Answer familiarity measures recognition by a casual player. It does not measure
spelling difficulty or how well a word fits a grid.

```text
F = frequency band from wordfreq Zipf
U = usage band from the source bank's frequency tier
R = recognition band
P = complexity penalty

familiarity = clamp(round(0.70F + 0.20U + 0.10R - P), 1, 5)
```

| Band            | Rule                                                 |
| --------------- | ---------------------------------------------------- |
| `F = 5`         | Zipf >= 6.0                                          |
| `F = 4`         | Zipf >= 4.5                                          |
| `F = 3`         | Zipf >= 3.0                                          |
| `F = 2`         | Zipf >= 1.5                                          |
| `F = 1`         | Zipf < 1.5 or missing                                |
| `U = 4,3,2,1,1` | Source frequency tiers 1, 2, 3, 4, 5                 |
| `R = F`         | Frequency is known                                   |
| `R = 2`         | Frequency is missing; recognition stays conservative |
| `P = 0.5`       | Answer has 9-10 letters                              |
| `P = 1.0`       | Answer has 11-12 letters                             |

Rounding is half-up with a small epsilon so Python and TypeScript agree at
floating-point boundaries. Reviewers may lower familiarity for specialist,
archaic, or culturally narrow vocabulary; they may not raise it without
evidence of casual-player recognition.

## Clue difficulty scoring

Clue difficulty is independent of answer familiarity. A familiar answer can
have a hard clue, and a less familiar answer can have a direct clue.

| Rating | Meaning                                                  |
| ------ | -------------------------------------------------------- |
| 1      | Direct, concrete, common wording; little inference       |
| 2      | Straightforward but needs common knowledge or context    |
| 3      | Less obvious association or one inferential step         |
| 4      | Indirect association, broader context, or multiple steps |
| 5      | Challenging lateral or abstract association              |

Imported clues retain the source bank's reviewed rating. Reviewers assign new
ratings by the table above, never by copying the answer's familiarity score.

## Difficulty tiers and selection gates

| Tier   | Answer familiarity | Extra answer gate | Clue difficulty |
| ------ | ------------------ | ----------------- | --------------- |
| Easy   | 4-5                | Zipf >= 3.0       | 1-2             |
| Medium | 3-4                | None              | 2-4             |
| Hard   | 1-3                | None              | 3-5             |

The generator filters answers first and clues second. It never falls back to an
answer outside the tier or a clue outside the clue band. Among eligible clues,
it chooses the rating nearest the tier target: Easy 1, Medium 3, Hard 5.

Answer ranking uses `familiarity * 100 + frequency * 10`; seeded randomness
breaks ties. A puzzle may not repeat an answer or clue text. One clue category
may supply at most 35% of entries, with a minimum cap of two entries.

Current cumulative seed coverage:

| Tier   | Eligible answers | Answers with a playable clue |
| ------ | ---------------- | ---------------------------- |
| Easy   | 2,459            | 2,364                        |
| Medium | 13,596           | 12,944                       |
| Hard   | 12,510           | 7,885                        |

The corpus exceeds the initial answer targets. Playable counts are smaller
because an answer must also have a clue in that tier's independent clue band.

## Clue validation and rejection

Every clue must pass all automated checks before insertion. These checks are
necessary but not sufficient: semantic accuracy and ambiguity still require
source review or reviewer approval.

### Structural checks

- Answer is 3-12 ASCII letters after normalization.
- Entry has 2-5 clues; 3-5 are preferred when the source provides them.
- Familiarity is an integer from 1 through 5.
- Frequency is finite and between 0 and 8.
- Clue difficulty is an integer from 1 through 5.
- Category normalizes to a nonempty key of at most 40 characters.

### Player-facing text checks

- Text is 8-140 characters and uses sentence case.
- Text ends with `.`, `?`, or `!`; a closing quote is allowed.
- Whitespace is collapsed and blank runs normalize to `_____`.
- At most one blank is allowed.
- Control characters, semicolons, angle brackets, square brackets, and curly
  brackets are rejected.
- Dictionary artifacts such as `e.g.`, `i.e.`, `etc.`, `cf.`, and `viz.` are
  rejected.
- The answer may not appear as a whole word for three-letter answers or as a
  substring for answers of four or more letters.
- Blocked offensive or explicit terms are rejected in answers and clues.

### Diversity checks

- Exact duplicate clue text is rejected case-insensitively.
- Content-token Jaccard overlap must be below `0.65` for every pair of clues
  belonging to the same answer.
- Stop words do not count toward overlap.
- A single-word synonym is accepted only when that synonym is also in the
  wordfreq list; obscure one-word synonyms are rejected.

### Semantic rejection criteria

Reject a clue when any of the following applies:

- It describes a different answer or sense.
- It is factually wrong, outdated, or misleading.
- It has multiple plausible answers of the same length without enough context.
- It relies on specialist terminology, obscure trivia, or an unexplained
  cultural reference.
- It is merely a reworded copy of another clue for the same answer.
- It gives away the answer through wording, a blank length, or a quotation.
- It is a raw dictionary definition rather than a casual player-facing clue.

Runtime updates through `upsertCorpusEntries` must contain reviewer-approved
clues. Automated validation cannot prove semantic correctness, so unreviewed
AI output must stay outside the production corpus.

## Redis representation

Devvit Redis does not provide plain sets. The corpus therefore uses sorted sets
with score zero for `corpus:answers`, `corpus:length:{length}`, and
`corpus:category:{category}`. Entry JSON lives at `corpus:entry:{answer}` and
includes `familiarity`, `frequency`, and the complete rated clue array.
`corpus:version` stores a manifest with status, version, count, checksum, and
seed timestamp.

A corpus must be `ready` before generation can read it. Seeding is split into
500-entry jobs so each request stays bounded. Existing byte-identical entries
are skipped. Replacing a seed also removes stale answers, length memberships,
and category memberships in bounded 500-answer cleanup batches. The final
transaction publishes the ready manifest, making the whole seed visible to
generators at once.

An interrupted `seeding` manifest is recoverable. The seed lock serializes
writers, so a new batch may take over a `seeding` manifest with a lower or
equal version (for example after a rollback). A `ready` manifest only accepts a
strictly higher version: editing the bundled seed without bumping its version
is reported and skipped, and the current corpus keeps serving games.

Corpus keys remain separate from `games:*` keys. Corpus updates affect future
procedural generation and never mutate an already published daily game.

## Rebuild

The deterministic builder uses only Python's standard library:

```bash
npm pack open-crossword-bank@1.0.2 --pack-destination /tmp/opencode
curl -L \
  https://raw.githubusercontent.com/aparrish/wordfreq-en-25000/main/wordfreq-en-25000-log.json \
  -o /tmp/opencode/wordfreq-en-25000-log.json
python3 tools/build-corpus.py \
  /tmp/opencode/wordfreq-en-25000-log.json \
  /tmp/opencode/open-crossword-bank-1.0.2.tgz
```

It writes `src/server/services/corpus/seed.json`. The builder normalizes clue
text, excludes non-word entries, applies the safety and diversity checks, keeps
only entries with at least two reviewed clues, scores familiarity, verifies the
cumulative tier targets, sorts answers, and computes the corpus checksum used by
Redis seeding.

## Add or update entries

`upsertCorpusEntries` in `src/server/services/corpus/store.ts` is the supported
runtime update mechanism. It:

- Normalizes answers and categories.
- Requires valid familiarity and frequency metadata.
- Requires 2-5 accurate, reviewer-approved, diverse clues.
- Rejects answer leakage and dictionary artifacts.
- Requires a corpus version greater than the current version.
- Writes changed entries and repairs answer, length, and category indexes in
  one transaction.

Updates never change already published daily games. To replace an existing date
deliberately, a moderator must use the force regeneration action described in
`docs/daily-game-generation.md`.
