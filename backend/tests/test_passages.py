"""Step 45: cutting a text into passages."""

import random
import re

import pytest

from llamatch.passages import split_text

SENTENCES = [
    "Le lama vit dans les Andes.",
    "Il porte de petites charges !",
    "Sait-on qu'il crache quand il est fâché ?",
    "Sa laine est douce, chaude et légère ; elle est tissée depuis des siècles.",
]


def long_text(paragraphs: int = 40) -> str:
    rng = random.Random(7)
    return "\n\n".join(
        " ".join(rng.choice(SENTENCES) for _ in range(rng.randint(1, 12)))
        for _ in range(paragraphs)
    )


def check_nothing_lost(text: str, passages, skipped: str = "") -> None:
    """Every character that is not blank is in a passage."""
    covered = [False] * len(text)
    for passage in passages:
        assert text[passage.start : passage.start + len(passage.text)] == passage.text
        for i in range(passage.start, passage.start + len(passage.text)):
            covered[i] = True
    lost = "".join(c for c, ok in zip(text, covered, strict=True) if not ok)
    assert re.sub(r"\s", "", lost) == re.sub(r"\s", "", skipped)


@pytest.mark.parametrize(
    ("size", "overlap"), [(200, 0), (200, 100), (500, 80), (1000, 150), (4000, 2000)]
)
def test_sizes_overlap_and_no_loss(size, overlap):
    text = long_text()
    passages = split_text(text, size, overlap)
    assert all(0 < len(p.text) <= size for p in passages)
    check_nothing_lost(text, passages)
    for before, after in zip(passages, passages[1:], strict=False):
        shared = before.start + len(before.text) - after.start
        assert shared <= overlap
        if overlap >= 80:
            assert shared > 0  # there is always a word to start from
            assert text[after.start - 1].isspace()  # never in the middle of a word


def test_paragraphs_are_kept_whole_when_they_fit():
    text = "\n\n".join(f"Paragraphe {n} : " + "mot " * 30 for n in range(10))
    for passage in split_text(text, 400, 0):
        assert passage.text.startswith("Paragraphe")


def test_a_text_without_any_blank_is_cut_anyway():
    text = "a" * 1050
    passages = split_text(text, 200, 50)
    assert max(len(p.text) for p in passages) == 200
    check_nothing_lost(text, passages)


def test_empty_and_short_texts():
    assert split_text(" \n\n ") == []
    assert [p.text for p in split_text("  Bonjour. ")] == ["Bonjour."]


def test_markdown_headings_start_a_passage_and_name_it():
    filler = "Une phrase assez longue pour remplir la section. " * 6
    text = f"# Guide\n\n{filler}\n\n## Arrosage\n\n{filler}\n\n# Annexe\n\n{filler}"
    passages = split_text(text, 400, 50, markdown=True)
    assert [p.heading for p in passages] == ["Guide", "Guide > Arrosage", "Annexe"]
    assert passages[1].text.startswith("## Arrosage")
    check_nothing_lost(text, passages)
    # Ordinary text: "#" means nothing (a Python comment…).
    assert {p.heading for p in split_text(text, 400, 50)} == {""}


def test_headings_inside_code_are_not_headings():
    text = "# Titre\n\n```python\n# commentaire\nx = 1\n```\n\nFin."
    assert [p.heading for p in split_text(text, markdown=True)] == ["Titre"]


def test_short_sections_are_joined():
    text = "# A\n\nun\n\n## B\n\ndeux\n\n## C\n\ntrois"
    assert [p.text for p in split_text(text, markdown=True)] == [text]


def test_the_page_of_a_pdf_is_kept():
    text = "--- Page 1 ---\nPremière page.\n\n--- Page 3 ---\n" + "Troisième page. " * 40
    passages = split_text(text, 300, 40, pages=True)
    assert passages[0].page == 1 and passages[0].text == "Première page."
    assert {p.page for p in passages[1:]} == {3}
    check_nothing_lost(text, passages, "--- Page 1 ------ Page 3 ---")
    assert split_text(text, 300, 40)[0].page is None
