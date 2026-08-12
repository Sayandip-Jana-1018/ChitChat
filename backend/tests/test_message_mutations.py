"""Editing, deleting, reactions, mentions and forwarding."""

from __future__ import annotations

from datetime import timedelta

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.utils import utcnow
from app.models import Attachment, Message
from app.models.enums import AttachmentKind
from tests.helpers import (
    conversation_list,
    create_group,
    make_actor,
    open_direct,
    send,
    thread,
)


class TestEditing:
    async def test_sender_can_edit_and_the_flag_is_set(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "teh quick brown fox")

        response = await alice.patch(
            f"/api/v1/messages/{message['id']}", json={"body": "the quick brown fox"}
        )
        assert response.status_code == 200
        body = response.json()
        assert body["body"] == "the quick brown fox"
        assert body["isEdited"] is True
        assert body["editedAt"] is not None

    async def test_others_cannot_edit_your_message(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "mine")

        response = await bob.patch(
            f"/api/v1/messages/{message['id']}", json={"body": "hijacked"}
        )
        assert response.status_code == 403
        assert response.json()["code"] == "NOT_THE_SENDER"

    async def test_editing_is_time_limited(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "ancient history")

        # Age the row past the 24h edit window.
        row = await db.get(Message, message["id"])
        assert row is not None
        row.created_at = utcnow() - timedelta(hours=25)
        await db.commit()

        response = await alice.patch(
            f"/api/v1/messages/{message['id']}", json={"body": "revisionism"}
        )
        assert response.status_code == 400
        assert response.json()["code"] == "EDIT_NOT_ALLOWED"

    async def test_cannot_edit_a_deleted_message(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "gone")
        await alice.delete(f"/api/v1/messages/{message['id']}", params={"scope": "everyone"})

        response = await alice.patch(
            f"/api/v1/messages/{message['id']}", json={"body": "resurrected"}
        )
        assert response.status_code == 400

    async def test_non_participant_gets_404_not_403(self, client: httpx.AsyncClient) -> None:
        """Existence of a message in someone else's chat must not be confirmable."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        eve = await make_actor(client, "eve")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "private")

        response = await eve.patch(
            f"/api/v1/messages/{message['id']}", json={"body": "nope"}
        )
        assert response.status_code == 404


class TestDeleteForMe:
    async def test_hides_only_for_the_caller(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "visible to alice only")

        assert (
            await bob.delete(f"/api/v1/messages/{message['id']}", params={"scope": "me"})
        ).status_code == 200

        assert [m["id"] for m in (await thread(bob, conversation_id))["items"]] == []
        assert [m["id"] for m in (await thread(alice, conversation_id))["items"]] == [
            message["id"]
        ]

    async def test_anyone_can_delete_for_themselves(self, client: httpx.AsyncClient) -> None:
        """Unlike delete-for-everyone, this needs no ownership."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(bob, conversation_id, "bob's message")

        response = await alice.delete(
            f"/api/v1/messages/{message['id']}", params={"scope": "me"}
        )
        assert response.status_code == 200

    async def test_deleting_for_me_reduces_my_unread_count(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        first = await send(alice, conversation_id, "one")
        await send(alice, conversation_id, "two")

        assert (await conversation_list(bob))[0]["unreadCount"] == 2
        await bob.delete(f"/api/v1/messages/{first['id']}", params={"scope": "me"})
        assert (await conversation_list(bob))[0]["unreadCount"] == 1


class TestDeleteForEveryone:
    async def test_sender_can_retract_within_the_window(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "sent to the wrong chat")

        response = await alice.delete(
            f"/api/v1/messages/{message['id']}", params={"scope": "everyone"}
        )
        assert response.status_code == 200

        # Both sides see a tombstone with no recoverable content.
        for actor in (alice, bob):
            page = await thread(actor, conversation_id)
            tombstone = next(m for m in page["items"] if m["id"] == message["id"])
            assert tombstone["isDeleted"] is True
            assert tombstone["body"] is None

    async def test_only_the_sender_may_retract(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "mine to delete")

        response = await bob.delete(
            f"/api/v1/messages/{message['id']}", params={"scope": "everyone"}
        )
        assert response.status_code == 403
        assert response.json()["code"] == "NOT_THE_SENDER"

    async def test_retraction_window_expires(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "too late now")

        row = await db.get(Message, message["id"])
        assert row is not None
        row.created_at = utcnow() - timedelta(
            minutes=settings.DELETE_FOR_EVERYONE_WINDOW_MINUTES + 1
        )
        await db.commit()

        response = await alice.delete(
            f"/api/v1/messages/{message['id']}", params={"scope": "everyone"}
        )
        assert response.status_code == 400
        assert response.json()["code"] == "DELETE_WINDOW_EXPIRED"

    async def test_retraction_unlinks_attachment_files_from_disk(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        """Otherwise every retracted image orphans its bytes on disk forever.

        Uses the same AttachmentService.purge() path as the disappearing-message
        sweeper, which is the point: one deletion routine, three callers.
        """
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "here is a photo")

        settings.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        stored_path = settings.UPLOAD_DIR / "test-purge-target.bin"
        stored_path.write_bytes(b"pretend image bytes")

        db.add(
            Attachment(
                message_id=message["id"],
                uploader_id=alice.id,
                kind=AttachmentKind.IMAGE,
                original_filename="photo.png",
                stored_filename="test-purge-target.bin",
                storage_path=str(stored_path),
                mime_type="image/png",
                size_bytes=stored_path.stat().st_size,
            )
        )
        await db.commit()
        assert stored_path.exists()

        response = await alice.delete(
            f"/api/v1/messages/{message['id']}", params={"scope": "everyone"}
        )
        assert response.status_code == 200

        assert not stored_path.exists(), "attachment file was orphaned on disk"
        remaining = (
            await db.scalars(select(Attachment).where(Attachment.message_id == message["id"]))
        ).all()
        assert remaining == []

    async def test_purge_refuses_paths_outside_the_upload_directory(
        self, db: AsyncSession, tmp_path
    ) -> None:
        """Defence in depth against a path-traversal value reaching a delete call."""
        from app.services.attachment_service import AttachmentService

        outsider = tmp_path / "important.txt"
        outsider.write_text("must not be deleted")

        attachment = Attachment(
            uploader_id="01FAKE",
            kind=AttachmentKind.FILE,
            original_filename="important.txt",
            stored_filename="important.txt",
            storage_path=str(outsider),
            mime_type="text/plain",
            size_bytes=1,
        )

        assert AttachmentService(db).delete_file(attachment) is False
        assert outsider.exists()

    async def test_retracting_twice_is_idempotent(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "gone")

        first = await alice.delete(
            f"/api/v1/messages/{message['id']}", params={"scope": "everyone"}
        )
        second = await alice.delete(
            f"/api/v1/messages/{message['id']}", params={"scope": "everyone"}
        )
        assert first.status_code == 200
        assert second.status_code == 200


class TestReactions:
    async def test_add_and_aggregate_reactions(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Trip", [bob, carol])
        message = await send(alice, group_id, "look at this")

        await bob.post(f"/api/v1/messages/{message['id']}/reactions", json={"emoji": "\U0001F44D"})
        response = await carol.post(
            f"/api/v1/messages/{message['id']}/reactions", json={"emoji": "\U0001F44D"}
        )

        reactions = response.json()["reactions"]
        assert len(reactions) == 1
        assert reactions[0]["emoji"] == "\U0001F44D"
        assert reactions[0]["count"] == 2
        assert reactions[0]["reactedByMe"] is True
        assert sorted(u["username"] for u in reactions[0]["users"]) == ["bob", "carol"]

    async def test_reacted_by_me_is_per_viewer(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "react to me")

        await bob.post(f"/api/v1/messages/{message['id']}/reactions", json={"emoji": "\u2764"})

        page = await thread(alice, conversation_id)
        reaction = page["items"][0]["reactions"][0]
        assert reaction["count"] == 1
        assert reaction["reactedByMe"] is False

    async def test_reacting_twice_with_the_same_emoji_is_idempotent(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "hi")

        await bob.post(f"/api/v1/messages/{message['id']}/reactions", json={"emoji": "\U0001F44D"})
        response = await bob.post(
            f"/api/v1/messages/{message['id']}/reactions", json={"emoji": "\U0001F44D"}
        )
        assert response.json()["reactions"][0]["count"] == 1

    async def test_a_user_can_add_multiple_distinct_emoji(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "hi")

        await bob.post(f"/api/v1/messages/{message['id']}/reactions", json={"emoji": "\U0001F44D"})
        response = await bob.post(
            f"/api/v1/messages/{message['id']}/reactions", json={"emoji": "\U0001F389"}
        )
        assert len(response.json()["reactions"]) == 2

    async def test_removing_a_reaction(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "hi")
        await bob.post(f"/api/v1/messages/{message['id']}/reactions", json={"emoji": "\U0001F44D"})

        response = await bob.delete(
            f"/api/v1/messages/{message['id']}/reactions/\U0001F44D"
        )
        assert response.status_code == 200
        assert response.json()["reactions"] == []

    async def test_cannot_react_to_a_deleted_message(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "gone")
        await alice.delete(f"/api/v1/messages/{message['id']}", params={"scope": "everyone"})

        response = await bob.post(
            f"/api/v1/messages/{message['id']}/reactions", json={"emoji": "\U0001F44D"}
        )
        assert response.status_code == 400

    async def test_non_participant_cannot_react(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        eve = await make_actor(client, "eve")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "private")

        response = await eve.post(
            f"/api/v1/messages/{message['id']}/reactions", json={"emoji": "\U0001F44D"}
        )
        assert response.status_code == 404


class TestMentions:
    async def test_mentions_are_resolved_with_server_computed_offsets(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])

        message = await send(alice, group_id, "hey @bob can you confirm?")
        assert len(message["mentions"]) == 1
        mention = message["mentions"][0]
        assert mention["userId"] == bob.id
        assert message["body"][mention["offset"] : mention["offset"] + mention["length"]] == "@bob"

    async def test_mentioning_a_non_participant_is_ignored(
        self, client: httpx.AsyncClient
    ) -> None:
        """Prevents using mentions to probe for usernames outside the conversation."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        await make_actor(client, "outsider")
        group_id = await create_group(alice, "Trip", [bob])

        message = await send(alice, group_id, "hello @outsider")
        assert message["mentions"] == []

    async def test_mention_count_is_tracked_separately_from_unread(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])

        await send(alice, group_id, "just chatter")
        await send(alice, group_id, "@bob you specifically")

        view = next(c for c in await conversation_list(bob) if c["id"] == group_id)
        assert view["unreadCount"] == 2
        assert view["mentionCount"] == 1

    async def test_editing_recomputes_mentions(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])
        message = await send(alice, group_id, "hey @bob")

        response = await alice.patch(
            f"/api/v1/messages/{message['id']}", json={"body": "never mind"}
        )
        assert response.json()["mentions"] == []


class TestForwarding:
    async def test_forwarding_copies_into_another_conversation(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        with_bob = await open_direct(alice, bob)
        with_carol = await open_direct(alice, carol)
        message = await send(bob, with_bob, "worth sharing")

        response = await alice.post(
            "/api/v1/messages/forward",
            json={"messageIds": [message["id"]], "conversationIds": [with_carol]},
        )
        assert response.status_code == 200

        page = await thread(carol, with_carol)
        assert [m["body"] for m in page["items"]] == ["worth sharing"]
        # The copy is authored by the forwarder, not the original sender.
        assert page["items"][0]["sender"]["username"] == "alice"

    async def test_cannot_forward_a_message_you_cannot_see(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        eve = await make_actor(client, "eve")
        private = await open_direct(alice, bob)
        eve_chat = await open_direct(eve, alice)
        message = await send(alice, private, "not for eve")

        response = await eve.post(
            "/api/v1/messages/forward",
            json={"messageIds": [message["id"]], "conversationIds": [eve_chat]},
        )
        assert response.status_code == 404

    async def test_cannot_forward_into_a_conversation_you_are_not_in(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        dave = await make_actor(client, "dave")
        with_bob = await open_direct(alice, bob)
        others = await open_direct(carol, dave)
        message = await send(alice, with_bob, "hello")

        response = await alice.post(
            "/api/v1/messages/forward",
            json={"messageIds": [message["id"]], "conversationIds": [others]},
        )
        assert response.status_code == 404

    async def test_cannot_forward_a_deleted_message(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        with_bob = await open_direct(alice, bob)
        with_carol = await open_direct(alice, carol)
        message = await send(alice, with_bob, "gone")
        await alice.delete(f"/api/v1/messages/{message['id']}", params={"scope": "everyone"})

        response = await alice.post(
            "/api/v1/messages/forward",
            json={"messageIds": [message["id"]], "conversationIds": [with_carol]},
        )
        assert response.status_code == 400
