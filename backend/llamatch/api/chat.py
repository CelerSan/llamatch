"""Sending a message, or regenerating an answer; the answer is streamed back (see
llamatch/chat.py)."""

import dataclasses

import anyio.from_thread
from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlmodel import col, select

from llamatch import model_library, video_cost
from llamatch import tools as tool_engine
from llamatch.api.conversations import OwnConversation
from llamatch.app_settings import media_history
from llamatch.artifact_guide import (
    artifact_contents,
    artifact_instructions,
    contents_budget,
    latest_type,
    mentioned,
    modules_for,
    written_in_history,
)
from llamatch.artifact_guides import asks_change, guide_tool
from llamatch.artifact_stream import ArtifactRecorder, known_artifacts
from llamatch.attachments import attachments_of, copy_to
from llamatch.auth import CurrentUser, SessionDep
from llamatch.cards import TOOL_NAME as CARD_TOOL
from llamatch.cards import answer_texts, card_tool, steps_count
from llamatch.chat import ChatStreamResponse, ToolSession, answer_stream, history
from llamatch.commands import asked_text, called, typed_text
from llamatch.config import get_settings
from llamatch.conversations import path_to
from llamatch.document_settings import ON_DEMAND
from llamatch.document_settings import load as document_settings
from llamatch.document_sources import TOOL_NAME as SEARCH_TOOL
from llamatch.document_sources import (
    Sources,
    consult,
    has_documents,
    search_tool,
    searched_by_model,
    sources_of,
    tool_note,
    with_passages,
    with_reminder,
)
from llamatch.i18n import t
from llamatch.llm.base import LLMProvider, ProviderError
from llamatch.llm.catalog import can_use_model, make_client
from llamatch.mcp_servers import McpLimits, registry_tools
from llamatch.model_settings import effective_settings, estimate_tokens, prepare_request
from llamatch.models import (
    Attachment,
    Conversation,
    Message,
    MessageRole,
    MessageStatus,
    Persona,
    Provider,
    ProviderType,
    User,
    Workspace,
    utc_now,
)
from llamatch.personas import find_persona, offered_in, persona_in, snapshot, with_persona
from llamatch.reasoning import ReasoningLevel, apply_level
from llamatch.tools import approval
from llamatch.tools.builtin import SYSTEMS, ClientInfo, builtin_tools, valid_timezone
from llamatch.workspaces import allowed_tools, own_tool_modes

router = APIRouter(prefix="/conversations", tags=["chat"])
messages_router = APIRouter(prefix="/messages", tags=["chat"])

MAX_CONTENT = 100_000  # characters
MAX_FILES = 8  # per message
SSE_DOC = {
    "response_class": StreamingResponse,  # for the documentation only
    "responses": {200: {"content": {"text/event-stream": {}}, "description": "Server-sent events"}},
}


def check_model_id(v: str) -> str:
    v = v.strip()
    if not v or len(v) > 300:
        raise ValueError(t("models.invalid_id"))
    return v


class ClientContext(BaseModel):
    """What the browser tells about itself, for the browser tools (step 32a). Values that are
    not a known time zone or system are ignored (never an error)."""

    timezone: str | None = None
    os: str | None = None

    @field_validator("timezone", mode="before")
    @classmethod
    def _timezone(cls, v: object) -> str | None:
        return valid_timezone(v) if isinstance(v, str) else None

    @field_validator("os", mode="before")
    @classmethod
    def _os(cls, v: object) -> str | None:
        return v if isinstance(v, str) and v in SYSTEMS else None


def kinds_on(conversation: Conversation) -> bool:
    """Artifacts, visuals (step 36a) or cards (step 39a): the answer is read for them."""
    return (
        conversation.artifacts_enabled or conversation.visuals_enabled or conversation.cards_enabled
    )


