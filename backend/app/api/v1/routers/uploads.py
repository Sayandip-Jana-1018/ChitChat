"""Upload routes: general attachments and avatars."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Form, UploadFile

from app.core.deps import CurrentUser, DbSession
from app.core.ratelimit import RateLimit
from app.schemas.common import ResponseModel
from app.schemas.message import AttachmentRead
from app.services.upload_service import process_avatar_upload, process_upload

router = APIRouter(prefix="/uploads", tags=["uploads"])


CHUNK_SIZE = 64 * 1024


async def _chunked_reader(file: UploadFile):
    """Yield chunks from a FastAPI UploadFile for streaming processing.

    A generator rather than ``file.read()`` so the upload service can enforce
    a byte cap while reading, never buffering the entire file in memory.
    """
    while True:
        chunk = await file.read(CHUNK_SIZE)
        if not chunk:
            break
        yield chunk


class AvatarResponse(ResponseModel):
    url: str


@router.post(
    "",
    response_model=AttachmentRead,
    summary="Upload a file (image, audio, video or document)",
    # Disk is a finite shared resource; 20/min is generous for a person and a
    # firm ceiling on a runaway client.
    dependencies=[Depends(RateLimit("uploads", 20, 60))],
)
async def upload_file(
    file: UploadFile,
    user: CurrentUser,
    db: DbSession,
    duration_ms: str | None = Form(default=None),
    waveform: str | None = Form(default=None),
) -> AttachmentRead:
    """Upload a file for later attachment to a message.

    The returned attachment id can be passed in ``attachmentIds`` when sending a
    message. Until then the upload is unclaimed and invisible to other users.

    For voice notes, pass ``duration_ms`` (int) and ``waveform`` (JSON array of
    floats, max 512 peaks, each 0.0–1.0) as form fields alongside the file.
    """
    attachment = await process_upload(
        db=db,
        uploader_id=user.id,
        content_type=file.content_type or "",
        filename=file.filename or "upload",
        file_reader=_chunked_reader(file),
        waveform_raw=waveform,
        duration_ms_raw=duration_ms,
    )
    await db.commit()

    return AttachmentRead(
        id=attachment.id,
        kind=attachment.kind,
        url=f"/media/{attachment.stored_filename}",
        original_filename=attachment.original_filename,
        mime_type=attachment.mime_type,
        size_bytes=attachment.size_bytes,
        width=attachment.width,
        height=attachment.height,
        duration_ms=attachment.duration_ms,
        waveform=attachment.waveform,
    )


@router.post(
    "/avatar",
    response_model=AvatarResponse,
    summary="Upload and resize an avatar image",
    dependencies=[Depends(RateLimit("uploads", 20, 60))],
)
async def upload_avatar(
    file: UploadFile,
    user: CurrentUser,
) -> AvatarResponse:
    """Upload an avatar image for use in profile or group creation.

    The image is resized to 512×512 WebP regardless of input size or format, which
    also strips EXIF metadata (GPS, camera serial, etc.). The returned URL can be
    passed as ``avatarUrl`` in profile updates or group creation.
    """
    url = await process_avatar_upload(
        content_type=file.content_type or "",
        filename=file.filename or "avatar",
        file_reader=_chunked_reader(file),
    )
    return AvatarResponse(url=url)
