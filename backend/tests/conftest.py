"""Shared fixtures. Every test gets its own temporary data folder: the real ./data is never used."""

import asyncio
import os
from pathlib import Path

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

# Must be set before any Llamatch settings are read. Nothing may ever be written there:
# test_isolation.py checks that this folder still does not exist at the end of the run.
FORBIDDEN_DATA_DIR = Path("/tmp/llamatch-tests-must-not-write-here")
os.environ["LLAMATCH_DATA_DIR"] = str(FORBIDDEN_DATA_DIR)

from llamatch.config import get_settings  # noqa: E402

SETUP_CODE = "test-setup-code"  # test-only


@pytest.fixture(autouse=True)
def data_dir(tmp_path, monkeypatch) -> Path:
    """Point LLAMATCH_DATA_DIR at a fresh temporary folder for each test."""
    path = tmp_path / "data"
    monkeypatch.setenv("LLAMATCH_DATA_DIR", str(path))
    # Tests talk plain HTTP: do not inherit the HTTPS-only cookie of the dev container.
    monkeypatch.setenv("LLAMATCH_COOKIE_SECURE", "false")
    monkeypatch.delenv("LLAMATCH_ALLOWED_ORIGINS", raising=False)
    # A known setup code (step 33b); test_security.py checks the random one too.
    monkeypatch.setenv("LLAMATCH_SETUP_CODE", SETUP_CODE)
    monkeypatch.delenv("LLAMATCH_BLOCK_PRIVATE_URLS", raising=False)
    # Never the Whisper models of the image (rule 5): tests put fake ones here if needed.
    monkeypatch.setenv("LLAMATCH_WHISPER_DIR", str(tmp_path / "whisper"))
    monkeypatch.setenv("LLAMATCH_EMBEDDINGS_DIR", str(tmp_path / "embeddings"))
    get_settings.cache_clear()
    yield path
    get_settings.cache_clear()


@pytest.fixture(autouse=True)
def artifacts_switch(request, monkeypatch):
    """Step 34 turns the « Artefacts » switch on for new conversations, which adds the
    artifact instructions to the system prompt. The tests of earlier steps check exactly what
    is sent to the model (history, system prompt, images…): they keep running as before, with
    the switch off. Tests marked `artifacts_on` (step 34 and later) get the real default."""
    if request.node.get_closest_marker("artifacts_on") is None:
        monkeypatch.setattr("llamatch.api.conversations.ARTIFACTS_ON_BY_DEFAULT", False)
        monkeypatch.setattr("llamatch.api.conversations.VISUALS_ON_BY_DEFAULT", False)
        monkeypatch.setattr("llamatch.api.conversations.CARDS_ON_BY_DEFAULT", False)


@pytest.fixture
async def app(data_dir):
    """A Llamatch app with its startup (migrations) run against the temporary database."""
    from llamatch.main import create_app

    application = create_app()
    # Provider calls never leave the test process (rule 5): see RoutingTransport.
    application.state.model_catalog.transport = RoutingTransport()
    async with application.router.lifespan_context(application):
        yield application


@pytest.fixture
async def client(app):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


@pytest.fixture
async def fake_llm():
    """In-memory fake LLM (see fake_llm/README.md): an httpx client on http://fake-llm/v1."""
    from fake_llm.app import FakeSettings, create_app

    fake_app = create_app(FakeSettings(chunk_delay=0, slow_interval=0.01, slow_duration=0.05))
    async with AsyncClient(
        transport=ASGITransport(app=fake_app), base_url="http://fake-llm/v1"
    ) as c:
        yield c


@pytest.fixture
def db_session(app):
    """A database session on the temporary test database (migrations already applied)."""
    from sqlmodel import Session

    with Session(app.state.engine) as session:
        yield session


# --- accounts and logged-in clients (rule 12) ---------------------------------

TEST_PASSWORD = "test-password-123"  # test-only, never a real password


def create_account(app, username: str, role: str = "user", password: str = TEST_PASSWORD):
    from sqlmodel import Session

    from llamatch.models import Role
    from llamatch.users import create_user

    with Session(app.state.engine) as session:
        return create_user(
            session,
            username=username,
            display_name=username.capitalize(),
            password=password,
            role=Role(role),
        )


def new_client(app) -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


async def log_in(client: AsyncClient, app, username: str, role: str) -> AsyncClient:
    create_account(app, username, role)
    response = await client.post(
        "/api/auth/login", json={"username": username, "password": TEST_PASSWORD}
    )
    assert response.status_code == 200, response.text
    return client


