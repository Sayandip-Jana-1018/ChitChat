"""Group invite link lifecycle and joining rules."""

from __future__ import annotations

import hashlib
import secrets
from datetime import timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import BadRequest, ErrorCode, NotFound
from app.core.utils import utcnow
from app.models import GroupInvite
from app.models.enums import ConversationType, MessageType, SystemEvent
from app.realtime.connection_manager import manager
from app.realtime.events import EventType, event
from app.repositories.conversation_repo import ConversationRepository
from app.repositories.group_invite_repo import GroupInviteRepository
from app.repositories.user_repo import UserRepository
from app.schemas.conversation import ConversationRead, GroupInviteCreate, GroupInviteRead
from app.services.conversation_service import ConversationService
from app.services.group_service import GroupService
from app.services.message_serializer import serialize_message


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class GroupInviteService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.invites = GroupInviteRepository(db)
        self.conversations = ConversationRepository(db)
        self.users = UserRepository(db)

    @staticmethod
    def serialize(invite: GroupInvite, *, token: str | None = None) -> GroupInviteRead:
        return GroupInviteRead(
            id=invite.id,
            conversation_id=invite.conversation_id,
            expires_at=invite.expires_at,
            max_uses=invite.max_uses,
            use_count=invite.use_count,
            revoked=invite.revoked,
            created_at=invite.created_at,
            token=token,
        )

    async def create(
        self, *, conversation_id: str, actor_id: str, payload: GroupInviteCreate
    ) -> GroupInviteRead:
        conversation_service = ConversationService(self.db)
        await conversation_service.require_admin(conversation_id, actor_id)
        raw_token = secrets.token_urlsafe(32)
        invite = await self.invites.create(GroupInvite(
            conversation_id=conversation_id,
            created_by=actor_id,
            token_hash=_hash_token(raw_token),
            expires_at=utcnow() + timedelta(hours=payload.expires_in_hours),
            max_uses=payload.max_uses,
        ))
        await self.db.commit()
        return self.serialize(invite, token=raw_token)

    async def list(self, *, conversation_id: str, actor_id: str) -> list[GroupInviteRead]:
        await ConversationService(self.db).require_admin(conversation_id, actor_id)
        return [self.serialize(invite) for invite in await self.invites.list_for_conversation(conversation_id)]

    async def revoke(self, *, conversation_id: str, invite_id: str, actor_id: str) -> None:
        await ConversationService(self.db).require_admin(conversation_id, actor_id)
        invite = await self.invites.get(invite_id, conversation_id)
        if invite is None:
            raise NotFound("Invite link not found.")
        invite.revoked = True
        await self.db.commit()

    async def join(self, *, token: str, user_id: str) -> ConversationRead:
        invite = await self.invites.get_by_token_hash(_hash_token(token))
        invalid = invite is None or invite.revoked or invite.expires_at <= utcnow()
        if invalid or invite is None:
            # A deliberately generic answer avoids turning invite tokens into a
            # group-membership oracle.
            raise NotFound("This group invite is no longer available.")

        conversation = await self.conversations.get(invite.conversation_id)
        if conversation is None or conversation.type is not ConversationType.GROUP:
            raise NotFound("This group invite is no longer available.")

        existing = await self.conversations.get_participant(conversation.id, user_id)
        conversation_service = ConversationService(self.db)
        if existing is not None and existing.left_at is None:
            return await conversation_service.serialize(conversation, viewer_id=user_id)

        # Check the use cap only for a new/rejoining member. Reopening the same
        # link is idempotent and must not strand somebody already in the group.
        if invite.max_uses is not None and invite.use_count >= invite.max_uses:
            raise NotFound("This group invite is no longer available.")

        await self.conversations.add_participant(conversation.id, user_id)
        invite.use_count += 1
        joiner = await self.users.get(user_id)
        group_service = GroupService(self.db)
        system_message = await group_service._system_message(
            conversation,
            event_type=SystemEvent.MEMBER_ADDED,
            body=f"{joiner.display_name if joiner else 'Someone'} joined via invite link",
            meta={"actorId": user_id, "via": "invite"},
        )
        await self.db.commit()

        refreshed = await self.conversations.get(conversation.id)
        assert refreshed is not None
        joined_view = await conversation_service.serialize(refreshed, viewer_id=user_id)
        await manager.send_to_user(user_id, event(EventType.CONVERSATION_CREATED, conversation=joined_view.model_dump(by_alias=True, mode="json")))
        for participant_id in await self.conversations.active_participant_ids(conversation.id):
            if participant_id == user_id:
                continue
            view = await conversation_service.serialize(refreshed, viewer_id=participant_id)
            await manager.send_to_user(participant_id, event(EventType.PARTICIPANT_ADDED, conversation=view.model_dump(by_alias=True, mode="json"), addedUserIds=[user_id]))
        loaded_system = await group_service.messages.get(system_message.id)
        if loaded_system is not None:
            for participant_id in await self.conversations.active_participant_ids(conversation.id):
                await manager.send_to_user(participant_id, event(EventType.MESSAGE_NEW, message=serialize_message(loaded_system, viewer_id=participant_id).model_dump(by_alias=True, mode="json")))
        return joined_view
