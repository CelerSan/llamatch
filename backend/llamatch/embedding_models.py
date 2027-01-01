"""Embedding models an administrator can add from the interface (after step 50).

Nothing is ever downloaded by itself: only a click in Administration > Embeddings does it, for
a model of a closed list (embedding_catalog.json). Each file is taken from Hugging Face at a
fixed revision and its SHA-256 is checked, so what runs here is exactly what was tested.
Stored in data/embeddings/<name>, beside the models put in the image when it was built."""

import asyncio
import hashlib
import importlib.util
import json
import logging
import shutil
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

import httpx

from llamatch import net_guard
from llamatch.config import get_settings
from llamatch.i18n import t

logger = logging.getLogger(__name__)

MODEL_FILE = "onnx/model.onnx"
PARTIAL = ".partial-"
HUB = "https://huggingface.co"
HUB_DOMAINS = ("huggingface.co", "hf.co")  # the files are served by other names of these
SPARE_SPACE = 500_000_000  # bytes left free on the disk after a download
MAX_REDIRECTS = 5


class ModelError(Exception):
    """The model cannot be added or removed (message shown to the user)."""


@dataclass(frozen=True)
class CatalogModel:
    name: str
    repo: str
    revision: str
    languages: str  # "multi" or "en"
    license: str
    pooling: str  # "MEAN" or "CLS": how the model sums up a text
    files: dict[str, tuple[int, str]]  # path → size, SHA-256

    @property
    def size(self) -> int:
        return sum(size for size, _ in self.files.values())


@lru_cache
def catalog() -> dict[str, CatalogModel]:
    """The models offered, in the order they are shown."""
    raw = json.loads((Path(__file__).parent / "embedding_catalog.json").read_text())
    models = {}
    for item in raw:
        files = {path: (size, digest) for path, (size, digest) in item["files"].items()}
        model = CatalogModel(**{**item, "files": files})
        models[model.name] = model
    return models


def can_run() -> bool:
    """False with an image built without any local model (EMBEDDING_MODEL=none)."""
    return importlib.util.find_spec("fastembed") is not None


def added_dir() -> Path:
    return get_settings().data_dir / "embeddings"


def _models_in(root: Path) -> list[str]:
    if not root.is_dir():
        return []
    return sorted(
        p.name for p in root.iterdir() if not p.name.startswith(".") and (p / MODEL_FILE).is_file()
    )


def included_models() -> list[str]:
    """Put in the image when it was built."""
    return _models_in(get_settings().embeddings_dir)


def installed_models() -> list[str]:
    included = included_models()
    return [*included, *(name for name in _models_in(added_dir()) if name not in included)]


def folder_of(name: str) -> Path | None:
    """None when it is not installed. The name is looked up in the lists, never used as a path
    given by a request."""
    if name in included_models():
        return get_settings().embeddings_dir / name
    return added_dir() / name if name in _models_in(added_dir()) else None


def remove(name: str) -> None:
    if name in included_models() or name not in _models_in(added_dir()):
        raise ModelError(t("embeddings.cannot_remove"))
    # Renamed first: never seen half removed.
    aside = added_dir() / f"{PARTIAL}removed-{name}"
    shutil.rmtree(aside, ignore_errors=True)
    (added_dir() / name).rename(aside)
    shutil.rmtree(aside)


def _allowed(url: httpx.URL) -> bool:
    return url.scheme == "https" and any(
        url.host == domain or url.host.endswith(f".{domain}") for domain in HUB_DOMAINS
    )


@dataclass
class Download:
    total: int
    done: int = 0
    error: str | None = None
    task: asyncio.Task | None = field(default=None, repr=False)

    @property
    def running(self) -> bool:
        return self.task is not None and not self.task.done()


class ModelDownloads:
    """One at a time. Kept in memory: a restart gives up the download under way."""

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.transport = transport  # tests
        self.items: dict[str, Download] = {}

    def clean(self) -> None:
        """At start-up: what an interrupted download left."""
        if added_dir().is_dir():
            for left in added_dir().glob(f"{PARTIAL}*"):
                shutil.rmtree(left, ignore_errors=True)

    def start(self, name: str) -> None:
        """Called from the event loop."""
        model = catalog().get(name)
        if model is None:
            raise ModelError(t("embeddings.unknown_model"))
        if not can_run():
            raise ModelError(t("embeddings.not_installed"))
        if name in installed_models():
            raise ModelError(t("embeddings.already_installed"))
        if any(item.running for item in self.items.values()):
            raise ModelError(t("embeddings.one_download"))
        added_dir().mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(added_dir()).free < model.size + SPARE_SPACE:
            raise ModelError(t("embeddings.no_space"))
        item = Download(total=model.size)
        item.task = asyncio.get_running_loop().create_task(self._run(model, item))
        self.items[name] = item

    async def cancel(self, name: str) -> None:
        """Stops it, or forgets its error."""
        item = self.items.pop(name, None)
        if item is not None and item.running:
            item.task.cancel()
            await asyncio.gather(item.task, return_exceptions=True)

    async def stop(self) -> None:
        for name in list(self.items):
            await self.cancel(name)

    async def _run(self, model: CatalogModel, item: Download) -> None:
        partial = added_dir() / f"{PARTIAL}{model.name}"
        try:
            shutil.rmtree(partial, ignore_errors=True)
            async with httpx.AsyncClient(
                transport=self.transport or net_guard.GuardedTransport(),
                timeout=httpx.Timeout(30.0),
                headers={"User-Agent": "llamatch"},
            ) as client:
                for path, (size, digest) in model.files.items():
                    await self._fetch(client, model, item, partial, path, size, digest)
            partial.rename(added_dir() / model.name)
            self.items.pop(model.name, None)
            logger.info("Embedding model %s added", model.name)
        except ModelError as exc:
            item.error = str(exc)
        except (httpx.HTTPError, OSError) as exc:
            logger.warning("Embedding model %s not downloaded: %r", model.name, exc)
            item.error = t("embeddings.download_failed")
        finally:
            shutil.rmtree(partial, ignore_errors=True)

    async def _fetch(
        self,
        client: httpx.AsyncClient,
        model: CatalogModel,
        item: Download,
        folder: Path,
        path: str,
        size: int,
        digest: str,
    ) -> None:
        target = folder / path
        target.parent.mkdir(parents=True, exist_ok=True)
        url = httpx.URL(f"{HUB}/{model.repo}/resolve/{model.revision}/{path}")
        for _ in range(MAX_REDIRECTS + 1):
            if not _allowed(url):
                raise ModelError(t("embeddings.download_failed"))
            async with client.stream("GET", url) as response:
                if response.is_redirect:
                    url = url.join(response.headers["location"])
                    continue
                response.raise_for_status()
                hasher, received = hashlib.sha256(), 0
                with target.open("wb") as file:
                    async for block in response.aiter_bytes(1 << 20):
                        received += len(block)
                        if received > size:
                            raise ModelError(t("embeddings.download_corrupt"))
                        await asyncio.to_thread(file.write, block)
                        hasher.update(block)
                        item.done += len(block)
                if received != size or hasher.hexdigest() != digest:
                    raise ModelError(t("embeddings.download_corrupt"))
                return
        raise ModelError(t("embeddings.download_failed"))
