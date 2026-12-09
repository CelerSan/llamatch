"""Targeted changes of an artifact (step 38): instead of writing a long artifact again, the
model sends replacements

    <artifact_edit id="art_x"><old>exact text</old><new>its replacement</new></artifact_edit>

Each <old> must be found exactly once (in the text as the previous replacements left it):
otherwise nothing is changed and the error says which one and why, so the model can be asked
again (step 36b). The result becomes the artifact's next version.
"""

import re

from llamatch.i18n import t

PAIR = re.compile(r"<old>(.*?)</old>\s*<new>(.*?)</new>", re.DOTALL)
MAX_EDITS = 50


def _trim(text: str) -> str:
    """The line break models put after <old> and before </old> is not part of the text."""
    if text.startswith("\r\n"):
        text = text[2:]
    elif text.startswith("\n"):
        text = text[1:]
    if text.endswith("\r\n"):
        text = text[:-2]
    elif text.endswith("\n"):
        text = text[:-1]
    return text


def pairs_of(edit: str) -> list[tuple[str, str]]:
    return [(_trim(old), _trim(new)) for old, new in PAIR.findall(edit)]


def apply_edits(content: str, edit: str, version: int) -> tuple[str | None, str | None]:
    """(new content, None) or (None, the error in a sentence)."""
    pairs = pairs_of(edit)
    if not pairs:
        return None, t("artifacts.edit.empty")
    if len(pairs) > MAX_EDITS:
        return None, t("artifacts.edit.excess", max=MAX_EDITS)
    for number, (old, new) in enumerate(pairs, start=1):
        count = content.count(old) if old else 0
        if count == 0:
            return None, t("artifacts.edit.missing", number=number, version=version)
        if count > 1:
            return None, t("artifacts.edit.repeated", number=number, count=count, version=version)
        content = content.replace(old, new, 1)
    return content, None
