#!/usr/bin/env python3
"""Build the accessible WordRush corpus from reviewed crossword clues.

Usage:
  python3 tools/build-corpus.py \
      /path/to/wordfreq-en-25000-log.json \
      /path/to/open-crossword-bank-1.0.2.tgz

The output is deterministic and contains no generated crossword grids.
"""

from __future__ import annotations

import json
import math
import re
import sys
import tarfile
import unicodedata
from collections import defaultdict
from pathlib import Path

VERSION = 3
BANK_VERSION = "1.0.2"
ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "src/server/services/corpus/seed.json"

BLOCKED = {
    "anal", "anus", "arse", "ass", "bastard", "bitch", "boob", "breast",
    "clitoris", "cock", "crap", "cunt", "damn", "dildo", "dope", "fuck",
    "genital", "hell", "homo", "hooker", "horny", "kill", "killer", "nazi",
    "nigger", "nipple", "penis", "piss", "porn", "porno", "prostitute",
    "rape", "rapist", "rectum", "scrotum", "semen", "sex", "sexy", "shit",
    "slut", "sperm", "testicle", "testis", "titty", "vagina", "vomit", "whore",
}

STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in",
    "is", "it", "of", "on", "or", "that", "the", "to", "with",
}

ANSWER_RANGES = {
    "easy": (4, 5),
    "medium": (3, 4),
    "hard": (1, 3),
}

CLUE_RANGES = {
    "easy": (1, 2),
    "medium": (2, 4),
    "hard": (3, 5),
}

DICTIONARY_ARTIFACT = re.compile(
    r"[;<>\[\]{}]|\b(?:etc\.?|i\.e\.?|e\.g\.?|cf\.?|viz\.?)\b", re.I
)


def clean_text(value: str) -> str:
    value = unicodedata.normalize("NFKC", value)
    value = value.replace("‘", "'").replace("’", "'")
    value = value.replace("“", '"').replace("”", '"')
    return re.sub(r"\s+", " ", value).strip()


def normalize_clue(value: str) -> str:
    text = re.sub(r"_{3,}", "_____", clean_text(value))
    if text and text[0].islower():
        text = text[0].upper() + text[1:]
    if text and not re.search(r"[.!?][\"']?$", text):
        text += "."
    return text


def tokens(text: str) -> set[str]:
    return set(re.findall(r"[a-z]+", text.lower()))


def content_tokens(text: str) -> set[str]:
    return tokens(text) - STOP_WORDS


def diverse(left: str, right: str) -> bool:
    first = content_tokens(left)
    second = content_tokens(right)
    union = first | second
    if not union:
        return False
    return len(first & second) / len(union) < 0.65


def leaks_answer(answer: str, text: str) -> bool:
    lower = text.lower()
    if len(answer) >= 4:
        return answer in lower
    return re.search(r"\b" + re.escape(answer) + r"\b", lower) is not None


def valid_clue(
    answer: str,
    clue: dict,
    frequency: dict[str, float],
) -> bool:
    if clue.get("type") == "synonym":
        synonym = clue["text"].lower().rstrip(".")
        if len(tokens(synonym)) != 1 or synonym not in frequency:
            return False
    text = clue["text"]
    if not 8 <= len(text) <= 140:
        return False
    if any(
        ord(character) < 0x20 or ord(character) == 0x7f
        for character in text
    ):
        return False
    if DICTIONARY_ARTIFACT.search(text):
        return False
    if text.count("_____") > 1:
        return False
    if not re.search(r"[.!?][\"']?$", text):
        return False
    if not re.match(r"^[A-Z\"_']", text):
        return False
    if leaks_answer(answer, text):
        return False
    return not (tokens(text) & BLOCKED)


def add_clue(clues: list[dict], candidate: dict) -> None:
    if len(clues) >= 5:
        return
    if any(not diverse(candidate["text"], clue["text"]) for clue in clues):
        return
    clues.append(candidate)


def load_bank(path: Path) -> list[dict]:
    pattern = re.compile(
        r"package/src/data/en/enriched/len-\d+/tier-\d+\.ts"
    )
    entries: dict[str, dict] = {}
    with tarfile.open(path, "r:gz") as source:
        for member in source.getmembers():
            if not member.isfile() or pattern.fullmatch(member.name) is None:
                continue
            handle = source.extractfile(member)
            if handle is None:
                continue
            for line in handle.read().decode("utf-8").splitlines():
                text = line.strip().rstrip(",")
                if not text.startswith('{"id":'):
                    continue
                row = json.loads(text)
                word = row.get("word", "").lower()
                if word in entries:
                    raise RuntimeError(
                        f"Duplicate crossword bank answer: {word}"
                    )
                entries[word] = row
    return [entries[word] for word in sorted(entries)]


def load_frequency(path: Path) -> dict[str, float]:
    rows = json.loads(path.read_text(encoding="utf-8"))
    return {
        word: round(value / math.log(10) + 9, 4)
        for word, value in rows
        if isinstance(word, str) and word.isalpha()
    }


