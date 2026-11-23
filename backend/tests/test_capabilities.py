"""Step 29a: what a model can read, as announced by its server; administrators can override."""

import httpx
import pytest
from sqlmodel import Session

from llamatch.llm import capabilities as caps
from llamatch.llm.openai_compat import OpenAICompatClient
from llamatch.models import ModelSettings, Provider

# What the developer's llama-server (build b12198) answers, trimmed.
LLAMACPP_MODELS = {
    "models": [
        {
            "name": "Qwen3.6-35B-A3B",
            "model": "Qwen3.6-35B-A3B",
            "capabilities": ["completion", "multimodal"],
        }
    ],
    "object": "list",
    "data": [
        {
            "id": "Qwen3.6-35B-A3B",
            "object": "model",
            "owned_by": "llamacpp",
            "architecture": {
                "input_modalities": ["text", "image", "video"],
                "output_modalities": ["text"],
            },
            "meta": {"n_ctx": 65536, "n_ctx_train": 262144},
        }
    ],
}
LLAMACPP_PROPS = {
    "modalities": {"vision": True, "video": True, "audio": False},
    "default_generation_settings": {"n_ctx": 65536},
}


def scripted(routes: dict[tuple[str, str], object], calls: list[str] | None = None):
    def handler(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(f"{request.method} {request.url.path}")
        body = routes.get((request.method, request.url.path))
        return httpx.Response(200, json=body) if body is not None else httpx.Response(404)

    return httpx.MockTransport(handler)


async def list_models(routes, calls=None, base="http://serveur/v1"):
    async with OpenAICompatClient(base, transport=scripted(routes, calls)) as client:
        return await client.list_models()


async def test_the_developers_llama_server():
    calls: list[str] = []
    [model] = await list_models({("GET", "/v1/models"): LLAMACPP_MODELS}, calls)
    assert (model.vision, model.video, model.audio, model.context_length) == (
        True,
        True,
        False,
        65536,
    )
    assert calls == ["GET /v1/models"]  # everything was in the list: no other call


async def test_older_llama_cpp_answers_through_props():
    calls: list[str] = []
    old = {"data": [{"id": "a", "owned_by": "llamacpp"}, {"id": "b", "owned_by": "llamacpp"}]}
    models = await list_models(
        {("GET", "/v1/models"): old, ("GET", "/props"): LLAMACPP_PROPS}, calls
    )
    assert [(m.vision, m.video, m.audio, m.context_length) for m in models] == [
        (True, True, False, 65536),
        (True, True, False, 65536),
    ]
    assert calls.count("GET /props") == 1  # read once for the server


async def test_ollama_answers_through_api_show():
    calls: list[str] = []
    listing = {
        "data": [
            {"id": "llava:7b", "owned_by": "library"},
            {"id": "qwen3:8b", "owned_by": "library"},
        ]
    }

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(f"{request.method} {request.url.path}")
        if request.url.path == "/v1/models":
            return httpx.Response(200, json=listing)
        name = httpx.Request("POST", "/", content=request.content).read().decode()
        vision = "llava" in name
        return httpx.Response(
            200,
            json={
                "capabilities": ["completion", "vision"] if vision else ["completion", "tools"],
                "model_info": {"llama.context_length": 4096 if vision else 40960},
            },
        )

    async with OpenAICompatClient(
        "http://ollama:11434/v1", transport=httpx.MockTransport(handler)
    ) as client:
        llava, qwen = await client.list_models()
    assert (llava.vision, llava.context_length) == (True, 4096)
    assert (qwen.vision, qwen.context_length) == (False, 40960)
    assert calls.count("POST /api/show") == 2


async def test_other_servers_are_not_probed_and_failures_are_ignored():
    calls: list[str] = []
    [model] = await list_models(
        {("GET", "/v1/models"): {"data": [{"id": "gpt-x", "owned_by": "openai"}]}}, calls
    )
    assert (model.vision, model.context_length) == (None, None)
    assert calls == ["GET /v1/models"]
    # A llama.cpp server without /props: still listed, capabilities unknown.
    [model] = await list_models(
        {("GET", "/v1/models"): {"data": [{"id": "m", "owned_by": "llamacpp"}]}}
    )
    assert model.vision is None


@pytest.mark.parametrize(
    ("item", "expected"),
    [
        (  # OpenRouter
            {"architecture": {"input_modalities": ["text", "image"]}, "context_length": 128000},
            caps.Capabilities(vision=True, video=False, audio=False, context_length=128000),
        ),
        (
            {"type": "vlm", "max_context_length": 8192},
            caps.Capabilities(vision=True, context_length=8192),
        ),  # LM Studio
        ({"capabilities": ["completion", "audio"]}, caps.Capabilities(audio=True)),
        ({"context_window": 32768}, caps.Capabilities(context_length=32768)),  # Groq
        (
            {"meta": {"n_ctx": "beaucoup"}, "context_length": -5},
            caps.Capabilities(),
        ),  # nonsense ignored
    ],
)
def test_formats_of_other_servers(item, expected):
    assert caps.from_model_item(item) == expected


# --- what Llamatch uses ---------------------------------------------------------------


@pytest.fixture
def llama_server(app):
    """The app's providers reach a scripted llama.cpp server at http://qwen/v1."""
    app.state.model_catalog.transport = scripted({("GET", "/v1/models"): LLAMACPP_MODELS})
    with Session(app.state.engine) as s:
        provider = Provider(name="Qwen", base_url="http://qwen/v1")
        s.add(provider)
        s.commit()
        return provider.id


async def test_detected_capabilities_are_used(user_client, llama_server):
    [model] = (await user_client.get("/api/models")).json()
    assert model["supports_vision"] is True
    assert model["supports_video"] is True
    assert model["supports_audio"] is False
    assert model["context_length"] == 65536
    assert model["detected"] == {
        "vision": True,
        "video": True,
        "audio": False,
        "context_length": 65536,
    }


async def test_administrators_override_what_is_detected(app, admin_client, llama_server):
    response = await admin_client.put(
        "/api/admin/model-settings",
        json={
            "provider_id": llama_server,
            "model_id": "Qwen3.6-35B-A3B",
            "supports_vision": False,
            "supports_audio": True,
            "max_context": 8192,
        },
    )
    assert response.json()["supports_vision"] is False  # "Non" is kept (not "automatic")
    [model] = (await admin_client.get("/api/models")).json()
    assert (model["supports_vision"], model["supports_video"], model["supports_audio"]) == (
        False,
        True,
        True,
    )
    assert model["context_length"] == 8192
    assert model["detected"]["vision"] is True  # still shown to the administrator

    # Back to automatic.
    await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": llama_server, "model_id": "Qwen3.6-35B-A3B"},
    )
    with Session(app.state.engine) as s:
        assert s.get(ModelSettings, 1) is None
    [model] = (await admin_client.get("/api/models")).json()
    assert model["supports_vision"] is True
