"""Presence transitions: who is online, and when they were last seen.

Extracted from the WebSocket route on purpose. The route's job is to own the
socket lifecycle; deciding *what a connection means* -- persisting `last_seen_at`,
choosing who is allowed to be told, honouring the privacy setting -- is business
logic, and business logic in a WebSocket handler is untestable without a live
socket. Here it is a plain async function over a session.
"""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import utcnow
from app.realtime.connection_manager import manager
from app.realtime.events import EventType, event
from app.repositories.contact_repo import ContactRepository
from app.repositories.conversation_repo import ConversationRepository
from app.repositories.user_repo import UserRepository


class PresenceService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.users = UserRepository(db)
        self.conversations = ConversationRepository(db)
        self.contacts = ContactRepository(db)

    async def _audience(self, user_id: str) -> set[str]:
        """Everyone entitled to know this user's presence.

        Scoped to people who share a conversation, minus anyone who blocked the
        user. Broadcasting presence to every connected socket would leak the whole
        user base's activity patterns to anybody with an account.
        """
        audience: set[str] = set()
        for conversation in await self.conversations.list_for_user(user_id):
            audience.update(await self.conversations.active_participant_ids(conversation.id))
        audience.discard(user_id)
        audience -= await self.contacts.users_who_blocked(user_id)
        return audience

    async def _broadcast(self, user_id: str, *, is_online: bool) -> None:
        user = await self.users.get(user_id)
        if user is None:
            return
        # Enforced at the source: if last-seen is hidden, no presence event is
        # emitted at all, rather than emitting one and hoping clients hide it.
        if user.settings is not None and not user.settings.last_seen_visible:
            return

        await manager.send_to_users(
            await self._audience(user_id),
            event(
                EventType.PRESENCE_UPDATE,
                userId=user_id,
                isOnline=is_online,
                lastSeenAt=user.last_seen_at.isoformat() if user.last_seen_at else None,
            ),
        )

    async def announce_online(self, user_id: str) -> None:
        """Called when a user's *first* socket connects."""
        await self._broadcast(user_id, is_online=True)

    async def announce_offline(self, user_id: str) -> None:
        """Called when a user's *last* socket closes.

        Writing `last_seen_at` only on the final disconnect is what makes the
        timestamp meaningful: updating it per-socket would reset it every time one
        of several open tabs was closed.
        """
        user = await self.users.get(user_id)
        if user is None:
            return
        user.last_seen_at = utcnow()
        await self.db.commit()
        await self._broadcast(user_id, is_online=False)
