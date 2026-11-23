"""What a model can read (images, video, audio) and its context size, as announced by its
server. Each server says it its own way; unknown stays None (an administrator can then set it
in Administration > Modèles).

Formats understood:
- llama.cpp: `/v1/models` items with `architecture.input_modalities` and `meta.n_ctx`; a
  top-level `models` list with `capabilities` ("multimodal"); `GET /props` with
  `modalities: {vision, video, audio}` (older builds).
- OpenRouter: `architecture.input_modalities`, `context_length`.
- Ollama: `POST /api/show` with `capabilities` ("vision", "audio") and
  `model_info.<arch>.context_length`.
- LM Studio (`/api/v0/models`): `type: "vlm"`, `max_context_length`.
"""

from dataclasses import dataclass, replace
from typing import Any


@dataclass(frozen=True)
class Capabilities:
    vision: bool | None = None
    video: bool | None = None
    audio: bool | None = None
    context_length: int | None = None

    def merge(self, other: "Capabilities") -> "Capabilities":
        """Fills what is still unknown with `other`."""
        return Capabilities(
            vision=self.vision if self.vision is not None else other.vision,
            video=self.video if self.video is not None else other.video,
            audio=self.audio if self.audio is not None else other.audio,
            context_length=self.context_length or other.context_length,
        )

    @property
    def complete(self) -> bool:
        return self.vision is not None and self.context_length is not None


def _positive_int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else None


def _modalities(values: Any) -> Capabilities:
    if not isinstance(values, list):
        return Capabilities()
    names = {str(v).lower() for v in values}
    return Capabilities(vision="image" in names, video="video" in names, audio="audio" in names)


def _capability_words(values: Any) -> Capabilities:
    if not isinstance(values, list):
        return Capabilities()
    words = {str(v).lower() for v in values}
    vision = True if words & {"vision", "multimodal", "image"} else None
    audio = True if "audio" in words else None
    return Capabilities(vision=vision, audio=audio)


def from_model_item(item: dict[str, Any]) -> Capabilities:
    """Capabilities in one item of `/v1/models` (`data[]`)."""
    found = Capabilities()
    architecture = item.get("architecture")
    if isinstance(architecture, dict):
        found = found.merge(_modalities(architecture.get("input_modalities")))
    found = found.merge(_modalities(item.get("input_modalities")))
    found = found.merge(_capability_words(item.get("capabilities")))
    if item.get("type") == "vlm":
        found = found.merge(Capabilities(vision=True))
    meta = item.get("meta") if isinstance(item.get("meta"), dict) else {}
    context = (
        _positive_int(meta.get("n_ctx"))
        or _positive_int(item.get("context_length"))
        or _positive_int(item.get("loaded_context_length"))
        or _positive_int(item.get("max_context_length"))
        or _positive_int(item.get("context_window"))
    )
    return replace(found, context_length=context)


def from_models_list(payload: dict[str, Any]) -> dict[str, Capabilities]:
    """llama.cpp also lists `models[]` (Ollama-like) with `capabilities`."""
    found: dict[str, Capabilities] = {}
    for entry in payload.get("models") or []:
        if isinstance(entry, dict) and (name := entry.get("model") or entry.get("name")):
            found[str(name)] = _capability_words(entry.get("capabilities"))
    return found


def from_llamacpp_props(props: dict[str, Any]) -> Capabilities:
    modalities = props.get("modalities") if isinstance(props.get("modalities"), dict) else {}
    settings = props.get("default_generation_settings")
    settings = settings if isinstance(settings, dict) else {}

    def flag(name: str) -> bool | None:
        value = modalities.get(name)
        return value if isinstance(value, bool) else None

    return Capabilities(
        vision=flag("vision"),
        video=flag("video"),
        audio=flag("audio"),
        context_length=_positive_int(settings.get("n_ctx")),
    )


def from_ollama_show(show: dict[str, Any]) -> Capabilities:
    found = _capability_words(show.get("capabilities"))
    if isinstance(show.get("capabilities"), list) and found.vision is None:
        found = replace(found, vision=False)
    info = show.get("model_info") if isinstance(show.get("model_info"), dict) else {}
    context = next(
        (_positive_int(v) for k, v in info.items() if k.endswith(".context_length")), None
    )
    return replace(found, context_length=context)
