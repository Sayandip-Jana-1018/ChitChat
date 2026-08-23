"""The visibility contract, enforced across every read path at once.

`app/repositories/visibility.py::visible_messages_for()` is the single definition
of what a user is allowed to see. The failure this guards against is a *new read
path* that filters messages by hand and quietly drifts from that definition --
which has already happened more than once (the pinned and starred lists each only
excluded deleted-for-everyone rows, so an expired disappearing message stayed
pinned forever and a message you deleted for yourself came back when starred).

Every such drift is a privacy leak, not a rendering bug, and none of them look
broken in the UI. So instead of testing each path in isolation, this module drives
*all* the content read paths through the same set of must-not-be-visible messages.
Adding a new read path means adding one entry to ``READ_PATHS``; if it does not
compose ``visible_messages_for()`` it fails here, before it ships.

Participation scoping ("a conversation the caller never joined") is not
parameterised for the pinned and starred paths because it is unreachable by
construction: you cannot pin a message in a conversation you are not in
(``get_participant_or_403``) and you cannot star a message you cannot see
(``toggle_star`` -> ``get_visible_or_404``). Search is the path where that scoping
is load-bearing, and it has its own dedicated coverage in ``test_search_scoping``.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import timedelta
from typing import Awaitable, Callable

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import utcnow
from app.models import Message
from tests.helpers import Actor, make_actor, open_direct, send, thread

# A body token distinctive enough that search cannot match anything else in the
# database, so a search probe returns exactly the message under test or nothing.
TOKEN = "zzcontractprobe"


# ---------------------------------------------------------------------------
# Read paths
# ---------------------------------------------------------------------------
# `register` performs whatever the path needs so the message would appear in it
# (pin it, star it, or nothing for search). `probe` returns the set of message
# ids the path currently surfaces to the viewer.


@dataclass(frozen=True)
class ReadPath:
    name: str
    register: Callable[[Actor, str, str], Awaitable[None]]
    probe: Callable[[Actor, str], Awaitable[set[str]]]
    # Condition names this path is required to hide. Every content path hides all
    # three; the thread deliberately keeps a tombstone (it renders "This message
    # was deleted"), so it does not list "tombstone".
    hides: set[str] = field(default_factory=lambda: {"expired", "deleted-for-me", "tombstone"})


async def _register_pin(owner: Actor, conversation_id: str, message_id: str) -> None:
    response = await owner.post(f"/api/v1/conversations/{conversation_id}/pin/{message_id}")
    assert response.status_code == 200, response.text


async def _probe_pinned(viewer: Actor, conversation_id: str) -> set[str]:
    response = await viewer.get(f"/api/v1/conversations/{conversation_id}/pinned")
    assert response.status_code == 200, response.text
    return {item["id"] for item in response.json()}


async def _register_star(owner: Actor, conversation_id: str, message_id: str) -> None:
    response = await owner.post(f"/api/v1/messages/{message_id}/star")
    assert response.status_code == 200, response.text


async def _probe_starred(viewer: Actor, conversation_id: str) -> set[str]:
    response = await viewer.get("/api/v1/messages/starred")
    assert response.status_code == 200, response.text
    return {item["id"] for item in response.json()}


async def _register_noop(owner: Actor, conversation_id: str, message_id: str) -> None:
    return None


async def _probe_search(viewer: Actor, conversation_id: str) -> set[str]:
    response = await viewer.get("/api/v1/search", params={"q": TOKEN})
    assert response.status_code == 200, response.text
    return {item["id"] for item in response.json()["messages"]}


async def _probe_thread(viewer: Actor, conversation_id: str) -> set[str]:
    page = await thread(viewer, conversation_id)
    return {item["id"] for item in page["items"]}


READ_PATHS: list[ReadPath] = [
    ReadPath("search", _register_noop, _probe_search),
    ReadPath("pinned", _register_pin, _probe_pinned),
    ReadPath("starred", _register_star, _probe_starred),
    ReadPath("thread", _register_noop, _probe_thread, hides={"expired", "deleted-for-me"}),
]


# ---------------------------------------------------------------------------
# Invisibility conditions
# ---------------------------------------------------------------------------
# Each mutates one message so that it must no longer be visible to `viewer`.
# Some go through the API (delete-for-me) and some set the state the sweeper and
# the retraction path produce directly, because that is more precise than relying
# on a particular endpoint's side effects.


async def _make_expired(db: AsyncSession, viewer: Actor, message_id: str) -> None:
    message = await db.get(Message, message_id)
    assert message is not None
    message.expires_at = utcnow() - timedelta(seconds=1)
    await db.commit()


async def _delete_for_me(db: AsyncSession, viewer: Actor, message_id: str) -> None:
    response = await viewer.delete(f"/api/v1/messages/{message_id}", params={"scope": "me"})
    assert response.status_code in (200, 204), response.text


async def _make_tombstone(db: AsyncSession, viewer: Actor, message_id: str) -> None:
    # The deleted-for-everyone tombstone state: the row survives with the flag set
    # so a thread can render "This message was deleted". Set directly rather than
    # via the API so the row (and its pin/star) is guaranteed to still exist -- the
    # point is to prove the visibility *filter* excludes tombstones, not that a
    # cascade removed the row.
    message = await db.get(Message, message_id)
    assert message is not None
    message.deleted_for_everyone = True
    await db.commit()


@dataclass(frozen=True)
class Condition:
    name: str
    apply: Callable[[AsyncSession, Actor, str], Awaitable[None]]


CONDITIONS: list[Condition] = [
    Condition("expired", _make_expired),
    Condition("deleted-for-me", _delete_for_me),
    Condition("tombstone", _make_tombstone),
]


CASES = [
    pytest.param(path, condition, id=f"{path.name}-{condition.name}")
    for path in READ_PATHS
    for condition in CONDITIONS
    if condition.name in path.hides
]


@pytest.mark.parametrize("path, condition", CASES)
async def test_hidden_message_never_surfaces(
    path: ReadPath,
    condition: Condition,
    client: httpx.AsyncClient,
    db: AsyncSession,
) -> None:
    alice = await make_actor(client, "alice")
    bob = await make_actor(client, "bob")
    conversation_id = await open_direct(alice, bob)

    message = await send(alice, conversation_id, f"{TOKEN} shared secret")
    await path.register(alice, conversation_id, message["id"])

    # Vacuous-pass guard: the path must actually surface the message *before* we
    # hide it, otherwise a path that returned nothing unconditionally would pass
    # this test for the wrong reason.
    before = await path.probe(alice, conversation_id)
    assert message["id"] in before, (
        f"the {path.name} path did not surface the message even while visible; "
        "the test setup is wrong, not the code under test"
    )

    await condition.apply(db, alice, message["id"])

    after = await path.probe(alice, conversation_id)
    assert message["id"] not in after, (
        f"the {path.name} path still shows a message that is {condition.name}. "
        "It must compose visible_messages_for() rather than filter by hand."
    )


async def test_thread_keeps_the_tombstone_it_is_meant_to_render(
    client: httpx.AsyncClient, db: AsyncSession
) -> None:
    """The one deliberate exception: the thread keeps deleted-for-everyone rows.

    This is why `include_tombstones` exists. If the thread ever stops showing the
    tombstone, "This message was deleted" silently becomes a gap in the
    conversation -- so it is asserted here alongside the exclusions, not left
    implicit.
    """
    alice = await make_actor(client, "alice")
    bob = await make_actor(client, "bob")
    conversation_id = await open_direct(alice, bob)

    message = await send(alice, conversation_id, f"{TOKEN} to be retracted")
    await _make_tombstone(db, alice, message["id"])

    ids_in_thread = await _probe_thread(alice, conversation_id)
    assert message["id"] in ids_in_thread

    # ...but its text is gone, so search must not surface it.
    assert message["id"] not in await _probe_search(alice, conversation_id)