class ModelChoice(BaseModel):
    provider_id: int
    model: str
    # Persona that answers (step 42), saved with the conversation: its own model is used, not
    # the one above. Omitted: unchanged; null: none, the model above answers.
    persona_id: str | None = None
    client: ClientContext | None = None
    # « Outils MCP » switch (step 32c): saved with the conversation; omitted: unchanged.
    mcp_tools: bool | None = None
    # Reasoning level of the composer (step 32d): saved with the conversation; omitted:
    # unchanged; "auto": the model's own settings.
    reasoning_level: ReasoningLevel | None = None
    # « Artefacts » switch (step 34): saved with the conversation; omitted: unchanged.
    artifacts: bool | None = None
    # « Visuels » switch (step 36a): saved with the conversation; omitted: unchanged.
    visuals: bool | None = None
    # « Cartes » switch (step 39a): saved with the conversation; omitted: unchanged.
    cards: bool | None = None
    # « Documents » switch (step 48): saved with the conversation; omitted: unchanged.
    documents: bool | None = None
    # « Corriger automatiquement » switch (step 36b): saved with the conversation; omitted:
    # unchanged.
    autofix: bool | None = None
    # The browser checks Mermaid artifacts and sends the result (step 36b).
    checks: bool = False
    # The artifact open in the side panel (step 38): its latest version is given to the model.
    open_artifact: str | None = Field(default=None, max_length=20)

    _model = field_validator("model")(check_model_id)


class MessageCreate(ModelChoice):
    """parent_id omitted: the message follows the branch being shown (current_leaf_id).
    parent_id null: a new first message (e.g. an edited first question)."""

    content: str
    parent_id: int | None = None
    # Files (images, text, code) uploaded with POST /api/attachments, sent with this message.
    attachment_ids: list[int] = []

    @field_validator("content")
    @classmethod
    def _content(cls, v: str) -> str:
        if len(v) > MAX_CONTENT:
            raise ValueError(t("chat.message_too_long", max=MAX_CONTENT))
        return v

    @field_validator("attachment_ids")
    @classmethod
    def _files(cls, v: list[int]) -> list[int]:
        if len(v) > MAX_FILES:
            raise ValueError(t("chat.too_many_files", max=MAX_FILES))
        return list(dict.fromkeys(v))

    @model_validator(mode="after")
    def _not_empty(self) -> "MessageCreate":
        if not self.content.strip() and not self.attachment_ids:
            raise ValueError(t("chat.message_empty"))
        return self


def client_info(payload: ModelChoice) -> ClientInfo:
    client = payload.client or ClientContext()
    return ClientInfo(timezone=client.timezone, os=client.os)


def usable_provider(db: SessionDep, user: User, choice: ModelChoice) -> Provider:
    provider = db.get(Provider, choice.provider_id)
    if provider is None or not provider.enabled:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("chat.provider_unavailable"))
    if not can_use_model(db, user, provider.id, choice.model):
        raise HTTPException(status.HTTP_403_FORBIDDEN, t("chat.model_forbidden"))
    return provider


def chosen_persona(
    db: SessionDep, user: User, conversation: Conversation, choice: ModelChoice
) -> Persona | None:
    """The persona asked for, else (field omitted) the conversation's own."""
    workspace = db.get(Workspace, conversation.workspace_id)
    if "persona_id" not in choice.model_fields_set:
        return persona_in(db, conversation.persona_id, workspace)
    if choice.persona_id is None:
        return None
    persona = find_persona(db, user.id, choice.persona_id)
    if persona is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("personas.not_found"))
    if not offered_in(persona, conversation.workspace_id):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("personas.other_workspace"))
    return persona


def answering(
    db: SessionDep, user: User, conversation: Conversation, choice: ModelChoice
) -> tuple[Persona | None, Provider, str]:
    """Who answers: the persona, if any, and the model (the persona's own)."""
    persona = chosen_persona(db, user, conversation, choice)
    if persona is None:
        return None, usable_provider(db, user, choice), choice.model
    if persona.provider_id is None:  # its provider was deleted
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("chat.provider_unavailable"))
    own = ModelChoice(provider_id=persona.provider_id, model=persona.model)
    return persona, usable_provider(db, user, own), persona.model


