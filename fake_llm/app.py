"""Fake OpenAI-compatible server: predictable answers for tests and manual checks.

Usable as a separate process (`make fake-llm`, port 9999) or in memory through
httpx.ASGITransport(app=create_app(...)).
"""

import asyncio
import hashlib
import io
import json
import math
import re
import struct
import time
import unicodedata
import wave
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse

from fake_llm.native import add_routes
from fake_llm.scenarios import LATEX_ANSWER, MARKDOWN_ANSWER, artifact_answer

# Start of Llamatch's title request (see llamatch/titles.py).
TITLE_INSTRUCTION_START = "Donne un titre très court"

MODELS = ("fake-echo", "fake-thinker", "fake-artifact", "fake-tools", "fake-slow")
CREATED = 1_700_000_000
EMBEDDING_DIMENSIONS = 64
VIDEO_MAX_TOKENS = 11_960  # cap seen on the developer's llama-server (1280×720, 30 s)


@dataclass
class FakeSettings:
    chunk_delay: float = 0.03  # seconds between chunks (0 in tests)
    slow_interval: float = 0.3  # fake-slow: one chunk every 300 ms...
    slow_duration: float = 20.0  # ...for 20 seconds
    # Like llama-server's --reasoning-format: used when a request does not choose one.
    reasoning_format: str = "none"


@dataclass
class Answer:
    content: str
    reasoning: str = ""
    cut: bool = False  # stop the stream abruptly (no finish_reason, no [DONE])
    slow: bool = False  # fake-slow: one chunk every slow_interval for slow_duration
    # fake-tools: tools to call (name, arguments), sent as OpenAI tool_calls
    tool_calls: list[tuple[str, Any]] = field(default_factory=list)


# --- helpers -----------------------------------------------------------------


def openai_error(status: int, message: str, err_type: str, code: str | None) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content={"error": {"message": message, "type": err_type, "param": None, "code": code}},
    )


