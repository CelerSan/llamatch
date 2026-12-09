import json

import pytest

from fake_llm.app import MODELS
from fake_llm.tests.conftest import collect, parse_sse


def chat(model: str, content: str, stream: bool = True, **extra) -> dict:
    return {
        "model": model,
        "stream": stream,
        "messages": [{"role": "user", "content": content}],
        **extra,
    }


async def test_models_lists_the_five_fake_models(client):
    response = await client.get("/models")
    assert response.status_code == 200
    body = response.json()
    assert body["object"] == "list"
    assert [m["id"] for m in body["data"]] == list(MODELS)
    assert {m["object"] for m in body["data"]} == {"model"}
    assert set(MODELS) == {"fake-echo", "fake-thinker", "fake-artifact", "fake-tools", "fake-slow"}


async def test_streaming_format_is_openai_compatible(client):
    response = await client.post("/chat/completions", json=chat("fake-echo", "bonjour"))
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    events, done = parse_sse(response.text)
    assert done, "stream must end with data: [DONE]"
    assert len(events) > 3, "answer must be split into several chunks"
    for event in events:
        assert event["object"] == "chat.completion.chunk"
        assert event["model"] == "fake-echo"
        assert event["id"] == events[0]["id"]
        assert len(event["choices"]) == 1
        choice = event["choices"][0]
        assert choice["index"] == 0
        assert "delta" in choice
        assert "finish_reason" in choice
    assert events[0]["choices"][0]["delta"]["role"] == "assistant"
    assert events[-1]["choices"][0]["finish_reason"] == "stop"
    assert all(e["choices"][0]["finish_reason"] is None for e in events[:-1])
    assert collect(events, "content") == "Écho : bonjour"


async def test_streaming_usage_chunk_when_requested(client):
    payload = chat("fake-echo", "bonjour", stream_options={"include_usage": True})
    events, done = parse_sse((await client.post("/chat/completions", json=payload)).text)
    assert done
    last = events[-1]
    assert last["choices"] == []
    usage = last["usage"]
    assert usage["total_tokens"] == usage["prompt_tokens"] + usage["completion_tokens"]
    assert usage["completion_tokens"] > 0


async def test_non_streaming_format(client):
    response = await client.post("/chat/completions", json=chat("fake-echo", "salut", False))
    assert response.status_code == 200
    body = response.json()
    assert body["object"] == "chat.completion"
    assert body["model"] == "fake-echo"
    choice = body["choices"][0]
    assert choice["message"] == {"role": "assistant", "content": "Écho : salut"}
    assert choice["finish_reason"] == "stop"
    assert body["usage"]["total_tokens"] == (
        body["usage"]["prompt_tokens"] + body["usage"]["completion_tokens"]
    )


async def test_thinker_with_think_tags(client):
    events, done = parse_sse(
        (await client.post("/chat/completions", json=chat("fake-thinker", "2+2 ?"))).text
    )
    assert done
    content = collect(events, "content")
    assert content.startswith("<think>\n")
    assert "</think>" in content
    reasoning, answer = content.split("</think>")
    assert "2+2 ?" in reasoning
    assert answer.strip().startswith("Après réflexion")
    assert collect(events, "reasoning_content") == ""


async def test_thinker_with_reasoning_content_field(client):
    payload = chat("fake-thinker", "2+2 ?", reasoning_format="deepseek")
    events, done = parse_sse((await client.post("/chat/completions", json=payload)).text)
    assert done
    assert "2+2 ?" in collect(events, "reasoning_content")
    content = collect(events, "content")
    assert "<think>" not in content
    assert content.startswith("Après réflexion")


@pytest.mark.parametrize("reasoning_format", ["none", "deepseek"])
async def test_thinker_non_streaming(client, reasoning_format):
    payload = chat("fake-thinker", "x", False, reasoning_format=reasoning_format)
    message = (await client.post("/chat/completions", json=payload)).json()["choices"][0]["message"]
    if reasoning_format == "none":
        assert message["content"].startswith("<think>")
        assert "reasoning_content" not in message
    else:
        assert message["reasoning_content"]
        assert not message["content"].startswith("<think>")


@pytest.mark.parametrize("stream", [True, False])
async def test_error_500_in_openai_format(client, stream):
    response = await client.post("/chat/completions", json=chat("fake-echo", "#erreur500", stream))
    assert response.status_code == 500
    error = response.json()["error"]
    assert error["type"] == "server_error"
    assert set(error) == {"message", "type", "param", "code"}


async def test_error_429(client):
    response = await client.post("/chat/completions", json=chat("fake-echo", "#erreur429"))
    assert response.status_code == 429
    assert response.json()["error"]["code"] == "rate_limit_exceeded"


async def test_unknown_model_returns_404(client):
    response = await client.post("/chat/completions", json=chat("gpt-imaginary", "x"))
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "model_not_found"


