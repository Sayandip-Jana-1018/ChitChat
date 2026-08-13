"""Upload pipeline: streaming ingestion, content validation and image processing.

Security ordering (important, each step gates the next):

1. Check the declared content-type against the allow-list (cheap early rejection).
2. Stream to a temp file under UPLOAD_DIR with a running byte counter; bail with
   413 if ``MAX_UPLOAD_SIZE_MB`` is exceeded and unlink the partial.
3. Sniff the actual content -- a client declaring ``image/png`` can upload
   anything, and since ``/media`` serves files back, a mislabelled file can become
   an XSS vector (SVGs and PDFs can contain JavaScript).
4. Strip EXIF from images -- uploaded photos carry GPS coordinates, which is a
   genuine privacy concern for a messenger.
5. Atomic move (``os.replace``) to the final stored filename.
6. Create the database row only after the file is safely on disk.
"""

from __future__ import annotations

import io
import json
import logging
import os
import tempfile
from pathlib import Path

import aiofiles
from PIL import Image, ImageFile, ImageOps
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import BadRequest, PayloadTooLarge, UnsupportedMediaType
from app.core.utils import new_ulid
from app.models import Attachment
from app.models.enums import AttachmentKind

logger = logging.getLogger("vellum.uploads")

# 64 KiB: reasonable balance between syscall overhead and memory usage.
# 4 KiB would mean ~6500 read calls for a 25 MB file.
CHUNK_SIZE = 64 * 1024

ALLOWED_MIME_TYPES: set[str] = {
    # Images
    "image/jpeg", "image/png", "image/gif", "image/webp",
    # Audio (voice notes)
    "audio/mpeg", "audio/ogg", "audio/webm", "audio/wav", "audio/mp4",
    # Video
    "video/mp4", "video/webm",
    # Documents
    "application/pdf", "text/plain",
}

IMAGE_MIME_TYPES: set[str] = {"image/jpeg", "image/png", "image/gif", "image/webp"}
AVATAR_IMAGE_EXTENSIONS: set[str] = {".jpg", ".jpeg", ".png", ".gif", ".webp"}

# Magic byte signatures for non-image types. Images are verified via Pillow's
# ``Image.open().verify()`` which is more reliable than checking headers alone.
MAGIC_BYTES: dict[str, list[bytes]] = {
    "audio/mpeg": [b"\xff\xfb", b"\xff\xf3", b"\xff\xf2", b"ID3"],
    "audio/ogg": [b"OggS"],
    "audio/wav": [b"RIFF"],
    "video/mp4": [b"\x00\x00\x00", b"ftyp"],  # ftyp at offset 4
    "video/webm": [b"\x1a\x45\xdf\xa3"],
    "audio/webm": [b"\x1a\x45\xdf\xa3"],
    "audio/mp4": [b"\x00\x00\x00", b"ftyp"],
    "application/pdf": [b"%PDF"],
}

MIME_TO_KIND: dict[str, AttachmentKind] = {
    "image/jpeg": AttachmentKind.IMAGE,
    "image/png": AttachmentKind.IMAGE,
    "image/gif": AttachmentKind.IMAGE,
    "image/webp": AttachmentKind.IMAGE,
    "audio/mpeg": AttachmentKind.AUDIO,
    "audio/ogg": AttachmentKind.AUDIO,
    "audio/webm": AttachmentKind.AUDIO,
    "audio/wav": AttachmentKind.AUDIO,
    "audio/mp4": AttachmentKind.AUDIO,
    "video/mp4": AttachmentKind.VIDEO,
    "video/webm": AttachmentKind.VIDEO,
    "application/pdf": AttachmentKind.FILE,
    "text/plain": AttachmentKind.FILE,
}

MIME_TO_EXT: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "audio/mpeg": ".mp3",
    "audio/ogg": ".ogg",
    "audio/webm": ".webm",
    "audio/wav": ".wav",
    "audio/mp4": ".m4a",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "application/pdf": ".pdf",
    "text/plain": ".txt",
}


def _safe_filename(original: str) -> str:
    """Extract just the basename, stripping any path-traversal attempts.

    Never trust a client-supplied filename for a path component. Even after
    sanitisation the stored filename on disk is a server-generated ULID, so this
    only matters for the ``original_filename`` metadata column.
    """
    # os.path.basename handles both / and \ path separators.
    name = os.path.basename(original).strip()
    if not name or name.startswith("."):
        return "upload"
    return name[:255]


def _validate_waveform(raw: str | None) -> list[float] | None:
    """Parse and validate client-supplied waveform data for voice notes.

    Waveforms are normalised amplitude peaks (0..1) computed at record time in the
    browser. Accepting arbitrary JSON here would let a client dump a multi-MB array
    into the database, so we cap at 512 peaks with values strictly in [0, 1].
    """
    if raw is None:
        return None
    try:
        data = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        raise BadRequest("Waveform must be valid JSON.")

    if not isinstance(data, list):
        raise BadRequest("Waveform must be a list of numbers.")
    if len(data) > 512:
        raise BadRequest("Waveform must have at most 512 peaks.")
    result: list[float] = []
    for val in data:
        if not isinstance(val, (int, float)):
            raise BadRequest("Each waveform peak must be a number.")
        fval = float(val)
        if not (0.0 <= fval <= 1.0):
            raise BadRequest("Each waveform peak must be between 0.0 and 1.0.")
        result.append(fval)
    return result