def documents_for(
    db: SessionDep,
    request: Request,
    user: User,
    conversation: Conversation,
    payload: ModelChoice,
    question: str,
    before: list[Message],
    provider: Provider,
    model: str,
) -> tuple[Sources | None, bool]:
    """The documents of the workspace for this answer (step 48): the passages found for the
    question, and whether the model searches by itself instead. (None, False): not used.

    `before`: the messages before the question. Called before anything is written: a slow
    embedding server never keeps the database locked."""
    on = conversation.documents_enabled if payload.documents is None else payload.documents
    workspace = db.get(Workspace, conversation.workspace_id)
    if not on or workspace is None or not has_documents(db, workspace):
        return None, False
    settings = effective_settings(db, user.id, provider.id, model)
    has_tools = settings.tools_enabled and provider.type == ProviderType.OPENAI_COMPATIBLE
    if document_settings(workspace).use == ON_DEMAND and has_tools:
        # Its past searches are still in the conversation: their numbers too.
        return Sources([s for m in before if searched_by_model(m) for s in sources_of(m)]), True
    state = request.app.state
    questions = [typed_text(m) for m in before if m.role == MessageRole.USER and m.content]
    sources = anyio.from_thread.run(
        consult,
        state.engine,
        workspace.id,
        question,
        questions[-1] if questions else None,
        state.secret_box,
        state.model_catalog.transport,
    )
    return sources, False


