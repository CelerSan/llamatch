"""The reference conversation of the export tests (fixed dates, ids 1…8 on a new database):

un ── Écho : un ─┬─ deux ── Écho : deux ── trois ── (interrupted answer)
                 └─ DEUX ── (answer with reasoning, shown branch)

and one artifact (step 33), written by the last answer then edited by the user.
"""

from datetime import UTC, datetime, timedelta

from sqlmodel import Session

from llamatch.models import Artifact, ArtifactVersion, Conversation, Message, Provider
from llamatch.workspaces import default_workspace

START = datetime(2026, 11, 20, 9, 0, tzinfo=UTC)
EXPORTED_AT = datetime(2026, 11, 20, 12, 0, tzinfo=UTC)


def build_reference(db: Session, user_id: int) -> Conversation:
    provider = Provider(name="Faux LLM", base_url="http://fake-llm/v1", api_key_encrypted="secret")
    db.add(provider)
    db.flush()
    conversation = Conversation(
        user_id=user_id,
        workspace_id=default_workspace(db, user_id).id,
        title="Compter : un, deux… trois !",
        created_at=START,
        updated_at=START,
    )
    db.add(conversation)
    db.flush()
    ids: dict[str, int] = {}

    def add(name, role, content, parent=None, minutes=0, **fields):
        when = START + timedelta(minutes=minutes)
        m = Message(
            conversation_id=conversation.id,
            parent_id=ids[parent] if parent else None,
            role=role,
            content=content,
            created_at=when,
            updated_at=when,
            **fields,
        )
        if role == "assistant":
            m.provider_id = provider.id
            m.model = "fake-echo"
        db.add(m)
        db.flush()
        ids[name] = m.id

    add("un", "user", "un", minutes=1)
    add("r1", "assistant", "Écho : un", "un", 2, meta={"completion_tokens": 3, "duration_ms": 120})
    add("deux", "user", "deux", "r1", 3)
    add("r2", "assistant", "Écho : deux", "deux", 4)
    add("trois", "user", "trois", "r2", 5)
    add("r3", "assistant", "Écho : tr", "trois", 6, status="interrupted")
    add("DEUX", "user", "DEUX", "r1", 7)
    add(
        "r4",
        "assistant",
        "## Réponse\n\nÉcho : **DEUX**",
        "DEUX",
        8,
        reasoning="Je compte jusqu'à deux.",
        meta={"reasoning_ms": 2400},
    )
    artifact = Artifact(
        id="art_a1b2c3",
        user_id=user_id,
        conversation_id=conversation.id,
        type="html",
        title="Compteur",
        created_at=START + timedelta(minutes=8),
        updated_at=START + timedelta(minutes=10),
    )
    db.add(artifact)
    db.flush()
    for number, content, author, message, minutes in (
        (1, "<h1>Deux</h1>", "llm", ids["r4"], 8),
        (2, "<h1>Deux !</h1>", "user", None, 10),
    ):
        db.add(
            ArtifactVersion(
                artifact_id=artifact.id,
                number=number,
                content=content,
                author=author,
                message_id=message,
                created_at=START + timedelta(minutes=minutes),
            )
        )
    conversation.current_leaf_id = ids["r4"]
    conversation.updated_at = START + timedelta(minutes=8)
    db.add(conversation)
    db.commit()
    db.refresh(conversation)
    return conversation
