#!/usr/bin/env python3
"""Build the bundled WordRush corpus from Open English WordNet JSON.

Usage:
  python3 tools/build-corpus.py /path/to/english-wordnet-2025-json.zip \
      /path/to/wordfreq-en-25000-log.json

The output is deterministic and contains no generated crossword grids.
"""

from __future__ import annotations

import json
import math
import re
import sys
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

VERSION = 2
TARGET_ANSWERS = 20_000
ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "src/server/services/corpus/seed.json"

CATEGORIES = {
    "adj.all": "qualities",
    "adj.pert": "qualities",
    "adj.ppl": "qualities",
    "adv.all": "qualities",
    "noun.act": "actions",
    "noun.animal": "animals",
    "noun.artifact": "objects",
    "noun.attribute": "qualities",
    "noun.body": "body",
    "noun.cognition": "mind",
    "noun.communication": "communication",
    "noun.event": "events",
    "noun.feeling": "emotions",
    "noun.food": "food",
    "noun.group": "groups",
    "noun.location": "places",
    "noun.motive": "mind",
    "noun.object": "objects",
    "noun.person": "people",
    "noun.phenomenon": "nature",
    "noun.plant": "plants",
    "noun.possession": "possessions",
    "noun.process": "processes",
    "noun.quantity": "quantities",
    "noun.relation": "relations",
    "noun.shape": "shapes",
    "noun.state": "states",
    "noun.substance": "substances",
    "noun.time": "time",
    "noun.Tops": "general",
    "verb.body": "body",
    "verb.change": "changes",
    "verb.cognition": "mind",
    "verb.communication": "communication",
    "verb.competition": "competition",
    "verb.consumption": "consumption",
    "verb.contact": "contact",
    "verb.creation": "creation",
    "verb.emotion": "emotions",
    "verb.motion": "motion",
    "verb.perception": "perception",
    "verb.possession": "possessions",
    "verb.social": "social",
    "verb.stative": "states",
    "verb.weather": "weather",
}

BLOCKED = {
    "anal", "anus", "arse", "ass", "bastard", "bitch", "boob", "breast",
    "clitoris", "cock", "crap", "cunt", "damn", "dildo", "dope", "fuck",
    "genital", "hell", "homo", "hooker", "horny", "kill", "killer", "nazi",
    "nigger", "nipple", "penis", "piss", "porn", "porno", "prostitute",
    "rape", "rapist", "rectum", "scrotum", "semen", "sex", "sexy", "shit",
    "slut", "sperm", "testicle", "testis", "titty", "vagina", "vomit", "whore",
}


def clean_text(value: str) -> str:
    value = unicodedata.normalize("NFKC", value)
    value = value.replace("‘", "'").replace("’", "'")
    value = value.replace("“", '"').replace("”", '"')
    value = re.sub(r"\s+", " ", value).strip()
    return value


def answer_form(word: str) -> bool:
    return (
        3 <= len(word) <= 12
        and word.isascii()
        and word.isalpha()
        and word[0].islower()
        and word.lower() not in BLOCKED
    )


def clue_text(word: str, definition: str) -> str | None:
    text = re.sub(r"^\([^)]*\)\s*", "", clean_text(definition))
    pattern = re.compile(r"\b" + re.escape(word) + r"(?:'s|s)?\b", re.I)
    text = pattern.sub("_____", text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) < 16 or len(text) > 180:
        return None
    if len(word) >= 4 and re.search(re.escape(word), text, re.I):
        return None
    if text.count("_____") > 2:
        return None
    if len(text) > 150:
        text = text[:147].rsplit(" ", 1)[0].rstrip(" ,;:") + "..."
    return text


def tokens(text: str) -> set[str]:
    stop = {
        "a", "an", "and", "are", "as", "at", "be", "by", "for", "from",
        "in", "is", "it", "of", "on", "or", "that", "the", "to", "with",
    }
    return {
        item for item in re.findall(r"[a-z]+", text.lower())
        if item not in stop
    }


def diverse(existing: list[dict], candidate: dict) -> bool:
    words = tokens(candidate["text"])
    if len(words) < 3:
        return False
    for clue in existing:
        other = tokens(clue["text"])
        union = words | other
        score = len(words & other) / len(union) if union else 1
        if score >= 0.72:
            return False
    return True


def difficulty_for(index: int, total: int, text: str, category: str) -> int:
    value = 1 + min(3, math.floor(index * 4 / max(1, total)))
    if len(text) > 120:
        value += 1
    if category in {"cognition", "communication", "qualities", "relations"}:
        value += 1
    return max(1, min(5, value))


