"""Call log aggregation and authorized WebRTC signal relay."""

from __future__ import annotations

import logging
import re
from typing import Any, Literal

from sqlalchemy import and_, desc, or_, select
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

logger = logging.getLogger("vellum.calls")

DURATION_REGEX = re.compile(r"\b(\d+):(\d{2})\b")

# Payload keys a client is allowed to have relayed to other participants.
#
# The signalling path used to forward `**payload` wholesale, which had two
# consequences. Anything a client invented was rebroadcast verbatim under a
# server-attested `fromUserId`, giving a spoofing surface; and a payload that
# happened to contain `fromUserId` collided with the keyword the relay already
# passes, raising `TypeError: got multiple values for keyword argument` inside the
# socket handler. An allowlist fixes both, and means adding a signalling field is a
# deliberate act rather than an accident.
RELAYABLE_SIGNAL_KEYS = frozenset(
    {
        "callId",
        "callType",
        "conversationId",
        "sdp",
        "candidate",
        "muted",
        "videoOn",
        "screenSharing",
        "reason",
    }
)

# WebRTC SDP blobs are a few kilobytes; ICE candidates are far smaller. A ceiling
# stops the relay being used to fan out large payloads to every participant at no
# cost to the sender.
MAX_SIGNAL_BYTES = 64 * 1024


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

    # ------------------------------------------------------------------
    # Signalling relay
    # ------------------------------------------------------------------
    async def relay_signal(
        self,
        *,
        sender_id: str,
        event_type: Any,
        payload: dict[str, Any],
    ) -> None:
        """Relay one call-signalling frame to the other participants.

        This lives in a service, not in the socket router, because the router had no
        authorization at all: it read `conversationId` / `toUserId` straight off the
        client frame and sent to whatever it was told. Any authenticated user could
        therefore ring any other user by id -- bypassing blocking entirely, which
        made the block feature decorative for calls -- or inject fake incoming-call
        events into a conversation they were not part of.

        Every other mutation in this codebase passes through a service that
        authorizes first. Calls now do too, and inherit the same three gates:

        1. the sender is an active participant of the conversation;
        2. a directed target is also an active participant of that same
           conversation (there is no way to address a bare user id any more);
        3. for direct conversations, the block relationship permits contact.

        Failures return silently. A socket has no useful error channel for the
        caller, and an explicit rejection would confirm that a conversation or user
        exists -- the same reason the REST layer answers 404 rather than 403.
        """
        from app.core.ratelimit import allow
        from app.realtime.connection_manager import manager
        from app.realtime.events import EventType, event
        from app.repositories.contact_repo import ContactRepository
        from app.repositories.conversation_repo import ConversationRepository
        from app.repositories.user_repo import UserRepository

        conversation_id = payload.get("conversationId") or payload.get("conversation_id")
        if not isinstance(conversation_id, str):
            logger.debug("Dropping call signal without a conversation id")
            return

        # Rate-limit only the ring itself, not the ICE candidates that follow -- a
        # single call legitimately emits many candidate frames, but a burst of
        # call.start is how you would spam someone's device with ringing.
        if event_type == EventType.CALL_START and not allow(
            sender_id, "calls:start", limit=10, window=60
        ):
            logger.info("Dropping call.start from %s: rate limited", sender_id)
            return

        conversations = ConversationRepository(self.db)

        # Gate 1 -- the sender must currently belong to the conversation.
        sender_participant = await conversations.get_participant(conversation_id, sender_id)
        if sender_participant is None or sender_participant.left_at is not None:
            logger.warning(
                "Dropping call signal from user %s for conversation %s: not a participant",
                sender_id,
                conversation_id,
            )
            return

        conversation = await conversations.get(conversation_id)
        if conversation is None:
            return

        active_ids = await conversations.active_participant_ids(conversation_id)
        recipients = [uid for uid in active_ids if uid != sender_id]

        # Gate 2 -- a directed frame may only target a fellow participant.
        raw_target = payload.get("toUserId") or payload.get("to_user_id")
        if isinstance(raw_target, str):
            if raw_target not in recipients:
                logger.warning(
                    "Dropping directed call signal from %s to %s: target is not an "
                    "active participant of %s",
                    sender_id,
                    raw_target,
                    conversation_id,
                )
                return
            recipients = [raw_target]

        if not recipients:
            return

        # Gate 3 -- blocking. Only meaningful for 1:1: being in a group with someone
        # you blocked does not silence the group, which matches the send path.
        if conversation.type is ConversationType.DIRECT:
            contacts = ContactRepository(self.db)
            for recipient_id in recipients:
                i_blocked, they_blocked = await contacts.is_blocked_between(
                    sender_id, recipient_id
                )
                if i_blocked or they_blocked:
                    logger.info(
                        "Dropping call signal between %s and %s: blocked",
                        sender_id,
                        recipient_id,
                    )
                    return

        safe_payload = {
            key: value for key, value in payload.items() if key in RELAYABLE_SIGNAL_KEYS
        }
        safe_payload["conversationId"] = conversation_id

        if len(str(safe_payload)) > MAX_SIGNAL_BYTES:
            logger.warning("Dropping oversized call signal from user %s", sender_id)
            return

        caller = await UserRepository(self.db).get(sender_id)
        caller_data = (
            {
                "id": caller.id,
                "displayName": caller.display_name,
                "username": caller.username,
                "avatarUrl": caller.avatar_url,
            }
            if caller
            else {"id": sender_id, "displayName": "Caller"}
        )

        for recipient_id in recipients:
            await manager.send_to_user(
                recipient_id,
                event(
                    event_type,
                    # Server-attested identity: never taken from the payload.
                    fromUserId=sender_id,
                    fromUser=caller_data,
                    **safe_payload,
                ),
            )
