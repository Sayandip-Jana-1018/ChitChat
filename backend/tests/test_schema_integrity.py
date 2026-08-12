"""Tests that the *database* enforces the schema's invariants.

These matter because every one of them is an invariant the application would
otherwise have to remember to check on every code path. If SQLite's foreign-key
pragma were off, or a CHECK constraint failed to render into the migration, the
app would still appear to work while quietly corrupting data -- so each guarantee
is asserted directly against the DB.
"""

from __future__ import annotations

from datetime import datetime, timezone

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import direct_conversation_key, utcnow
from app.models import (
    Conversation,
    ConversationParticipant,
    Message,
    MessageReceipt,
    User,
)
from app.models.enums import ConversationType, MessageType, ReceiptStatus


async def make_user(db: AsyncSession, username: str) -> User:
    user = User(username=username, display_name=username.title())
    db.add(user)
    await db.commit()
    return user


async def make_direct_conversation(db: AsyncSession, a: User, b: User) -> Conversation:
    convo = Conversation(
        type=ConversationType.DIRECT,
        direct_key=direct_conversation_key(a.id, b.id),
        created_by=a.id,
    )
    db.add(convo)
    await db.flush()
    db.add_all(
        [
            ConversationParticipant(conversation_id=convo.id, user_id=a.id),
            ConversationParticipant(conversation_id=convo.id, user_id=b.id),
        ]
    )
    await db.commit()
    return convo


class TestForeignKeyEnforcement:
    async def test_foreign_keys_pragma_is_on(self, db: AsyncSession) -> None:
        """The single most important pragma: without it CASCADE is a no-op."""
        value = await db.scalar(text("PRAGMA foreign_keys"))
        assert value == 1, "SQLite foreign key enforcement is disabled"

    async def test_unknown_foreign_key_is_rejected(self, db: AsyncSession) -> None:
        db.add(Message(conversation_id="does-not-exist", sender_id=None, type=MessageType.TEXT))
        with pytest.raises(IntegrityError):
            await db.commit()

    async def test_deleting_conversation_cascades_to_messages(self, db: AsyncSession) -> None:
        alice = await make_user(db, "alice")
        bob = await make_user(db, "bob")
        convo = await make_direct_conversation(db, alice, bob)

        db.add(Message(conversation_id=convo.id, sender_id=alice.id, body="hello"))
        await db.commit()

        await db.delete(convo)
        await db.commit()

        remaining = await db.scalar(select(func.count()).select_from(Message))
        assert remaining == 0

    async def test_deleting_message_cascades_to_receipts(self, db: AsyncSession) -> None:
        alice = await make_user(db, "alice")
        bob = await make_user(db, "bob")
        convo = await make_direct_conversation(db, alice, bob)

        message = Message(conversation_id=convo.id, sender_id=alice.id, body="hi")
        db.add(message)
        await db.flush()
        db.add(MessageReceipt(message_id=message.id, user_id=bob.id, status=ReceiptStatus.SENT))
        await db.commit()

        await db.delete(message)
        await db.commit()

        assert await db.scalar(select(func.count()).select_from(MessageReceipt)) == 0

    async def test_deleting_quoted_message_nulls_the_reply_pointer(self, db: AsyncSession) -> None:
        """A reply must survive its quoted message being deleted (SET NULL, not CASCADE)."""
        alice = await make_user(db, "alice")
        bob = await make_user(db, "bob")
        convo = await make_direct_conversation(db, alice, bob)

        original = Message(conversation_id=convo.id, sender_id=alice.id, body="original")
        db.add(original)
        await db.flush()
        reply = Message(
            conversation_id=convo.id, sender_id=bob.id, body="quoting you", reply_to_id=original.id
        )
        db.add(reply)
        await db.commit()

        await db.delete(original)
        await db.commit()
        await db.refresh(reply)

        assert reply.id is not None
        assert reply.reply_to_id is None


class TestCheckConstraints:
    async def test_user_requires_phone_or_username(self, db: AsyncSession) -> None:
        db.add(User(display_name="Anonymous"))
        with pytest.raises(IntegrityError):
            await db.commit()

    async def test_contact_cannot_reference_self(self, db: AsyncSession) -> None:
        from app.models import Contact

        alice = await make_user(db, "alice")
        db.add(Contact(owner_id=alice.id, contact_user_id=alice.id))
        with pytest.raises(IntegrityError):
            await db.commit()

    async def test_group_requires_a_title(self, db: AsyncSession) -> None:
        db.add(Conversation(type=ConversationType.GROUP, title=None))
        with pytest.raises(IntegrityError):
            await db.commit()

    async def test_direct_conversation_rejects_a_title(self, db: AsyncSession) -> None:
        db.add(Conversation(type=ConversationType.DIRECT, direct_key="a:b", title="nope"))
        with pytest.raises(IntegrityError):
            await db.commit()

    async def test_non_system_message_requires_a_sender(self, db: AsyncSession) -> None:
        alice = await make_user(db, "alice")
        bob = await make_user(db, "bob")
        convo = await make_direct_conversation(db, alice, bob)

        db.add(Message(conversation_id=convo.id, sender_id=None, type=MessageType.TEXT, body="x"))
        with pytest.raises(IntegrityError):
            await db.commit()