def answer(
    *,
    db: SessionDep,
    request: Request,
    user: User,
    conversation: Conversation,
    user_message: Message,
    provider: Provider,
    model: str,
    persona: Persona | None = None,
    client_info: ClientInfo | None = None,
    mcp_tools: bool | None = None,
    reasoning_level: str | None = None,
    artifacts: bool | None = None,
    visuals: bool | None = None,
    cards: bool | None = None,
    documents: bool | None = None,
    autofix: bool | None = None,
    checks: bool = False,
    open_artifact: str | None = None,
    sources: Sources | None = None,
    search_by_model: bool = False,
) -> ChatStreamResponse:
    """Creates the answer to `user_message` (a new branch if it already has one), makes it the
    branch shown, and streams it."""
    state = request.app.state
    if mcp_tools is not None and conversation.mcp_enabled != mcp_tools:
        conversation.mcp_enabled = mcp_tools
        db.add(conversation)
    if artifacts is not None and conversation.artifacts_enabled != artifacts:
        conversation.artifacts_enabled = artifacts
        db.add(conversation)
    if visuals is not None and conversation.visuals_enabled != visuals:
        conversation.visuals_enabled = visuals
        db.add(conversation)
    if cards is not None and conversation.cards_enabled != cards:
        conversation.cards_enabled = cards
        db.add(conversation)
    if documents is not None and conversation.documents_enabled != documents:
        conversation.documents_enabled = documents
        db.add(conversation)
    if autofix is not None and conversation.autofix_enabled != autofix:
        conversation.autofix_enabled = autofix
        db.add(conversation)
    if reasoning_level is not None:
        level = None if reasoning_level == "auto" else reasoning_level
        if conversation.reasoning_level != level:
            conversation.reasoning_level = level
            db.add(conversation)
    client: LLMProvider | None = None
    client_error: ProviderError | None = None
    try:
        client = make_client(provider, state.secret_box, state.model_catalog.transport)
    except ProviderError as exc:  # e.g. key unreadable after secret.key changed
        client_error = exc

    now = utc_now()
    assistant_message = Message(
        conversation_id=conversation.id,
        parent_id=user_message.id,
        role=MessageRole.ASSISTANT,
        provider_id=provider.id,
        model=model,
        status=MessageStatus.STREAMING,
        created_at=now,
        updated_at=now,
    )
    db.add(assistant_message)
    db.flush()
    conversation.current_leaf_id = assistant_message.id
    conversation.updated_at = now
    conversation.last_provider_id = provider.id
    conversation.last_model = model
    conversation.persona_id = persona.id if persona else None
    db.add(conversation)
    # First question of a conversation whose title may still be replaced: ask for a title.
    title_question = (
        typed_text(user_message)
        if conversation.title_is_auto and user_message.parent_id is None
        else None
    )
    title_client, title_model = (
        title_writer(db, user, state) if title_question is not None else (None, None)
    )
    settings = effective_settings(db, user.id, provider.id, model)
    # The workspace's shared instructions (step 40), right after the model's own prompt.
    workspace = db.get(Workspace, conversation.workspace_id)
    if workspace is not None and workspace.instructions:
        parts = [settings.system_prompt, workspace.instructions]
        settings = dataclasses.replace(settings, system_prompt="\n\n".join(p for p in parts if p))
    if persona is not None:  # its prompt comes last (step 42)
        settings = with_persona(settings, persona)
    # Tools (step 32a): only when the model's option is on, and for OpenAI-compatible servers
    # (Anthropic and Google have their own tool formats: later, step 60).
    tools = None
    if settings.tools_enabled and provider.type == ProviderType.OPENAI_COMPATIBLE:
        config = get_settings()
        modes = approval.tool_modes(db)
        if workspace is not None:  # the workspace's own modes (step 41)
            modes = approval.with_own_modes(modes, own_tool_modes(workspace))
        if persona is not None:  # then the persona's (step 60)
            modes = approval.with_own_modes(modes, approval.read_modes(persona.tool_modes))
        registry = builtin_tools(client_info)
        if conversation.artifacts_enabled or conversation.visuals_enabled:  # step 36, 36a
            registry.add(guide_tool())
        if conversation.cards_enabled:  # step 39a
            registry.add(card_tool())
        if search_by_model:  # step 48
            registry.add(
                search_tool(
                    state.engine,
                    conversation.workspace_id,
                    sources,
                    state.secret_box,
                    state.model_catalog.transport,
                )
            )
        if conversation.mcp_enabled:  # MCP tools (step 32c) only where the switch is on
            limits = McpLimits(config.mcp_timeout, config.mcp_max_response_chars)
            for tool in registry_tools(db, state.secret_box, state.engine, limits):
                registry.add(tool)
        for name in settings.excluded_tools:  # not attributed to this model (admin or user)
            registry.tools.pop(name, None)
        for name, mode in modes.items():  # a forbidden tool is never offered (step 32b)
            if mode == approval.ToolMode.FORBIDDEN:
                registry.tools.pop(name, None)
        # Only the tools that both the workspace and the persona allow (step 60).
        for only in (
            allowed_tools(workspace) if workspace is not None else None,
            approval.read_allowed(persona.allowed_tools) if persona is not None else None,
        ):
            if only is not None:
                for name in registry.tools.keys() - set(only):
                    registry.tools.pop(name)
        tools = ToolSession(
            registry=registry,
            max_rounds=config.tool_max_rounds,
            timeout=config.tool_timeout,
            max_chars=config.tool_result_max_chars,
            modes=modes,
            approvals=state.approvals,
            user_id=user.id,
            conversation_id=conversation.id,
            allowed=set(conversation.allowed_tools or []),
            approval_timeout=config.tool_approval_timeout,
            keep_alive=config.sse_keep_alive,
        )
        if registry.tools:
            note = tool_engine.tool_note()
            prompt = f"{settings.system_prompt}\n\n{note}" if settings.system_prompt else note
            settings = dataclasses.replace(settings, system_prompt=prompt)
    # The administrator's maximum context, else the one the server announces.
    if settings.max_context is None:
        announced = state.model_catalog.context_length(provider.id, model)
        settings = dataclasses.replace(settings, max_context=announced)
    # Artifacts (step 34): the model is told how to write them, with the conversation's list;
    # the detailed rules of a type only when the message calls for them (step 36); the
    # latest content of the artifacts the user names or has open (step 38).
    known = known_artifacts(db, conversation.id)
    targets: list[str] = []
    path = path_to(db, conversation, user_message.id)
    written: dict[int, dict[str, tuple[int, str]]] = {}
    if kinds_on(conversation):  # visuals: step 36a; cards: step 39a
        message = asked_text(user_message)
        talked_about = mentioned(message, open_artifact, known)
        # The ones to change: named with @, or open in the panel with a request to change.
        targets = [
            i
            for i in talked_about
            if f"@{i}" in message or (i == open_artifact and asks_change(message))
        ]
        latest = known[talked_about[0]].type if talked_about else latest_type(db, conversation.id)
        modules = modules_for(message, latest)
        offered = tools is not None and "read_artifact_guide" in tools.registry.tools
        written, budget = written_in_history(
            db,
            talked_about,
            {m.id for m in path},
            contents_budget(settings.max_context, settings.max_tokens),
        )
        inline = {i for by_answer in written.values() for i in by_answer}
        contents = artifact_contents(
            db, [i for i in talked_about if i not in inline], known, budget
        )
        guide = artifact_instructions(
            known,
            modules,
            tools=offered,
            artifacts=conversation.artifacts_enabled,
            visuals=conversation.visuals_enabled,
            contents=contents,
            cards=conversation.cards_enabled,
            card_tool=tools is not None and CARD_TOOL in tools.registry.tools,
        )
        prompt = f"{settings.system_prompt}\n\n{guide}" if settings.system_prompt else guide
        settings = dataclasses.replace(settings, system_prompt=prompt)
    # Last, so that it is not lost among the longer instructions (step 48).
    if tools is not None and workspace is not None and SEARCH_TOOL in tools.registry.tools:
        prompt = f"{settings.system_prompt}\n\n{tool_note(db, workspace)}"
        settings = dataclasses.replace(settings, system_prompt=prompt)
    files = attachments_of(db, [m.id for m in path if m.role == MessageRole.USER])
    system_tokens = (
        estimate_tokens({"role": "system", "content": settings.system_prompt})
        if settings.system_prompt
        else 0
    )
    if sources is not None:
        sources.fit(settings.max_context)
    adjustments: list[int] = []
    past, truncated_files = history(
        path,
        settings.include_reasoning,
        files,
        settings.max_context,
        settings.max_tokens,
        system_tokens + (sources.tokens() if sources else 0),
        hears_audio=state.model_catalog.reads(db, provider.id, model, "audio"),
        sees_images=state.model_catalog.reads(db, provider.id, model, "vision"),
        sees_video=state.model_catalog.reads(db, provider.id, model, "video"),
        media_history=media_history(db, provider.id, model),
        video_cost=video_cost.load(db, provider.id, model),
        adjustments=adjustments,
        tools_offered=tools is not None,
        artifacts=known,
        written=written,
        keep_citations=search_by_model,
    )
    if sources is not None and sources.items:
        with_passages(past, sources.prompt())
    if tools is not None and SEARCH_TOOL in tools.registry.tools:
        with_reminder(past)
    request_to_llm = prepare_request(past, settings, adjustments)
    if tools is not None and tools.registry.tools:
        request_to_llm.params["tools"] = tools.registry.openai()
    params = apply_level(request_to_llm.params, conversation.reasoning_level, provider.type)
    db.commit()
    db.refresh(user_message)
    db.refresh(assistant_message)

    return ChatStreamResponse(
        answer_stream(
            engine=state.engine,
            user_message=user_message,
            assistant_message=assistant_message,
            messages=request_to_llm.messages,
            params=params,
            trimmed=request_to_llm.trimmed,
            max_context=settings.max_context,
            truncated_files=truncated_files,
            title_question=title_question,
            title_client=title_client,
            title_model=title_model,
            tools=tools,
            artifacts=(
                ArtifactRecorder(
                    state.engine,
                    conversation.id,
                    assistant_message.id,
                    artifacts=conversation.artifacts_enabled,
                    visuals=conversation.visuals_enabled,
                    cards=conversation.cards_enabled,
                    checks=(
                        state.artifact_checks if checks and conversation.autofix_enabled else None
                    ),
                    targets=targets,
                    change_asked=asks_change(asked_text(user_message)),
                )
                if kinds_on(conversation)
                else None
            ),
            client=client,
            client_error=client_error,
            autofix=conversation.autofix_enabled,
            persona=snapshot(persona) if persona else None,
            sources=sources,
        )
    )


