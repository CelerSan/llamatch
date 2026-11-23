"""Reasoning level chosen in the composer (step 32d, developer's request), translated for each
type of provider. "auto" (or nothing) sends nothing: the model's own settings apply.

- OpenAI-compatible servers: "off" asks the chat template not to think
  (chat_template_kwargs.enable_thinking = false: Qwen3 and others, with llama.cpp or vLLM);
  low / medium / high send `reasoning_effort` (OpenAI reasoning models, gpt-oss…) and ask
  the template to think. A model that only knows « on / off » ignores the level.
- Anthropic and Google: a reasoning budget in tokens (0: no reasoning)."""

from typing import Any, Literal

ReasoningLevel = Literal["auto", "off", "low", "medium", "high"]
LEVELS = ("off", "low", "medium", "high")
BUDGETS = {"off": 0, "low": 2048, "medium": 8192, "high": 24576}


def apply_level(params: dict[str, Any], level: str | None, provider_type: str) -> dict[str, Any]:
    """The request parameters with the level applied (a new dict)."""
    if level not in LEVELS:
        return params
    params = dict(params)
    if provider_type == "openai_compatible":
        kwargs = dict(params.get("chat_template_kwargs") or {})
        kwargs["enable_thinking"] = level != "off"
        params["chat_template_kwargs"] = kwargs
        if level != "off":
            params["reasoning_effort"] = level
    else:
        params["thinking_budget"] = BUDGETS[level]
    return params
