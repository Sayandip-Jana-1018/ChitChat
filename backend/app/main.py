"""FastAPI application factory."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.v1 import api_router
from app.core.config import settings
from app.core.errors import AppError, ErrorCode
from app.core.media_middleware import MediaSecurityMiddleware
from app.realtime.connection_manager import manager
from app.realtime.ws_router import router as ws_router
from app.services.link_preview_service import shutdown_background_tasks
from app.workers.disappearing_sweeper import run_sweeper

logger = logging.getLogger("vellum")

DESCRIPTION = """
Backend for **Vellum**, a real-time messenger.

* REST is the source of truth: a cold page load hydrates entirely from these
  endpoints.
* The WebSocket at `/ws` pushes deltas for live UI sync only.
* Authenticate with `Authorization: Bearer <accessToken>`; refresh tokens live in
  an httpOnly cookie and are rotated on every use.
"""


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    # First statement in the process lifecycle, deliberately. Everything below
    # assumes the configuration is safe to serve; if it is not, the only correct
    # behaviour is to crash before accepting a single request.
    settings.validate_production_safety()

    settings.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    if "sqlite" in settings.DATABASE_URL:
        import pathlib
        db_raw = settings.DATABASE_URL.split(":///")[-1]
        if db_raw and not db_raw.startswith(":memory:"):
            pathlib.Path(db_raw).parent.mkdir(parents=True, exist_ok=True)
    logger.info("ChitChat starting in %s mode", settings.ENVIRONMENT)

    # NOTE: schema creation deliberately does NOT happen here.
    #
    # This used to call `Base.metadata.create_all`, which quietly made Alembic
    # dead code: create_all only ever *creates missing tables*: it never alters an
    # existing one. So the schema was correct on a first boot and then frozen
    # forever, and the only way to apply a column or constraint change to a live
    # database was to delete the volume along with every user's data.
    #
    # Migrations are now the single deploy mechanism, applied by
    # `scripts/entrypoint.sh` before the server starts. See PRODUCT-PLAN.md §0.
    #
    # A previous version also ran, on every single boot:
    #     DELETE FROM messages WHERE deleted_for_everyone = true
    # which destroyed the tombstones that "This message was deleted" renders from,
    # leaving silent gaps in threads after any restart. Startup hooks must not
    # mutate user data.

    # Not started under test: the sweeper is a destructive background job, and a
    # test that merely boots the app should never mutate a database or delete
    # files. Its logic is covered directly via `sweep_once()`.
    sweeper_task = (
        None if settings.is_testing else asyncio.create_task(run_sweeper())
    )
    yield

    # Cancel the sweeper before closing sockets: it may still be broadcasting.
    if sweeper_task is not None:
        sweeper_task.cancel()
        try:
            await sweeper_task
        except asyncio.CancelledError:
            pass

    # Drain in-flight link-preview fetches so they cannot outlive the event loop
    # (an orphaned aiosqlite connection surfaces as "Event loop is closed").
    await shutdown_background_tasks()

    await manager.close_all()
    logger.info("Vellum shutting down")


def create_app() -> FastAPI:
    app = FastAPI(
        title="Vellum API",
        description=DESCRIPTION,
        version="1.0.0",
        lifespan=lifespan,
        # Nested under /api so the OpenAPI UI does not collide with the
        # frontend's routes when both are served behind one origin.
        docs_url="/docs",
        redoc_url=None,
        openapi_url="/openapi.json",
    )

    # Origins come from configuration only.
    #
    # This previously carried `allow_origin_regex=r"^https://.*\.vercel\.app$"`
    # alongside `allow_credentials=True`. vercel.app is a public-suffix domain --
    # anyone can register a subdomain in under a minute -- so that pattern let an
    # attacker-controlled origin make credentialed cross-origin requests carrying
    # the victim's refresh cookie. Preview deployments are supported by adding
    # their exact origin to CORS_ORIGINS, or by setting CORS_ORIGIN_REGEX to a
    # pattern scoped to your own project slug.
    cors_kwargs: dict[str, object] = {
        "allow_origins": settings.cors_origins,
        # Required so the refresh-token cookie is sent cross-origin
        # (frontend :3000 -> backend :8000 locally, separate hosts when deployed).
        "allow_credentials": True,
        "allow_methods": ["*"],
        "allow_headers": ["*"],
    }
    if settings.CORS_ORIGIN_REGEX:
        cors_kwargs["allow_origin_regex"] = settings.CORS_ORIGIN_REGEX
    app.add_middleware(CORSMiddleware, **cors_kwargs)

    app.include_router(api_router)
    # Mounted outside the versioned prefix: the socket carries a versioned event
    # envelope of its own, so it does not need a URL version too.
    app.include_router(ws_router)

    # Uploaded media is served straight off disk. In a real deployment this would
    # sit behind a CDN or object store; local disk keeps the project dependency-free.
    # Wrapped with security headers (nosniff, CSP, Content-Disposition) to mitigate
    # XSS from mislabelled uploads.
    settings.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    media_app = MediaSecurityMiddleware(StaticFiles(directory=settings.UPLOAD_DIR))
    app.mount("/media", media_app, name="media")

    _register_exception_handlers(app)

    @app.get("/health", tags=["meta"], summary="Liveness probe")
    @app.get("/api/v1/health", tags=["meta"], summary="Liveness probe")
    async def health() -> dict[str, str]:
        return {"status": "ok", "environment": settings.ENVIRONMENT}

    return app


def _register_exception_handlers(app: FastAPI) -> None:
    """Force every error response into the {detail, code} envelope.

    Without these handlers the API would return three different error shapes --
    ours, FastAPI's HTTPException, and Pydantic's validation array -- and the
    frontend would need three code paths to read a failure.
    """

    @app.exception_handler(AppError)
    async def handle_app_error(_: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code, content=exc.to_payload(), headers=exc.headers
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = ErrorCode.NOT_FOUND if exc.status_code == 404 else ErrorCode.VALIDATION_ERROR
        if exc.status_code == 401:
            code = ErrorCode.NOT_AUTHENTICATED
        elif exc.status_code == 403:
            code = ErrorCode.NOT_A_PARTICIPANT
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": str(exc.detail), "code": str(code)},
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        first = exc.errors()[0] if exc.errors() else {}
        # Surface the first message in `detail` (what the UI shows inline) while
        # keeping the full list in `errors` for debugging.
        message = str(first.get("msg", "Invalid request."))
        field = ".".join(str(part) for part in first.get("loc", ()) if part != "body")
        return JSONResponse(
            status_code=422,
            content={
                "detail": f"{field}: {message}" if field else message,
                "code": str(ErrorCode.VALIDATION_ERROR),
                "errors": [
                    {"field": ".".join(str(p) for p in err.get("loc", ())), "message": err.get("msg")}
                    for err in exc.errors()
                ],
            },
        )

    @app.exception_handler(Exception)
    async def handle_unexpected(_: Request, exc: Exception) -> JSONResponse:
        # Log the real error server-side; never leak internals to the client.
        logger.exception("Unhandled error", exc_info=exc)
        return JSONResponse(
            status_code=500,
            content={
                "detail": "Something went wrong on our end.",
                "code": str(ErrorCode.INTERNAL_ERROR),
            },
        )


app = create_app()
