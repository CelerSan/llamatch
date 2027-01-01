"""Sending a message: saves it, calls the LLM and relays its answer as server-sent events.

Events sent to the browser (`event: <name>` + JSON `data`), in this order:
    user_message → assistant_start → context_trimmed? → files_truncated? → sources?
    → (reasoning_delta | content_delta | artifact_start | artifact_delta | artifact_end)*
    → error? → assistant_end → conversation_title?
(sources: the passages of the documents given to the model, all of them each time; also after
a search the model asked for, see llamatch/document_sources.py;
context_trimmed: old messages were left out to fit the model's maximum context;
files_truncated: attached text files were cut down to fit it;
conversation_title: after the first answer, the title written by the model;
artifact_*: an artifact written by the model, see llamatch/artifact_stream.py — once saved,
its reference "[[artifact:art_x:v2]]" follows as a content_delta.)
The answer is saved while it arrives (status "streaming"), then "complete" or "error". If the
browser goes away (stop button, tab closed), the LLM call is stopped and the text received so
far is saved with the status "interrupted".
"""

import asyncio
import contextlib
import json
import logging
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

import anyio
from sqlalchemy import Engine
from sqlmodel import Session
from starlette.responses import StreamingResponse
from starlette.types import Receive, Scope, Send

from llamatch import cards, commands, visuals
from llamatch import tools as tool_engine
from llamatch.artifact_checks import Problem, fix_request, is_card
from llamatch.artifact_stream import ArtifactRecorder, Known, for_model
from llamatch.attached_files import AttachedText, Truncation, files_budget, fit, with_files
from llamatch.attachments import (
    audio_part,
    data_url,
    frame_data_url,
    frames_of,
    is_audio,
    is_image,
    is_video,
    text_of,
    video_info,
    video_part,
)
from llamatch.document_sources import TOOL_NAME as SEARCH_TOOL
from llamatch.document_sources import (
    Sources,
    searched_by_model,
    sources_of,
    without_citations,
)
from llamatch.i18n import t
from llamatch.llm.base import (
    ChatMessage,
    ContentDelta,
    Done,
    Error,
    LLMProvider,
    ProviderError,
    ReasoningDelta,
    StreamEvent,
    ToolCall,
    Usage,
)
from llamatch.model_settings import IMAGE_TOKENS, VIDEO_TOKENS, estimate_tokens
from llamatch.models import (
    Attachment,
    Conversation,
    Message,
    MessageRole,
    MessageStatus,
    utc_now,
)
from llamatch.titles import generate_title
from llamatch.tools import approval
from llamatch.video import timestamp
from llamatch.video_cost import VideoCost

logger = logging.getLogger(__name__)

SAVE_EVERY = 1.0  # seconds between two saves of an answer being written


