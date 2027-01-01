"""How the documents of a workspace are cut and searched (steps 45 and 46): stored in
Workspace.settings["documents"]."""

from dataclasses import asdict, dataclass

import httpx
from sqlmodel import Session

from llamatch.crypto import SecretBox
from llamatch.embeddings import (
    ApiEmbedder,
    Embedder,
    EmbeddingError,
    LocalEmbedder,
    NoEmbedder,
    local_model,
)
from llamatch.i18n import t
from llamatch.llm.base import ProviderError
from llamatch.llm.catalog import can_use_model, client_for
from llamatch.models import EmbeddingServer, Provider, ProviderType, User, Workspace
from llamatch.passages import DEFAULT_OVERLAP, DEFAULT_SIZE

LOCAL, PROVIDER, API, NONE = "local", "provider", "api", "none"
AUTO, ON_DEMAND = "auto", "tool"


@dataclass(frozen=True)
class DocumentSettings:
    # Who computes the embeddings: this machine (`model`: None for the one of the image), a
    # provider, a server of Administration > Embeddings, or nobody (documents are then kept but
    # not searched).
    engine: str = NONE
    provider_id: int | None = None
    server_id: int | None = None
    model: str | None = None
    chunk_size: int = DEFAULT_SIZE
    chunk_overlap: int = DEFAULT_OVERLAP
    # Search (step 46): most passages returned, and the lowest score kept (0 to 1).
    results: int = 6
    min_score: float = 0.25
    # In a conversation (step 48): "auto", searched for every question; "tool", when the model
    # asks for it.
    use: str = AUTO

    @property
    def local_name(self) -> str | None:
        return self.model or local_model()

    @property
    def index_key(self) -> str | None:
        """Changes when the documents must be indexed again; None: not indexed."""
        who = {
            LOCAL: self.local_name and f"local:{self.local_name}",
            PROVIDER: f"provider:{self.provider_id}:{self.model}",
            API: f"api:{self.server_id}:{self.model}",
        }.get(self.engine)
        return who and f"{who}|{self.chunk_size}|{self.chunk_overlap}"


def load(workspace: Workspace) -> DocumentSettings:
    """By default, the model of the image when it holds one."""
    stored = (workspace.settings or {}).get("documents")
    if not isinstance(stored, dict):
        return DocumentSettings(engine=LOCAL if local_model() else NONE)
    known = {k: v for k, v in stored.items() if k in DocumentSettings.__dataclass_fields__}
    return DocumentSettings(**known)


def save(workspace: Workspace, settings: DocumentSettings) -> None:
    workspace.settings = {**(workspace.settings or {}), "documents": asdict(settings)}


def server_embedder(
    server: EmbeddingServer, box: SecretBox, transport: httpx.AsyncBaseTransport | None = None
) -> ApiEmbedder:
    try:
        client = client_for(server.base_url, server.api_key_encrypted, box, transport)
    except ProviderError as exc:
        raise EmbeddingError(exc.message) from exc
    return ApiEmbedder(client, f"api:{server.id}", server.model)


def make_embedder(
    db: Session,
    user_id: int,
    settings: DocumentSettings,
    box: SecretBox,
    transport: httpx.AsyncBaseTransport | None = None,
) -> Embedder:
    """NoEmbedder when the documents are not indexed. Raises EmbeddingError when the provider cannot
    be used (deleted, disabled, model no longer allowed to this user…)."""
    if settings.engine == LOCAL:
        return LocalEmbedder(settings.local_name) if settings.local_name else NoEmbedder()
    if settings.engine == API:
        server = db.get(EmbeddingServer, settings.server_id) if settings.server_id else None
        if server is None:
            raise EmbeddingError(t("embeddings.provider_unavailable"))
        return server_embedder(server, box, transport)
    if settings.engine != PROVIDER:
        return NoEmbedder()
    provider = db.get(Provider, settings.provider_id) if settings.provider_id else None
    user = db.get(User, user_id)
    model = settings.model or ""
    if provider is None or not provider.enabled or user is None:
        raise EmbeddingError(t("embeddings.provider_unavailable"))
    if provider.type != ProviderType.OPENAI_COMPATIBLE:
        raise EmbeddingError(t("embeddings.provider_type"))
    if not can_use_model(db, user, provider.id, model):
        raise EmbeddingError(t("chat.model_forbidden"))
    try:
        client = client_for(provider.base_url, provider.api_key_encrypted, box, transport)
    except ProviderError as exc:
        raise EmbeddingError(exc.message) from exc
    return ApiEmbedder(client, f"provider:{provider.id}", model)
