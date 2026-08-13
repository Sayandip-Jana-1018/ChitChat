"""Regression tests for how disappearing-message expiry is anchored.

Background: the Phase 6 `occurred_at` support threaded a historical timestamp
through to the message id and `created_at`, but not to `expires_at`, which was
still computed from the wall clock. Backdating a week of history into a
conversation with a 5-minute timer therefore produced rows whose expiry was
*earlier* than their creation, and marked the entire backfill due for immediate
purge -- so the seeded demo conversation would empty itself the first time the
sweeper ran.

Also covers the related safety property: the test suite must never operate on the
developer's real database, because merely booting the app starts a destructive
background job.
"""

from __future__ import annotations

from datetime import timedelta

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.utils import utcnow
from app.models import Message
from tests.helpers import make_actor, open_direct, send


class TestExpiryAnchoring:
    async def test_live_send_expires_relative_to_now(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await alice.patch(
            f"/api/v1/conversations/{conversation_id}", json={"disappearingSeconds": 300}
        )

        message = await send(alice, conversation_id, "vanishing soon")

        row = await db.get(Message, message["id"])
        assert row is not None and row.expires_at is not None
        delta = row.expires_at - row.created_at
        assert timedelta(seconds=295) <= delta <= timedelta(seconds=305)

    async def test_backdated_send_expires_relative_to_its_own_timestamp(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        """The seed-script path: expiry must follow the message, not the clock."""
        from app.schemas.message import MessageCreate
        from app.services.message_service import MessageService

        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await alice.patch(
            f"/api/v1/conversations/{conversation_id}", json={"disappearingSeconds": 300}
        )

        occurred_at = utcnow() - timedelta(days=7)
        created = await MessageService(db).send(
            conversation_id=conversation_id,
            sender_id=alice.id,
            payload=MessageCreate(body="sent a week ago"),
            occurred_at=occurred_at,
        )

        row = await db.get(Message, created.id)
        assert row is not None and row.expires_at is not None

        # The invariant that was violated: expiry must never precede creation.
        assert row.expires_at > row.created_at
        assert row.expires_at - row.created_at == timedelta(seconds=300)

    async def test_backdated_messages_do_not_share_one_expiry(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        """Every historical message expiring at the same instant was the symptom."""
        from app.schemas.message import MessageCreate
        from app.services.message_service import MessageService

        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await alice.patch(
            f"/api/v1/conversations/{conversation_id}", json={"disappearingSeconds": 300}
        )

        service = MessageService(db)
        base = utcnow() - timedelta(hours=3)
        for index in range(4):
            await service.send(
                conversation_id=conversation_id,
                sender_id=alice.id,
                payload=MessageCreate(body=f"historical {index}"),
                occurred_at=base + timedelta(minutes=index * 10),
            )

        rows = list(
            await db.scalars(
                select(Message).where(
                    Message.conversation_id == conversation_id,
                    Message.expires_at.is_not(None),
                )
            )
        )
        expiries = {row.expires_at for row in rows}
        assert len(expiries) == len(rows), "expiries collapsed onto a single instant"
        for row in rows:
            assert row.expires_at > row.created_at


class TestSuiteIsolation:
    def test_tests_never_target_the_real_database(self) -> None:
        """Booting the app starts the sweeper, which deletes rows and files.

        If DATABASE_URL still pointed at the development database, running the
        test suite would purge genuinely-expired seed data and remove orphaned
        uploads from disk as a side effect.
        """
        assert "vellum.db" not in settings.DATABASE_URL
        assert "vellum-tests" in settings.DATABASE_URL.replace("\\", "/")

    def test_sweeper_does_not_run_under_test_environment(self) -> None:
        assert settings.is_testing is True
