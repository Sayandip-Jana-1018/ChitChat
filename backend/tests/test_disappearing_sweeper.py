"""Disappearing-message sweeper tests.

Tests call ``sweep_once()`` directly for deterministic control rather than
depending on the infinite loop and timing. The sweeper's job is file deletion
and tombstone creation — visibility filtering is tested separately since
``visible_messages_for()`` handles it independently of the sweeper.
"""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.utils import new_ulid, utcnow
from app.models import Attachment, Conversation, ConversationParticipant, Message, User
from app.models.enums import (
    AttachmentKind,
    ConversationType,
    MessageType,
    ParticipantRole,
)
from app.repositories.message_repo import MessageRepository
from app.repositories.visibility import visible_messages_for
from app.workers.disappearing_sweeper import sweep_once, _cleanup_orphaned_attachments


async def _create_user(db: AsyncSession, phone: str) -> User:
    user = User(phone=phone, display_name=f"User {phone[-4:]}")
    db.add(user)
    await db.flush()
    return user


async def _create_conversation(db: AsyncSession, user: User) -> Conversation:
    conv = Conversation(
        type=ConversationType.DIRECT,
        created_by=user.id,
        direct_key=f"{user.id}:{new_ulid()}",
    )
    db.add(conv)
    await db.flush()
    part = ConversationParticipant(
        conversation_id=conv.id, user_id=user.id, role=ParticipantRole.MEMBER
    )
    db.add(part)
    await db.flush()
    return conv


async def _create_message(
    db: AsyncSession,
    *,
    conversation_id: str,
    sender_id: str,
    body: str = "Test",
    expires_at=None,
) -> Message:
    msg = Message(
        conversation_id=conversation_id,
        sender_id=sender_id,
        body=body,
        type=MessageType.TEXT,
        expires_at=expires_at,
    )
    db.add(msg)
    await db.flush()
    return msg


def _create_fake_file(filename: str) -> Path:
    """Create a real file under UPLOAD_DIR for attachment purge testing."""
    settings.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    path = settings.UPLOAD_DIR / filename
    path.write_bytes(b"fake file content")
    return path


class TestSweepOnce:
    async def test_expired_message_is_tombstoned_and_files_deleted(
        self, db: AsyncSession
    ) -> None:
        """The sweeper's unique job: set deleted_for_everyone=True and unlink
        attachment files. The read path's not_expired() filter handles visibility."""
        user = await _create_user(db, "+15550010001")
        conv = await _create_conversation(db, user)

        # A message that expired 10 seconds ago.
        msg = await _create_message(
            db,
            conversation_id=conv.id,
            sender_id=user.id,
            body="Secret message",
            expires_at=utcnow() - timedelta(seconds=10),
        )

        # Attach a file.
        stored = f"{new_ulid()}.png"
        file_path = _create_fake_file(stored)
        attachment = Attachment(
            message_id=msg.id,
            uploader_id=user.id,
            kind=AttachmentKind.IMAGE,
            original_filename="secret.png",
            stored_filename=stored,
            storage_path=str(file_path),
            mime_type="image/png",
            size_bytes=100,
        )
        db.add(attachment)
        await db.commit()

        msg_id = msg.id

        assert file_path.exists(), "Precondition: file exists before sweep"

        count = await sweep_once(db)

        assert count == 1

        # Refresh the message from DB.
        db.expire_all()
        refreshed = await db.get(Message, msg_id)
        assert refreshed is not None
        assert refreshed.deleted_for_everyone is True
        assert refreshed.deleted_at is not None
        assert refreshed.body is None  # purge() clears body

        # The file on disk should be deleted.
        assert not file_path.exists(), "Attachment file should be purged"

    async def test_live_message_survives_sweep(self, db: AsyncSession) -> None:
        user = await _create_user(db, "+15550010002")
        conv = await _create_conversation(db, user)

        # A message that expires 1 hour from now.
        msg = await _create_message(
            db,
            conversation_id=conv.id,
            sender_id=user.id,
            body="Still alive",
            expires_at=utcnow() + timedelta(hours=1),
        )
        msg_id = msg.id
        await db.commit()

        count = await sweep_once(db)
        assert count == 0

        db.expire_all()
        refreshed = await db.get(Message, msg_id)
        assert refreshed is not None
        assert refreshed.deleted_for_everyone is False
        assert refreshed.body == "Still alive"

    async def test_sweeper_survives_error_on_one_row(self, db: AsyncSession) -> None:
        """A bad row must not crash the entire sweep; the sweeper logs and
        continues to the next message."""
        user = await _create_user(db, "+15550010003")
        conv = await _create_conversation(db, user)

        # Two expired messages.
        msg1 = await _create_message(
            db,
            conversation_id=conv.id,
            sender_id=user.id,
            body="Bad one",
            expires_at=utcnow() - timedelta(seconds=30),
        )
        msg2 = await _create_message(
            db,
            conversation_id=conv.id,
            sender_id=user.id,
            body="Good one",
            expires_at=utcnow() - timedelta(seconds=20),
        )
        msg1_id = msg1.id
        msg2_id = msg2.id
        await db.commit()

        call_count = 0
        original_purge = Attachment.__class__  # unused, just for the mock

        from app.services.attachment_service import AttachmentService

        original_method = AttachmentService.purge

        async def flaky_purge(self, message):
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                raise RuntimeError("Simulated disk failure")
            return await original_method(self, message)

        with patch.object(AttachmentService, "purge", flaky_purge):
            count = await sweep_once(db)

        # The first row failed, but the second should have been processed.
        assert count == 1

        db.expire_all()
        # msg1 should still have its body (purge failed).
        m1 = await db.get(Message, msg1_id)
        assert m1 is not None
        assert m1.deleted_for_everyone is False

        # msg2 should be tombstoned.
        m2 = await db.get(Message, msg2_id)
        assert m2 is not None
        assert m2.deleted_for_everyone is True


