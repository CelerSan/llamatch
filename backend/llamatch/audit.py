"""Administration journal (audit_log table)."""

import json
from typing import Any

from sqlmodel import Session

from llamatch.models import AuditLog, User


def record(
    session: Session,
    action: str,
    *,
    actor: User | None,
    target: User | None = None,
    details: dict[str, Any] | None = None,
    commit: bool = True,
) -> None:
    session.add(
        AuditLog(
            actor_id=actor.id if actor else None,
            actor_username=actor.username if actor else None,
            action=action,
            target_user_id=target.id if target else None,
            target_username=target.username if target else None,
            details=json.dumps(details, ensure_ascii=False) if details else None,
        )
    )
    if commit:
        session.commit()
