"""Disappearing-message sweeper and orphaned-attachment cleanup.

Started as an ``asyncio`` task in ``main.py``'s lifespan, ticking every
``DISAPPEARING_SWEEP_INTERVAL_SECONDS``.

Key design points:

* **``sweep_once()`` is exposed for deterministic testing.** Tests call it
  directly with a session rather than fighting the infinite loop.
* **Drains until empty.** If ``due_for_expiry()`` returns its limit (500), the
  sweeper immediately runs another pass rather than sleeping. This prevents a
  backlog from growing unboundedly during a long outage.
* **Per-row error isolation.** A bad attachment path or a locked row must not
  crash the entire sweep; the sweeper logs and continues to the next message.
* **Cancellation-safe.** Catches ``CancelledError`` for clean shutdown.

Disappearing messages vanish silently — unlike delete-for-everyone which shows a
tombstone. After the sweeper sets ``deleted_for_everyone=True``, the row still
has ``expires_at`` in the past, and ``visible_messages_for()`` filters
``not_expired()`` — so the message is excluded entirely from thread/list/search.
This matches Signal's behaviour and is intentional.

Multi-worker caveat: uvicorn must run with ``--workers 1`` (the default) or each
process spins up its own sweeper, causing duplicate purges and DB write races. A
production deployment would use a distributed lock. Documented as an assumption.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.utils import utcnow
from app.db.session import SessionFactory
from app.models import Attachment, Message
from app.realtime.connection_manager import manager
from app.realtime.events import EventType, event
from app.repositories.message_repo import MessageRepository
from app.services.attachment_service import AttachmentService

logger = logging.getLogger("vellum.sweeper")

# Attachments uploaded but never attached to a message for longer than this
# threshold are considered abandoned and cleaned up.
ORPHAN_THRESHOLD = timedelta(hours=1)


async def sweep_once(db: AsyncSession) -> int:
    """Run a single sweep pass, returning the count of expired messages processed.

    Exposed as a public function so tests can call it directly with a controlled
    session rather than depending on the async loop and timing.
    """
    messages_repo = MessageRepository(db)
    attachment_service = AttachmentService(db)

    expired = await messages_repo.due_for_expiry(limit=500)
    if not expired:
        return 0

    # Aggregate expired message IDs per conversation for a single broadcast each.
    by_conversation: dict[str, list[str]] = {}
    processed = 0

    for message in expired:
        try:
            await attachment_service.purge(message)
            message.deleted_for_everyone = True
            message.deleted_at = utcnow()
            by_conversation.setdefault(message.conversation_id, []).append(message.id)
            processed += 1
        except Exception:
            logger.exception("Sweeper failed on message %s, continuing", message.id)

    if processed > 0:
        await db.commit()
        logger.info("Swept %d expired message(s)", processed)

    # Broadcast per-conversation so participants' other tabs know.
    for conversation_id, message_ids in by_conversation.items():
        try:
            from app.repositories.conversation_repo import ConversationRepository

            conversations = ConversationRepository(db)
            participant_ids = await conversations.active_participant_ids(conversation_id)
            for user_id in participant_ids:
                await manager.send_to_user(
                    user_id,
                    event(
                        EventType.MESSAGES_EXPIRED,
                        conversationId=conversation_id,
                        messageIds=message_ids,
                    ),
                )
        except Exception:
            logger.exception(
                "Failed to broadcast expiry for conversation %s", conversation_id
            )

    return processed


async def _cleanup_orphaned_attachments(db: AsyncSession) -> int:
    """Delete uploads that were never attached to a message.

    These accumulate when a user opens the file picker, uploads an image, but
    then navigates away without sending. The sweeper cleans them after one hour
    to avoid unbounded storage growth.
    """
    cutoff = utcnow() - ORPHAN_THRESHOLD
    orphans = list(
        await db.scalars(
            select(Attachment)
            .where(
                Attachment.message_id.is_(None),
                Attachment.created_at < cutoff,
            )
            .limit(500)
        )
    )
    if not orphans:
        return 0

    attachment_service = AttachmentService(db)
    cleaned = 0
    for orphan in orphans:
        try:
            attachment_service.delete_file(orphan)
            await db.delete(orphan)
            cleaned += 1
        except Exception:
            logger.exception("Failed to clean orphan attachment %s", orphan.id)

    if cleaned > 0:
        await db.commit()
        logger.info("Cleaned %d orphaned attachment(s)", cleaned)

    return cleaned


async def run_sweeper() -> None:
    """Infinite loop: sweep expired messages and orphaned attachments.

    Drains until empty (if a sweep pass returns the batch limit, immediately run
    another) then sleeps for the configured interval. Catches CancelledError for
    clean shutdown and wraps each tick in a broad except to prevent a single
    transient failure from killing the background task.
    """
    interval = settings.DISAPPEARING_SWEEP_INTERVAL_SECONDS
    logger.info("Disappearing-message sweeper started (interval=%ds)", interval)

    try:
        while True:
            try:
                async with SessionFactory() as db:
                    # Drain expired messages.
                    while True:
                        count = await sweep_once(db)
                        if count < 500:
                            break
                        # More may be waiting; loop immediately.

                    # Also clean orphaned attachments.
                    await _cleanup_orphaned_attachments(db)

            except asyncio.CancelledError:
                raise  # let the outer handler catch it
            except Exception:
                logger.exception("Sweeper tick failed, will retry next interval")

            await asyncio.sleep(interval)

    except asyncio.CancelledError:
        logger.info("Sweeper shutting down")