async def test_history_keyword_counts_messages(client):
    payload = {
        "model": "fake-echo",
        "stream": True,
        "messages": [
            {"role": "system", "content": "Tu es un assistant très serviable et toujours poli."},
            {"role": "user", "content": "premier"},
            {"role": "assistant", "content": "réponse"},
            {"role": "user", "content": "#historique"},
        ],
    }
    events, _ = parse_sse((await client.post("/chat/completions", json=payload)).text)
    content = collect(events, "content")
    assert "Messages reçus : 4." in content
    assert "« Tu es un assistant très serviable et tou…" in content


@pytest.mark.parametrize(("keyword", "expected"), [("#markdown", "| Modèle |"), ("#latex", "$$")])
async def test_canned_answers(client, keyword, expected):
    events, done = parse_sse(
        (await client.post("/chat/completions", json=chat("fake-echo", keyword))).text
    )
    assert done
    assert expected in collect(events, "content")


async def test_cut_stream_has_no_done(client):
    events, done = parse_sse(
        (await client.post("/chat/completions", json=chat("fake-echo", "#coupure"))).text
    )
    assert not done
    assert all(e["choices"][0]["finish_reason"] is None for e in events)


async def test_slow_model_streams_many_chunks(client):
    events, done = parse_sse(
        (await client.post("/chat/completions", json=chat("fake-slow", "x"))).text
    )
    assert done
    assert collect(events, "content").startswith("morceau 1 morceau 2")


async def test_multimodal_content_parts_are_read(client):
    payload = {
        "model": "fake-echo",
        "stream": False,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "décris"},
                    {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
                ],
            }
        ],
    }
    body = (await client.post("/chat/completions", json=payload)).json()
    assert body["choices"][0]["message"]["content"] == "Écho : décris"


async def test_embeddings_are_deterministic(client):
    payload = {"model": "fake-embed", "input": ["chat", "chat", "chien"]}
    response = await client.post("/embeddings", json=payload)
    assert response.status_code == 200
    body = response.json()
    assert body["object"] == "list"
    vectors = [d["embedding"] for d in body["data"]]
    assert [d["index"] for d in body["data"]] == [0, 1, 2]
    assert vectors[0] == vectors[1]
    assert vectors[0] != vectors[2]
    assert len(vectors[0]) == 64
    assert abs(sum(v * v for v in vectors[0]) - 1) < 1e-3
    assert body["usage"]["prompt_tokens"] > 0

    again = (await client.post("/embeddings", json={"input": "chat"})).json()
    assert again["data"][0]["embedding"] == vectors[0]


async def test_embeddings_dimensions_and_validation(client):
    body = (await client.post("/embeddings", json={"input": "x", "dimensions": 8})).json()
    assert len(body["data"][0]["embedding"]) == 8
    response = await client.post("/embeddings", json={"input": 42})
    assert response.status_code == 400


def with_artifact_guide(content: str, known: str = "") -> dict:
    """A request carrying Llamatch's artifact instructions (step 34) in its system prompt."""
    system = "# Artifacts\n\nRules…" + (
        f"\n\nArtifacts of this conversation:\n{known}" if known else ""
    )
    return {
        "model": "fake-artifact",
        "stream": True,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": content},
        ],
    }


async def test_artifact_model_creates_then_modifies_the_last_artifact(client):
    events, _ = parse_sse(
        (await client.post("/chat/completions", json=with_artifact_guide("crée"))).text
    )
    text = collect(events, "content")
    assert '<artifact id="art_page" type="html" title="Page de bienvenue">' in text
    assert text.count("</artifact>") == 1

    known = '- <artifact id="art_a" type="svg" title="A" version="1" />\n' + (
        '- <artifact id="art_b" type="html" title="B" version="3" />'
    )
    payload = with_artifact_guide("modifie", known)
    events, _ = parse_sse((await client.post("/chat/completions", json=payload)).text)
    assert '<artifact id="art_b" type="html"' in collect(events, "content")


async def test_artifact_model_without_the_instructions_writes_no_artifact(client):
    events, _ = parse_sse(
        (await client.post("/chat/completions", json=chat("fake-artifact", "crée"))).text
    )
    text = collect(events, "content")
    assert "<artifact" not in text and "aucune consigne" in text


async def test_artifact_model_incomplete_stops_inside_the_artifact(client):
    payload = with_artifact_guide("#incomplet")
    events, done = parse_sse((await client.post("/chat/completions", json=payload)).text)
    text = collect(events, "content")
    assert not done and "<artifact" in text and "</artifact>" not in text