def history(
    path: list[Message],
    include_reasoning: bool = False,
    attachments: dict[int, list[Attachment]] | None = None,
    max_context: int | None = None,
    max_tokens: int | None = None,
    reserved_tokens: int = 0,
    hears_audio: bool = False,
    sees_images: bool = False,
    sees_video: bool = False,
    media_history: str = "all",
    video_cost: VideoCost | None = None,
    adjustments: list[int] | None = None,
    tools_offered: bool = False,
    artifacts: dict[str, Known] | None = None,
    written: dict[int, dict[str, tuple[int, str]]] | None = None,
    keep_citations: bool = False,
) -> tuple[list[ChatMessage], list[Truncation]]:
    """The conversation sent to the LLM, and the files cut down in its last message.

    Failed or empty answers are left out. Past reasoning is left out too (models do not expect
    it back), unless the model's settings ask for it: it is then given back in <think> tags
    before the answer. Text and code files come first in their message, each in a code block,
    cut down so that one message always fits `max_context` (`reserved_tokens`: the system
    prompt); so do transcriptions of audio recordings. Images are sent in the OpenAI format: a
    list of parts, text then images as base64 data URLs; recordings too (input_audio) when the
    model hears audio (`hears_audio`). A video goes as itself (video_url) to a model that sees
    videos, else as its still images to a model that sees images; the transcript of its sound
    always goes as text.

    `media_history` "last": only the last message holding images, sounds or videos sends them;
    in older ones each is replaced by a short mention (their text — files, transcripts — is
    still sent).

    `video_cost`: what a video costs this model (measured, step 29f), else VIDEO_TOKENS each.
    `adjustments`, if given, is filled with one number per message sent: the tokens to add to
    estimate_tokens() for its videos (their measured cost minus VIDEO_TOKENS).

    Tool calls of an answer (step 32a, metadata "tool_rounds") are sent back in the OpenAI
    format (assistant with tool_calls, then one tool message per result, framed as data) when
    tools are offered; otherwise as a short text before the answer (a model without tools may
    refuse tool messages).

    `artifacts` (step 34): the conversation's artifacts; the references of past answers
    ("[[artifact:art_x:v2]]") are sent as self-closing tags (`<artifact id=… />`).

    The instructions of a command (step 62) go with the last message only; the question after
    it says that they are over.

    `keep_citations` (step 48): the passages past answers cite are still in the conversation
    (the model searched them itself); otherwise their numbers are taken away."""
    messages: list[ChatMessage] = []
    cuts: list[Truncation] = []
    with_media = [m.id for m in path if any(is_media(a) for a in (attachments or {}).get(m.id, []))]
    keep_media = set(with_media[-1:]) if media_history == "last" else set(with_media)
    for m in path:
        rounds = (m.meta or {}).get("tool_rounds") if m.role == MessageRole.ASSISTANT else None
        if m.role == MessageRole.ASSISTANT and (
            m.status == MessageStatus.ERROR or (not m.content and not rounds)
        ):
            continue
        if rounds and tools_offered:
            for tool_round in rounds:
                messages.append(
                    {
                        "role": "assistant",
                        "content": tool_round.get("content") or None,
                        "tool_calls": [
                            openai_call(c["id"], c["name"], c.get("arguments", ""))
                            for c in tool_round.get("calls", [])
                        ],
                    }
                )
                messages.extend(
                    {
                        "role": "tool",
                        "tool_call_id": c["id"],
                        "content": tool_engine.framed(
                            c["name"],
                            tool_engine.Outcome(c.get("status", "error"), c.get("result", ""), 0),
                        ),
                    }
                    for c in tool_round.get("calls", [])
                )
                if adjustments is not None:
                    adjustments.extend([0] * (1 + len(tool_round.get("calls", []))))
            if not m.content:
                continue
        text: str = m.content
        if m is path[-1] and m.role == MessageRole.USER:  # its command, if any (step 62)
            before = [q for q in path[:-1] if q.role == MessageRole.USER]
            text = commands.for_model(m, before[-1] if before else None)
        if m.role == MessageRole.ASSISTANT:  # past visuals, without their content (step 36a)
            text = cards.for_model(visuals.for_model(text))  # and cards (step 39a)
            kept = keep_citations and searched_by_model(m)
            if not kept and (given := sources_of(m)):
                text = without_citations(text, given)
        if m.role == MessageRole.ASSISTANT and artifacts is not None:
            text = for_model(text, artifacts, (written or {}).get(m.id))
        if rounds and not tools_offered:
            text = "\n\n".join([tool_summary(rounds), text] if text else [tool_summary(rounds)])
        if include_reasoning and m.role == MessageRole.ASSISTANT and m.reasoning:
            text = f"<think>\n{m.reasoning}\n</think>\n\n{text}"
        joined = (attachments or {}).get(m.id, [])
        notes: list[str] = []
        if m.id not in keep_media:  # an older message: its media are only mentioned
            notes = [old_media_note(a) for a in joined if is_media(a)]
            media: list[Attachment] = []
        else:
            media = joined
        images = [url for a in media if (url := data_url(a))]
        sounds = [part for a in media if hears_audio and (part := audio_part(a))]
        videos: list[dict[str, Any]] = []
        video_tokens = 0
        for a in (a for a in media if is_video(a)):
            frames = frames_of(a)
            if sees_video and (part := video_part(a)):
                videos.append(part)
                notes.append(t("chat.video_attached", name=a.filename))
                info = video_info(a)
                measured = (
                    video_cost.estimate(info.get("duration"), info.get("width"), info.get("height"))
                    if video_cost
                    else None
                )
                video_tokens += measured if measured is not None else VIDEO_TOKENS
            elif sees_images and frames:
                images += [frame_data_url(path) for _, path in frames]
                moments = ", ".join(timestamp(seconds) for seconds, _ in frames)
                notes.append(
                    t("chat.video_frames", name=a.filename, count=len(frames), moments=moments)
                )
            else:
                notes.append(t("chat.video_unseen", name=a.filename))
        files = [
            AttachedText(a.filename, extracted, label_of(a))
            for a in joined
            if (extracted := text_of(a)) is not None
        ]
        if files:
            own = estimate_tokens({"role": "user", "content": text})
            budget = files_budget(
                max_context,
                max_tokens,
                reserved_tokens + own + (len(images) + len(sounds)) * IMAGE_TOKENS + video_tokens,
            )
            texts, cuts = fit(files, budget)
            text = with_files(text, files, texts)
        else:
            cuts = []
        if notes:
            text = "\n\n".join([*notes, text] if text else notes)
        content: Any = text
        if images or sounds or videos:
            parts: list[dict[str, Any]] = [{"type": "text", "text": text}] if text else []
            parts += [{"type": "image_url", "image_url": {"url": url}} for url in images]
            parts += sounds + videos
            content = parts
        messages.append({"role": m.role, "content": content})
        if adjustments is not None:
            adjustments.append(video_tokens - len(videos) * VIDEO_TOKENS)
    return messages, cuts