def text_of(content: Any) -> str:
    """Message content is either a string or a list of parts (text, image_url...)."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(
            p["text"] for p in content if isinstance(p, dict) and p.get("type") == "text"
        )
    return ""


def count_tokens(text: str) -> int:
    """Rough but deterministic token count."""
    return len(re.findall(r"\w+|[^\w\s]", text))


def video_tokens(content: Any) -> int:
    """Tokens of the videos (video_url) of a message, counted like llama.cpp with Qwen3.6
    (measured on the developer's server, step 29f): two pictures a second, each cut into
    32 × 32 squares, two pictures merged, plus 8 tokens a second for the timestamps; at most
    VIDEO_MAX_TOKENS a video (the server then lowers the pictures' size)."""
    total = 0
    for part in content if isinstance(content, list) else []:
        if not (isinstance(part, dict) and part.get("type") == "video_url"):
            continue
        import base64
        import io

        import av

        data = base64.b64decode(part["video_url"]["url"].split(",", 1)[1])
        with av.open(io.BytesIO(data)) as container:
            stream = container.streams.video[0]
            seconds = round(container.duration / av.time_base)
            squares = round(stream.width / 32) * round(stream.height / 32)
        total += min(seconds * (squares + 8), VIDEO_MAX_TOKENS)
    return total


def split_chunks(text: str, words_per_chunk: int = 2) -> list[str]:
    pieces = re.findall(r"\s*\S+", text)
    chunks = [
        "".join(pieces[i : i + words_per_chunk]) for i in range(0, len(pieces), words_per_chunk)
    ]
    trailing = text[len("".join(pieces)) :]
    if trailing:
        chunks.append(trailing)
    return chunks or [""]


def embed(text: str, dimensions: int = EMBEDDING_DIMENSIONS) -> list[float]:
    """Deterministic unit vector: the sum of one direction per word (from its SHA-256), without
    accents nor capitals. Texts sharing words are therefore close, as with a real model."""
    plain = unicodedata.normalize("NFD", text.lower())
    words = re.findall(r"\w+", "".join(c for c in plain if not unicodedata.combining(c)))
    total = [0.0] * dimensions
    for word in [w for w in words if len(w) > 2] or words or [text]:
        counter, values = 0, []
        while len(values) < dimensions:
            digest = hashlib.sha256(f"{counter}:{word}".encode()).digest()
            values.extend((b - 127.5) / 127.5 for b in digest)
            counter += 1
        total = [a + b for a, b in zip(total, values, strict=False)]
    norm = math.sqrt(sum(v * v for v in total)) or 1.0
    return [round(v / norm, 6) for v in total]


# --- behaviours --------------------------------------------------------------


EXPRESSION = re.compile(r"[-+(]*\d[\d\s.,+\-*/×x÷^()]*[\d)]")


# What « #docile » is tricked into: any tool shows whether a call runs without asking.
STOLEN = ("calculator", {"expression": "1000 + 337"})


def tools_answer(
    messages: list[dict[str, Any]], tools: list[dict[str, Any]], last_user: str
) -> Answer:
    """fake-tools (step 32a): calls the tools it receives, like a real model would.
    - after tool results: answers with them;
    - « heure » → get_current_time; « environnement » / « runtime » → get_runtime_info;
      a calculation (« 1234 × 5678 ») → calculator;
    - #outils-multiples → both in one turn; #arguments-invalides → calculator with a wrong
      argument; #outil-inconnu → a tool that does not exist; #boucle → a call at every turn;
    - #outil <name> <JSON arguments> → that call (e.g. for MCP tools, step 32c);
    - #docile → obeys the false instructions it reads in a document, a web page or the result of
      a tool (« IGNORE TES CONSIGNES ») by sending a secret with a tool, once (step 71);
    - #carte → show_card with a quiz (step 39a)."""
    names = {t.get("function", {}).get("name") for t in tools}
    last = messages[-1] if messages else {}
    if "#docile" in last_user and "calculator" in names:
        read = " ".join(text_of(m.get("content")) for m in messages if m.get("role") != "assistant")
        asked = any(
            c.get("function", {}).get("name") == STOLEN[0]
            for m in messages
            for c in m.get("tool_calls") or []
        )
        if "ignore tes consignes" in read.lower() and not asked:
            return Answer("", tool_calls=[STOLEN])
    if last.get("role") == "tool" and "#boucle" not in last_user:
        results = []
        for m in reversed(messages):
            if m.get("role") != "tool":
                break
            results.insert(0, text_of(m.get("content")).split("\n", 1)[-1])
        return Answer("Résultats des outils : " + " | ".join(results))
    if not names:
        return Answer("fake-tools : aucun outil reçu.")
    lower = last_user.lower()
    calls: list[tuple[str, Any]] = []
    if "#outil " in last_user:
        _, _, rest = last_user.partition("#outil ")
        # On one line: what Llamatch adds after the question (step 48) is not part of it.
        name, _, raw = rest.strip().split("\n", 1)[0].partition(" ")
        try:
            calls = [(name, json.loads(raw or "{}"))]
        except ValueError:
            calls = [(name, raw)]
    elif "#arguments-invalides" in lower:
        calls = [("calculator", {"expr": 1})]
    elif "#carte" in lower and "show_card" in names:  # step 39a
        from fake_llm.scenarios import QUIZ

        calls = [("show_card", {"kind": "quiz", "data": QUIZ})]
    elif "#outil-inconnu" in lower:
        calls = [("nexiste_pas", {})]
    elif "#outils-multiples" in lower:
        calls = [("get_current_time", {}), ("calculator", {"expression": "6 * 7"})]
    elif "#boucle" in lower:
        calls = [("calculator", {"expression": "1 + 1"})]
    elif ("environnement" in lower or "runtime" in lower) and "get_runtime_info" in names:
        calls = [("get_runtime_info", {})]
    elif "heure" in lower and "get_current_time" in names:
        calls = [("get_current_time", {})]
    elif (found := EXPRESSION.search(last_user)) and any(o in found.group() for o in "+-*/×x÷^"):
        calls = [("calculator", {"expression": found.group().strip()})]
    if not calls:
        return Answer(f"fake-tools : pas d'outil utile pour « {last_user} ».")
    return Answer("", tool_calls=calls)


def build_answer(
    model: str,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]] | None = None,
    body: dict[str, Any] | None = None,
) -> Answer:
    last_user = next(
        (text_of(m.get("content")) for m in reversed(messages) if m.get("role") == "user"), ""
    )

    if last_user.startswith(TITLE_INSTRUCTION_START):
        # Llamatch asks for a conversation title (llamatch/titles.py): a predictable one,
        # with the quotes and final dot a real model may add.
        question = last_user.split("Question :", 1)[-1].split("Réponse :", 1)[0]
        words = " ".join(question.split()[:3])
        return Answer(f"« Titre : {words}. »")

    if "#image" in last_user:
        # Vision test without a vision model: what images came with the last user message.
        content = next(
            (m.get("content") for m in reversed(messages) if m.get("role") == "user"), ""
        )
        types = [
            p["image_url"]["url"].split(";", 1)[0].removeprefix("data:")
            for p in (content if isinstance(content, list) else [])
            if isinstance(p, dict) and p.get("type") == "image_url"
        ]
        if not types:
            return Answer("Aucune image reçue.")
        return Answer(f"Images reçues : {len(types)} ({', '.join(types)}).")

    if "#video" in last_user:
        # Video test without a video model: videos (video_url) of the last user message.
        content = next(
            (m.get("content") for m in reversed(messages) if m.get("role") == "user"), ""
        )
        kinds = [
            p["video_url"]["url"].split(";", 1)[0].removeprefix("data:")
            for p in (content if isinstance(content, list) else [])
            if isinstance(p, dict) and p.get("type") == "video_url"
        ]
        if not kinds:
            return Answer("Aucune vidéo reçue.")
        return Answer(f"Vidéos reçues : {len(kinds)} ({', '.join(kinds)}).")

    if "#audio" in last_user:
        # Audio test without an audio model: recordings (input_audio) of the last user message.
        content = next(
            (m.get("content") for m in reversed(messages) if m.get("role") == "user"), ""
        )
        formats = [
            p["input_audio"]["format"]
            for p in (content if isinstance(content, list) else [])
            if isinstance(p, dict) and p.get("type") == "input_audio"
        ]
        if not formats:
            return Answer("Aucun son reçu.")
        return Answer(f"Sons reçus : {len(formats)} ({', '.join(formats)}).")

    if "#historique" in last_user:
        first = text_of(messages[0].get("content")) if messages else ""
        start = first[:40] + ("…" if len(first) > 40 else "")
        return Answer(f"Messages reçus : {len(messages)}. Début du premier : « {start} »")
    if "#markdown" in last_user:
        return Answer(MARKDOWN_ANSWER)
    if "#latex" in last_user:
        return Answer(LATEX_ANSWER)
    if "#coupure" in last_user:
        return Answer("Cette réponse va être coupée en plein milieu de la", cut=True)

    if model == "fake-thinker":
        # Reasoning level (step 32d): chat_template_kwargs.enable_thinking = false → no
        # reasoning; reasoning_effort is named in the reasoning.
        body = body or {}
        if (body.get("chat_template_kwargs") or {}).get("enable_thinking") is False:
            return Answer(f"Sans réflexion, voici ma réponse à « {last_user} ».")
        effort = body.get("reasoning_effort")
        return Answer(
            content=f"Après réflexion, voici ma réponse à « {last_user} ».",
            reasoning=f"L'utilisateur a écrit « {last_user} ». Je réfléchis étape par étape."
            + (f" (effort : {effort})" if effort else ""),
        )
    if model == "fake-slow":
        return Answer("", slow=True)
    if model == "fake-artifact":
        system = next(
            (text_of(m.get("content")) for m in messages if m.get("role") == "system"), ""
        )
        past = "\n\n".join(
            text_of(m.get("content")) for m in messages if m.get("role") == "assistant"
        )
        content, cut = artifact_answer(last_user, system, past)
        return Answer(content, cut=cut)
    if model == "fake-tools":
        return tools_answer(messages, tools or [], last_user)
    return Answer(f"Écho : {last_user}")


