"""Generation settings of a model, and the request they produce.

Settings come from two places:
- the model's defaults, chosen by administrators (`model_settings`);
- a user's own temperature and system prompt for their conversations (`user_model_settings`),
  which win over the defaults.
An empty value means "the server's own default": it is not sent at all.
"""

import math
from dataclasses import dataclass
from typing import Any

from sqlmodel import Session, select

from llamatch.llm.base import ChatMessage
from llamatch.models import ModelSettings, UserModelSettings


@dataclass(frozen=True)
class EffectiveSettings:
    temperature: float | None = None
    top_p: float | None = None
    max_context: int | None = None
    max_tokens: int | None = None
    system_prompt: str | None = None
    include_reasoning: bool = False
    thinking_budget: int | None = None  # Anthropic, Google
    tools_enabled: bool = False  # step 32a: tools offered (OpenAI-compatible providers)
    # Tools taken away from this model, by an administrator for everyone or by the user.
    excluded_tools: frozenset[str] = frozenset()


def model_defaults(db: Session, provider_id: int, model_id: str) -> ModelSettings | None:
    return db.exec(
        select(ModelSettings).where(
            ModelSettings.provider_id == provider_id, ModelSettings.model_id == model_id
        )
    ).first()


def user_overrides(
    db: Session, user_id: int, provider_id: int, model_id: str
) -> UserModelSettings | None:
    return db.exec(
        select(UserModelSettings).where(
            UserModelSettings.user_id == user_id,
            UserModelSettings.provider_id == provider_id,
            UserModelSettings.model_id == model_id,
        )
    ).first()


def effective_settings(
    db: Session, user_id: int, provider_id: int, model_id: str
) -> EffectiveSettings:
    defaults = model_defaults(db, provider_id, model_id)
    mine = user_overrides(db, user_id, provider_id, model_id)

    def pick(field: str) -> Any:
        own = getattr(mine, field, None) if mine else None
        return own if own is not None else (getattr(defaults, field) if defaults else None)

    return EffectiveSettings(
        temperature=pick("temperature"),
        top_p=defaults.top_p if defaults else None,
        max_context=defaults.max_context if defaults else None,
        max_tokens=defaults.max_tokens if defaults else None,
        system_prompt=pick("system_prompt"),
        include_reasoning=bool(defaults and defaults.include_reasoning),
        thinking_budget=defaults.thinking_budget if defaults else None,
        tools_enabled=bool(defaults and defaults.tools_enabled),
        excluded_tools=frozenset(
            [
                *((defaults.excluded_tools or []) if defaults else []),
                *((mine.excluded_tools or []) if mine else []),
            ]
        ),
    )


IMAGE_TOKENS = 1000  # rough cost of one image for a vision model
VIDEO_TOKENS = 8 * IMAGE_TOKENS  # a video read natively: about as much as 8 images


def estimate_tokens(message: ChatMessage) -> int:
    """Rough count (≈ 4 characters per token, about 1000 per image or recording, plus a few
    for the message itself): enough to keep a conversation under a context limit without a
    tokenizer."""
    content = message.get("content")
    if isinstance(content, list):
        text = "".join(p.get("text", "") for p in content if isinstance(p, dict))
        images = sum(
            1
            for p in content
            if isinstance(p, dict) and p.get("type") in ("image_url", "input_audio")
        )
        videos = sum(1 for p in content if isinstance(p, dict) and p.get("type") == "video_url")
        return math.ceil(len(text) / 4) + images * IMAGE_TOKENS + videos * VIDEO_TOKENS + 4
    # Tool calls (step 32a): their names and arguments are part of the context too.
    calls = "".join(
        f"{c.get('function', {}).get('name', '')}{c.get('function', {}).get('arguments', '')}"
        for c in message.get("tool_calls") or []
    )
    return math.ceil((len(content or "") + len(calls)) / 4) + 4


@dataclass(frozen=True)
class PreparedRequest:
    messages: list[ChatMessage]
    params: dict[str, Any]
    trimmed: int  # number of old messages left out to fit the context


def prepare_request(
    history: list[ChatMessage],
    settings: EffectiveSettings,
    adjustments: list[int] | None = None,
) -> PreparedRequest:
    """Messages and parameters sent to the model.

    - The system prompt goes first (it is never stored as a message).
    - Empty settings are not sent.
    - With a maximum context, the oldest messages are left out until the rest fits (the
      answer's own budget, max_tokens, is reserved). The last message is always kept, and the
      kept history starts with a user message. `adjustments`: tokens to add to the estimate of
      each message (measured cost of its videos, see chat.history).
    """
    params: dict[str, Any] = {}
    for field in ("temperature", "top_p", "max_tokens", "thinking_budget"):
        value = getattr(settings, field)
        if value is not None:
            params[field] = value

    system: list[ChatMessage] = []
    if settings.system_prompt:
        system = [{"role": "system", "content": settings.system_prompt}]

    kept = list(history)
    if settings.max_context:
        budget = settings.max_context - (settings.max_tokens or 0)
        budget -= sum(estimate_tokens(m) for m in system)
        total = 0
        start = len(history)
        for index in range(len(history) - 1, -1, -1):
            cost = estimate_tokens(history[index]) + (
                adjustments[index] if adjustments and index < len(adjustments) else 0
            )
            if index < len(history) - 1 and total + cost > budget:
                break
            total += cost
            start = index
        kept = history[start:]
        while len(kept) > 1 and kept[0].get("role") != "user":
            kept = kept[1:]

    return PreparedRequest(messages=system + kept, params=params, trimmed=len(history) - len(kept))