def title_writer(db: SessionDep, user: User, state) -> tuple[LLMProvider | None, str | None]:
    """The client of the model chosen to write titles, if any and usable; else (None, None):
    the conversation's own model writes it."""
    chosen = model_library.title_model(db)
    if chosen is None:
        return None, None
    provider = db.get(Provider, chosen[0])
    if provider is None or not provider.enabled or not can_use_model(db, user, *chosen):
        return None, None
    try:
        return make_client(provider, state.secret_box, state.model_catalog.transport), chosen[1]
    except ProviderError:
        return None, None


def files_to_send(
    db: SessionDep, user: User, conversation: Conversation, parent_id: int | None, ids: list[int]
) -> list[Attachment]:
    """The user's files with these ids: just uploaded, or already sent with another version of
    the same question (editing it keeps its files). Any other one is refused."""
    if not ids:
        return []
    files = db.exec(
        select(Attachment).where(col(Attachment.id).in_(ids), Attachment.user_id == user.id)
    ).all()
    versions = db.exec(
        select(Message.id).where(
            Message.conversation_id == conversation.id,
            Message.parent_id == parent_id,
            Message.role == MessageRole.USER,
        )
    ).all()
    if len(files) != len(ids) or any(f.message_id not in (None, *versions) for f in files):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("chat.file_not_found_or_sent"))
    return list(files)


