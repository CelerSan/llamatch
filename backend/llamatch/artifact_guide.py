"""Instructions given to the model about artifacts (step 34), added to the system prompt when
the conversation's « Artefacts » setting is on.

Written in English (models follow English instructions best); the model still answers in
the user's language. The marker on the first line lets the fake LLM notice them.
"""

from llamatch.artifact_stream import Known, artifacts_list

MARKER = "# Artifacts"

GUIDE = """# Artifacts

You can create artifacts: self-contained documents shown to the user beside the conversation \
(a web page, an image, a diagram, a chart, a table, a document, a program). Use one when the \
user asks for such a document, or when the content is long (more than about 15 lines), \
self-contained and likely to be reused or changed. Do not use one for a short answer, a short \
code snippet or an explanation: write those in your answer as usual.

Write an artifact directly in your answer, between these tags:

<artifact id="art_new1" type="html" title="Short title">
...the whole content...
</artifact>

Rules:
- `type` is one of: html, svg, mermaid, chartjs, vegalite, react, table, markdown, code.
- `title` is short and says what the artifact is, in the user's language.
- A new artifact gets a new id you invent (e.g. art_page1). To change an existing artifact, \
write it again in full with the SAME id: this makes its next version. Never write a partial \
content or "the rest is unchanged".
- Put only the content between the tags: no code block (```) around it, and never put the \
tags themselves in a code block.
- Before and after the artifact, say in one or two sentences what it is or what changed. \
Do not repeat its content in your answer.
- Past artifacts appear in the conversation as `<artifact id="…" type="…" title="…" \
version="…" />`: this only shows where they were. Never write that form yourself to create \
or change an artifact."""


def artifact_instructions(known: dict[str, Known]) -> str:
    """The guide, followed by the conversation's artifacts (id, type, title, latest version)."""
    if not known:
        return GUIDE
    return f"{GUIDE}\n\nArtifacts of this conversation:\n{artifacts_list(known)}"
