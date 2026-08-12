"""Combined search route."""

from __future__ import annotations

from fastapi import APIRouter, Query

from app.core.deps import CurrentUser, DbSession
from app.services.search_service import SearchResults, SearchService

router = APIRouter(prefix="/search", tags=["search"])


@router.get(
    "",
    response_model=SearchResults,
    summary="Search conversations, contacts and message history",
)
async def search(
    user: CurrentUser,
    db: DbSession,
    q: str = Query(min_length=1, max_length=128),
    limit: int = Query(default=20, ge=1, le=50),
) -> SearchResults:
    return await SearchService(db).search(viewer_id=user.id, term=q, limit=limit)
