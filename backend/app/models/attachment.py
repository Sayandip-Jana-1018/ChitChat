"""Uploaded file metadata."""

from __future__ import annotations

from typing import TYPE_CHECKING

from sqlalchemy import BigInteger, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamped, ULIDPrimaryKey
from app.db.types import str_enum
from app.models.enums import AttachmentKind

if TYPE_CHECKING:
    from app.models.message import Message


class Attachment(Base, ULIDPrimaryKey, Timestamped):
    """A file on local disk plus the metadata needed to render it.

    Only metadata lives in the database; bytes live under `UPLOAD_DIR`. The row
    is created by the upload endpoint *before* the message exists (so the composer
    can show a thumbnail and progress while the user is still typing), hence
    `message_id` is nullable until the message is actually sent.

    Whenever an attachment row is removed -- by delete-for-everyone, by the
    disappearing-message sweeper, or by conversation teardown -- the file on disk
    is unlinked through the single shared `AttachmentService.purge()` helper, so
    no upload is ever orphaned.
    """

    __tablename__ = "attachments"

    message_id: Mapped[str | None] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )
    uploader_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[AttachmentKind] = mapped_column(str_enum(AttachmentKind))

    original_filename: Mapped[str] = mapped_column(String(255))
    # Randomised on-disk name: never trust a client-supplied filename for a path.
    stored_filename: Mapped[str] = mapped_column(String(128), unique=True)
    storage_path: Mapped[str] = mapped_column(String(512))
    mime_type: Mapped[str] = mapped_column(String(128))
    size_bytes: Mapped[int] = mapped_column(BigInteger)

    # Intrinsic dimensions, probed server-side with Pillow so the client can
    # reserve the correct aspect-ratio box and avoid layout shift on load.
    width: Mapped[int | None] = mapped_column(Integer)
    height: Mapped[int | None] = mapped_column(Integer)

    # Voice notes only.
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    # Normalised amplitude peaks (0..1) computed at record time in the browser,
    # stored so the waveform renders identically on every device without anyone
    # having to decode the audio again.
    waveform: Mapped[list[float] | None] = mapped_column()

    message: Mapped[Message | None] = relationship(back_populates="attachments")
