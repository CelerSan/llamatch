"""Application settings, read from LLAMATCH_* environment variables (and an optional .env file)."""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="LLAMATCH_", env_file=".env", extra="ignore")

    data_dir: Path = Path("/data")
    log_level: str = "INFO"
    host: str = "127.0.0.1"
    port: int = 8100

    # HTTPS served by Llamatch itself (production image: true; development: false, Vite does
    # HTTPS). Own certificate: both paths (inside the container); else a self-signed one is
    # created in <data>/tls/ for localhost, the machine and the extra names of tls_hosts
    # (comma-separated). Behind a reverse proxy doing HTTPS: false. See llamatch/tls.py.
    https: bool = False
    tls_cert_file: str = ""
    tls_key_file: str = ""
    tls_hosts: str = ""
    # Addresses whose X-Forwarded-For / X-Forwarded-Proto are believed (comma-separated): the
    # development relay or a reverse proxy on this machine by default.
    trusted_proxies: str = "127.0.0.1,::1"

    # Sessions: cookie lifetime in days, renewed on use.
    session_days: int = 30
    # Send the session cookie over HTTPS only (enable in production behind HTTPS).
    cookie_secure: bool = False
    # Extra origins allowed to send modifying requests (same-origin requests are always allowed).
    allowed_origins: list[str] = []

    # LLM providers: seconds allowed to connect, and to answer a short request
    # (connection test, list of models). Generous by default: a 35B model can be slow.
    llm_connect_timeout: float = 10.0
    llm_request_timeout: float = 30.0
    # Streamed answers: longest silence allowed between two pieces (the first one can be
    # long to come when a local model reads a big conversation).
    llm_stream_timeout: float = 300.0

    # Files sent with messages: largest file accepted, in megabytes, and longest side kept
    # (bigger photos are reduced before being stored and sent).
    max_upload_mb: int = 10
    # Largest export that can be imported, in megabytes (step 66).
    max_import_mb: int = 500
    max_image_side: int = 2048

    # API documentation (/docs and /openapi.json, open without logging in): a development tool,
    # turned off in the production image (LLAMATCH_API_DOCS=false in the root Dockerfile).
    api_docs: bool = True

    # Built frontend served by the backend (production image: /app/static); None in development
    # (Vite serves it).
    static_dir: Path | None = None

    # Tools (step 32a): rounds of calls per answer, seconds allowed to one call, longest result
    # sent back to the model (characters; beyond, it is cut with a note).
    tool_max_rounds: int = 8
    tool_timeout: float = 30.0
    tool_result_max_chars: int = 20_000
    # Seconds a call « sur confirmation » waits for the user's decision, then it is refused.
    tool_approval_timeout: float = 300.0
    # Seconds between two SSE comments while a call waits (so that no proxy closes the stream).
    sse_keep_alive: float = 15.0
    # MCP servers (step 32c): seconds for each try of the detection, seconds for a call
    # (connection included), longest answer read from a server (characters; beyond: error).
    mcp_detect_timeout: float = 3.0
    mcp_timeout: float = 30.0
    mcp_max_response_chars: int = 1_000_000

    # Outgoing addresses (step 33b, see llamatch/net_guard.py): true also refuses this machine
    # and the local network (an instance open to the Internet); cloud metadata addresses are
    # always refused.
    block_private_urls: bool = False

    # Web pages added to the documents of a workspace (step 44): any user types these addresses,
    # so this machine and the local network are refused unless this is true.
    documents_allow_private_urls: bool = False

    # First-run setup (step 33b): the code asked to create the first administrator. Empty: a
    # random one is written in the server's log at start-up while no account exists.
    setup_code: str = ""

    # Whisper models put in the image at build time (one folder per model, see Dockerfile).
    whisper_dir: Path = Path("/opt/whisper")
    # Same for the embedding model (step 45).
    embeddings_dir: Path = Path("/opt/embeddings")

    @property
    def database_path(self) -> Path:
        return self.data_dir / "llamatch.db"

    @property
    def database_url(self) -> str:
        return f"sqlite:///{self.database_path}"


@lru_cache
def get_settings() -> Settings:
    return Settings()