def tool_summary(rounds: list[dict[str, Any]]) -> str:
    """Tool calls of a past answer as text, for a request without tools."""
    lines = []
    for tool_round in rounds:
        if tool_round.get("content"):
            lines.append(tool_round["content"])
        for c in tool_round.get("calls", []):
            result = str(c.get("result", ""))[:500]
            lines.append(
                t(
                    "chat.tool_called",
                    name=c.get("name"),
                    arguments=c.get("arguments", ""),
                    result=result,
                )
            )
    return "\n".join(lines)


def is_media(attachment: Attachment) -> bool:
    """Images, sounds and videos: what costs the most to send again (their text, if any, is
    cheap and always sent)."""
    return is_image(attachment) or is_audio(attachment) or is_video(attachment)


def old_media_note(attachment: Attachment) -> str:
    """What an older message says instead of sending its image, sound or video again."""
    if is_image(attachment):
        return t("chat.old_image", name=attachment.filename)
    if is_video(attachment):
        return t("chat.old_video", name=attachment.filename)
    return t("chat.old_audio", name=attachment.filename)


def label_of(attachment: Attachment) -> str | None:
    """How the model is told what an attachment's text is (None: a file)."""
    if is_audio(attachment):
        return t("chat.audio_transcript")
    if is_video(attachment):
        return t("chat.video_transcript")
    return None


def sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


async def _single_error(error: ProviderError) -> AsyncIterator[StreamEvent]:
    yield Error(error.kind, error.message)


