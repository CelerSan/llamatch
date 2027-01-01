"""Personas (step 42): reusable characters built on a model — a name, a picture, a system
prompt and generation settings.

A persona belongs to a user. It is offered in all their workspaces, or in one only
(`workspace_id`), and is deleted with that workspace.

Order of the prompts sent to the model: the model's own (or the user's for that model), then
the workspace's shared instructions, then the persona's: the most precise one comes last.
"""

import dataclasses
import io
import logging
import secrets
from pathlib import Path

from sqlmodel import Session, col, select, update

from llamatch.attachments import AttachmentError, check_size, detect_mime, uploads_dir
from llamatch.i18n import t
from llamatch.model_settings import EffectiveSettings
from llamatch.models import Persona, Workspace

logger = logging.getLogger(__name__)

AVATAR_TYPES = ("image/png", "image/jpeg", "image/webp")
AVATAR_SIDE = 256  # pixels: shown small everywhere
AVATAR_MIME = "image/webp"


def avatars_dir() -> Path:
    return uploads_dir() / "avatars"


def avatar_path(persona: Persona) -> Path | None:
    return avatars_dir() / persona.avatar if persona.avatar else None


def square_picture(data: bytes) -> bytes:
    """The picture cropped to a square and reduced; written again, so without its metadata
    (EXIF, GPS position…). Refused when it is not a real image."""
    from PIL import Image, ImageOps, UnidentifiedImageError

    check_size(data)
    if detect_mime(data) not in AVATAR_TYPES:
        raise AttachmentError(t("personas.avatar_type"))
    try:
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            image = ImageOps.exif_transpose(image).convert("RGBA")
            image = ImageOps.fit(image, (AVATAR_SIDE, AVATAR_SIDE), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            image.save(out, "WEBP", quality=90)
            return out.getvalue()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
        raise AttachmentError(t("attachments.image_broken")) from exc


def set_avatar(db: Session, persona: Persona, data: bytes | None) -> None:
    """Replaces the picture (None: removes it); the old file goes once the change is saved."""
    old = avatar_path(persona)
    if data is None:
        persona.avatar = None
    else:
        picture = square_picture(data)
        avatars_dir().mkdir(parents=True, exist_ok=True)
        persona.avatar = f"{secrets.token_hex(16)}.webp"
        (avatars_dir() / persona.avatar).write_bytes(picture)
    db.add(persona)
    db.commit()
    db.refresh(persona)
    if old is not None:
        old.unlink(missing_ok=True)


def user_personas(db: Session, user_id: int) -> list[Persona]:
    query = select(Persona).where(Persona.user_id == user_id)
    return sorted(db.exec(query).all(), key=lambda p: (p.name.casefold(), p.id))


def find_persona(db: Session, user_id: int, public_id: str) -> Persona | None:
    return db.exec(
        select(Persona).where(Persona.public_id == public_id, Persona.user_id == user_id)
    ).first()


def offered_in(persona: Persona, workspace_id: int) -> bool:
    return persona.workspace_id is None or persona.workspace_id == workspace_id


def persona_in(db: Session, persona_id: int | None, workspace: Workspace) -> Persona | None:
    """The persona with this internal number, if it may be used in this workspace."""
    persona = db.get(Persona, persona_id) if persona_id is not None else None
    if persona is None or persona.user_id != workspace.user_id:
        return None
    return persona if offered_in(persona, workspace.id) else None


def default_persona(db: Session, workspace: Workspace) -> Persona | None:
    return persona_in(db, workspace.default_persona_id, workspace)


def forget_default(db: Session, persona: Persona, keep_workspace: int | None = None) -> None:
    """The workspaces that offered this persona by default no longer do (to be committed)."""
    query = update(Workspace).where(col(Workspace.default_persona_id) == persona.id)
    if keep_workspace is not None:
        query = query.where(col(Workspace.id) != keep_workspace)
    db.exec(query.values(default_persona_id=None))


def delete_persona(db: Session, persona: Persona) -> None:
    """Past answers keep its name (their metadata); its conversations go on without it."""
    picture = avatar_path(persona)
    forget_default(db, persona)
    db.delete(persona)
    db.commit()
    if picture is not None:
        picture.unlink(missing_ok=True)


def remove_unused_avatars(db: Session) -> int:
    """Pictures of personas deleted with their workspace or account."""
    folder = avatars_dir()
    if not folder.is_dir():
        return 0
    used = set(db.exec(select(Persona.avatar).where(col(Persona.avatar).is_not(None))).all())
    removed = [path for path in folder.iterdir() if path.is_file() and path.name not in used]
    for path in removed:
        path.unlink(missing_ok=True)
    return len(removed)


def with_persona(settings: EffectiveSettings, persona: Persona) -> EffectiveSettings:
    """The model's settings with the persona's own values in their place, and its prompt after
    the others."""
    prompts = [settings.system_prompt, persona.system_prompt]
    own = {
        name: value
        for name in ("temperature", "top_p", "max_tokens")
        if (value := getattr(persona, name)) is not None
    }
    return dataclasses.replace(
        settings, system_prompt="\n\n".join(p for p in prompts if p) or None, **own
    )


def snapshot(persona: Persona) -> dict[str, str]:
    """Kept with each answer: who wrote it, even once the persona is renamed or deleted."""
    return {"id": persona.public_id, "name": persona.name}
