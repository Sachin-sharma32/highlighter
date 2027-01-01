"""Fast, zero-latency emotion/tone detector for audiobook narration.

Maps narrative text cues (fear, sadness, joy, anger, awe, whispered dialogue,
sarcasm/humor, questions, etc.) to concise natural-language `instruct` prompts
for Qwen3-TTS-12Hz-1.7B-CustomVoice.
"""

from __future__ import annotations

import re

# Concise audiobook-friendly instructions (stay natural, never cartoonish).
EMOTION_INSTRUCTIONS: dict[str, str] = {
    "calm": "Warm, clear, engaging audiobook narrator with natural pacing and subtle inflection.",
    "suspense": "Low, tense, suspenseful tone with measured pacing and a quiet sense of dread.",
    "sad": "Gentle, somber, melancholic tone, slightly slower with quiet emotional weight.",
    "joy": "Warm, bright, uplifting tone with lively energy and gentle enthusiasm.",
    "angry": "Firm, intense, urgent tone with sharp emphasis and controlled tension.",
    "wonder": "Reflective, awed, deeply appreciative tone with spacious, thoughtful pacing.",
    "whisper": "Soft, hushed, intimate voice, as if sharing a secret.",
    "wry": "Dry, witty, slightly skeptical conversational tone with crisp timing.",
    "urgent": "Brisk, focused, dramatic tone conveying immediacy and high stakes.",
    "dialogue": "Expressive, natural conversational tone as if speaking aloud to someone.",
}

_PATTERNS: list[tuple[str, re.Pattern[str], float]] = [
    (
        "whisper",
        re.compile(
            r"\b(whisper(?:ed|ing|s)?|hushed|murmur(?:ed|ing|s)?|under (?:his|her|their|my) breath|softly|secret(?:ly)?|tiptoed?)\b",
            re.I,
        ),
        2.4,
    ),
    (
        "suspense",
        re.compile(
            r"\b(afraid|fear(?:ful|ed)?|terrifi(?:ed|ying)|terror|horror|scared|frightened|dread|panic|shadow(?:s)?|darkness|creep(?:y|ing)|blood|scream(?:ed|ing|s)?|ghost|nightmare|monster|trembl(?:e|ed|ing)|danger|threat(?:en(?:ed|ing)?)?|sinister|ominous|haunt(?:ed|ing)?|chill|frozen|heart pounded|suddenly)\b",
            re.I,
        ),
        1.8,
    ),
    (
        "sad",
        re.compile(
            r"\b(sad(?:ly|ness)?|grief|mourn(?:ed|ing)?|tears?|cried|crying|wept|sobbed|heartbreak|heartbroken|lonely|loneliness|alone|loss|lost|dead|death|died|dying|funeral|grave|empty|sorrow|despair|regret|pain(?:ful)?|depression|depressed|hopeless|broken|farewell|goodbye)\b",
            re.I,
        ),
        1.7,
    ),
    (
        "angry",
        re.compile(
            r"\b(angry|anger|furious|rage|raged|screamed|shouted|yelled|hate(?:d|ful)?|disgust(?:ing|ed)?|horrible|cruel|violent|brutal|slam(?:med)?|curse(?:d)?|fury|outrage(?:d|ous)?|betray(?:ed|al)?|hostile|tyrant|absurd|pathetic|stupid)\b",
            re.I,
        ),
        1.6,
    ),
    (
        "joy",
        re.compile(
            r"\b(happy|happiness|joy(?:ful|ous)?|delight(?:ed|ful)?|laugh(?:ed|ing|ter|s)?|smil(?:e|ed|ing)|grin(?:ned|ning)?|cheer(?:ful|ed)?|excit(?:ed|ing|ement)|wonderful|amazing|celebrat(?:e|ed|ing)|love(?:d|s|ly)?|triumph|brilliant|bliss|warmth|relief|relieved|thrill(?:ed|ing)?)\b",
            re.I,
        ),
        1.6,
    ),
    (
        "wonder",
        re.compile(
            r"\b(universe|cosmos|stars?|galax(?:y|ies)|infinite|eternal|awe|majestic|miracle|sublime|beauty|beautiful|mystery|profound|breathtaking|extraordinary|evolution|origins?|grandeur|magnificent|vast)\b",
            re.I,
        ),
        1.4,
    ),
    (
        "wry",
        re.compile(
            r"\b(ironic(?:ally)?|irony|sarcas(?:m|tic)|ridiculous|laughable|supposedly|allegedly|curiously|strangely enough|of course|paradox|fallacy|nonsense|delusion|amusing|mock(?:ing)?|absurdly)\b",
            re.I,
        ),
        1.4,
    ),
    (
        "urgent",
        re.compile(
            r"\b(hurry|quickly|run|now!|immediately|emergency|stop!|watch out|escape|chase|sprint|rush(?:ed|ing)?|before it'?s too late|warning|alarm)\b",
            re.I,
        ),
        1.8,
    ),
]


def detect_emotion(text: string_like) -> tuple[str, str]:
    """Return `(emotion_label, instruct_prompt)` for a passage of text."""
    clean = (text or "").strip()
    if not clean:
        return ("calm", EMOTION_INSTRUCTIONS["calm"])

    scores: dict[str, float] = {}
    for label, pattern, weight in _PATTERNS:
        hits = len(pattern.findall(clean))
        if hits > 0:
            scores[label] = scores.get(label, 0.0) + hits * weight

    # Punctuation boosts for dramatic delivery.
    exclamations = clean.count("!")
    if exclamations >= 1:
        if "angry" in scores:
            scores["angry"] += 0.9 * exclamations
        elif "joy" in scores:
            scores["joy"] += 0.9 * exclamations
        elif "urgent" in scores:
            scores["urgent"] += 0.9 * exclamations
        else:
            scores["urgent"] = scores.get("urgent", 0.0) + 0.8

    if "..." in clean or "…" in clean:
        if "sad" in scores:
            scores["sad"] += 0.5
        else:
            scores["suspense"] = scores.get("suspense", 0.0) + 0.6

    # Quoted dialogue gets a slight conversational lift if no stronger emotion hit.
    if not scores and ('"' in clean or "“" in clean or "”" in clean):
        return ("dialogue", EMOTION_INSTRUCTIONS["dialogue"])

    if not scores:
        return ("calm", EMOTION_INSTRUCTIONS["calm"])

    best_label, best_score = max(scores.items(), key=lambda item: item[1])
    if best_score < 1.3:
        return ("calm", EMOTION_INSTRUCTIONS["calm"])

    return (best_label, EMOTION_INSTRUCTIONS[best_label])


string_like = str