def _validate_duration(raw: str | None) -> int | None:
    if raw is None:
        return None
    try:
        val = int(raw)
    except (ValueError, TypeError):
        raise BadRequest("duration_ms must be an integer.")
    if val < 0:
        raise BadRequest("duration_ms must be non-negative.")
    return val


def _sniff_image(path: Path) -> tuple[int, int]:
    """Verify the file is a genuine image via Pillow and return (width, height).

    ``Image.verify()`` checks that the file is a valid image without loading the
    full pixel data, which is important for large uploads. A file that declares
    image/png but is actually a script will fail here and be rejected.
    """
    try:
        with Image.open(path) as img:
            img.verify()
        # verify() leaves the file in an unusable state; re-open to read dimensions.
        with Image.open(path) as img:
            return img.size
    except Exception:
        raise UnsupportedMediaType("The uploaded file is not a valid image.")


def _sniff_non_image(path: Path, declared_mime: str) -> None:
    """Basic magic-byte check for non-image types.

    Less rigorous than Pillow's image verification, but catches the most obvious
    content-type mismatches. Text files are exempted since they have no reliable
    magic bytes.
    """
    if declared_mime == "text/plain":
        return

    signatures = MAGIC_BYTES.get(declared_mime)
    if signatures is None:
        return

    try:
        with open(path, "rb") as f:
            header = f.read(12)
    except OSError:
        raise UnsupportedMediaType("Could not read uploaded file.")

    # MP4/M4A has the ftyp signature at offset 4, not 0.
    if declared_mime in ("video/mp4", "audio/mp4", "video/webm", "audio/webm"):
        if any(sig in header for sig in signatures):
            return
    else:
        if any(header.startswith(sig) for sig in signatures):
            return

    raise UnsupportedMediaType(
        "The file content does not match the declared content type."
    )


def _strip_exif_and_get_size(path: Path, mime_type: str) -> tuple[int, int]:
    """Re-save an image without EXIF metadata and return (width, height).

    Uploaded photos carry GPS coordinates, camera serial numbers and other data
    that a messenger absolutely should not propagate. Pillow drops EXIF by default
    when saving without passing the ``exif`` parameter, so a load-save cycle is
    sufficient.
    """
    save_kwargs: dict = {}
    with Image.open(path) as img:
        width, height = img.size
        fmt = img.format

        # GIFs may be animated; re-saving would lose frames.
        if fmt == "GIF":
            return width, height

        if fmt == "JPEG":
            save_kwargs["quality"] = 90
        elif fmt == "WEBP":
            save_kwargs["quality"] = 90
        elif fmt == "PNG":
            save_kwargs["optimize"] = True

        # Convert RGBA PNGs being saved as JPEG (shouldn't happen, but defensive).
        if fmt == "JPEG" and img.mode in ("RGBA", "P"):
            img = img.convert("RGB")

        buf = io.BytesIO()
        img.save(buf, format=fmt, **save_kwargs)

    # Overwrite the original file with the EXIF-stripped version.
    with open(path, "wb") as f:
        f.write(buf.getvalue())

    return width, height


async def process_upload(
    *,
    db: AsyncSession,
    uploader_id: str,
    content_type: str,
    filename: str,
    file_reader,
    waveform_raw: str | None = None,
    duration_ms_raw: str | None = None,
) -> Attachment:
    """Stream an upload to disk with full validation, returning an Attachment row.

    The Attachment is created with ``message_id = NULL`` and claimed by
    ``AttachmentService.attach_to_message()`` when the user actually sends.
    """
    # --- Step 1: validate declared MIME ---
    declared_mime = (content_type or "").split(";")[0].strip().lower()
    if declared_mime not in ALLOWED_MIME_TYPES:
        raise UnsupportedMediaType(
            f"File type '{declared_mime}' is not supported. "
            f"Allowed types: images, audio, video, PDF, plain text."
        )

    kind = MIME_TO_KIND[declared_mime]
    ext = MIME_TO_EXT.get(declared_mime, "")
    stored_filename = new_ulid() + ext
    safe_original = _safe_filename(filename)
    waveform = _validate_waveform(waveform_raw)
    duration_ms = _validate_duration(duration_ms_raw)

    # --- Step 2: stream to temp file with byte cap ---
    settings.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    max_bytes = settings.max_upload_bytes

    # Use a temp file in the same directory so os.replace is atomic.
    fd, tmp_path_str = tempfile.mkstemp(dir=settings.UPLOAD_DIR, suffix=".tmp")
    tmp_path = Path(tmp_path_str)
    total_bytes = 0

    try:
        async with aiofiles.open(fd, mode="wb", closefd=True) as tmp:
            async for chunk in file_reader:
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    raise PayloadTooLarge(
                        f"File exceeds the {settings.MAX_UPLOAD_SIZE_MB} MB limit."
                    )
                await tmp.write(chunk)

        if total_bytes == 0:
            raise BadRequest("Empty file.")

        # --- Step 3: sniff actual content ---
        is_image = declared_mime in IMAGE_MIME_TYPES
        width: int | None = None
        height: int | None = None

        if is_image:
            width, height = _sniff_image(tmp_path)
            # --- Step 4: strip EXIF ---
            width, height = _strip_exif_and_get_size(tmp_path, declared_mime)
            # Re-read size after stripping (the file may have changed size).
            total_bytes = tmp_path.stat().st_size
        else:
            _sniff_non_image(tmp_path, declared_mime)

        # --- Step 5: atomic move to final path ---
        final_path = settings.UPLOAD_DIR / stored_filename
        os.replace(tmp_path, final_path)

    except Exception:
        # Clean up the partial temp file on any failure.
        tmp_path.unlink(missing_ok=True)
        raise

    # --- Step 6: create DB row ---
    attachment = Attachment(
        uploader_id=uploader_id,
        kind=kind,
        original_filename=safe_original,
        stored_filename=stored_filename,
        storage_path=str(final_path),
        mime_type=declared_mime,
        size_bytes=total_bytes,
        width=width,
        height=height,
        duration_ms=duration_ms,
        waveform=waveform,
    )
    db.add(attachment)
    await db.flush()
    return attachment