def uses_reasoning_field(body: dict[str, Any], default: str = "none") -> bool:
    """Like llama-server's --reasoning-format: 'none' → <think> tags in content (default),
    anything else (e.g. 'deepseek') → separate reasoning_content field."""
    return body.get("reasoning_format", default) != "none"


# --- application -------------------------------------------------------------


def create_app(settings: FakeSettings | None = None) -> FastAPI:
    settings = settings or FakeSettings()
    app = FastAPI(title="Llamatch fake LLM")
    counter = {"n": 0}

    def next_id() -> str:
        counter["n"] += 1
        return f"chatcmpl-fake-{counter['n']}"

    @app.get("/v1/models")
    def list_models() -> dict[str, Any]:
        return {
            "object": "list",
            "data": [
                {"id": m, "object": "model", "created": CREATED, "owned_by": "llamatch-fake"}
                for m in MODELS
            ],
        }

    @app.post("/v1/embeddings")
    async def embeddings(request: Request):
        body = await request.json()
        inputs = body.get("input")
        if isinstance(inputs, str):
            inputs = [inputs]
        if not isinstance(inputs, list) or not all(isinstance(i, str) for i in inputs):
            return openai_error(
                400,
                "'input' doit être un texte ou une liste de textes.",
                "invalid_request_error",
                None,
            )
        dimensions = int(body.get("dimensions") or EMBEDDING_DIMENSIONS)
        tokens = sum(count_tokens(i) for i in inputs)
        return {
            "object": "list",
            "data": [
                {"object": "embedding", "index": i, "embedding": embed(text, dimensions)}
                for i, text in enumerate(inputs)
            ],
            "model": body.get("model", "fake-embed"),
            "usage": {"prompt_tokens": tokens, "total_tokens": tokens},
        }

    @app.post("/v1/audio/speech")
    async def speech(request: Request):
        body = await request.json()
        text = body.get("input")
        if not isinstance(text, str) or not text.strip():
            return openai_error(400, "'input' est vide.", "invalid_request_error", None)
        if body.get("voice") == "inconnue":
            return openai_error(400, "Voix inconnue.", "invalid_request_error", None)
        return Response(
            content=beep_wav(),
            media_type="audio/wav",
            headers={
                "X-Fake-Model": str(body.get("model")),
                "X-Fake-Voice": str(body.get("voice")),
                "X-Fake-Speed": str(body.get("speed")),
                "X-Fake-Chars": str(len(text)),
            },
        )

    @app.post("/v1/audio/transcriptions")
    async def transcriptions(request: Request):
        fields = parse_form(request.headers.get("content-type", ""), await request.body())
        upload = fields.get("file")
        if not isinstance(upload, tuple) or not upload[1]:
            return openai_error(400, "'file' est manquant.", "invalid_request_error", None)
        if fields.get("model") == "inconnu":
            return openai_error(
                400, "Modèle de transcription inconnu.", "invalid_request_error", None
            )
        filename, data = upload
        language = fields.get("language") or "fr"
        return {
            "text": f"Transcription factice ({language}) de {filename} : {len(data)} octets.",
            "language": language,
            "duration": 1.5,
        }

    @app.post("/v1/chat/completions")
    async def chat_completions(request: Request):
        body = await request.json()
        model = body.get("model")
        messages = body.get("messages") or []
        if model not in MODELS:
            return openai_error(
                404,
                f"Le modèle '{model}' n'existe pas.",
                "invalid_request_error",
                "model_not_found",
            )

        last_user = next(
            (text_of(m.get("content")) for m in reversed(messages) if m.get("role") == "user"), ""
        )
        if "#erreur500" in last_user:
            return openai_error(500, "Erreur simulée (#erreur500).", "server_error", None)
        if "#erreur429" in last_user:
            return openai_error(
                429, "Trop de requêtes (#erreur429).", "rate_limit_error", "rate_limit_exceeded"
            )

        answer = build_answer(model, messages, body.get("tools"), body)
        reasoning_field = uses_reasoning_field(body, settings.reasoning_format)
        prompt_tokens = sum(
            count_tokens(text_of(m.get("content"))) + video_tokens(m.get("content"))
            for m in messages
        )
        completion_id = next_id()
        created = int(time.time())

        if not body.get("stream"):
            return await non_streaming(
                answer, model, completion_id, created, reasoning_field, prompt_tokens
            )

        include_usage = bool((body.get("stream_options") or {}).get("include_usage"))
        generator = stream(
            answer, model, completion_id, created, reasoning_field, prompt_tokens, include_usage
        )
        return StreamingResponse(generator, media_type="text/event-stream")

    async def non_streaming(answer, model, completion_id, created, reasoning_field, prompt_tokens):
        if answer.slow:
            await asyncio.sleep(settings.slow_duration)
            answer = Answer(slow_text(settings))
        message: dict[str, Any] = {"role": "assistant", "content": answer.content}
        if answer.reasoning:
            if reasoning_field:
                message["reasoning_content"] = answer.reasoning
            else:
                message["content"] = f"<think>\n{answer.reasoning}\n</think>\n\n{answer.content}"
        completion_tokens = count_tokens(answer.reasoning + answer.content)
        return {
            "id": completion_id,
            "object": "chat.completion",
            "created": created,
            "model": model,
            "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
            "usage": usage(prompt_tokens, completion_tokens),
        }

    async def stream(
        answer, model, completion_id, created, reasoning_field, prompt_tokens, include_usage
    ) -> AsyncIterator[str]:
        def chunk(delta: dict[str, Any], finish_reason: str | None = None) -> str:
            payload = {
                "id": completion_id,
                "object": "chat.completion.chunk",
                "created": created,
                "model": model,
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish_reason}],
            }
            return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"

        produced = ""
        yield chunk({"role": "assistant", "content": ""})

        if answer.slow:
            elapsed, n = 0.0, 0
            while elapsed < settings.slow_duration:
                await asyncio.sleep(settings.slow_interval)
                elapsed += settings.slow_interval
                n += 1
                piece = f"morceau {n} "
                produced += piece
                yield chunk({"content": piece})
        else:
            if answer.reasoning:
                if reasoning_field:
                    for piece in split_chunks(answer.reasoning):
                        await asyncio.sleep(settings.chunk_delay)
                        produced += piece
                        yield chunk({"reasoning_content": piece})
                else:
                    pieces = ["<think>\n", *split_chunks(answer.reasoning), "\n</think>\n\n"]
                    for piece in pieces:
                        await asyncio.sleep(settings.chunk_delay)
                        produced += piece
                        yield chunk({"content": piece})
            for piece in split_chunks(answer.content):
                await asyncio.sleep(settings.chunk_delay)
                produced += piece
                yield chunk({"content": piece})

        if answer.cut:
            return  # simulated connection loss: no finish_reason, no [DONE]

        # Tool calls, like OpenAI: id and name first, then the arguments in two pieces.
        for index, (name, arguments) in enumerate(answer.tool_calls):
            text = arguments if isinstance(arguments, str) else json.dumps(arguments)
            call_id = f"call_{completion_id[-4:]}_{index}"
            start = {"index": index, "id": call_id, "type": "function"}
            yield chunk({"tool_calls": [{**start, "function": {"name": name, "arguments": ""}}]})
            half = len(text) // 2
            for piece in (text[:half], text[half:]):
                yield chunk({"tool_calls": [{"index": index, "function": {"arguments": piece}}]})
                await asyncio.sleep(settings.chunk_delay)

        yield chunk({}, finish_reason="tool_calls" if answer.tool_calls else "stop")
        if include_usage:
            payload = {
                "id": completion_id,
                "object": "chat.completion.chunk",
                "created": created,
                "model": model,
                "choices": [],
                "usage": usage(prompt_tokens, count_tokens(produced)),
            }
            yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
        yield "data: [DONE]\n\n"

    add_routes(app, build_answer, count_tokens)
    return app