def build(archive: Path, frequency_path: Path | None = None) -> dict:
    frequency: dict[str, float] = {}
    if frequency_path is not None:
        rows = json.loads(frequency_path.read_text(encoding="utf-8"))
        frequency = {word: value for word, value in rows}
    synsets: dict[str, dict] = {}
    with zipfile.ZipFile(archive) as source:
        for name in source.namelist():
            if name.startswith("entries-"):
                continue
            if not (name.startswith("noun.") or name.startswith("verb.") or
                    name.startswith("adj.") or name.startswith("adv.")):
                continue
            category = CATEGORIES.get(name.removesuffix(".json"))
            if category is None:
                continue
            for synset, record in json.loads(source.read(name)).items():
                synsets[synset] = {"category": category, "record": record}

        candidates = []
        for name in sorted(source.namelist()):
            if not name.startswith("entries-"):
                continue
            for word, parts in json.loads(source.read(name)).items():
                if not answer_form(word):
                    continue
                senses = []
                for part, record in parts.items():
                    for sense in record.get("sense", []):
                        synset = synsets.get(sense["synset"])
                        if synset is not None:
                            senses.append((part, synset))
                if not senses:
                    continue
                clues = []
                seen = set()
                categories = set()
                for index, (part, synset) in enumerate(senses):
                    record = synset["record"]
                    definitions = [
                        item for item in record.get("definition", [])
                        if isinstance(item, str)
                    ]
                    examples = [
                        item for item in record.get("example", [])
                        if isinstance(item, str)
                    ]
                    for definition in [*definitions, *examples]:
                        text = clue_text(word, definition)
                        if text is None or text in seen:
                            continue
                        clue = {
                            "text": text,
                            "difficulty": difficulty_for(
                                index, len(senses), text, synset["category"]
                            ),
                            "category": synset["category"],
                        }
                        if not diverse(clues, clue):
                            continue
                        clues.append(clue)
                        seen.add(text)
                        categories.add(synset["category"])
                for sense_index, (_, synset) in enumerate(senses):
                    for hypernym in synset["record"].get("hypernym", [])[:4]:
                        parent = synsets.get(hypernym)
                        if parent is None:
                            continue
                        for member in parent["record"].get("members", []):
                            if (
                                not isinstance(member, str)
                                or not re.fullmatch(r"[a-z ]+", member)
                                or len(member) > 30
                                or member == word
                                or re.search(
                                    r"\b" + re.escape(word) + r"\b", member
                                )
                            ):
                                continue
                            text = f"A kind of {member}"
                            clue = {
                                "text": text,
                                "difficulty": difficulty_for(
                                    len(senses) + sense_index,
                                    len(senses) * 2,
                                    text,
                                    parent["category"],
                                ),
                                "category": parent["category"],
                            }
                            if text not in seen and diverse(clues, clue):
                                clues.append(clue)
                                seen.add(text)
                            break
                for relation, prefix in [
                    ("antonym", "The opposite of "),
                    ("domain_topic", "In the field of "),
                ]:
                    for related in synset["record"].get(relation, [])[:2]:
                        target = synsets.get(related)
                        if target is None:
                            continue
                        for member in target["record"].get("members", []):
                            if (
                                not isinstance(member, str)
                                or not re.fullmatch(r"[a-z ]+", member)
                                or len(member) > 30
                                or member == word
                                or re.search(
                                    r"\b" + re.escape(word) + r"\b", member
                                )
                            ):
                                continue
                            text = prefix + member
                            clue = {
                                "text": text,
                                "difficulty": difficulty_for(
                                    len(senses) + sense_index,
                                    len(senses) * 2,
                                    text,
                                    target["category"],
                                ),
                                "category": target["category"],
                            }
                            if text not in seen and diverse(clues, clue):
                                clues.append(clue)
                                seen.add(text)
                            break
                if not clues:
                    continue
                count = len(senses)
                rank = frequency.get(word)
                if rank is not None and rank > -9.2:
                    wanted, tier = 6, 0
                elif rank is not None and rank > -11.5:
                    wanted, tier = 4, 1
                elif rank is not None and rank > -13.8:
                    wanted, tier = 3, 2
                elif count >= 5:
                    wanted, tier = 4, 1
                elif count >= 3:
                    wanted, tier = 3, 2
                else:
                    wanted, tier = 2, 3
                selected = []
                used_categories = set()
                for clue in clues:
                    if clue["category"] not in used_categories:
                        selected.append(clue)
                        used_categories.add(clue["category"])
                    if len(selected) == wanted:
                        break
                for clue in clues:
                    if len(selected) == wanted:
                        break
                    if clue not in selected:
                        selected.append(clue)
                candidates.append({
                    "answer": word.upper(),
                    "clues": selected,
                    "_rank": (
                        -frequency.get(word, -100.0),
                        tier,
                        -count,
                        -len(categories),
                        len(word),
                        word,
                    ),
                })

    candidates.sort(key=lambda entry: entry["_rank"])
    chosen = []
    per_length = defaultdict(int)
    for entry in candidates:
        length = len(entry["answer"])
        if per_length[length] >= 4_000:
            continue
        chosen.append({"answer": entry["answer"], "clues": entry["clues"]})
        per_length[length] += 1
        if len(chosen) == TARGET_ANSWERS:
            break
    chosen.sort(key=lambda entry: entry["answer"])
    if len(chosen) < 10_000:
        raise RuntimeError(
            f"Only {len(chosen)} usable answers; expected at least 10,000"
        )
    return {
        "version": VERSION,
        "source": {
            "name": "Open English WordNet 2025",
            "url": "https://en-word.net/",
            "license": "CC-BY-4.0",
            "frequency": "wordfreq English 25,000 (CC-BY-SA-4.0)",
        },
        "entries": chosen,
    }


def main() -> None:
    if len(sys.argv) not in (2, 3):
        raise SystemExit(__doc__)
    frequency = Path(sys.argv[2]) if len(sys.argv) == 3 else None
    corpus = build(Path(sys.argv[1]), frequency)
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    encoded = json.dumps(corpus, separators=(",", ":"))
    OUTPUT.write_text(encoded, encoding="utf-8")
    clues = sum(len(entry["clues"]) for entry in corpus["entries"])
    print(
        f"Wrote {len(corpus['entries'])} answers and {clues} clues to {OUTPUT}"
    )


if __name__ == "__main__":
    main()
