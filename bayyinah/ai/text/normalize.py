"""Arabic/English text normalisation that never loses the original.

Normalisation is used only for *matching*. Each normalised character keeps the
index of the original character it came from, so a match found in normalised
text maps back to the exact span the user wrote (and the UI highlights the
user's own words, diacritics included).

Steps (all reversible through the offset map):
* NFKC compatibility folding (e.g. presentation forms of Arabic letters).
* Remove tashkeel (harakat, sukun, shadda, dagger alef), tatweel, Quranic marks
  and zero-width / bidi control characters (also an evasion technique).
* Unify alef forms (أ إ آ ٱ -> ا), alef maqsura (ى -> ي), taa marbuta (ة -> ه),
  hamza carriers (ؤ -> و, ئ -> ي), Persian letters (ک -> ك, ی -> ي).
* Arabic-Indic and Persian digits -> ASCII digits.
* Arabic punctuation -> ASCII punctuation; Latin lower-case.
* Collapse emphatic letter repetition (عاجلللل -> عاجل, sooo -> soo).
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

_DIACRITICS = set(range(0x064B, 0x0653)) | {0x0670} | set(range(0x0653, 0x0660)) | set(range(0x06D6, 0x06EE))
_INVISIBLE = {0x200B, 0x200C, 0x200D, 0x200E, 0x200F, 0x2060, 0xFEFF, 0x061C} | set(range(0x202A, 0x202F))
_TATWEEL = 0x0640
_MAP = {
    "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ى": "ي", "ة": "ه", "ؤ": "و", "ئ": "ي",
    "ک": "ك", "ی": "ي", "ھ": "ه", "ۀ": "ه",
    "،": ",", "؛": ";", "؟": "?", "٪": "%", "٫": ".", "٬": ",",
}  # fmt: skip
for _i, _d in enumerate("٠١٢٣٤٥٦٧٨٩"):
    _MAP[_d] = str(_i)
for _i, _d in enumerate("۰۱۲۳۴۵۶۷۸۹"):
    _MAP[_d] = str(_i)

_AR_LETTER = re.compile(r"[ء-ي]")
_LATIN_LETTER = re.compile(r"[A-Za-z]")


@dataclass(frozen=True)
class NormalizedText:
    original: str
    text: str
    offsets: tuple[int, ...]  # offsets[i] = index in original of normalised char i

    def to_original_span(self, start: int, end: int) -> tuple[int, int]:
        if not self.offsets or start >= len(self.offsets):
            return (len(self.original), len(self.original))
        o_start = self.offsets[start]
        o_end = self.offsets[min(end, len(self.offsets)) - 1] + 1 if end > start else o_start
        # extend over trailing combining marks that were removed during normalisation
        while o_end < len(self.original) and ord(self.original[o_end]) in _DIACRITICS | {_TATWEEL}:
            o_end += 1
        return (o_start, o_end)


def normalize(text: str) -> NormalizedText:
    out: list[str] = []
    offs: list[int] = []
    prev = ""
    run = 0
    for idx, ch in enumerate(text):
        folded = unicodedata.normalize("NFKC", ch)
        for c in folded:
            cp = ord(c)
            if cp in _DIACRITICS or cp == _TATWEEL or cp in _INVISIBLE:
                continue
            c = _MAP.get(c, c)
            c = c.lower()
            if c.isspace():
                c = " "
                if prev == " ":
                    continue
            # collapse emphatic repetition
            if c == prev and c != " " and not c.isdigit():
                run += 1
                is_ar = bool(_AR_LETTER.match(c))
                if (is_ar and run >= 1 and _repeat_is_emphatic(text, idx)) or (not is_ar and run >= 2 and c.isalpha()):
                    continue
            else:
                run = 0
            out.append(c)
            offs.append(idx)
            prev = c
    # trim leading/trailing spaces while keeping text and offsets aligned
    lo, hi = 0, len(out)
    while lo < hi and out[lo] == " ":
        lo += 1
    while hi > lo and out[hi - 1] == " ":
        hi -= 1
    return NormalizedText(original=text, text="".join(out[lo:hi]), offsets=tuple(offs[lo:hi]))


def _repeat_is_emphatic(text: str, idx: int) -> bool:
    """Arabic letters may legitimately double only rarely in writing; treat a run of 3+ as emphasis."""
    ch = text[idx]
    j = idx
    count = 0
    while j >= 0 and text[j] == ch:
        count += 1
        j -= 1
    k = idx + 1
    while k < len(text) and text[k] == ch:
        count += 1
        k += 1
    return count >= 3


def detect_language(text: str) -> str:
    ar = len(_AR_LETTER.findall(text))
    la = len(_LATIN_LETTER.findall(text))
    total = ar + la
    if total < 3:
        return "unknown"
    if ar / total >= 0.8:
        return "ar"
    if la / total >= 0.8:
        return "en"
    return "mixed"


_SENT_SPLIT = re.compile(r"(?<=[.!?؟\n])\s+|\n+")


def sentences(text: str) -> list[tuple[int, int]]:
    """Sentence spans in the given (original) text."""
    spans: list[tuple[int, int]] = []
    start = 0
    for m in _SENT_SPLIT.finditer(text):
        end = m.start()
        if text[start:end].strip():
            spans.append((start, end))
        start = m.end()
    if text[start:].strip():
        spans.append((start, len(text)))
    return spans


def word_count(text: str) -> int:
    return len(re.findall(r"\w+", text))
