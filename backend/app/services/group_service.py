"""Group lifecycle: creation, membership, roles, and inline system messages."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import BadRequest, Conflict, ErrorCode, Forbidden, NotFound
from app.core.utils import utcnow
from app.models import Conversation, Message
from app.models.enums import (
    ConversationType,
    MessageType,
    ParticipantRole,
    SystemEvent,
)
from app.realtime.connection_manager import manager
from app.realtime.events import EventType, event
from app.repositories.conversation_repo import ConversationRepository
from app.repositories.message_repo import MessageRepository
from app.repositories.user_repo import UserRepository
from app.schemas.conversation import ConversationRead, GroupConversationCreate
from app.services.message_serializer import serialize_message

DISAPPEARING_LABELS = {
    0: "off",
    30: "30 seconds",
    300: "5 minutes",
    3600: "1 hour",
    86400: "1 day",
    604800: "1 week",
}


class GroupService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.conversations = ConversationRepository(db)
        self.messages = MessageRepository(db)
        self.users = UserRepository(db)

    # ------------------------------------------------------------------
    # System messages
    # ------------------------------------------------------------------
    async def _system_message(
        self,
        conversation: Conversation,
        *,
        event_type: SystemEvent,
        body: str,
        meta: dict,
        occurred_at: datetime | None = None,
    ) -> Message:
        """Append an inline system message to the thread.

        These are `messages` rows with `type='system'` and no sender, not a
        separate events table -- which is why they paginate, sort and day-divide
        along with everything else, exactly as Signal renders them.
        """
        message = await self.messages.create(
            conversation_id=conversation.id,
            sender_id=None,
            body=body,
            message_type=MessageType.SYSTEM,
            system_event=event_type,
            system_meta=meta,
            occurred_at=occurred_at,
        )
        await self.conversations.touch(conversation)
        return message

    async def record_system_event_rename(
        self, conversation: Conversation, *, actor_id: str
    ) -> Message:
        actor = await self.users.get(actor_id)
        actor_name = actor.display_name if actor else "Someone"
        return await self._system_message(
            conversation,
            event_type=SystemEvent.GROUP_RENAMED,
            body=f'{actor_name} changed the group name to "{conversation.title}"',
            meta={"actorId": actor_id, "title": conversation.title},
        )

    async def record_system_event_disappearing(
        self, conversation: Conversation, *, actor_id: str, seconds: int
    ) -> Message:
        actor = await self.users.get(actor_id)
        actor_name = actor.display_name if actor else "Someone"
        label = DISAPPEARING_LABELS.get(seconds, f"{seconds} seconds")
        body = (
            f"{actor_name} turned off disappearing messages"
            if seconds == 0
            else f"{actor_name} set disappearing messages to {label}"
        )
        return await self._system_message(
            conversation,
            event_type=SystemEvent.DISAPPEARING_CHANGED,
            body=body,
            meta={"actorId": actor_id, "seconds": seconds},
        )

    async def _broadcast_system_message(
        self, conversation_id: str, message: Message
    ) -> None:
        loaded = await self.messages.get(message.id)
        if loaded is None:
            return
        for user_id in await self.conversations.active_participant_ids(conversation_id):
            await manager.send_to_user(
                user_id,
                event(
                    EventType.MESSAGE_NEW,
                    message=serialize_message(loaded, viewer_id=user_id).model_dump(
                        by_alias=True, mode="json"
                    ),
                ),
            )

    # ------------------------------------------------------------------
    # Creation
    # ------------------------------------------------------------------
    async def create_group(
        self, *, creator_id: str, payload: GroupConversationCreate, occurred_at: datetime | None = None
    ) -> ConversationRead:
        member_ids = [uid for uid in dict.fromkeys(payload.member_ids) if uid != creator_id]
        if not member_ids:
            raise BadRequest("A group needs at least one other member.")

        found = await self.users.get_many(member_ids)
        if len(found) != len(member_ids):
            raise NotFound("One or more selected users do not exist.", code=ErrorCode.USER_NOT_FOUND)

        conversation = await self.conversations.create_group(
            title=payload.title,
            creator_id=creator_id,
            member_ids=member_ids,
            avatar_url=payload.avatar_url,
            occurred_at=occurred_at,
        )

        creator = await self.users.get(creator_id)
        creator_name = creator.display_name if creator else "Someone"
        system = await self._system_message(
            conversation,
            event_type=SystemEvent.GROUP_CREATED,
            body=f"{creator_name} created the group",
            meta={"actorId": creator_id},
            occurred_at=occurred_at,
        )
        await self.db.commit()

        refreshed = await self.conversations.get(conversation.id)
        assert refreshed is not None

        from app.services.conversation_service import ConversationService

        conversation_service = ConversationService(self.db)
        for user_id in await self.conversations.active_participant_ids(conversation.id):
            if user_id == creator_id:
                continue
            view = await conversation_service.serialize(refreshed, viewer_id=user_id)
            await manager.send_to_user(
                user_id,
                event(
                    EventType.CONVERSATION_CREATED,
                    conversation=view.model_dump(by_alias=True, mode="json"),
                ),
            )
        await self._broadcast_system_message(conversation.id, system)
        return await conversation_service.serialize(refreshed, viewer_id=creator_id)

    # ------------------------------------------------------------------
    # Membership
    # ------------------------------------------------------------------
    async def add_members(
        self, *, conversation_id: str, actor_id: str, user_ids: list[str], occurred_at: datetime | None = None
    ) -> ConversationRead:
        from app.services.conversation_service import ConversationService

        conversation_service = ConversationService(self.db)
        conversation, _ = await conversation_service.require_admin(conversation_id, actor_id)

        actor = await self.users.get(actor_id)
        actor_name = actor.display_name if actor else "Someone"

        added_names: list[str] = []
        added_ids: list[str] = []
        for user_id in dict.fromkeys(user_ids):
            existing = await self.conversations.get_participant(conversation_id, user_id)
            if existing is not None and existing.left_at is None:
                continue  # already a member; adding again is a no-op, not an error
            target = await self.users.get(user_id)
            if target is None:
                raise NotFound("No such user.", code=ErrorCode.USER_NOT_FOUND)
            await self.conversations.add_participant(conversation_id, user_id)
            added_names.append(target.display_name)
            added_ids.append(user_id)

        if not added_ids:
            raise Conflict("Those people are already in this group.")

        system = await self._system_message(
            conversation,
            event_type=SystemEvent.MEMBER_ADDED,
            body=f"{actor_name} added {', '.join(added_names)}",
            meta={"actorId": actor_id, "targetIds": added_ids},
            occurred_at=occurred_at,
        )
        await self.db.commit()

        refreshed = await self.conversations.get(conversation_id)
        assert refreshed is not None

        # New members need the whole conversation; existing ones just need the
        # updated participant list.
        for user_id in added_ids:
            view = await conversation_service.serialize(refreshed, viewer_id=user_id)
            await manager.send_to_user(
                user_id,
                event(
                    EventType.CONVERSATION_CREATED,
                    conversation=view.model_dump(by_alias=True, mode="json"),
                ),
            )
        for user_id in await self.conversations.active_participant_ids(conversation_id):
            if user_id in added_ids:
                continue
            view = await conversation_service.serialize(refreshed, viewer_id=user_id)
            await manager.send_to_user(
                user_id,
                event(
                    EventType.PARTICIPANT_ADDED,
                    conversation=view.model_dump(by_alias=True, mode="json"),
                    addedUserIds=added_ids,
                ),
            )
        await self._broadcast_system_message(conversation_id, system)
        return await conversation_service.serialize(refreshed, viewer_id=actor_id)

    async def remove_member(
        self, *, conversation_id: str, actor_id: str, user_id: str
    ) -> ConversationRead:
        from app.services.conversation_service import ConversationService

        conversation_service = ConversationService(self.db)
        conversation, _ = await conversation_service.require_admin(conversation_id, actor_id)

        if user_id == actor_id:
            raise BadRequest("Use the leave endpoint to remove yourself.")

        target_participant = await self.conversations.get_participant(conversation_id, user_id)
        if target_participant is None or target_participant.left_at is not None:
            raise NotFound("That person is not in this group.")

        target_participant.left_at = utcnow()
        target_participant.is_pinned = False

        actor = await self.users.get(actor_id)
        target = await self.users.get(user_id)
        system = await self._system_message(
            conversation,
            event_type=SystemEvent.MEMBER_REMOVED,
            body=f"{actor.display_name if actor else 'Someone'} removed "
            f"{target.display_name if target else 'someone'}",
            meta={"actorId": actor_id, "targetId": user_id},
        )
        await self._promote_if_no_admins_left(conversation_id)
        await self.db.commit()

        refreshed = await self.conversations.get(conversation_id)
        assert refreshed is not None

        await manager.send_to_user(
            user_id,
            event(EventType.PARTICIPANT_REMOVED, conversationId=conversation_id, userId=user_id),
        )
        for participant_id in await self.conversations.active_participant_ids(conversation_id):
            view = await conversation_service.serialize(refreshed, viewer_id=participant_id)
            await manager.send_to_user(
                participant_id,
                event(
                    EventType.PARTICIPANT_REMOVED,
                    conversationId=conversation_id,
                    userId=user_id,
                    conversation=view.model_dump(by_alias=True, mode="json"),
                ),
            )
        await self._broadcast_system_message(conversation_id, system)
        return await conversation_service.serialize(refreshed, viewer_id=actor_id)

    async def change_role(
        self, *, conversation_id: str, actor_id: str, user_id: str, role: ParticipantRole
    ) -> ConversationRead:
        from app.services.conversation_service import ConversationService

        conversation_service = ConversationService(self.db)
        conversation, _ = await conversation_service.require_admin(conversation_id, actor_id)

        participant = await self.conversations.get_participant(conversation_id, user_id)
        if participant is None or participant.left_at is not None:
            raise NotFound("That person is not in this group.")
        if participant.role is role:
            raise Conflict("That person already has this role.")

        # Guard against a group being left with nobody able to administer it.
        if role is ParticipantRole.MEMBER and participant.role is ParticipantRole.ADMIN:
            if await self.conversations.admin_count(conversation_id) <= 1:
                raise Conflict(
                    "A group must keep at least one admin. Promote someone else first.",
                    code=ErrorCode.LAST_ADMIN,
                )

        participant.role = role
        actor = await self.users.get(actor_id)
        target = await self.users.get(user_id)
        body = (
            f"{target.display_name if target else 'Someone'} is now an admin"
            if role is ParticipantRole.ADMIN
            else f"{target.display_name if target else 'Someone'} is no longer an admin"
        )
        system = await self._system_message(
            conversation,
            event_type=SystemEvent.ROLE_CHANGED,
            body=body,
            meta={"actorId": actor_id, "targetId": user_id, "role": str(role), "actorName": actor.display_name if actor else None},
        )
        await self.db.commit()

        refreshed = await self.conversations.get(conversation_id)
        assert refreshed is not None
        for participant_id in await self.conversations.active_participant_ids(conversation_id):
            view = await conversation_service.serialize(refreshed, viewer_id=participant_id)
            await manager.send_to_user(
                participant_id,
                event(
                    EventType.PARTICIPANT_ROLE_CHANGED,
                    conversationId=conversation_id,
                    userId=user_id,
                    role=str(role),
                    conversation=view.model_dump(by_alias=True, mode="json"),
                ),
            )
        await self._broadcast_system_message(conversation_id, system)
        return await conversation_service.serialize(refreshed, viewer_id=actor_id)

    async def leave(self, *, conversation_id: str, user_id: str) -> None:
        """Leave a group.

        Two edge cases handled explicitly:

        1. **The last admin leaves.** The earliest-joined remaining member is
           promoted, so a group can never become unadministrable.
        2. **The last member leaves.** The conversation row simply persists with
           zero active participants. It is not deleted (the messages remain
           referentially intact and re-adding someone revives it) and it does not
           error. Because every list query filters on active participation, it is
           invisible to everyone -- an inert row, not a crash.
        """
        from app.services.conversation_service import ConversationService

        conversation_service = ConversationService(self.db)
        conversation, participant = await conversation_service.get_participant_or_403(
            conversation_id, user_id
        )
        if conversation.type is not ConversationType.GROUP:
            raise BadRequest("You can only leave group conversations.")

        participant.left_at = utcnow()
        participant.is_pinned = False

        user = await self.users.get(user_id)
        system = await self._system_message(
            conversation,
            event_type=SystemEvent.MEMBER_LEFT,
            body=f"{user.display_name if user else 'Someone'} left the group",
            meta={"actorId": user_id},
        )

        promoted_id = await self._promote_if_no_admins_left(conversation_id)
        await self.db.commit()

        remaining = await self.conversations.active_participant_ids(conversation_id)
        refreshed = await self.conversations.get(conversation_id)
        if refreshed is not None:
            for participant_id in remaining:
                view = await conversation_service.serialize(refreshed, viewer_id=participant_id)
                await manager.send_to_user(
                    participant_id,
                    event(
                        EventType.PARTICIPANT_REMOVED,
                        conversationId=conversation_id,
                        userId=user_id,
                        promotedUserId=promoted_id,
                        conversation=view.model_dump(by_alias=True, mode="json"),
                    ),
                )
            if remaining:
                await self._broadcast_system_message(conversation_id, system)

    async def _promote_if_no_admins_left(self, conversation_id: str) -> str | None:
        """Promote the longest-standing member when a group loses its last admin."""
        if await self.conversations.admin_count(conversation_id) > 0:
            return None

        conversation = await self.conversations.get(conversation_id)
        if conversation is None:
            return None
        candidates = sorted(
            (p for p in conversation.participants if p.left_at is None),
            key=lambda p: p.joined_at,
        )
        if not candidates:
            # The group is now empty. Nothing to promote and nothing to fix: the
            # row stays as an inert record of a conversation that once existed.
            return None

        candidates[0].role = ParticipantRole.ADMIN
        await self.db.flush()
        return candidates[0].user_id
