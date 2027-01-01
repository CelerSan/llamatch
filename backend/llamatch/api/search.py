"""Search in the logged-in user's conversations, in all their workspaces (step 69)."""

from fastapi import APIRouter
from pydantic import BaseModel, Field

from llamatch.api.conversations import ConversationSummary, summary
from llamatch.auth import CurrentUser, SessionDep
from llamatch.search import search

router = APIRouter(prefix="/search", tags=["search"])


class SearchRequest(BaseModel):
    query: str = Field(max_length=500)


class ExcerptPart(BaseModel):
    text: str
    match: bool  # one of the words searched for


class SearchResult(BaseModel):
    conversation: ConversationSummary
    message_id: int | None  # null: only the title matches
    excerpt: list[ExcerptPart]  # of that message


@router.post("")
def search_conversations(
    payload: SearchRequest, user: CurrentUser, db: SessionDep
) -> list[SearchResult]:
    """Titles first, then the most recent ones. POST: what is searched for stays out of the
    addresses, hence of the logs."""
    return [
        SearchResult(
            conversation=summary(f.conversation, f.workspace),
            message_id=f.message_id,
            excerpt=[ExcerptPart(text=p.text, match=p.match) for p in f.excerpt],
        )
        for f in search(db, user.id, payload.query)
    ]