def frequency_rating(zipf: float) -> int:
    if zipf >= 6:
        return 5
    if zipf >= 4.5:
        return 4
    if zipf >= 3:
        return 3
    if zipf >= 1.5:
        return 2
    return 1


def usage_rating(tier: int) -> int:
    return {1: 4, 2: 3, 3: 2, 4: 1, 5: 1}[tier]


def familiarity(word: str, tier: int, frequency: dict[str, float]) -> int:
    zipf = frequency.get(word, 0)
    frequency_score = frequency_rating(zipf)
    usage_score = usage_rating(tier)
    recognition = frequency_score if zipf > 0 else 2
    penalty = (0.5 if len(word) >= 9 else 0) + (0.5 if len(word) >= 11 else 0)
    raw = (
        0.7 * frequency_score
        + 0.2 * usage_score
        + 0.1 * recognition
        - penalty
    )
    return max(1, min(5, math.floor(raw + 0.5 + 1e-9)))


def source_category(clue_type: str) -> str:
    if clue_type == "fill-blank":
        return "context"
    if clue_type == "synonym":
        return "association"
    return "description"


def answer_fits(entry: dict, difficulty: str) -> bool:
    minimum, maximum = ANSWER_RANGES[difficulty]
    if not minimum <= entry["familiarity"] <= maximum:
        return False
    return difficulty != "easy" or entry["frequency"] >= 3


def has_clue(entry: dict, difficulty: str) -> bool:
    minimum, maximum = CLUE_RANGES[difficulty]
    return any(
        minimum <= clue["difficulty"] <= maximum
        for clue in entry["clues"]
    )


def build(frequency_path: Path, bank_path: Path) -> dict:
    frequency = load_frequency(frequency_path)
    bank = load_bank(bank_path)
    chosen: list[dict] = []
    rejected: defaultdict[str, int] = defaultdict(int)

    for row in bank:
        word = row.get("word", "").lower()
        if not re.fullmatch(r"[a-z]{3,12}", word):
            rejected["form"] += 1
            continue
        if word in BLOCKED:
            rejected["blocked"] += 1
            continue
        if row.get("pos") == "other":
            rejected["non-word"] += 1
            continue

        clues: list[dict] = []
        for source_clue in row.get("clues", []):
            clue_type = source_clue.get("type", "")
            candidate = {
                "text": normalize_clue(source_clue.get("text", "")),
                "difficulty": source_clue.get("difficulty"),
                "category": source_category(clue_type),
            }
            if not isinstance(candidate["difficulty"], int):
                continue
            if not 1 <= candidate["difficulty"] <= 5:
                continue
            if not valid_clue(word, candidate, frequency):
                rejected["clue"] += 1
                continue
            add_clue(clues, candidate)

        if len(clues) < 2:
            rejected["reviewed-clues"] += 1
            continue
        chosen.append(
            {
                "answer": word.upper(),
                "familiarity": familiarity(word, row["freqTier"], frequency),
                "frequency": frequency.get(word, 0),
                "clues": clues,
            }
        )

    chosen.sort(key=lambda entry: entry["answer"])
    counts = {
        "answers": len(chosen),
        "easy": sum(answer_fits(entry, "easy") for entry in chosen),
        "medium": sum(answer_fits(entry, "medium") for entry in chosen),
        "hard": sum(answer_fits(entry, "hard") for entry in chosen),
        "easy-playable": sum(
            answer_fits(entry, "easy") and has_clue(entry, "easy")
            for entry in chosen
        ),
        "medium-playable": sum(
            answer_fits(entry, "medium") and has_clue(entry, "medium")
            for entry in chosen
        ),
        "hard-playable": sum(
            answer_fits(entry, "hard") and has_clue(entry, "hard")
            for entry in chosen
        ),
    }
    if (
        counts["answers"] < 10_000
        or counts["easy"] < 2_000
        or counts["medium"] < 5_000
        or counts["hard"] < 10_000
        or counts["easy-playable"] < 1_500
        or counts["medium-playable"] < 4_000
        or counts["hard-playable"] < 2_000
    ):
        raise RuntimeError(
            f"Insufficient accessible corpus: {counts}; {rejected}"
        )

    return {
        "version": VERSION,
        "source": {
            "name": "Open Crossword Bank",
            "version": BANK_VERSION,
            "url": (
                "https://github.com/tamino-martinius/"
                "node-open-crossword-bank"
            ),
            "license": "CC0-1.0",
            "frequency": "wordfreq English 25,000 (CC-BY-SA-4.0)",
        },
        "entries": chosen,
    }


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    corpus = build(Path(sys.argv[1]), Path(sys.argv[2]))
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps(corpus, separators=(",", ":")), encoding="utf-8"
    )
    clues = sum(len(entry["clues"]) for entry in corpus["entries"])
    print(
        f"Wrote {len(corpus['entries'])} answers and {clues} clues to {OUTPUT}"
    )


if __name__ == "__main__":
    main()
