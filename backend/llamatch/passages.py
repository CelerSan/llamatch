"""Cuts the text of a document into passages (step 45), the pieces that are searched and given
to the model.

Page markers written by llamatch/extraction ("--- Page 3 ---") and Markdown headings start a new
passage; a long section is cut at the end of a paragraph, else of a line, a sentence, a word. The
end of a passage is repeated at the start of the next one of its section (`overlap`), so that an
idea is not lost at a cut. Nothing but the page markers and blanks is left out."""

import re
from dataclasses import dataclass

DEFAULT_SIZE = 1000  # characters
DEFAULT_OVERLAP = 150
MIN_SIZE, MAX_SIZE = 200, 4000

PAGE_MARK = re.compile(r"--- (?:Page|Diapositive) (\d+) ---")
HEADING = re.compile(r"(#{1,6})\s+(\S.*)")
FENCE = re.compile(r"\s*(```|~~~)")
# Where a long section may be cut, best first: the cut is made after the match.
BREAKS = (
    re.compile(r"\n\s*\n"),
    re.compile(r"\n"),
    re.compile(r"[.!?…。！？]+[\"'»”)\]]*\s+"),
    re.compile(r"\s+"),
)


@dataclass(frozen=True)
class Passage:
    text: str
    start: int  # its place in the text of the document
    page: int | None = None  # PDF page or slide
    heading: str = ""  # titles it is under: "Guide > Arrosage"


@dataclass
class _Section:
    start: int
    end: int
    page: int | None
    heading: str


def split_text(
    text: str,
    size: int = DEFAULT_SIZE,
    overlap: int = DEFAULT_OVERLAP,
    *,
    markdown: bool = False,
    pages: bool = False,
) -> list[Passage]:
    """`overlap` is at most half of `size`. `markdown`: "# …" lines are headings; `pages`: the
    page markers are read (they would be ordinary text in any other document)."""
    overlap = min(overlap, size // 2 - 1)
    found: list[Passage] = []
    for section in _merged(_sections(text, markdown, pages), size):
        for start, end in _cuts(text, section.start, section.end, size, overlap):
            piece = text[start:end]
            start += len(piece) - len(piece.lstrip())
            if piece.strip():
                found.append(Passage(piece.strip(), start, section.page, section.heading))
    return found


def _sections(text: str, markdown: bool, pages: bool) -> list[_Section]:
    sections: list[_Section] = []
    titles: list[tuple[int, str]] = []
    page: int | None = None
    fenced = False
    start = position = 0

    def close(end: int) -> None:
        if text[start:end].strip():
            path = " > ".join(title for _, title in titles)
            sections.append(_Section(start, end, page, path[:300]))

    for line in text.splitlines(keepends=True):
        stripped = line.strip()
        if pages and (mark := PAGE_MARK.fullmatch(stripped)):
            close(position)
            page, start = int(mark[1]), position + len(line)
        elif markdown and FENCE.match(line):
            fenced = not fenced
        elif markdown and not fenced and (heading := HEADING.fullmatch(stripped)):
            close(position)
            start, level = position, len(heading[1])
            titles = [t for t in titles if t[0] < level]
            titles.append((level, heading[2].strip(" #")))
        position += len(line)
    close(len(text))
    return sections


def _merged(sections: list[_Section], size: int) -> list[_Section]:
    """A very short section (a title alone, a two-line chapter) joins the next one of its page."""
    merged: list[_Section] = []
    for section in sections:
        last = merged[-1] if merged else None
        if (
            last is not None
            and last.page == section.page
            and last.end - last.start < size // 3
            and section.end - last.start <= size
        ):
            last.end = section.end
        else:
            merged.append(section)
    return merged


def _cuts(text: str, start: int, end: int, size: int, overlap: int) -> list[tuple[int, int]]:
    cuts = []
    while end - start > size:
        cut = _best_cut(text, start + size // 2, start + size)
        cuts.append((start, cut))
        # The next passage starts at a word, inside the overlap.
        back = cut - overlap
        word = re.compile(r"\s+").search(text, back, cut) if overlap else None
        start = word.end() if word and word.end() < cut else cut
    cuts.append((start, end))
    return cuts


def _best_cut(text: str, low: int, high: int) -> int:
    """The last good place to cut in text[low:high]; `high` when there is none."""
    for pattern in BREAKS:
        ends = [match.end() for match in pattern.finditer(text, low, high)]
        if ends:
            return ends[-1]
    return high
