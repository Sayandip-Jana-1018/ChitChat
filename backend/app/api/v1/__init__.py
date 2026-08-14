"""API v1 router aggregation.

One router per domain, mounted here. Versioning the prefix (`/api/v1`) from day
one means a future breaking change can ship alongside the old surface instead of
forcing a coordinated frontend/backend release.
"""

from fastapi import APIRouter

from app.api.v1.routers import (
    auth,
    calls,
    contacts,
    conversations,
    messages,
    search,
    uploads,
    users,
)

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(contacts.router)
api_router.include_router(conversations.router)
api_router.include_router(messages.router)
api_router.include_router(calls.router)
api_router.include_router(search.router)
api_router.include_router(uploads.router)

__all__ = ["api_router"]
