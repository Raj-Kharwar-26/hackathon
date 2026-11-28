"""Verify numeric form suggestions against quantities actually spoken in the transcript."""
import re
from decimal import Decimal

UNITS = dict(zip("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(), range(20)))
UNITS.update(dict(zip("twenty thirty forty fifty sixty seventy eighty ninety".split(), range(20, 100, 10))))
UNITS.update({"एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पाँच": 5, "पांच": 5, "छह": 6,
              "सात": 7, "आठ": 8, "नौ": 9, "दस": 10, "बारह": 12, "बीस": 20, "पचास": 50, "डेढ़": Decimal("1.5")})
SCALES = {"thousand": 1000, "हजार": 1000, "हज़ार": 1000, "lakh": 100000, "lakhs": 100000,
          "लाख": 100000, "crore": 10000000, "करोड़": 10000000}
NUMBER = re.compile(r"\d+(?:,\d+)*(?:\.\d+)?")


def spoken_quantities(text):
    values = set()
    for section in re.split(r"[;!?\n]", text.casefold()):
        total = part = 0
        active = False
        # Match full Devanagari words, including dependent vowel signs.
        words = re.findall(r"\d+(?:,\d+)*(?:\.\d+)?|[\u0900-\u097f]+|[a-z]+", section)
        for word in [*words, ""]:
            if NUMBER.fullmatch(word):
                part += Decimal(word.replace(",", ""))
            elif word in UNITS:
                part += UNITS[word]
            elif word in {"hundred", "सौ"}:
                part = (part or 1) * 100
            elif word in SCALES:
                total += (part or 1) * SCALES[word]
                part = 0
            elif word == "and" and active:
                continue
            else:
                if active:
                    values.add(total + part)
                total = part = 0
                active = False
                continue
            active = True
    return values