@pytest.fixture
async def admin_client(app):
    async with new_client(app) as c:
        yield await log_in(c, app, "admin", "admin")


@pytest.fixture
async def user_client(app):
    async with new_client(app) as c:
        yield await log_in(c, app, "alice", "user")


@pytest.fixture
async def other_user_client(app):
    async with new_client(app) as c:
        yield await log_in(c, app, "bob", "user")


# --- fake network for LLM providers -------------------------------------------


class StreamingASGITransport(httpx.AsyncBaseTransport):
    """Like httpx.ASGITransport, but the response body arrives piece by piece while the
    application produces it (httpx's own transport waits for the whole body), and closing
    the response tells the application that the client went away (http.disconnect)."""

    def __init__(self, app) -> None:
        self.app = app

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        body = await request.aread()
        chunks: asyncio.Queue[bytes | None] = asyncio.Queue()
        started: asyncio.Future = asyncio.get_running_loop().create_future()
        disconnected = asyncio.Event()
        request_sent = False

        async def receive():
            nonlocal request_sent
            if not request_sent:
                request_sent = True
                return {"type": "http.request", "body": body, "more_body": False}
            await disconnected.wait()
            return {"type": "http.disconnect"}

        async def send(message):
            if message["type"] == "http.response.start":
                started.set_result(message)
            elif message["type"] == "http.response.body" and message.get("body"):
                await chunks.put(message["body"])

        async def run():
            try:
                await self.app(scope, receive, send)
            except Exception as exc:
                if not started.done():
                    started.set_exception(exc)
            finally:
                await chunks.put(None)

        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": request.method,
            "scheme": request.url.scheme,
            "path": request.url.path,
            "raw_path": request.url.raw_path.split(b"?")[0],
            "query_string": request.url.query,
            "root_path": "",
            "headers": [(k.lower(), v) for k, v in request.headers.raw],
            "server": (request.url.host, request.url.port or 80),
            "client": ("127.0.0.1", 50000),
        }
        task = asyncio.create_task(run())
        await asyncio.wait([started, task], return_when=asyncio.FIRST_COMPLETED)
        if not started.done():
            await chunks.put(None)
            started.set_exception(RuntimeError("the application sent no response"))
        start = started.result()

        class Body(httpx.AsyncByteStream):
            async def __aiter__(self):
                while (chunk := await chunks.get()) is not None:
                    yield chunk

            async def aclose(self) -> None:
                disconnected.set()
                try:
                    await asyncio.wait_for(asyncio.shield(task), 5)
                except TimeoutError:
                    task.cancel()

        return httpx.Response(start["status"], headers=start.get("headers", []), stream=Body())


class RoutingTransport(httpx.AsyncBaseTransport):
    """Answers provider calls by host name, without any real network access:
    fake-llm → in-memory fake LLM; unreachable → connection refused; slow → timeout;
    locked → 401; anything else → connection refused."""

    def __init__(self, fake_settings=None) -> None:
        from fake_llm.app import FakeSettings
        from fake_llm.app import create_app as create_fake

        settings = fake_settings or FakeSettings(
            chunk_delay=0, slow_interval=0.01, slow_duration=0.05
        )
        self.fake = StreamingASGITransport(create_fake(settings))
        self.chat_requests: list[dict] = []  # bodies sent to /chat/completions
        self.speech_requests: list[dict] = []  # bodies sent to /audio/speech
        self.native_requests: list[dict] = []  # bodies sent to Anthropic / Gemini (step 30)
        self.calls = 0

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        self.calls += 1
        host = request.url.host
        if host == "fake-llm":
            if request.url.path.endswith("/chat/completions"):
                import json

                self.chat_requests.append(json.loads(await request.aread()))
            if request.url.path.endswith("/audio/speech"):
                import json

                self.speech_requests.append(json.loads(await request.aread()))
            if request.url.path.endswith(("/messages", ":streamGenerateContent")):
                import json

                self.native_requests.append(
                    {
                        "path": request.url.path,
                        "headers": dict(request.headers),
                        "body": json.loads(await request.aread()),
                    }
                )
            return await self.fake.handle_async_request(request)
        if host == "slow":
            raise httpx.ReadTimeout("timed out", request=request)
        if host == "locked":
            return httpx.Response(401, json={"error": {"message": "invalid key"}})
        raise httpx.ConnectError("connection refused", request=request)