class TestEnumStorage:
    async def test_enums_are_stored_as_their_lowercase_values(self, db: AsyncSession) -> None:
        """SQLAlchemy stores enum *names* by default, which would write 'DIRECT'.

        That would silently break every CHECK constraint comparing to 'direct'
        and leak Python naming into the API, so it is pinned here.
        """
        alice = await make_user(db, "alice")
        bob = await make_user(db, "bob")
        convo = await make_direct_conversation(db, alice, bob)

        raw = await db.scalar(
            text("SELECT type FROM conversations WHERE id = :id"), {"id": convo.id}
        )
        assert raw == "direct"

    async def test_invalid_enum_value_is_rejected_by_the_database(self, db: AsyncSession) -> None:
        """The value set is a real CHECK constraint, not just documentation."""
        alice = await make_user(db, "alice")
        bob = await make_user(db, "bob")
        convo = await make_direct_conversation(db, alice, bob)

        with pytest.raises(IntegrityError):
            await db.execute(
                text(
                    "INSERT INTO messages"
                    " (id, conversation_id, sender_id, type, is_edited,"
                    "  deleted_for_everyone, created_at, updated_at)"
                    " VALUES ('01BOGUS', :cid, :sid, 'banana', 0, 0,"
                    "         '2026-01-01 00:00:00', '2026-01-01 00:00:00')"
                ),
                {"cid": convo.id, "sid": alice.id},
            )
            await db.commit()


class TestUniqueConstraints:
    async def test_only_one_direct_conversation_per_pair(self, db: AsyncSession) -> None:
        """The guarantee that makes a double-click on "message" race-safe."""
        alice = await make_user(db, "alice")
        bob = await make_user(db, "bob")
        await make_direct_conversation(db, alice, bob)

        # Same pair, arguments reversed -- the sorted key must collide anyway.
        db.add(
            Conversation(
                type=ConversationType.DIRECT,
                direct_key=direct_conversation_key(bob.id, alice.id),
                created_by=bob.id,
            )
        )
        with pytest.raises(IntegrityError):
            await db.commit()

    async def test_client_nonce_makes_sends_idempotent(self, db: AsyncSession) -> None:
        alice = await make_user(db, "alice")
        bob = await make_user(db, "bob")
        convo = await make_direct_conversation(db, alice, bob)

        db.add(
            Message(conversation_id=convo.id, sender_id=alice.id, body="once", client_nonce="n-1")
        )
        await db.commit()

        db.add(
            Message(conversation_id=convo.id, sender_id=alice.id, body="twice", client_nonce="n-1")
        )
        with pytest.raises(IntegrityError):
            await db.commit()


class TestUlidAndTimestamps:
    async def test_ulid_ids_sort_chronologically(self, db: AsyncSession) -> None:
        """Message pagination and reconnect-merge both depend on this property."""
        alice = await make_user(db, "alice")
        bob = await make_user(db, "bob")
        convo = await make_direct_conversation(db, alice, bob)

        bodies = [f"message {index}" for index in range(6)]
        for body in bodies:
            db.add(Message(conversation_id=convo.id, sender_id=alice.id, body=body))
            await db.flush()
        await db.commit()

        ordered = (
            await db.scalars(
                select(Message.body).where(Message.conversation_id == convo.id).order_by(Message.id)
            )
        ).all()
        assert list(ordered) == bodies

    async def test_datetimes_round_trip_as_utc_aware(self, db: AsyncSession) -> None:
        """Naive timestamps reaching the browser would shift by the client's offset."""
        alice = await make_user(db, "alice")
        alice.last_seen_at = utcnow()
        await db.commit()

        # expunge (not expire) so the get() below is a real SELECT against SQLite
        # rather than a read from the session's identity map -- otherwise the test
        # would just be checking the value we put in memory a moment ago.
        db.expunge_all()
        reloaded = await db.get(User, alice.id)
        assert reloaded is not None
        assert reloaded.created_at.tzinfo is not None
        assert reloaded.created_at.utcoffset() == timezone.utc.utcoffset(None)
        assert isinstance(reloaded.last_seen_at, datetime)
        assert reloaded.last_seen_at.tzinfo is not None