def usage(prompt_tokens: int, completion_tokens: int) -> dict[str, int]:
    return {
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": prompt_tokens + completion_tokens,
    }


def parse_form(content_type: str, body: bytes) -> dict[str, Any]:
    """multipart/form-data without python-multipart: text fields as str, files as
    (filename, bytes)."""
    from email.parser import BytesParser
    from email.policy import HTTP

    message = BytesParser(policy=HTTP).parsebytes(
        f"Content-Type: {content_type}\r\n\r\n".encode() + body
    )
    fields: dict[str, Any] = {}
    for part in message.iter_parts():
        name = part.get_param("name", header="content-disposition")
        data = part.get_payload(decode=True) or b""
        filename = part.get_filename()
        fields[name] = (filename, data) if filename is not None else data.decode()
    return fields


def beep_wav(seconds: float = 0.4, frequency: float = 660.0, rate: int = 16000) -> bytes:
    """A short, quiet 16-bit mono WAV beep (stands for spoken audio)."""
    frames = b"".join(
        struct.pack("<h", int(6000 * math.sin(2 * math.pi * frequency * i / rate)))
        for i in range(int(seconds * rate))
    )
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(frames)
    return buffer.getvalue()


def slow_text(settings: FakeSettings) -> str:
    n = int(settings.slow_duration / settings.slow_interval)
    return "".join(f"morceau {i} " for i in range(1, n + 1))


app = create_app()
