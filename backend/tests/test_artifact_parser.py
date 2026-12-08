"""Step 34: artifacts found in an answer that arrives in pieces."""

import pytest

from llamatch.artifact_parser import ArtifactParser, parse_attributes

ANSWER = (
    "Voici la page.\n\n"
    '<artifact id="art_page" type="html" title="Page « test »">\n'
    "<h1>Bonjour</h1>\n<p>a < b > c</p>\n"
    "</artifact>\n\nFini."
)


def run(pieces: list[str]) -> list[tuple]:
    """Parser events, with neighbouring text and delta pieces merged."""
    parser = ArtifactParser()
    events = []
    for piece in pieces:
        events += parser.feed(piece)
    events += parser.flush()
    merged: list[tuple] = []
    for kind, value in events:
        if kind in ("text", "delta") and merged and merged[-1][0] == kind:
            merged[-1] = (kind, merged[-1][1] + value)
        else:
            merged.append((kind, value))
    return [(k, v.attributes if hasattr(v, "attributes") else v) for k, v in merged]


EXPECTED = [
    ("text", "Voici la page.\n\n"),
    ("start", {"id": "art_page", "type": "html", "title": "Page « test »"}),
    ("delta", "\n<h1>Bonjour</h1>\n<p>a < b > c</p>\n"),
    ("end", False),
    ("text", "\n\nFini."),
]


def test_whole_answer_at_once():
    assert run([ANSWER]) == EXPECTED


@pytest.mark.parametrize("cut", range(1, len(ANSWER)))
def test_cut_in_two_at_every_position(cut):
    assert run([ANSWER[:cut], ANSWER[cut:]]) == EXPECTED


def test_one_character_at_a_time():
    assert run(list(ANSWER)) == EXPECTED


def test_several_artifacts_in_one_answer():
    answer = (
        'A <artifact id="a1" type="svg" title="Un"><svg/></artifact> B '
        "<artifact type='mermaid' title='Deux'>graph TD</artifact> C"
    )
    for pieces in ([answer], list(answer)):
        assert run(pieces) == [
            ("text", "A "),
            ("start", {"id": "a1", "type": "svg", "title": "Un"}),
            ("delta", "<svg/>"),
            ("end", False),
            ("text", " B "),
            ("start", {"type": "mermaid", "title": "Deux"}),
            ("delta", "graph TD"),
            ("end", False),
            ("text", " C"),
        ]


def test_a_tag_never_closed_ends_incomplete():
    answer = 'Début <artifact id="x" type="html" title="T"><h1>Jamais fini'
    for pieces in ([answer], list(answer)):
        assert run(pieces) == [
            ("text", "Début "),
            ("start", {"id": "x", "type": "html", "title": "T"}),
            ("delta", "<h1>Jamais fini"),
            ("end", True),
        ]


def test_an_opening_tag_cut_before_its_end_is_text():
    """The answer stops in the middle of the opening tag: nothing was started."""
    assert run(['Texte <artifact id="x" ty']) == [("text", 'Texte <artifact id="x" ty')]
    assert run(["Texte <arti"]) == [("text", "Texte <arti")]


def test_a_closing_tag_cut_at_the_end_is_content():
    assert run(["<artifact>abc</arti"]) == [
        ("start", {}),
        ("delta", "abc</arti"),
        ("end", True),
    ]


def test_self_closing_tag_is_a_mention():
    answer = 'Rappel : <artifact id="art_x" type="html" title="T" version="2" /> fin'
    for pieces in ([answer], list(answer)):
        assert run(pieces) == [
            ("text", "Rappel : "),
            ("mention", {"id": "art_x", "type": "html", "title": "T", "version": "2"}),
            ("text", " fin"),
        ]


@pytest.mark.parametrize(
    "text", ["<artifacts> au pluriel", "<artifact_x>", "a <b>gras</b>", "1 < 2", "<art"]
)
def test_other_text_is_left_alone(text):
    assert run([text]) == [("text", text)]
    assert run(list(text)) == [("text", text)]


def test_a_greater_than_sign_inside_quotes_does_not_end_the_tag():
    assert run(['<artifact title="a > b">x</artifact>']) == [
        ("start", {"title": "a > b"}),
        ("delta", "x"),
        ("end", False),
    ]


def test_an_endless_opening_tag_is_given_back_as_text():
    text = "<artifact " + "x" * 3000
    events = run([text])
    assert events == [("text", text)]


def test_attributes():
    assert parse_attributes(' ID="a" type=\'b\' title = "c d" id="ignored" flag') == {
        "id": "a",
        "type": "b",
        "title": "c d",
    }