@router.post("/{conversation_id}/messages", **SSE_DOC)
def send_message(
    payload: MessageCreate,
    conversation: OwnConversation,
    user: CurrentUser,
    db: SessionDep,
    request: Request,
) -> ChatStreamResponse:
    if "parent_id" in payload.model_fields_set:
        parent_id = payload.parent_id
    else:
        parent_id = conversation.current_leaf_id
    if parent_id is not None:
        parent = db.get(Message, parent_id)
        if parent is None or parent.conversation_id != conversation.id:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                t("chat.message_not_in_conversation"),
            )
    persona, provider, model = answering(db, user, conversation, payload)
    images = files_to_send(db, user, conversation, parent_id, payload.attachment_ids)

    before = path_to(db, conversation, parent_id) if parent_id is not None else []
    command = called(db, user.id, payload.content)  # step 62
    now = utc_now()
    user_message = Message(
        conversation_id=conversation.id,
        parent_id=parent_id,
        role=MessageRole.USER,
        content=payload.content,
        meta={"command": command} if command else {},
        created_at=now,
        updated_at=now,
    )
    sources, search_by_model = documents_for(
        db,
        request,
        user,
        conversation,
        payload,
        typed_text(user_message),
        before,
        provider,
        model,
    )
    db.add(user_message)
    db.flush()
    for image in sorted(images, key=lambda a: payload.attachment_ids.index(a.id)):
        if image.message_id is None:
            image.message_id = user_message.id
            db.add(image)
        else:  # kept from the question being edited, which keeps it too
            db.add(copy_to(image, user_message.id))
    db.flush()
    return answer(
        db=db,
        request=request,
        user=user,
        conversation=conversation,
        user_message=user_message,
        provider=provider,
        model=model,
        persona=persona,
        client_info=client_info(payload),
        mcp_tools=payload.mcp_tools,
        reasoning_level=payload.reasoning_level,
        artifacts=payload.artifacts,
        visuals=payload.visuals,
        cards=payload.cards,
        documents=payload.documents,
        autofix=payload.autofix,
        checks=payload.checks,
        open_artifact=payload.open_artifact,
        sources=sources,
        search_by_model=search_by_model,
    )


