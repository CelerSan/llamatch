"""Languages of the messages Llamatch writes for people (step 33e).

The texts live in the same files as the interface's: locales/<code>/server.json (one folder per
language, found at start-up: adding a folder adds a language). They are written the i18next
way: "{{name}}" variables, plurals with "_one" / "_other" keys.

The language of a request comes from its Accept-Language header (the interface sends the
language chosen by the user): the first one Llamatch has; a header naming none of them gives
English; no header at all (curl, scripts) gives French, the reference language. It is kept
for the whole request (answers streamed included) in a context variable, so that any code can
call t() without being handed the request. A key missing from a language falls back to
English, then French. The server's own log is never translated."""

import json
import logging
import os
import re
from contextvars import ContextVar
from functools import lru_cache
from pathlib import Path
from typing import Any

from starlette.types import ASGIApp, Receive, Scope, Send

logger = logging.getLogger(__name__)

REFERENCE_LANGUAGE = "fr"
FALLBACK_LANGUAGE = "en"
NAMESPACE = "server"
# /locales in the containers; the project's locales/ folder otherwise.
DEFAULT_DIR = Path(__file__).resolve().parents[2] / "locales"

_language: ContextVar[str] = ContextVar("llamatch_language", default=REFERENCE_LANGUAGE)
_VARIABLE = re.compile(r"\{\{\s*(\w+)\s*\}\}")


def locales_dir() -> Path:
    return Path(os.environ.get("LLAMATCH_LOCALES_DIR") or DEFAULT_DIR)


def _flatten(data: dict[str, Any], prefix: str = "") -> dict[str, str]:
    flat: dict[str, str] = {}
    for key, value in data.items():
        name = f"{prefix}{key}"
        if isinstance(value, dict):
            flat.update(_flatten(value, f"{name}."))
        elif isinstance(value, str):
            flat[name] = value
    return flat


@lru_cache
def catalogs() -> dict[str, dict[str, str]]:
    """{language: {key: text}} of every language folder that has a meta.json."""
    found: dict[str, dict[str, str]] = {}
    root = locales_dir()
    for folder in sorted(root.glob("*/")) if root.is_dir() else []:
        if not (folder / "meta.json").is_file():
            continue
        path = folder / f"{NAMESPACE}.json"
        try:
            found[folder.name] = _flatten(json.loads(path.read_text("utf-8")))
        except FileNotFoundError:
            found[folder.name] = {}
        except ValueError:
            logger.warning("Invalid language file ignored: %s", path)
            found[folder.name] = {}
    if REFERENCE_LANGUAGE not in found:
        logger.warning("No French language file in %s: keys are shown instead", root)
    return found


def available() -> list[str]:
    return sorted(catalogs())


def current() -> str:
    return _language.get()


def set_language(language: str) -> None:
    _language.set(language)


def _plural_suffix(language: str, count: Any) -> str:
    """CLDR "one" for the languages Llamatch ships: 0 and 1 in French, 1 elsewhere."""
    try:
        number = float(count)
    except (TypeError, ValueError):
        return "_other"
    if language == "fr":
        return "_one" if 0 <= number < 2 else "_other"
    return "_one" if number == 1 else "_other"


def _lookup(language: str, key: str, count: Any) -> str | None:
    texts = catalogs().get(language, {})
    if count is not None:
        found = texts.get(key + _plural_suffix(language, count)) or texts.get(key + "_other")
        if found is not None:
            return found
    return texts.get(key)


def t(key: str, language: str | None = None, **variables: Any) -> str:
    """The text of `key` in the request's language (or `language`), variables filled in."""
    wanted = language or current()
    count = variables.get("count")
    for candidate in dict.fromkeys((wanted, FALLBACK_LANGUAGE, REFERENCE_LANGUAGE)):
        text = _lookup(candidate, key, count)
        if text is not None:
            break
    else:
        return key
    return _VARIABLE.sub(lambda m: str(variables.get(m.group(1), m.group(0))), text)


def from_header(header: str | None) -> str:
    """The language for an Accept-Language header (see the module's documentation)."""
    if header is None or not header.strip():
        return REFERENCE_LANGUAGE
    wishes: list[tuple[float, int, str]] = []
    for position, part in enumerate(header.split(",")):
        tag, _, params = part.strip().partition(";")
        weight = 1.0
        if params.strip().startswith("q="):
            try:
                weight = float(params.strip()[2:])
            except ValueError:
                weight = 0.0
        if tag and weight > 0:
            wishes.append((-weight, position, tag.strip().lower()))
    have = catalogs()
    for _, _, tag in sorted(wishes):
        for candidate in (tag, tag.split("-")[0]):
            if candidate in have:
                return candidate
    return FALLBACK_LANGUAGE


class LanguageMiddleware:
    """Sets the language of each HTTP request from its Accept-Language header."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            header = dict(scope["headers"]).get(b"accept-language")
            token = _language.set(from_header(header.decode("latin-1") if header else None))
            try:
                await self.app(scope, receive, send)
            finally:
                _language.reset(token)
            return
        await self.app(scope, receive, send)
