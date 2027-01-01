"""Embeddings (step 45): vectors that place texts of close meaning near one another.

Computed on this machine (fastembed, with the model put in the image when it was built, or one
an administrator added: llamatch/embedding_models.py) or by an
OpenAI-compatible server (POST /v1/embeddings)."""

import json
import logging
import math
import os
import threading
from typing import Any, Protocol

import anyio

from llamatch.embedding_models import MODEL_FILE, catalog, folder_of, included_models
from llamatch.i18n import t
from llamatch.llm.openai_compat import OpenAICompatClient, ProviderError

logger = logging.getLogger(__name__)

BATCH = 16  # passages computed at once

# Similarity of texts without any link, and of a question and its answer: it does not mean the
# same with every model. Measured with the models of embedding_catalog.json, on questions and
# short passages; also found by the name when a server computes them ("bge-m3:latest"…).
SCALES = (
    ("e5", (0.78, 0.9)),  # places all texts close together
    ("bge-m3", (0.35, 0.7)),
    ("bge-", (0.5, 0.78)),
    ("nomic-embed", (0.5, 0.78)),
    ("arctic-embed", (0.1, 0.55)),
    ("minilm", (0.15, 0.6)),
)

_models: dict[str, Any] = {}  # loaded once, kept for the life of the server
_lock = threading.Lock()


class EmbeddingError(Exception):
    """The vectors cannot be computed (message shown to the user)."""


class Embedder(Protocol):
    key: str  # tells the models apart: vectors of two models cannot be compared
    # Similarity of two texts that have nothing in common, and of a question and its answer.
    scale: tuple[float, float]

    async def passages(self, texts: list[str]) -> list[list[float]]: ...

    async def query(self, text: str) -> list[float]: ...

    async def aclose(self) -> None: ...


def prefixes(model: str) -> tuple[str, str]:
    """(before a passage, before a question): some models are trained with these words."""
    name = model.lower()
    if "e5" in name and "instruct" not in name:
        return "passage: ", "query: "
    if "nomic-embed-text" in name:
        return "search_document: ", "search_query: "
    if "arctic-embed" in name:
        return "", "query: "
    return "", ""


class NoEmbedder:
    """For a workspace whose documents are not indexed."""

    key = ""
    scale = (0.0, 1.0)

    async def passages(self, texts: list[str]) -> list[list[float]]:
        raise EmbeddingError(t("embeddings.choose_model"))

    async def query(self, text: str) -> list[float]:
        raise EmbeddingError(t("embeddings.choose_model"))

    async def aclose(self) -> None:
        pass


def similarity_scale(model: str) -> tuple[float, float]:
    """What to compare its similarities with (see SCALES)."""
    name = model.lower()
    return next((scale for part, scale in SCALES if part in name), (0.2, 0.7))


# --- on this machine ------------------------------------------------------------------------


def local_model() -> str | None:
    """The model used unless another is chosen: the one put in the image, if any."""
    return next(iter(included_models()), None)


def forget_model(name: str) -> None:
    """Frees the memory of a model that was removed."""
    with _lock:
        _models.pop(name, None)


def _load(name: str) -> Any:
    try:
        from fastembed import TextEmbedding
        from fastembed.common.model_description import ModelSource, PoolingType
    except ImportError as exc:
        raise EmbeddingError(t("embeddings.not_installed")) from exc
    with _lock:
        if name not in _models:
            folder = folder_of(name)
            if folder is None:
                raise EmbeddingError(t("embeddings.model_missing", model=name))
            full_name = f"llamatch/{name}"
            config = json.loads((folder / "config.json").read_text())
            known = catalog().get(name)
            TextEmbedding.add_custom_model(
                model=full_name,
                pooling=getattr(PoolingType, known.pooling if known else "MEAN"),
                normalization=True,
                sources=ModelSource(hf=full_name),  # never used: local files only
                dim=config.get("hidden_size") or config["n_embd"],
                model_file=MODEL_FILE,
            )
            _models[name] = TextEmbedding(
                model_name=full_name,
                specific_model_path=str(folder),
                local_files_only=True,
                # Half of the processor: the rest of the machine stays usable meanwhile.
                threads=max(1, (os.cpu_count() or 2) // 2),
            )
            logger.info("Embedding model %s loaded", name)
        return _models[name]


class LocalEmbedder:
    def __init__(self, model: str) -> None:
        self.model = model
        self.key = f"local:{model}"
        self.scale = similarity_scale(model)
        self.before_passage, self.before_query = prefixes(model)

    async def passages(self, texts: list[str]) -> list[list[float]]:
        return await self._run([self.before_passage + text for text in texts])

    async def query(self, text: str) -> list[float]:
        return (await self._run([self.before_query + text]))[0]

    async def aclose(self) -> None:
        """The model stays in memory: loading it takes seconds."""

    async def _run(self, texts: list[str]) -> list[list[float]]:
        def compute() -> list[list[float]]:
            model = _load(self.model)
            try:
                return [vector.tolist() for vector in model.embed(texts, batch_size=BATCH)]
            except Exception as exc:  # onnxruntime errors
                logger.exception("Local embeddings failed")
                raise EmbeddingError(t("embeddings.local_failed")) from exc

        return await anyio.to_thread.run_sync(compute)


# --- by a server ----------------------------------------------------------------------------


class ApiEmbedder:
    """`who`: "provider:3", or "api:2" for a server that only computes embeddings."""

    def __init__(self, client: OpenAICompatClient, who: str, model: str) -> None:
        self.client = client
        self.model = model
        self.key = f"{who}:{model}"
        self.scale = similarity_scale(model)
        self.before_passage, self.before_query = prefixes(model)

    async def passages(self, texts: list[str]) -> list[list[float]]:
        return await self._run([self.before_passage + text for text in texts])

    async def query(self, text: str) -> list[float]:
        return (await self._run([self.before_query + text]))[0]

    async def aclose(self) -> None:
        await self.client.aclose()

    async def _run(self, texts: list[str]) -> list[list[float]]:
        try:
            vectors = await self.client.embeddings(self.model, texts)
        except ProviderError as exc:
            raise EmbeddingError(exc.message) from exc
        return [_unit(vector) for vector in vectors]


def _unit(vector: list[float]) -> list[float]:
    """Of length 1, as the similarity score expects (servers do not all do it)."""
    length = math.sqrt(sum(v * v for v in vector))
    if not vector or not math.isfinite(length) or length == 0:
        raise EmbeddingError(t("embeddings.invalid"))
    return [v / length for v in vector]