class TestOrphanedAttachmentCleanup:
    async def test_orphaned_attachments_cleaned_up(self, db: AsyncSession) -> None:
        """Uploads with message_id=NULL older than 1 hour should be deleted."""
        user = await _create_user(db, "+15550010004")

        stored = f"{new_ulid()}.png"
        file_path = _create_fake_file(stored)

        orphan = Attachment(
            uploader_id=user.id,
            message_id=None,
            kind=AttachmentKind.IMAGE,
            original_filename="abandoned.png",
            stored_filename=stored,
            storage_path=str(file_path),
            mime_type="image/png",
            size_bytes=50,
        )
        db.add(orphan)
        await db.flush()

        # Backdate the created_at so it's older than the threshold.
        orphan.created_at = utcnow() - timedelta(hours=2)
        await db.commit()

        assert file_path.exists()

        cleaned = await _cleanup_orphaned_attachments(db)
        assert cleaned == 1
        assert not file_path.exists()

        # The row should be deleted.
        remaining = await db.get(Attachment, orphan.id)
        assert remaining is None


class TestExpiredMessageVisibility:
    async def test_expired_message_excluded_by_read_path(self, db: AsyncSession) -> None:
        """Validates that visible_messages_for() filters not_expired(), which is
        the other half of the correctness guarantee. The sweeper handles storage
        cleanup; the read path handles visibility."""
        user = await _create_user(db, "+15550010005")
        conv = await _create_conversation(db, user)

        # One expired, one live.
        expired_msg = await _create_message(
            db,
            conversation_id=conv.id,
            sender_id=user.id,
            body="Expired",
            expires_at=utcnow() - timedelta(seconds=5),
        )
        live_msg = await _create_message(
            db,
            conversation_id=conv.id,
            sender_id=user.id,
            body="Still here",
            expires_at=utcnow() + timedelta(hours=1),
        )
        await db.commit()

        # Without running the sweeper, the read path should still exclude expired.
        visible = list(
            await db.scalars(
                visible_messages_for(user.id, conversation_id=conv.id)
            )
        )
        visible_ids = {m.id for m in visible}
        assert expired_msg.id not in visible_ids, "Expired message should be filtered by read path"
        assert live_msg.id in visible_ids