class AnswerRecorder:
    """Accumulates an answer and saves it in its own database session (the request's
    session is already closed while the answer streams)."""

    def __init__(self, engine: Engine, message_id: int) -> None:
        self.engine = engine
        self.message_id = message_id
        self.content: list[str] = []
        self.reasoning: list[str] = []
        self.started = time.monotonic()
        self.first_token: float | None = None
        self.reasoning_started: float | None = None  # first and last reasoning piece
        self.reasoning_ended: float | None = None
        self.last_save = self.started
        self.usage: Usage | None = None
        self.finish_reason: str | None = None
        self.error: Error | None = None
        self.extra: dict[str, Any] = {}  # e.g. how many old messages were left out

    def add(self, event: ContentDelta | ReasoningDelta) -> None:
        now = time.monotonic()
        if self.first_token is None:
            self.first_token = now
        if isinstance(event, ReasoningDelta):
            self.reasoning_started = self.reasoning_started or now
            self.reasoning_ended = now
        (self.content if isinstance(event, ContentDelta) else self.reasoning).append(event.text)

    def metadata(self) -> dict[str, Any]:
        now = time.monotonic()
        meta: dict[str, Any] = {"duration_ms": int((now - self.started) * 1000), **self.extra}
        if self.first_token is not None:
            meta["first_token_ms"] = int((self.first_token - self.started) * 1000)
        if self.usage is not None:
            for field in ("prompt_tokens", "completion_tokens", "total_tokens"):
                value = getattr(self.usage, field)
                if value is not None:
                    meta[field] = value
            writing = now - self.first_token if self.first_token is not None else 0
            if self.usage.completion_tokens and writing > 0:
                meta["tokens_per_second"] = round(self.usage.completion_tokens / writing, 1)
        if self.reasoning_started is not None and self.reasoning_ended is not None:
            meta["reasoning_ms"] = int((self.reasoning_ended - self.reasoning_started) * 1000)
        if self.finish_reason:
            meta["finish_reason"] = self.finish_reason
        if self.error is not None:
            meta["error"] = self.error.message
            meta["error_kind"] = self.error.kind
        return meta

    def save(self, status: MessageStatus) -> dict[str, Any]:
        meta = self.metadata()
        with Session(self.engine) as db:
            message = db.get(Message, self.message_id)
            if message is None:  # conversation deleted meanwhile
                return meta
            message.content = "".join(self.content)
            message.reasoning = "".join(self.reasoning) or None
            message.status = status
            message.meta = meta
            message.updated_at = utc_now()
            db.add(message)
            db.commit()
        self.last_save = time.monotonic()
        return meta

    def save_if_due(self) -> None:
        if time.monotonic() - self.last_save >= SAVE_EVERY:
            self.save(MessageStatus.STREAMING)


@dataclass(frozen=True)
class ToolSession:
    """The tools offered for one answer, and their limits."""

    registry: tool_engine.ToolRegistry
    max_rounds: int = 8
    timeout: float = 30.0
    max_chars: int = 20_000
    # Approval (step 32b): mode of each tool (absent: "confirm"), the waiting room of the
    # decisions, whose answer it is, and the tools always allowed in this conversation.
    modes: dict[str, approval.ToolMode] = field(default_factory=dict)
    approvals: approval.ApprovalBroker | None = None
    user_id: int = 0
    conversation_id: int = 0
    allowed: set[str] = field(default_factory=set)
    approval_timeout: float = 300.0
    keep_alive: float = 15.0  # seconds between two SSE comments while waiting

    def needs_approval(self, name: str) -> bool:
        mode = self.modes.get(name, approval.default_mode(name))
        return mode == approval.ToolMode.CONFIRM and name not in self.allowed


def shorten_result(text: str, tools: ToolSession) -> str:
    return tool_engine.shorten(text, tools.max_chars)


def save_allowed_tools(engine: Engine, conversation_id: int, allowed: set[str]) -> None:
    """« Toujours autoriser dans cette conversation » (step 32b)."""
    with Session(engine) as db:
        conversation = db.get(Conversation, conversation_id)
        if conversation is None:
            return
        conversation.allowed_tools = sorted(allowed)
        db.add(conversation)
        db.commit()


def openai_call(call_id: str, name: str, arguments: str) -> dict[str, Any]:
    return {"id": call_id, "type": "function", "function": {"name": name, "arguments": arguments}}


