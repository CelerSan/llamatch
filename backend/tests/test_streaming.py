"""Step 13: streamed chat answers turned into Llamatch events (no real network: rule 5)."""

import asyncio
import json
import time

import httpx
import pytest

from llamatch.llm.base import (
    ContentDelta,
    Done,
    Error,
    LLMProvider,
    ReasoningDelta,
    StreamEvent,
    Usage,
)
from llamatch.llm.openai_compat import OpenAICompatClient, Timeouts
from tests.conftest import RoutingTransport


def ask(text: str) -> list[dict]:
    return [{"role": "user", "content": text}]


async def collect(client: OpenAICompatClient, model: str, text: str, **params) -> list:
    return [event async for event in client.stream_chat(ask(text), model, params or None)]


def joined(events: list[StreamEvent], kind: type) -> str:
    return "".join(e.text for e in events if isinstance(e, kind))


def last(events: list[StreamEvent]):
    assert sum(isinstance(e, Done | Error) for e in events) == 1, "exactly one end event"
    assert isinstance(events[-1], Done | Error)
    return events[-1]


@pytest.fixture
async def fake_client():
    async with OpenAICompatClient("http://fake-llm/v1", transport=RoutingTransport()) as client:
        yield client


def test_openai_client_implements_the_provider_interface():
    assert issubclass(OpenAICompatClient, LLMProvider)
    assert {
        e.type for e in (ContentDelta(""), ReasoningDelta(""), Usage(), Done(), Error("", ""))
    } == {
        "content_delta",
        "reasoning_delta",
        "usage",
        "done",
        "error",
    }


# --- with the fake LLM ---------------------------------------------------------


async def test_echo_text_is_rebuilt_exactly(fake_client):
    text = "Bonjour, comment ça va ?  Très bien\tmerci !"
    events = await collect(fake_client, "fake-echo", text)
    assert joined(events, ContentDelta) == f"Écho : {text}"
    assert joined(events, ReasoningDelta) == ""
    assert sum(isinstance(e, ContentDelta) for e in events) > 3  # really in pieces
    assert last(events) == Done("stop")
    usage = next(e for e in events if isinstance(e, Usage))
    assert usage.completion_tokens > 0
    assert usage.total_tokens == usage.prompt_tokens + usage.completion_tokens


@pytest.mark.parametrize("params", [{}, {"reasoning_format": "deepseek"}])
async def test_thinker_reasoning_and_answer_are_separated(fake_client, params):
    events = await collect(fake_client, "fake-thinker", "Quelle heure est-il ?", **params)
    assert joined(events, ReasoningDelta) == (
        "L'utilisateur a écrit « Quelle heure est-il ? ». Je réfléchis étape par étape."
    )
    assert joined(events, ContentDelta) == (
        "Après réflexion, voici ma réponse à « Quelle heure est-il ? »."
    )
    kinds = [type(e) for e in events if isinstance(e, ContentDelta | ReasoningDelta)]
    first_content = kinds.index(ContentDelta)
    assert all(k is ReasoningDelta for k in kinds[:first_content])
    assert all(k is ContentDelta for k in kinds[first_content:])
    assert last(events) == Done("stop")


async def test_error_500_becomes_a_readable_error_event(fake_client):
    events = await collect(fake_client, "fake-echo", "#erreur500")
    assert len(events) == 1
    error = last(events)
    assert error.kind == "server"
    assert error.message == (
        "Le serveur du modèle a rencontré une erreur (code 500). "
        "Détail : Erreur simulée (#erreur500)."
    )


async def test_error_429_and_unknown_model(fake_client):
    error = last(await collect(fake_client, "fake-echo", "#erreur429"))
    assert error.kind == "rate_limit"
    assert error.message.startswith("Trop de requêtes")
    error = last(await collect(fake_client, "inconnu", "bonjour"))
    assert error.kind == "http"
    assert "introuvable (404)" in error.message and "inconnu" in error.message


async def test_lost_connection_keeps_received_text_then_errors(fake_client):
    events = await collect(fake_client, "fake-echo", "#coupure")
    assert joined(events, ContentDelta) == "Cette réponse va être coupée en plein milieu de la"
    error = last(events)
    assert error.kind == "interrupted"
    assert error.message == "La connexion avec le modèle a été coupée avant la fin de la réponse."


@pytest.mark.parametrize(
    ("host", "kind", "message"),
    [
        ("unreachable", "unreachable", "Le serveur ne répond pas à cette adresse."),
        ("slow", "timeout", "Délai dépassé : le modèle n'a rien envoyé pendant 300 secondes."),
        ("locked", "auth", "Clé API refusée. Détail : invalid key"),
    ],
)
async def test_connection_problems(host, kind, message):
    async with OpenAICompatClient(f"http://{host}/v1", transport=RoutingTransport()) as client:
        error = last(await collect(client, "fake-echo", "bonjour"))
    assert (error.kind, error.message) == (kind, message)


