"""Importing an exported conversation or workspace (step 66), for the logged-in user only.

POST /api/import[?workspace_id=…] : the file itself is the body (not base64: an archive may be
large). Without workspace_id, an archive makes a new workspace, and a conversation goes to the
user's first one."""

from pathlib import Path

import anyio
from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel

from llamatch.api.conversations import own_workspace
from llamatch.api.documents import Worker
from llamatch.auth import CurrentUser, SessionDep
from llamatch.i18n import t
from llamatch.imports import ImportRefusedError, import_file, work_folder
from llamatch.workspaces import default_workspace

router = APIRouter(prefix="/import", tags=["import"])


class ImportReport(BaseModel):
    workspace_id: str
    workspace_name: str
    workspace_created: bool
    conversation_id: str | None  # when the file held a single conversation
    conversations: int
    messages: int
    artifacts: int
    attachments: int
    personas: int
    documents: int  # being indexed again
    warnings: list[str]


@router.post("", status_code=status.HTTP_201_CREATED)
async def import_export(
    request: Request,
    user: CurrentUser,
    db: SessionDep,
    worker: Worker,
    workspace_id: str | None = None,
) -> ImportReport:
    """Everything or nothing: 422 with the reason when the file is refused."""
    destination = own_workspace(db, user, workspace_id) if workspace_id is not None else None
    default = default_workspace(db, user.id)
    with work_folder() as folder:
        path = Path(folder) / "upload"
        async with await anyio.open_file(path, "wb") as file:
            async for chunk in request.stream():  # its size: see http_security.py
                await file.write(chunk)
        if path.stat().st_size == 0:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("attachments.empty"))
        try:
            report = await anyio.to_thread.run_sync(
                import_file, db, user, path, destination, default
            )
        except ImportRefusedError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    for document_id in report.new_documents:
        worker.submit(document_id)
    counts = {
        name: getattr(report, name)
        for name in (
            "conversations",
            "messages",
            "artifacts",
            "attachments",
            "personas",
            "documents",
            "warnings",
        )
    }
    return ImportReport(
        workspace_id=report.workspace.public_id,
        workspace_name=report.workspace.name,
        workspace_created=report.created,
        conversation_id=report.conversation.public_id if report.conversation else None,
        **counts,
    )