class ArtifactCheck(BaseModel):
    """The browser's check of an artifact version written by an answer (step 36b)."""

    artifact_id: str = Field(max_length=20)
    version: int = Field(ge=1)
    error: str | None = Field(default=None, max_length=2000)


@messages_router.post("/{message_id}/artifact-checks", status_code=status.HTTP_204_NO_CONTENT)
def artifact_check(
    message_id: int, payload: ArtifactCheck, user: CurrentUser, db: SessionDep, request: Request
) -> None:
    """Result of a check the answer being written waits for (Mermaid). Only for the user's own
    answers; a check nobody waits for any more is ignored."""
    found = db.exec(
        select(Message.id)
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(Message.id == message_id, Conversation.user_id == user.id)
    ).first()
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("chat.message_not_found"))
    request.app.state.artifact_checks.resolve(
        message_id, payload.artifact_id, payload.version, payload.error
    )


class StepChecks(BaseModel):
    checked: list[bool] = Field(max_length=30)


@messages_router.put("/{message_id}/cards/{index}/checks", status_code=status.HTTP_204_NO_CONTENT)
def save_step_checks(
    message_id: int, index: int, payload: StepChecks, user: CurrentUser, db: SessionDep
) -> None:
    """The ticked boxes of a « steps » card (step 39b), kept with the answer: one per step."""
    found = db.exec(
        select(Message)
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(Message.id == message_id, Conversation.user_id == user.id)
    ).first()
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("chat.message_not_found"))
    count = steps_count(answer_texts(found.content, found.meta), index)
    if count is None or count != len(payload.checked):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("cards.no_steps"))
    checks = dict((found.meta or {}).get("card_checks") or {})
    checks[str(index)] = payload.checked
    found.meta = {**(found.meta or {}), "card_checks": checks}
    db.add(found)
    db.commit()


@messages_router.post("/{message_id}/regenerate", **SSE_DOC)
def regenerate(
    message_id: int,
    payload: ModelChoice,
    user: CurrentUser,
    db: SessionDep,
    request: Request,
) -> ChatStreamResponse:
    """A new answer to the same question, beside the old one (nothing is lost): the old answer
    and everything after it stay reachable as another branch."""
    found = db.exec(
        select(Message, Conversation)
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(Message.id == message_id, Conversation.user_id == user.id)
    ).first()
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("chat.message_not_found"))
    old_answer, conversation = found
    if old_answer.role != MessageRole.ASSISTANT or old_answer.parent_id is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, t("chat.only_answers_regenerate")
        )
    question = db.get(Message, old_answer.parent_id)
    if question is None:  # pragma: no cover - ON DELETE CASCADE keeps the tree whole
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("conversations.not_found"))
    persona, provider, model = answering(db, user, conversation, payload)
    before = path_to(db, conversation, question.id)[:-1]
    sources, search_by_model = documents_for(
        db, request, user, conversation, payload, typed_text(question), before, provider, model
    )
    return answer(
        db=db,
        request=request,
        user=user,
        conversation=conversation,
        user_message=question,
        provider=provider,
        model=model,
        persona=persona,
        client_info=client_info(payload),
        mcp_tools=payload.mcp_tools,
        reasoning_level=payload.reasoning_level,
        artifacts=payload.artifacts,
        visuals=payload.visuals,
        cards=payload.cards,
        documents=payload.documents,
        autofix=payload.autofix,
        checks=payload.checks,
        open_artifact=payload.open_artifact,
        sources=sources,
        search_by_model=search_by_model,
    )
