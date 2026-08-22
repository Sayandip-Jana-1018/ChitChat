"""Attachment persistence and the single file-deletion path.

`purge()` is the important function here. Three separate features destroy message
content -- delete-for-everyone, the disappearing-message sweeper, and conversation
teardown -- and each one must also remove the bytes from disk. Implementing that
cleanup three times guarantees at least one of them eventually gets it wrong and
leaves orphaned uploads accumulating forever, so all three call this.
"""

from __future__ import annotations

import logging
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models import Attachment, Message

logger = logging.getLogger("vellum.attachments")


class AttachmentService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get_owned(self, attachment_ids: list[str], uploader_id: str) -> list[Attachment]:
        """Fetch attachments the caller uploaded and has not yet attached.

        Scoped by uploader so a client cannot attach somebody else's upload to its
        own message by guessing an id, and by `message_id IS NULL` so an existing
        message's attachment cannot be stolen or re-parented.
        """
        if not attachment_ids:
            return []
        rows = list(
            await self.db.scalars(
                select(Attachment).where(
                    Attachment.id.in_(attachment_ids),
                    Attachment.uploader_id == uploader_id,
                    Attachment.message_id.is_(None),
                )
            )
        )
        # Preserve the client's ordering so a multi-image message keeps its layout.
        order = {attachment_id: index for index, attachment_id in enumerate(attachment_ids)}
        rows.sort(key=lambda row: order.get(row.id, 0))
        return rows

    async def attach_to_message(self, attachments: list[Attachment], message: Message) -> None:
        for attachment in attachments:
            attachment.message_id = message.id
        await self.db.flush()

    def _resolve_path(self, attachment: Attachment) -> Path | None:
        """Resolve the stored path, refusing anything outside UPLOAD_DIR.

        Defence in depth: `stored_filename` is server-generated so it should always
        be safe, but a delete routine that trusts a database string to build a
        filesystem path is exactly how a path-traversal bug turns into arbitrary
        file deletion. Verify containment before unlinking, always.
        """
        try:
            candidate = Path(attachment.storage_path).resolve()
        except (OSError, ValueError):
            return None

        upload_root = settings.UPLOAD_DIR.resolve()
        if not candidate.is_relative_to(upload_root):
            logger.error(
                "Refusing to delete %s: outside upload directory %s", candidate, upload_root
            )
            return None
        return candidate

    def delete_file(self, attachment: Attachment) -> bool:
        """Unlink one file. Idempotent: an already-missing file is a success."""
        path = self._resolve_path(attachment)
        if path is None:
            return False
        try:
            path.unlink(missing_ok=True)
            return True
        except OSError:
            logger.warning("Could not delete attachment file %s", path, exc_info=True)
            return False

    async def purge(self, message: Message) -> int:
        """Destroy a message's content: files on disk plus dependent rows.

        The message row itself is intentionally left behind as a tombstone so the
        thread can render "This message was deleted" in place; only recoverable
        content is removed. Returns the number of files unlinked.
        """
        removed = 0

        # Unlink the bytes ourselves -- nothing in the ORM knows about the
        # filesystem -- then let the relationship cascade remove the rows.
        for attachment in list(message.attachments):
            if self.delete_file(attachment):
                removed += 1

        # Emptying the collection is what deletes these rows. Every one of these
        # relationships is declared `cascade="all, delete-orphan"`, so a child that
        # leaves its parent collection is deleted on flush.
        #
        # This previously also called `db.delete(child)` for each row *while leaving
        # it in the collection*, so the explicit DELETE and the delete-orphan
        # cascade both targeted the same row and SQLAlchemy warned:
        #     DELETE statement on table 'attachments' expected to delete 1 row(s);
        #     0 were matched
        # Harmless in effect, but it was doing the work twice and masking any
        # genuine future "row vanished underneath us" warning, which is the real
        # cost of leaving a known warning in place.
        message.attachments.clear()
        message.link_previews.clear()
        message.mentions.clear()
        message.reactions.clear()

        message.body = None
        await self.db.flush()
        return removed
