"""The model library of the administration (step 30 retouches): models added by hand, favourite
models, and the model that writes conversation titles. Machine-wide settings stored in
app_settings (no table of their own):
- "manual_models": {"<provider id>": ["model id", …]} — models a server does not list;
- "favorite_models": ["<provider id>::<model id>", …] — shown first in the model picker;
- "title_model": {"provider_id", "model_id"} or null — null: the conversation's own model.
"""

from sqlmodel import Session

from llamatch.app_settings import get_setting, set_setting
from llamatch.llm.base import ModelInfo


def key(provider_id: int, model_id: str) -> str:
    return f"{provider_id}::{model_id}"


# --- models added by hand -------------------------------------------------------------


def manual_models(session: Session, provider_id: int) -> list[str]:
    found = get_setting(session, "manual_models")
    ids = found.get(str(provider_id)) if isinstance(found, dict) else None
    return [i for i in ids if isinstance(i, str)] if isinstance(ids, list) else []


def set_manual_models(session: Session, provider_id: int, ids: list[str]) -> None:
    found = get_setting(session, "manual_models")
    value = dict(found) if isinstance(found, dict) else {}
    if ids:
        value[str(provider_id)] = sorted(set(ids))
    else:
        value.pop(str(provider_id), None)
    set_setting(session, "manual_models", value)


def with_manual(models: list[ModelInfo], manual: list[str]) -> list[tuple[ModelInfo, bool]]:
    """The server's models, then those added by hand that it does not list (flag: manual)."""
    listed = {m.id for m in models}
    return [(m, False) for m in models] + [
        (ModelInfo(id=i), True) for i in manual if i not in listed
    ]


# --- favourites --------------------------------------------------------------------------


def favorites(session: Session) -> set[str]:
    found = get_setting(session, "favorite_models")
    return {k for k in found if isinstance(k, str)} if isinstance(found, list) else set()


def set_favorite(session: Session, provider_id: int, model_id: str, favorite: bool) -> None:
    keys = favorites(session)
    if favorite:
        keys.add(key(provider_id, model_id))
    else:
        keys.discard(key(provider_id, model_id))
    set_setting(session, "favorite_models", sorted(keys))


# --- model of the titles -------------------------------------------------------------------


def title_model(session: Session) -> tuple[int, str] | None:
    value = get_setting(session, "title_model")
    if not isinstance(value, dict):
        return None
    provider_id, model_id = value.get("provider_id"), value.get("model_id")
    if not isinstance(provider_id, int) or not isinstance(model_id, str) or not model_id:
        return None
    return provider_id, model_id


def set_title_model(session: Session, chosen: tuple[int, str] | None) -> None:
    value = {"provider_id": chosen[0], "model_id": chosen[1]} if chosen else None
    set_setting(session, "title_model", value)


def forget_provider(session: Session, provider_id: int) -> None:
    """A provider is deleted: its hand-added models and favourites go with it."""
    set_manual_models(session, provider_id, [])
    prefix = f"{provider_id}::"
    set_setting(
        session,
        "favorite_models",
        sorted(k for k in favorites(session) if not k.startswith(prefix)),
    )