# --- protocol details (scripted server) ----------------------------------------


def sse(*chunks: object) -> bytes:
    lines = [c if isinstance(c, str) else f"data: {json.dumps(c)}" for c in chunks]
    return ("\n\n".join(lines) + "\n\n").encode()


def delta(finish_reason: str | None = None, **fields) -> dict:
    return {"choices": [{"index": 0, "delta": fields, "finish_reason": finish_reason}]}


def scripted(body: bytes, seen: list | None = None) -> OpenAICompatClient:
    def handler(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(json.loads(request.content))
        return httpx.Response(200, content=body, headers={"content-type": "text/event-stream"})

    return OpenAICompatClient("http://scripted/v1", transport=httpx.MockTransport(handler))


async def test_request_body_and_reserved_params():
    seen: list = []
    client = scripted(sse(delta(content="ok"), delta("stop"), "data: [DONE]"), seen)
    params = {"temperature": 0.2, "model": "pirate", "stream": False, "messages": []}
    events = [e async for e in client.stream_chat(ask("salut"), "vrai-modele", params)]
    assert last(events) == Done("stop")
    body = seen[0]
    assert body["model"] == "vrai-modele"
    assert body["stream"] is True
    assert body["stream_options"] == {"include_usage": True}
    assert body["messages"] == ask("salut")
    assert body["temperature"] == 0.2


async def test_reasoning_field_variants_comments_and_missing_done():
    body = sse(
        ": keep-alive",
        delta(role="assistant", content=""),
        delta(reasoning="Je "),
        delta(reasoning_content="pense."),
        "data:" + json.dumps(delta(content="Fini")),  # no space after "data:"
        delta("length"),
        {"choices": [], "usage": {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5}},
    )  # the server closes without [DONE]
    events = await collect(scripted(body), "m", "x")
    assert joined(events, ReasoningDelta) == "Je pense."
    assert joined(events, ContentDelta) == "Fini"
    assert Usage(3, 2, 5) in events
    assert last(events) == Done("length")


async def test_invalid_json_and_error_chunk():
    events = await collect(scripted(sse(delta(content="a"), "data: {pas du json")), "m", "x")
    assert joined(events, ContentDelta) == "a"
    assert last(events).kind == "invalid"

    body = sse(delta(content="début"), {"error": {"message": "contexte trop long"}})
    error = last(await collect(scripted(body), "m", "x"))
    assert error.kind == "server" and "contexte trop long" in error.message


async def test_unclosed_think_at_end_is_reasoning():
    body = sse(delta(content="<think>Je ré"), delta(content="fléchis"))  # cut, no finish
    events = await collect(scripted(body), "m", "x")
    assert joined(events, ReasoningDelta) == "Je réfléchis"
    assert last(events).kind == "interrupted"


# --- cancellation --------------------------------------------------------------


class EndlessStream(httpx.AsyncByteStream):
    """A server that never stops talking; records when the connection is closed."""

    def __init__(self) -> None:
        self.sent = 0
        self.closed = False

    async def __aiter__(self):
        while True:
            self.sent += 1
            yield sse(delta(content=f"morceau {self.sent} "))
            await asyncio.sleep(0.01)

    async def aclose(self) -> None:
        self.closed = True


def endless_client() -> tuple[OpenAICompatClient, EndlessStream]:
    stream = EndlessStream()

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, stream=stream, headers={"content-type": "text/event-stream"})

    return OpenAICompatClient("http://endless/v1", transport=httpx.MockTransport(handler)), stream


async def test_closing_the_stream_closes_the_connection():
    client, server = endless_client()
    events = client.stream_chat(ask("x"), "m")
    received = [await anext(events) for _ in range(3)]
    assert joined(received, ContentDelta) == "morceau 1 morceau 2 morceau 3"
    start = time.monotonic()
    await events.aclose()
    assert server.closed
    assert time.monotonic() - start < 1
    sent = server.sent
    await asyncio.sleep(0.05)
    assert server.sent == sent  # nothing more is read


async def test_cancelling_the_reader_closes_the_connection():
    client, server = endless_client()
    started = asyncio.Event()

    async def reader():
        async for _ in client.stream_chat(ask("x"), "m"):
            started.set()

    task = asyncio.create_task(reader())
    await asyncio.wait_for(started.wait(), 1)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert server.closed


async def test_custom_stream_timeout_is_used():
    async with OpenAICompatClient(
        "http://slow/v1", timeouts=Timeouts(stream=12), transport=RoutingTransport()
    ) as client:
        error = last(await collect(client, "m", "x"))
    assert error.message == "Délai dépassé : le modèle n'a rien envoyé pendant 12 secondes."
