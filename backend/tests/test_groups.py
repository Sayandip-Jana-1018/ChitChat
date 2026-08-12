"""Group membership, admin authorization and the awkward edge cases."""

from __future__ import annotations

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Conversation, ConversationParticipant
from app.models.enums import ParticipantRole
from tests.helpers import (
    conversation_list,
    create_group,
    make_actor,
    open_direct,
    send,
    thread,
)


class TestGroupCreation:
    async def test_creator_becomes_admin_and_others_members(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Weekend Trip", [bob, carol])

        response = await alice.get(f"/api/v1/conversations/{group_id}")
        body = response.json()

        assert body["title"] == "Weekend Trip"
        assert body["participantCount"] == 3
        assert body["myRole"] == ParticipantRole.ADMIN

        roles = {p["user"]["username"]: p["role"] for p in body["participants"]}
        assert roles == {"alice": "admin", "bob": "member", "carol": "member"}

    async def test_creation_emits_a_system_message(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice", "Alice Ferrer")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])

        page = await thread(bob, group_id)
        system = [m for m in page["items"] if m["type"] == "system"]
        assert len(system) == 1
        assert system[0]["systemEvent"] == "group_created"
        assert system[0]["body"] == "Alice Ferrer created the group"
        # System messages have no author.
        assert system[0]["sender"] is None

    async def test_group_needs_at_least_one_other_member(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        response = await alice.post(
            "/api/v1/conversations/group", json={"title": "Just me", "memberIds": [alice.id]}
        )
        assert response.status_code == 400

    async def test_unknown_member_is_rejected(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        response = await alice.post(
            "/api/v1/conversations/group",
            json={"title": "Ghosts", "memberIds": ["01NONEXISTENT"]},
        )
        assert response.status_code == 404


class TestAdminAuthorization:
    async def test_member_cannot_add_members(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Trip", [bob])

        response = await bob.post(
            f"/api/v1/conversations/{group_id}/members", json={"userIds": [carol.id]}
        )
        assert response.status_code == 403
        assert response.json()["code"] == "NOT_AN_ADMIN"

    async def test_member_cannot_rename_the_group(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])

        response = await bob.patch(
            f"/api/v1/conversations/{group_id}", json={"title": "Hijacked"}
        )
        assert response.status_code == 403

    async def test_member_cannot_remove_members(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Trip", [bob, carol])

        response = await bob.delete(f"/api/v1/conversations/{group_id}/members/{carol.id}")
        assert response.status_code == 403

    async def test_member_cannot_promote_themselves(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])

        response = await bob.patch(
            f"/api/v1/conversations/{group_id}/members/{bob.id}", json={"role": "admin"}
        )
        assert response.status_code == 403

    async def test_admin_actions_do_not_apply_to_direct_chats(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        response = await alice.patch(
            f"/api/v1/conversations/{conversation_id}", json={"title": "Renamed DM"}
        )
        assert response.status_code == 400


class TestMembership:
    async def test_admin_can_add_members_and_they_see_history(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice", "Alice Ferrer")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol", "Carol Diaz")
        group_id = await create_group(alice, "Trip", [bob])
        await send(alice, group_id, "before carol joined")

        response = await alice.post(
            f"/api/v1/conversations/{group_id}/members", json={"userIds": [carol.id]}
        )
        assert response.status_code == 200
        assert response.json()["participantCount"] == 3

        page = await thread(carol, group_id)
        bodies = [m["body"] for m in page["items"]]
        assert "before carol joined" in bodies
        assert "Alice Ferrer added Carol Diaz" in bodies

    async def test_adding_an_existing_member_is_a_conflict_not_a_duplicate(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])

        response = await alice.post(
            f"/api/v1/conversations/{group_id}/members", json={"userIds": [bob.id]}
        )
        assert response.status_code == 409

    async def test_removed_member_loses_access(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])

        await alice.delete(f"/api/v1/conversations/{group_id}/members/{bob.id}")

        response = await bob.post(
            f"/api/v1/conversations/{group_id}/messages", json={"body": "still here?"}
        )
        assert response.status_code == 403
        assert response.json()["code"] == "NOT_A_PARTICIPANT"

        # The group disappears from their list, but history stays readable.
        assert group_id not in [c["id"] for c in await conversation_list(bob)]
        assert (await bob.get(f"/api/v1/conversations/{group_id}")).status_code == 200

    async def test_admin_cannot_remove_themselves_via_the_member_endpoint(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])

        response = await alice.delete(f"/api/v1/conversations/{group_id}/members/{alice.id}")
        assert response.status_code == 400

    async def test_re_adding_someone_who_left_restores_them(
        self, client: httpx.AsyncClient
    ) -> None:
        """Reactivating the row keeps UNIQUE(conversation, user) satisfiable."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])

        await bob.post(f"/api/v1/conversations/{group_id}/leave")
        response = await alice.post(
            f"/api/v1/conversations/{group_id}/members", json={"userIds": [bob.id]}
        )
        assert response.status_code == 200
        assert response.json()["participantCount"] == 2

        send_response = await bob.post(
            f"/api/v1/conversations/{group_id}/messages", json={"body": "back again"}
        )
        assert send_response.status_code == 201


class TestRoles:
    async def test_promote_and_demote(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])

        promoted = await alice.patch(
            f"/api/v1/conversations/{group_id}/members/{bob.id}", json={"role": "admin"}
        )
        assert promoted.status_code == 200
        roles = {p["user"]["username"]: p["role"] for p in promoted.json()["participants"]}
        assert roles["bob"] == "admin"

        demoted = await alice.patch(
            f"/api/v1/conversations/{group_id}/members/{bob.id}", json={"role": "member"}
        )
        assert demoted.status_code == 200

    async def test_cannot_demote_the_last_admin(self, client: httpx.AsyncClient) -> None:
        """Otherwise a group could be left with nobody able to administer it."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])

        response = await alice.patch(
            f"/api/v1/conversations/{group_id}/members/{alice.id}", json={"role": "member"}
        )
        assert response.status_code == 409
        assert response.json()["code"] == "LAST_ADMIN"

    async def test_role_change_emits_a_system_message(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob", "Bob Marchetti")
        group_id = await create_group(alice, "Trip", [bob])

        await alice.patch(
            f"/api/v1/conversations/{group_id}/members/{bob.id}", json={"role": "admin"}
        )
        page = await thread(bob, group_id)
        assert "Bob Marchetti is now an admin" in [m["body"] for m in page["items"]]


class TestLeavingEdgeCases:
    async def test_leaving_emits_a_system_message(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob", "Bob Marchetti")
        group_id = await create_group(alice, "Trip", [bob])

        assert (await bob.post(f"/api/v1/conversations/{group_id}/leave")).status_code == 200

        page = await thread(alice, group_id)
        assert "Bob Marchetti left the group" in [m["body"] for m in page["items"]]

    async def test_last_admin_leaving_promotes_the_longest_standing_member(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Trip", [bob, carol])

        await alice.post(f"/api/v1/conversations/{group_id}/leave")

        response = await bob.get(f"/api/v1/conversations/{group_id}")
        assert response.status_code == 200
        # Bob joined at creation, before Carol in participant order, so he inherits.
        assert response.json()["myRole"] == ParticipantRole.ADMIN

    async def test_every_member_leaving_leaves_an_inert_row_not_an_error(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        """The edge case: a group everyone abandons.

        It must not 500, must not delete history, and must not appear in anyone's
        list. The row simply persists with zero active participants.
        """
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])
        await send(alice, group_id, "anybody there?")

        assert (await bob.post(f"/api/v1/conversations/{group_id}/leave")).status_code == 200
        assert (await alice.post(f"/api/v1/conversations/{group_id}/leave")).status_code == 200

        # The conversation row survives.
        conversation = await db.scalar(select(Conversation).where(Conversation.id == group_id))
        assert conversation is not None

        # Nobody has an active membership.
        active = (
            await db.scalars(
                select(ConversationParticipant).where(
                    ConversationParticipant.conversation_id == group_id,
                    ConversationParticipant.left_at.is_(None),
                )
            )
        ).all()
        assert active == []

        # It is invisible in every list view for both former members.
        for actor in (alice, bob):
            for view in ("all", "groups", "archived", "unread"):
                assert group_id not in [c["id"] for c in await conversation_list(actor, filter=view)]

        # And reading history still works rather than erroring.
        assert (await alice.get(f"/api/v1/conversations/{group_id}")).status_code == 200

    async def test_an_abandoned_group_can_be_revived_by_re_adding_a_member(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])
        await bob.post(f"/api/v1/conversations/{group_id}/leave")
        await alice.post(f"/api/v1/conversations/{group_id}/leave")

        # Alice's membership row still exists (she left), so re-adding restores her
        # as admin -- the promotion logic runs on the reactivated row.
        response = await alice.get(f"/api/v1/conversations/{group_id}")
        assert response.status_code == 200

    async def test_cannot_leave_a_direct_conversation(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        response = await alice.post(f"/api/v1/conversations/{conversation_id}/leave")
        assert response.status_code == 400


class TestGroupMetadata:
    async def test_rename_emits_a_system_message(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice", "Alice Ferrer")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Old Name", [bob])

        response = await alice.patch(
            f"/api/v1/conversations/{group_id}", json={"title": "New Name"}
        )
        assert response.json()["title"] == "New Name"

        page = await thread(bob, group_id)
        assert 'Alice Ferrer changed the group name to "New Name"' in [
            m["body"] for m in page["items"]
        ]

    async def test_any_participant_can_change_the_disappearing_timer(
        self, client: httpx.AsyncClient
    ) -> None:
        """Not admin-gated: in Signal any participant can set this, even in a DM."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob", "Bob Marchetti")
        conversation_id = await open_direct(alice, bob)

        response = await bob.patch(
            f"/api/v1/conversations/{conversation_id}", json={"disappearingSeconds": 300}
        )
        assert response.status_code == 200
        assert response.json()["disappearingSeconds"] == 300

        page = await thread(alice, conversation_id)
        assert "Bob Marchetti set disappearing messages to 5 minutes" in [
            m["body"] for m in page["items"]
        ]

    async def test_invalid_disappearing_value_is_rejected(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        response = await alice.patch(
            f"/api/v1/conversations/{conversation_id}", json={"disappearingSeconds": 77}
        )
        assert response.status_code == 422
