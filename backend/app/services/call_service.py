"""Service for aggregating and managing user call logs and history."""

from __future__ import annotations

import re
from typing import Literal
from sqlalchemy import desc, select, or_, and_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import (
    Conversation,
    ConversationParticipant,
    Message,
    MessageDeletion,
    User,
)
from app.models.enums import ConversationType
from app.schemas.call import CallLogItem
from app.schemas.user import UserPublic
from app.services.serializers import serialize_user

DURATION_REGEX = re.compile(r"\b(\d+):(\d{2})\b")


class CallService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def list_calls(
        self,
        viewer_id: str,
        *,
        filter_mode: Literal["all", "missed", "incoming", "outgoing"] = "all",
        limit: int = 50,
    ) -> list[CallLogItem]:
        # 1. Find all conversation IDs where viewer is or was a participant
        participant_stmt = select(ConversationParticipant.conversation_id).where(
            ConversationParticipant.user_id == viewer_id
        )
        conv_ids_res = await self.db.execute(participant_stmt)
        conversation_ids = [row[0] for row in conv_ids_res.fetchall()]

        if not conversation_ids:
            return []

        # 2. Find deleted message IDs for this viewer
        deletion_stmt = select(MessageDeletion.message_id).where(
            MessageDeletion.user_id == viewer_id
        )
        del_res = await self.db.execute(deletion_stmt)
        deleted_message_ids = {row[0] for row in del_res.fetchall()}

        # 3. Query call summary messages
        call_filter = or_(
            Message.body.like("📞%"),
            Message.body.like("📹%"),
            Message.body.like("%call ended%"),
            Message.body.like("%Missed%"),
            Message.body.like("%missed%"),
        )

        msg_stmt = (
            select(Message)
            .where(
                and_(
                    Message.conversation_id.in_(conversation_ids),
                    Message.body.is_not(None),
                    call_filter,
                )
            )
            .options(
                selectinload(Message.sender),
                selectinload(Message.conversation).selectinload(Conversation.participants).selectinload(ConversationParticipant.user),
            )
            .order_by(desc(Message.created_at))
            .limit(limit * 2)
        )

        result = await self.db.execute(msg_stmt)
        messages = result.scalars().all()

        call_logs: list[CallLogItem] = []

        for msg in messages:
            if msg.id in deleted_message_ids:
                continue

            body = msg.body or ""
            is_video = "📹" in body or "video" in body.lower()
            is_missed = "missed" in body.lower()
            is_outgoing = msg.sender_id == viewer_id

            # Apply filters
            if filter_mode == "missed" and not is_missed:
                continue
            if filter_mode == "incoming" and is_outgoing:
                continue
            if filter_mode == "outgoing" and not is_outgoing:
                continue

            # Extract duration if present
            duration_formatted = "Missed" if is_missed else "00:00"
            duration_seconds = 0
            match = DURATION_REGEX.search(body)
            if match:
                mins = int(match.group(1))
                secs = int(match.group(2))
                duration_seconds = mins * 60 + secs
                duration_formatted = f"{mins:02d}:{secs:02d}"

            conversation = msg.conversation
            conversation_title = "Call"
            avatar_url: str | None = None
            caller_public: UserPublic | None = None

            if conversation:
                if conversation.type == ConversationType.DIRECT:
                    # Find counterpart
                    counterpart = next(
                        (p.user for p in conversation.participants if p.user_id != viewer_id and p.user is not None),
                        None,
                    )
                    if counterpart:
                        conversation_title = counterpart.display_name
                        avatar_url = counterpart.avatar_url
                    else:
                        conversation_title = conversation.title or "Direct Call"
                        avatar_url = conversation.avatar_url
                else:
                    conversation_title = conversation.title or "Group Call"
                    avatar_url = conversation.avatar_url

            if msg.sender:
                caller_public = serialize_user(msg.sender, viewer_id=viewer_id)

            call_logs.append(
                CallLogItem(
                    id=msg.id,
                    conversation_id=msg.conversation_id,
                    conversation_title=conversation_title,
                    conversation_type=conversation.type.value if conversation else "direct",
                    avatar_url=avatar_url,
                    caller=caller_public,
                    call_type="video" if is_video else "audio",
                    is_missed=is_missed,
                    is_outgoing=is_outgoing,
                    duration_formatted=duration_formatted,
                    duration_seconds=duration_seconds,
                    created_at=msg.created_at,
                )
            )

            if len(call_logs) >= limit:
                break

        return call_logs
