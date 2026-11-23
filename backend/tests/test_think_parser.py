"""Step 13: the <think> parser, with the text cut at every possible place."""

from itertools import combinations

import pytest

from llamatch.llm.think import ThinkParser


def parse(chunks: list[str]) -> tuple[str, str, list[str]]:
    """Feeds `chunks` one by one; returns (reasoning, content, order of the kinds)."""
    parser = ThinkParser()
    pieces = []
    for chunk in chunks:
        pieces += parser.feed(chunk)
    pieces += parser.flush()
    reasoning = "".join(text for kind, text in pieces if kind == "reasoning")
    content = "".join(text for kind, text in pieces if kind == "content")
    assert all(text for _, text in pieces), "no empty piece"
    return reasoning, content, [kind for kind, _ in pieces]


def cuts_at_every_place(text: str):
    """The text in one piece, cut once anywhere, cut twice anywhere, and char by char."""
    yield [text]
    for i in range(1, len(text)):
        yield [text[:i], text[i:]]
    for i, j in combinations(range(1, len(text)), 2):
        yield [text[:i], text[i:j], text[j:]]
    yield list(text)


CASES = [
    # (stream, expected reasoning, expected answer)
    ("<think>\nJe réfléchis.\n</think>\n\nVoici la réponse.", "Je réfléchis.", "Voici la réponse."),
    ("<think>a<b et c</thin d</think>Fin", "a<b et c</thin d", "Fin"),
    ("  \n<think>Hmm</think>  Oui ", "Hmm", "Oui "),
    ("<think>\n\n</think>\n\nRéponse seule", "", "Réponse seule"),
    ("<think>Pas fini, coupé au mili", "Pas fini, coupé au mili", ""),
    ("Une réponse sans réflexion.", "", "Une réponse sans réflexion."),
    ("Je parle de <think> et </think> ici.", "", "Je parle de <think> et </think> ici."),
    ("<thi", "", "<thi"),
    ("<think>r1</think><think>r2</think>c", "r1r2", "c"),
    ("<think>x</think>Ligne 1\n\nLigne 2", "x", "Ligne 1\n\nLigne 2"),
]


@pytest.mark.parametrize(("stream", "reasoning", "content"), CASES)
def test_every_cut(stream, reasoning, content):
    count = 0
    for chunks in cuts_at_every_place(stream):
        got_reasoning, got_content, kinds = parse(chunks)
        assert (got_reasoning, got_content) == (reasoning, content), chunks
        # The reasoning always comes before the answer.
        assert kinds == sorted(kinds, key=lambda k: k != "reasoning"), chunks
        count += 1
    assert count > len(stream)


def test_reasoning_is_streamed_before_the_block_ends():
    parser = ThinkParser()
    assert parser.feed("<think>Je ") == [("reasoning", "Je")]
    assert parser.feed("pense</th") == [("reasoning", " pense")]
    assert parser.feed("ink>\n\nOui") == [("content", "Oui")]
    assert parser.flush() == []


def test_split_tag_is_not_shown_while_undecided():
    parser = ThinkParser()
    assert parser.feed("<th") == []
    assert parser.feed("ink>") == []
    assert parser.feed("idée<") == [("reasoning", "idée")]
    assert parser.feed("/think>") == []
    assert parser.feed("Réponse") == [("content", "Réponse")]


def test_whitespace_inside_the_answer_is_kept():
    _, content, _ = parse(["<think>r</think>", "Bonjour", " ", " ", "le monde", "\n"])
    assert content == "Bonjour  le monde\n"