async def process_avatar_upload(
    *,
    content_type: str,
    filename: str,
    file_reader,
) -> str:
    """Upload and resize an avatar image, returning the URL path.

    Avatars are separate from Attachment rows: they are not message content, so
    ``purge()`` does not manage them. Re-encoded to 512x512 WebP server-side so a
    raw 25 MB phone photo does not waste storage or bandwidth on a 40 px render.

    Known trade-off: old avatar files are not deleted when a user uploads a new one.
    This would require tracking the previous ``avatar_url`` on the User/Conversation
    row and resolving whether the URL points to an uploaded file or a default. Out
    of scope for Phase 5; documented as an assumption.
    """
    declared_mime = (content_type or "").split(";")[0].strip().lower()
    extension = Path(filename).suffix.lower()
    # Desktop and mobile file pickers occasionally label valid JPG/JPEG files
    # as application/octet-stream or omit the MIME type altogether.  Accept the
    # standard filename extensions here, then use Pillow below to verify the
    # actual image bytes before anything is stored.
    if declared_mime not in IMAGE_MIME_TYPES and extension not in AVATAR_IMAGE_EXTENSIONS:
        raise UnsupportedMediaType("Avatars must be JPG, JPEG, PNG, GIF, or WebP images.")

    settings.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    max_bytes = settings.max_upload_bytes

    fd, tmp_path_str = tempfile.mkstemp(dir=settings.UPLOAD_DIR, suffix=".tmp")
    tmp_path = Path(tmp_path_str)
    total_bytes = 0

    try:
        async with aiofiles.open(fd, mode="wb", closefd=True) as tmp:
            async for chunk in file_reader:
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    raise PayloadTooLarge(
                        f"File exceeds the {settings.MAX_UPLOAD_SIZE_MB} MB limit."
                    )
                await tmp.write(chunk)

        if total_bytes == 0:
            raise BadRequest("Empty file.")

        stored_filename = new_ulid() + ".webp"
        final_path = settings.UPLOAD_DIR / stored_filename

        # JPEGs saved or exported by phones occasionally have a missing final
        # marker even though every rendered pixel is available. Pillow can
        # decode those safely when this compatibility flag is enabled.  We do
        # still require Pillow to fully load and re-encode the bytes, so a
        # renamed non-image cannot pass this route.
        previous_truncated_setting = ImageFile.LOAD_TRUNCATED_IMAGES
        ImageFile.LOAD_TRUNCATED_IMAGES = True
        try:
            with Image.open(tmp_path) as source:
                source.load()
                if source.format not in {"JPEG", "PNG", "GIF", "WEBP"}:
                    raise UnsupportedMediaType("Avatars must be JPG, JPEG, PNG, GIF, or WebP images.")
                # Honour the camera orientation before producing the square
                # WebP, then detach it from the temporary file before closing.
                img = ImageOps.exif_transpose(source).copy()
        finally:
            ImageFile.LOAD_TRUNCATED_IMAGES = previous_truncated_setting

        # Convert palette/CMYK modes for broad WebP compatibility.  Animated
        # GIFs intentionally become a single safe profile-photo frame.
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGBA")
        img.thumbnail((512, 512), Image.LANCZOS)
        img.save(final_path, format="WEBP", quality=85, method=6)

    except (PayloadTooLarge, UnsupportedMediaType, BadRequest):
        raise
    except Exception:
        raise UnsupportedMediaType("The uploaded file is not a valid image.")
    finally:
        tmp_path.unlink(missing_ok=True)

    return f"/media/{stored_filename}"
