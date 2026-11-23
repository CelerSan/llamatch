import json

import pytest
from httpx import ASGITransport, AsyncClient

from fake_llm.app import FakeSettings, create_app


@pytest.fixture
async def client():
    """In-memory fake LLM (no port opened), with no delay between chunks."""
    app = create_app(FakeSettings(chunk_delay=0, slow_interval=0.01, slow_duration=0.05))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://fake/v1") as c:
        yield c


def parse_sse(text: str) -> tuple[list[dict], bool]:
    """Returns the decoded `data:` events and whether the final `data: [DONE]` was received."""
    events, done = [], False
    for block in text.split("\n\n"):
        if not block.strip():
            continue
        assert block.startswith("data: "), f"unexpected SSE line: {block!r}"
        data = block[len("data: ") :]
        if data == "[DONE]":
            done = True
        else:
            assert not done, "event received after [DONE]"
            events.append(json.loads(data))
    return events, done


def collect(events: list[dict], field: str) -> str:
    return "".join(e["choices"][0]["delta"].get(field, "") or "" for e in events if e["choices"])