async def answer_stream(
    *,
    engine: Engine,
    user_message: Message,
    assistant_message: Message,
    messages: list[ChatMessage],
    client: LLMProvider | None,
    client_error: ProviderError | None = None,
    params: dict[str, Any] | None = None,
    trimmed: int = 0,
    max_context: int | None = None,
    truncated_files: list[Truncation] | None = None,
    title_question: str | None = None,
    title_client: LLMProvider | None = None,
    title_model: str | None = None,
    tools: ToolSession | None = None,
    artifacts: ArtifactRecorder | None = None,
    autofix: bool = False,
    persona: dict[str, str] | None = None,
    sources: Sources | None = None,
) -> AsyncIterator[str]:
    """`title_client` / `title_model`: the model chosen to write titles (Administration >
    Modèles); None: the conversation's own model writes it.

    `tools` (step 32a): the tools offered to the model. When it asks for some, each is run
    (arguments validated, time and size limited), its result is sent back framed as untrusted
    data, and the model is asked again — at most `tools.max_rounds` times. The calls of each
    round are kept with the answer (metadata "tool_rounds"), so they follow its branch.

    `artifacts` (step 34): reads the artifacts in the answer and saves them; the answer keeps
    a reference to each instead of its content.

    `autofix` (step 36b): an artifact that cannot be shown (checked by the server, or by the
    browser for Mermaid) is sent back to the model once, with the exact error, to be written
    again; what is still wrong is kept in the metadata ("artifact_problems").

    `persona` (step 42): who answers, kept with the answer (metadata "persona").

    `sources` (step 48): the passages of the documents given to the model, and those its
    searches add; kept with the answer (metadata "sources").

    `title_question`: set for the first answer of a conversation whose title may still be
    replaced; once the answer is complete, the model is asked for a title."""
    recorder = AnswerRecorder(engine, assistant_message.id)
    if persona:
        recorder.extra = {"persona": persona}
    if trimmed:
        recorder.extra = {**recorder.extra, "trimmed_messages": trimmed, "max_context": max_context}
    files = [cut.as_dict() for cut in truncated_files or []]
    if files:
        recorder.extra = {**recorder.extra, "truncated_files": files, "max_context": max_context}
    events = (
        client.stream_chat(messages, assistant_message.model or "", params or None)
        if client is not None
        else _single_error(client_error or ProviderError("invalid", t("llm.provider_unusable")))
    )
    finished = False
    try:
        yield sse("user_message", {"id": user_message.id, "parent_id": user_message.parent_id})
        yield sse(
            "assistant_start",
            {
                "id": assistant_message.id,
                "parent_id": assistant_message.parent_id,
                "provider_id": assistant_message.provider_id,
                "model": assistant_message.model,
                **({"persona": persona} if persona else {}),
            },
        )
        if trimmed:
            yield sse("context_trimmed", {"removed": trimmed, "max_context": max_context})
        if files:
            yield sse("files_truncated", {"files": files, "max_context": max_context})
        if sources is not None and (known := sources.metadata("")):
            recorder.extra = {**recorder.extra, **known}
            yield sse("sources", {"sources": sources.items, "error": sources.error})
        rounds: list[dict[str, Any]] = []
        round_number = 0
        while True:
            calls: list[ToolCall] = []
            async for event in events:
                if isinstance(event, ContentDelta) and artifacts is not None:
                    for shown in _shown(artifacts.feed(event.text), recorder):
                        yield shown
                    recorder.save_if_due()
                elif isinstance(event, ContentDelta | ReasoningDelta):
                    recorder.add(event)
                    yield sse(event.type, {"text": event.text})
                    recorder.save_if_due()
                elif isinstance(event, ToolCall):
                    calls.append(event)
                elif isinstance(event, Usage):
                    recorder.usage = event
                elif isinstance(event, Done):
                    recorder.finish_reason = event.finish_reason
                elif isinstance(event, Error):
                    recorder.error = event
            if artifacts is not None:  # end of this round's text: an open artifact ends
                for shown in _shown(artifacts.flush(), recorder):
                    yield shown
            if recorder.error is not None or not calls or tools is None or client is None:
                break
            if round_number >= tools.max_rounds:
                recorder.error = Error(
                    "tools",
                    t("chat.tool_rounds_limit", max=tools.max_rounds),
                )
                break
            round_number += 1
            text = "".join(recorder.content)
            recorder.content = []
            current: dict[str, Any] = {"content": text, "calls": []}
            rounds.append(current)
            recorder.extra["tool_rounds"] = rounds
            messages = [
                *messages,
                {
                    "role": "assistant",
                    "content": text or None,
                    "tool_calls": [openai_call(c.id, c.name, c.arguments) for c in calls],
                },
            ]
            for call in calls:
                record: dict[str, Any] = {
                    "id": call.id,
                    "name": call.name,
                    "arguments": call.arguments,
                    "status": "running",
                }
                current["calls"].append(record)
                where = {"round": len(rounds) - 1}
                prepared = tool_engine.prepare(tools.registry, call.name, call.arguments)
                ask = (
                    not isinstance(prepared, str)
                    and tools.approvals is not None
                    and tools.needs_approval(call.name)
                )
                if ask and tools.approvals is not None:
                    approval_id, waiting = tools.approvals.open(
                        tools.user_id, tools.conversation_id, call.name
                    )
                    record.update(status="pending", approval_id=approval_id)
                yield sse("tool_call_start", {**where, "content": text, **record})
                if isinstance(prepared, str):
                    outcome = tool_engine.Outcome("error", shorten_result(prepared, tools), 0)
                elif ask and tools.approvals is not None:
                    recorder.save(MessageStatus.STREAMING)
                    yield sse(
                        "tool_approval_required",
                        {**where, "id": call.id, "approval_id": approval_id, "name": call.name},
                    )
                    decision: approval.Decision | None = None
                    deadline = time.monotonic() + tools.approval_timeout
                    try:
                        while decision is None and (left := deadline - time.monotonic()) > 0:
                            try:
                                decision = await asyncio.wait_for(
                                    asyncio.shield(waiting.future), min(tools.keep_alive, left)
                                )
                            except TimeoutError:
                                if deadline > time.monotonic():  # keeps proxies from closing
                                    yield ": waiting for the user's decision\n\n"
                    finally:
                        tools.approvals.close(approval_id)
                    del record["approval_id"]
                    yield sse(
                        "tool_approval_decided",
                        {**where, "id": call.id, "decision": decision or "timeout"},
                    )
                    if decision == approval.Decision.ALLOW_CONVERSATION:
                        tools.allowed.add(call.name)
                        save_allowed_tools(engine, tools.conversation_id, tools.allowed)
                    if decision in (approval.Decision.ALLOW, approval.Decision.ALLOW_CONVERSATION):
                        record["status"] = "running"
                        outcome = await tool_engine.execute(
                            prepared, timeout=tools.timeout, max_chars=tools.max_chars
                        )
                    else:
                        text_refused = t("tools.refused") if decision else t("tools.no_answer")
                        outcome = tool_engine.refused(text_refused, tools.max_chars)
                else:
                    outcome = await tool_engine.execute(
                        prepared, timeout=tools.timeout, max_chars=tools.max_chars
                    )
                record.update(
                    status=outcome.status, result=outcome.result, duration_ms=outcome.duration_ms
                )
                yield sse("tool_call_end", {**where, **record})
                if call.name == SEARCH_TOOL and sources is not None and sources.items:
                    recorder.extra["sources"] = list(sources.items)
                    yield sse("sources", {"sources": sources.items, "error": None})
                # Step 39a: a card shown by the tool joins the answer, where the model is.
                if call.name == cards.TOOL_NAME and outcome.status == "success":
                    shown_card = cards.tool_block(call.arguments)
                    if shown_card:
                        for shown in _shown([("text", shown_card)], recorder):
                            yield shown
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": call.id,
                        "content": tool_engine.framed(call.name, outcome),
                    }
                )
            recorder.save(MessageStatus.STREAMING)
            await events.aclose()
            events = client.stream_chat(messages, assistant_message.model or "", params or None)
        if artifacts is not None and recorder.error is None:
            async for line in _await_checks(artifacts):
                yield line
            problems = artifacts.unchanged_targets() + artifacts.take_problems()
            if problems and autofix and client is not None:
                async for line in _correct(
                    artifacts, problems, recorder, client, messages, params, assistant_message
                ):
                    yield line
            elif problems:
                for shown in _left(problems, recorder):
                    yield shown
        if (
            recorder.error is not None
            and tools is not None
            and not rounds
            and not recorder.content
            and recorder.error.kind in ("http", "server", "invalid")
        ):
            recorder.error = Error(
                recorder.error.kind,
                t("chat.tools_maybe_refused", message=recorder.error.message),
            )
        _keep_sources(recorder, sources)
        status = MessageStatus.ERROR if recorder.error else MessageStatus.COMPLETE
        meta = recorder.save(status)
        finished = True
        if recorder.error is not None:
            yield sse("error", {"kind": recorder.error.kind, "message": recorder.error.message})
        yield sse("assistant_end", {"id": assistant_message.id, "status": status, "metadata": meta})
        writer = title_client or client
        if title_question is not None and writer is not None and status == MessageStatus.COMPLETE:
            title = await generate_title(
                writer,
                title_model if title_client else assistant_message.model or "",
                title_question,
                "".join(recorder.content),
            )
            public_id = save_title(engine, assistant_message.conversation_id, title)
            if public_id is not None:
                yield sse("conversation_title", {"id": public_id, "title": title})
    finally:
        if artifacts is not None:
            artifacts.settle_checks()  # nothing is awaited any more
        if not finished:  # the browser went away: keep what was received
            if artifacts is not None:  # the artifact being written is kept, incomplete
                for output in artifacts.flush():
                    if output[0] == "text":
                        recorder.content.append(output[1])
            for tool_round in recorder.extra.get("tool_rounds", []):
                for record in tool_round["calls"]:
                    if record.get("status") in ("running", "pending"):
                        record["status"] = "interrupted"
                        record.pop("approval_id", None)
            _keep_sources(recorder, sources)
            recorder.save(MessageStatus.INTERRUPTED)
            logger.info("Answer %s interrupted by the client", assistant_message.id)
        # Closing the LLM stream closes its connection, which stops the generation. Shielded:
        # this also runs while the request is being cancelled.
        with anyio.CancelScope(shield=True):
            await events.aclose()
            if client is not None:
                await client.aclose()
            if title_client is not None:
                await title_client.aclose()


