"""Visuals (step 36a): a diagram, an illustration or a small interactive widget the model
draws *in* its answer, between `<visual title="…">` and `</visual>`.

Unlike artifacts, a visual has no table and no versions: it is kept in the answer's text, in
a form only Llamatch writes,

    [[visual:Short title]]
    …SVG, an HTML fragment or Mermaid…
    [[/visual]]                  ([[/visual:incomplete]] when never closed or too long)

which the interface draws in an isolated frame. The model never sees that form: past visuals
are sent back to it as `<visual title="…" />` (without their content: a visual is not edited
in place, and the context stays small), a form the parser drops if a model copies it.
"""

import html
import re

MAX_VISUAL_CHARS = 100_000
MAX_TITLE = 80
END = "[[/visual]]"
END_INCOMPLETE = "[[/visual:incomplete]]"
BLOCK = re.compile(r"\[\[visual:([^\]\n]*)\]\]\n.*?\n\[\[/visual(?::incomplete)?\]\]", re.DOTALL)


def clean_title(value: str | None) -> str:
    title = " ".join((value or "").replace("[", " ").replace("]", " ").split())[:MAX_TITLE]
    return title or "visual"


def start(title: str) -> str:
    return f"\n\n[[visual:{title}]]\n"


def end(incomplete: bool) -> str:
    return f"\n{END_INCOMPLETE if incomplete else END}\n\n"


def safe_content(text: str) -> str:
    """Content that cannot end its block early."""
    return text.replace("[[/visual", "[[ /visual")


def for_model(text: str) -> str:
    """An answer as sent back to the model: each visual becomes `<visual title="…" />`."""
    return BLOCK.sub(lambda m: f'<visual title="{html.escape(m.group(1), quote=True)}" />', text)
