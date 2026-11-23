"""What every LLM provider offers, whatever its API: the `LLMProvider` interface and the
typed events of a streamed answer.

A streamed answer is a sequence of events:
    ReasoningDelta* ContentDelta* … ToolCall* Usage? (Done | Error)
It always ends with exactly one Done or Error. Provider failures are reported as an Error
event (never raised), so the caller can save what was received before the failure.
"""

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any, ClassVar, Literal


class ProviderError(Exception):
    """A provider call failed; `message` is shown to the user (French)."""

    def __init__(self, kind: str, message: str) -> None:
        super().__init__(message)
        # unreachable | auth | timeout | http | invalid | rate_limit | server | interrupted
        self.kind = kind
        self.message = message


@dataclass(frozen=True)
class ModelInfo:
    id: str
    owned_by: str | None = None
    # What the server says the model can read, and its context size (None: not said).
    vision: bool | None = None
    video: bool | None = None
    audio: bool | None = None
    context_length: int | None = None


# --- stream events -------------------------------------------------------------


@dataclass(frozen=True)
class ContentDelta:
    type: ClassVar[Literal["content_delta"]] = "content_delta"
    text: str


@dataclass(frozen=True)
class ReasoningDelta:
    type: ClassVar[Literal["reasoning_delta"]] = "reasoning_delta"
    text: str


@dataclass(frozen=True)
class ToolCall:
    """The model asks to run a tool (sent once complete, before Done)."""

    type: ClassVar[Literal["tool_call"]] = "tool_call"
    id: str
    name: str
    arguments: str  # JSON text, as the model wrote it (validated before running the tool)


@dataclass(frozen=True)
class Usage:
    type: ClassVar[Literal["usage"]] = "usage"
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    total_tokens: int | None = None


@dataclass(frozen=True)
class Done:
    type: ClassVar[Literal["done"]] = "done"
    finish_reason: str | None = None  # stop, length…


@dataclass(frozen=True)
class Error:
    type: ClassVar[Literal["error"]] = "error"
    kind: str  # same values as ProviderError.kind
    message: str  # French, shown to the user


StreamEvent = ContentDelta | ReasoningDelta | ToolCall | Usage | Done | Error

# A chat message in the OpenAI format: {"role": "user", "content": "…"}.
ChatMessage = dict[str, Any]


class LLMProvider(ABC):
    """A connection to one provider. Use it as an async context manager."""

    @abstractmethod
    async def list_models(self) -> list[ModelInfo]:
        """Models offered by the provider, sorted by name. Raises ProviderError."""

    @abstractmethod
    def stream_chat(
        self, messages: list[ChatMessage], model: str, params: dict[str, Any] | None = None
    ) -> AsyncIterator[StreamEvent]:
        """Streams an answer. Stopping the iteration (or closing it) closes the connection,
        which tells the provider to stop generating."""

    @abstractmethod
    async def aclose(self) -> None: ...

    async def __aenter__(self) -> "LLMProvider":
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.aclose()