def _keep_sources(recorder: "AnswerRecorder", sources: Sources | None) -> None:
    """The passages kept with the answer, once it is known which earlier ones it cites."""
    if sources is not None:
        texts = [r.get("content") or "" for r in recorder.extra.get("tool_rounds", [])]
        recorder.extra.update(sources.metadata("\n".join([*texts, "".join(recorder.content)])))


# Browser checks (step 36b): how long an answer waits for them, and its keep-alive comments.
CHECK_TIMEOUT = 8.0
CHECK_KEEP_ALIVE = 5.0


async def _await_checks(artifacts: ArtifactRecorder) -> AsyncIterator[str]:
    """Waits (a little) for the browser's checks of this answer's artifacts."""
    futures = [future for _, future in artifacts.pending if not future.done()]
    deadline = time.monotonic() + CHECK_TIMEOUT
    while futures and (left := deadline - time.monotonic()) > 0:
        await asyncio.wait(futures, timeout=min(left, CHECK_KEEP_ALIVE))
        futures = [future for future in futures if not future.done()]
        if futures:
            yield ": waiting for the browser's checks\n\n"
    artifacts.settle_checks()


async def _correct(
    artifacts: ArtifactRecorder,
    problems: list[Problem],
    recorder: "AnswerRecorder",
    client: LLMProvider,
    messages: list[ChatMessage],
    params: dict[str, Any] | None,
    assistant_message: Message,
) -> AsyncIterator[str]:
    """Automatic correction (step 36b): one more request with the exact errors; what the
    model writes joins the answer (the artifacts it writes again become their next version).
    Never a second correction."""
    before = "".join(recorder.content)
    note = "\n\n".join(
        f"_{t('artifacts.autofix_note', title=p.title, error=p.error)}_" for p in problems
    )
    for shown in _shown([("text", f"\n\n{note}\n\n")], recorder):
        yield shown
    recorder.extra["autofix"] = [p.as_dict() for p in problems]
    recorder.save(MessageStatus.STREAMING)
    asked = [
        *messages,
        {
            "role": "assistant",
            "content": for_model(cards.for_model(visuals.for_model(before)), artifacts.known),
        },
        {"role": "user", "content": fix_request(problems)},
    ]
    plain = {k: v for k, v in (params or {}).items() if k not in ("tools", "tool_choice")}
    # The right ones are not written again; cards (step 39a) may be.
    artifacts.only = {p.id for p in problems if not is_card(p)}
    artifacts.cards_written = set()
    events = client.stream_chat(asked, assistant_message.model or "", plain or None)
    try:
        async for event in events:
            if isinstance(event, ContentDelta):
                for shown in _shown(artifacts.feed(event.text), recorder):
                    yield shown
                recorder.save_if_due()
            elif isinstance(event, ReasoningDelta):
                recorder.add(event)
                yield sse(event.type, {"text": event.text})
            elif isinstance(event, Error):  # the answer stays as it was
                logger.warning("Automatic correction failed: %s", event.message)
                break
    finally:
        await events.aclose()
    for shown in _shown(artifacts.flush(), recorder):
        yield shown
    artifacts.only = None
    async for line in _await_checks(artifacts):
        yield line
    # Still wrong: what the correction wrote wrong, and what it did not write again.
    left = artifacts.take_problems() + [
        p
        for p in problems
        if (
            p.type not in artifacts.cards_written
            if is_card(p)
            else artifacts.known[p.id].latest == p.version
        )
    ]
    # A change refused twice (step 38) is the same problem twice: said once.
    left = list({(p.id, p.version): p for p in left if not is_card(p)}.values()) + list(
        {p.type: p for p in left if is_card(p)}.values()
    )
    for shown in _left(left, recorder):
        yield shown