async def test_artifact_model_draws_diagrams_charts_and_tables(client):
    """Step 36: one artifact per keyword, of the right type."""
    for keyword, kind in [
        ("#mermaid", "mermaid"),
        ("#mermaid-casse", "mermaid"),
        ("#chart", "chartjs"),
        ("#vega", "vegalite"),
        ("#table", "table"),
    ]:
        payload = with_artifact_guide(keyword)
        text = collect(
            parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
        )
        assert f'type="{kind}"' in text and text.count("</artifact>") == 1, keyword
    broken = with_artifact_guide("#mermaid-casse")
    text = collect(
        parse_sse((await client.post("/chat/completions", json=broken)).text)[0], "content"
    )
    assert 'id="art_casse"' in text


async def test_artifact_model_lists_the_detailed_rules_it_received(client):
    payload = with_artifact_guide("#consignes")
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    assert "règles détaillées reçues : aucune" in text
    payload["messages"][0]["content"] += (
        "\n\n## Rules for chartjs artifacts\n- …\n\n## Rules for table artifacts"
    )
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    assert "règles détaillées reçues : chartjs, table" in text


async def test_artifact_model_draws_visuals_only_when_told_how(client):
    """Step 36a: #visuel and #widget answer with a <visual>, if the instructions are there."""
    payload = with_artifact_guide("#widget")
    payload["messages"][0]["content"] = "# Visuals\n\nRules…"
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    assert '<visual title="recette_du_jour">' in text and "sendPrompt(" in text
    assert text.count("</visual>") == 1
    payload["messages"][1]["content"] = "#visuel"
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    assert '<visual title="cycle_de_l_eau">\n<svg' in text
    without = with_artifact_guide("#visuel")
    text = collect(
        parse_sse((await client.post("/chat/completions", json=without)).text)[0], "content"
    )
    assert "aucune consigne de visuels" in text


async def test_artifact_model_breaks_then_corrects(client):
    """Step 36b: #casse-json is invalid; Llamatch's correction request gets a valid version."""
    payload = with_artifact_guide("#casse-json")
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    assert '"labels": ["Janvier", "Février"] "datasets"' in text
    payload["messages"][1]["content"] = (
        "Llamatch checked what you just wrote: these artifacts cannot be shown.\n\n"
        '- art_abc123 (chartjs, "Ventes à corriger"): le JSON est invalide…'
    )
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    assert '<artifact id="art_abc123" type="chartjs" title="Ventes à corriger">' in text
    assert '"datasets"' in text and '] "datasets"' not in text


async def test_artifact_model_writes_react_and_mini_apps(client):
    """Step 37: #react (a component), #miniapp (JSON files), #react-casse corrected."""
    payload = with_artifact_guide("#react")
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    assert '<artifact id="art_compteur" type="react" title="Compteur">' in text
    assert "export default function Compteur()" in text and 'from "lucide-react"' in text
    payload = with_artifact_guide("#miniapp")
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    body = text.split('title="Tâches du service">\n', 1)[1].split("\n</artifact>", 1)[0]
    files = json.loads(body)["files"]
    assert set(files) == {"index.html", "style.css", "app.js"}
    assert '<script src="app.js"></script>' in files["index.html"]
    payload = with_artifact_guide("x")
    payload["messages"][1]["content"] = (
        "Llamatch checked what you just wrote: these artifacts cannot be shown.\n\n"
        '- art_9f00aa (react, "Compteur à corriger"): Unexpected token'
    )
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    assert '<artifact id="art_9f00aa" type="react" title="Compteur à corriger">' in text


async def test_artifact_model_makes_targeted_changes(client):
    """Step 38: #cible copies an exact <old> from the content Llamatch gives; #cible-ratee
    does not, and is corrected when Llamatch sends the latest version back."""
    payload = with_artifact_guide("#cible @art_p1")
    payload["messages"][0]["content"] += (
        '\n\n<artifact_content id="art_p1" type="html" title="Page" version="2">\n'
        "<html>\n  <h1>Bonjour</h1>\n</html>\n</artifact_content>"
    )
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    assert (
        '<artifact_edit id="art_p1"><old>  <h1>Bonjour</h1></old>'
        "<new>  <h1>Bonjour — modifié</h1></new></artifact_edit>"
    ) in text
    payload["messages"][1]["content"] = "#cible-ratee"
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    assert "<old><h1>Texte absent</h1></old>" in text
    payload["messages"][1]["content"] = (
        "Llamatch checked what you just wrote: these artifacts cannot be shown.\n\n"
        '- art_p1 (html, "Page"): introuvable\nWhat you wrote:\n<old>x</old>\n'
        "Its latest version (v2), unchanged:\n<h1>Salut</h1>\n\nWrite each of them again…"
    )
    text = collect(
        parse_sse((await client.post("/chat/completions", json=payload)).text)[0], "content"
    )
    assert "<old><h1>Salut</h1></old><new><h1>Salut — modifié</h1></new>" in text
