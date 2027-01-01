"""Web pages added to the documents of a workspace (step 44): download, then main text only.

The page is read once, when asked (and when « Rafraîchir » is clicked): nothing else on it is
loaded (images, scripts…). Its address is checked by net_guard.PinnedTransport."""

import asyncio
import re
from dataclasses import dataclass
from urllib.parse import unquote, urlsplit, urlunsplit

import httpx

from llamatch.config import get_settings
from llamatch.extraction import extract
from llamatch.i18n import t
from llamatch.net_guard import PinnedTransport, unreachable_message

MAX_URL = 2000
MAX_REDIRECTS = 5
TIMEOUT = 30.0  # seconds without an answer
TOTAL_TIMEOUT = 90.0
HTML_TYPES = ("text/html", "application/xhtml+xml")
HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; Llamatch)",
    "Accept": "text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.8,*/*;q=0.5",
}


class PageError(ValueError):
    """The page cannot be read (message shown to the user)."""


@dataclass(frozen=True)
class Page:
    title: str
    text: str
    mime_type: str
    size: int  # bytes downloaded


def clean_url(url: str) -> str:
    """The address, checked and without its #fragment. "https://" is added when missing.
    Raises PageError."""
    url = url.strip()
    if "://" not in url:
        url = f"https://{url}"
    try:
        parts = urlsplit(url)
        host, _ = parts.hostname, parts.port  # a wrong port raises ValueError
    except ValueError as exc:
        raise PageError(t("documents.page_url")) from exc
    if (
        parts.scheme.lower() not in ("http", "https")
        or not host
        or parts.username is not None  # a password would be kept in clear and shown
        or len(url) > MAX_URL
        or re.search(r"[\s\x00-\x1f]", url)
    ):
        raise PageError(t("documents.page_url"))
    return urlunsplit(parts._replace(fragment=""))


async def fetch_page(url: str, transport: httpx.AsyncBaseTransport | None = None) -> Page:
    """Raises PageError. `transport`: the tests' own, instead of the network."""
    settings = get_settings()
    limit = settings.max_upload_mb * 1024 * 1024
    transport = transport or PinnedTransport(settings.documents_allow_private_urls)
    try:
        async with (
            asyncio.timeout(TOTAL_TIMEOUT),
            # trust_env=False: a proxy of the environment would resolve the names itself.
            httpx.AsyncClient(
                transport=transport,
                trust_env=False,
                follow_redirects=True,
                max_redirects=MAX_REDIRECTS,
                timeout=TIMEOUT,
                headers=HEADERS,
            ) as client,
            client.stream("GET", url) as response,
        ):
            if response.status_code != 200:
                raise PageError(t("documents.page_status", status=response.status_code))
            data = bytearray()
            async for piece in response.aiter_bytes():
                data += piece
                if len(data) > limit:
                    raise PageError(t("attachments.too_big", max=settings.max_upload_mb))
            media_type = response.headers.get("content-type", "").split(";")[0].strip().lower()
            encoding = response.charset_encoding
    except (TimeoutError, httpx.TimeoutException) as exc:
        raise PageError(t("documents.page_timeout")) from exc
    except httpx.TooManyRedirects as exc:
        raise PageError(t("documents.page_redirects")) from exc
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        raise PageError(unreachable_message(exc, t("documents.page_unreachable"))) from exc
    return await asyncio.to_thread(read_page, bytes(data), media_type, encoding, url)


def read_page(data: bytes, media_type: str, encoding: str | None, url: str) -> Page:
    """The title and main text of what was downloaded. Raises PageError or ExtractionError."""
    if media_type in HTML_TYPES or (
        not media_type and data.lstrip()[:15].lower().startswith((b"<!doctype html", b"<html"))
    ):
        title, text = main_text(_decoded(data, encoding), url)
        mime_type = "text/html"
    else:  # a PDF or a text file behind the address
        found = extract(data, name_from(url))
        if found is None:
            raise PageError(t("documents.page_type"))
        title, text, mime_type = "", found.text, found.mime_type
    if not text.strip():
        raise PageError(t("documents.page_empty"))
    return Page(title or name_from(url), text.strip(), mime_type, len(data))


def _decoded(data: bytes, encoding: str | None) -> str | bytes:
    """Decoded with the encoding the server names; without one, trafilatura finds it."""
    if encoding:
        try:
            return data.decode(encoding, errors="replace")
        except LookupError:
            pass
    return data


# Footnote marks ("[9]", taken for the citations of an answer) and « [modifier] » links of wikis.
NOISE = [
    "//*[contains(@class, 'mw-editsection')]",
    "//sup[contains(@class, 'reference')]",
]


def main_text(html: str | bytes, url: str) -> tuple[str, str]:
    """(title, main text in Markdown), without menus, comments and advertisements."""
    # Imported here: a running server without the library works until it is restarted.
    import trafilatura

    metadata = trafilatura.extract_metadata(html, default_url=url)
    text = trafilatura.extract(
        html,
        url=url,
        output_format="markdown",
        include_tables=True,
        include_comments=False,
        favor_recall=True,
        prune_xpath=NOISE,
    )
    title = " ".join((metadata.title or "").split()) if metadata else ""
    return title[:300], text or ""


def name_from(url: str) -> str:
    parts = urlsplit(url)
    last = unquote(parts.path.rstrip("/").rsplit("/", 1)[-1])
    return (last or parts.hostname or url)[:300]