def _left(problems: list[Problem], recorder: "AnswerRecorder") -> list[str]:
    """Problems still there: an artifact's are shown under its card (metadata); a card has no
    other place, so it is said in the answer (step 39a)."""
    found = [p for p in problems if not is_card(p)]
    if found:
        recorder.extra["artifact_problems"] = [p.as_dict() for p in found]
    notes = [
        f"_{t('cards.invalid_note', title=p.title, error=p.error)}_" for p in problems if is_card(p)
    ]
    return _shown([("text", "\n\n" + "\n\n".join(notes) + "\n\n")], recorder) if notes else []


def _shown(outputs: list, recorder: AnswerRecorder) -> list[str]:
    """Events to send for what the artifact recorder returned; its text joins the answer."""
    sent: list[str] = []
    for output in outputs:
        if output[0] == "text":
            recorder.add(ContentDelta(output[1]))
            sent.append(sse("content_delta", {"text": output[1]}))
        else:
            sent.append(sse(output[1], output[2]))
    return sent


def save_title(engine: Engine, conversation_id: int, title: str) -> str | None:
    """Stores a generated title, unless the user renamed the conversation meanwhile. Returns
    the conversation's public id when the title was stored."""
    with Session(engine) as db:
        conversation = db.get(Conversation, conversation_id)
        if conversation is None or not conversation.title_is_auto:
            return None
        conversation.title = title
        conversation.title_is_auto = False
        db.add(conversation)
        db.commit()
        return conversation.public_id


class ChatStreamResponse(StreamingResponse):
    """A streaming response that always notices when the browser disconnects and always
    closes its generator (Starlette alone only notices on the next write with recent
    servers, and leaves the generator to the garbage collector)."""

    def __init__(self, content: AsyncIterator[str]) -> None:
        super().__init__(
            content,
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            async with anyio.create_task_group() as group:

                async def stream() -> None:
                    # OSError: the browser went away during a write.
                    with contextlib.suppress(OSError):
                        await self.stream_response(send)
                    group.cancel_scope.cancel()

                group.start_soon(stream)
                await self.listen_for_disconnect(receive)
                group.cancel_scope.cancel()
        finally:
            with anyio.CancelScope(shield=True):
                await self.body_iterator.aclose()  # type: ignore[union-attr]
