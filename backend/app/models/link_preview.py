"""Open Graph link previews."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, ULIDPrimaryKey
from app.db.types import str_enum
from app.models.enums import LinkPreviewStatus

if TYPE_CHECKING:
    from app.models.message import Message


class LinkPreview(Base, ULIDPrimaryKey):
    """Cached Open Graph metadata for a URL found in a message body.

    Fetched server-side (the browser could not read cross-origin OG tags anyway)
    behind a timeout, a response-size cap and an SSRF guard that rejects private
    and loopback addresses. Failures are *recorded* with status=failed rather than
    retried forever or bubbled up as an error -- a site blocking scrapers must
    degrade to a plain link, never break the message.
    """

    __tablename__ = "link_previews"

    message_id: Mapped[str] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )
    url: Mapped[str] = mapped_column(String(2048))
    canonical_url: Mapped[str | None] = mapped_column(String(2048))
    title: Mapped[str | None] = mapped_column(String(512))
    description: Mapped[str | None] = mapped_column(Text)
    image_url: Mapped[str | None] = mapped_column(String(2048))
    site_name: Mapped[str | None] = mapped_column(String(128))
    status: Mapped[LinkPreviewStatus] = mapped_column(str_enum(LinkPreviewStatus))
    fetched_at: Mapped[datetime] = mapped_column()

    message: Mapped[Message] = relationship(back_populates="link_previews")
