"""A statement-count budget for the conversation list.

The conversation list is the app's home screen and the most frequently hit read
path, so its query cost is a product property worth pinning with a test rather than
rediscovering under load.

Before batching, serialising the list issued, *per conversation*, a participant
lookup, an unread COUNT(*) and a mention COUNT(*) -- so the count work alone grew
2x per row on top of a per-row participant SELECT. This test counts the SQL
statements a list request actually emits and fails if that per-row count work
returns: the budget grows far slower than 3x per conversation.

It counts on the sync engine underneath the async one via `before_cursor_execute`,
which fires once per real round trip -- including the extra selectinload queries,
so the number is the true database cost, not an idealised one.
"""

from __future__ import annotations

import httpx
import pytest
from sqlalchemy import event

from tests.helpers import make_actor, open_direct, send


async def _build_inbox(client: httpx.AsyncClient, size: int):
    owner = await make_actor(client, "owner")
    for index in range(size):
        other = await make_actor(client, f"peer{index}")
        conversation_id = await open_direct(owner, other)
        # A message from the other side so the row has an unread count and a
        # last-message preview to serialise -- the realistic, most expensive case.
        await send(other, conversation_id, f"hello {index}")
    return owner


def _count_statements(engine):
    statements: list[str] = []

    def before(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", before)

    def stop():
        event.remove(engine.sync_engine, "before_cursor_execute", before)

    return statements, stop


@pytest.mark.parametrize("size", [4, 16])
async def test_conversation_list_query_count_stays_sublinear(
    client: httpx.AsyncClient, engine, size: int
) -> None:
    owner = await _build_inbox(client, size)

    statements, stop = _count_statements(engine)
    try:
        rows = await owner.get("/api/v1/conversations")
    finally:
        stop()

    assert rows.status_code == 200
    assert len(rows.json()) == size

    # Everything that used to scale per row is now a whole-list aggregate: unread
    # and mention counts are two grouped COUNTs, the viewer's participant row is
    # read from the already-loaded collection, and the last-message previews are
    # one batched lookup. So the statement count is *constant* in the number of
    # conversations -- it measured 18 for both 4 and 16 rows.
    #
    # A fixed budget (not one that grows with `size`) is the whole point: if any of
    # those reads regresses to per-row, the count climbs with the inbox and trips
    # this well before a real user's conversation count. The margin over 18 absorbs
    # incidental additions like one more eager-loaded relation.
    budget = 30
    count = len(statements)
    assert count <= budget, (
        f"{count} statements for {size} conversations exceeds the constant budget "
        f"{budget}. A per-row N+1 (unread, mention, participant, or last-message "
        "preview) has likely returned."
    )
