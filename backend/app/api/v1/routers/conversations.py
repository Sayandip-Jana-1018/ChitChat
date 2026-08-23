"""Conversation, thread and group-membership routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status

from app.core.deps import CurrentUser, DbSession
from app.core.ratelimit import RateLimit
from app.models.enums import ParticipantRole
from app.schemas.common import OkResponse, Page
from app.schemas.conversation import (
    AddMembersRequest,
    ChangeRoleRequest,
    ConversationFilter,
    ConversationRead,
    ConversationStateUpdate,
    ConversationUpdate,
    DirectConversationCreate,
    DraftUpdate,
    GroupConversationCreate,
    GroupInviteCreate,
    GroupInviteRead,
)
from app.schemas.message import (
    MessageCreate,
    MessageRead,
    PollCreateRequest,
    ReadReceiptRequest,
)
from app.services.conversation_service import ConversationService
from app.services.group_service import GroupService
from app.services.group_invite_service import GroupInviteService
from app.services.message_service import MessageService

router = APIRouter(prefix="/conversations", tags=["conversations"])


@router.get("", response_model=list[ConversationRead], summary="List conversations")
async def list_conversations(
    user: CurrentUser,
    db: DbSession,
    filter: ConversationFilter = Query(
        default=ConversationFilter.ALL,
        description="Backs the All / Unread / Groups / Archived chips",
    ),
) -> list[ConversationRead]:
    return await ConversationService(db).list_for_user(user.id, conversation_filter=filter)


@router.post(
    "/direct",
    response_model=ConversationRead,
    summary="Open (or create) a 1:1 conversation",
)
async def create_direct(
    payload: DirectConversationCreate, user: CurrentUser, db: DbSession
) -> ConversationRead:
    return await ConversationService(db).create_direct(
        viewer_id=user.id, other_user_id=payload.user_id
    )


@router.post(
    "/group",
    response_model=ConversationRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a group",
)
async def create_group(
    payload: GroupConversationCreate, user: CurrentUser, db: DbSession
) -> ConversationRead:
    return await GroupService(db).create_group(creator_id=user.id, payload=payload)


@router.get("/{conversation_id}", response_model=ConversationRead, summary="Fetch a conversation")
async def get_conversation(
    conversation_id: str, user: CurrentUser, db: DbSession
) -> ConversationRead:
    return await ConversationService(db).get_for_user(conversation_id, user.id)


@router.patch(
    "/{conversation_id}",
    response_model=ConversationRead,
    summary="Update group metadata or the disappearing-message timer",
)
async def update_conversation(
    conversation_id: str, payload: ConversationUpdate, user: CurrentUser, db: DbSession
) -> ConversationRead:
    return await ConversationService(db).update_metadata(
        conversation_id=conversation_id, user_id=user.id, payload=payload
    )


@router.patch(
    "/{conversation_id}/state",
    response_model=ConversationRead,
    summary="Pin, mute or archive (private to the calling user)",
)
async def update_state(
    conversation_id: str, payload: ConversationStateUpdate, user: CurrentUser, db: DbSession
) -> ConversationRead:
    return await ConversationService(db).update_state(
        conversation_id=conversation_id, user_id=user.id, payload=payload
    )


@router.delete(
    "/{conversation_id}",
    response_model=OkResponse,
    summary="Delete or leave a conversation",
)
async def delete_conversation(
    conversation_id: str, user: CurrentUser, db: DbSession
) -> OkResponse:
    await ConversationService(db).delete_for_user(
        conversation_id=conversation_id, user_id=user.id
    )
    return OkResponse()


@router.put(
    "/{conversation_id}/draft",
    response_model=OkResponse,
    summary="Persist unsent composer text",
)
async def save_draft(
    conversation_id: str, payload: DraftUpdate, user: CurrentUser, db: DbSession
) -> OkResponse:
    await ConversationService(db).save_draft(
        conversation_id=conversation_id, user_id=user.id, text=payload.text
    )
    return OkResponse()


@router.post(
    "/{conversation_id}/read",
    response_model=ConversationRead,
    summary="Advance the read pointer and emit read receipts",
)
async def mark_read(
    conversation_id: str,
    user: CurrentUser,
    db: DbSession,
    payload: ReadReceiptRequest | None = None,
) -> ConversationRead:
    return await ConversationService(db).mark_read(
        conversation_id=conversation_id,
        user_id=user.id,
        up_to_message_id=payload.message_id if payload else None,
    )


# ---------------------------------------------------------------------------
# Thread
# ---------------------------------------------------------------------------
@router.get(
    "/{conversation_id}/messages",
    response_model=Page[MessageRead],
    summary="One page of a thread (keyset pagination, newest page first)",
)
async def list_messages(
    conversation_id: str,
    user: CurrentUser,
    db: DbSession,
    before: str | None = Query(default=None, description="Return messages older than this id"),
    limit: int = Query(default=40, ge=1, le=100),
) -> Page[MessageRead]:
    return await MessageService(db).list_thread(
        conversation_id=conversation_id, viewer_id=user.id, before=before, limit=limit
    )


@router.post(
    "/{conversation_id}/messages",
    response_model=MessageRead,
    status_code=status.HTTP_201_CREATED,
    summary="Send a message",
    # 60/min: comfortably above human typing speed, well below a script's.
    dependencies=[Depends(RateLimit("messages:send", 60, 60))],
)
async def send_message(
    conversation_id: str, payload: MessageCreate, user: CurrentUser, db: DbSession
) -> MessageRead:
    return await MessageService(db).send(
        conversation_id=conversation_id, sender_id=user.id, payload=payload
    )


# ---------------------------------------------------------------------------
# Group membership
# ---------------------------------------------------------------------------
@router.post(
    "/{conversation_id}/members",
    response_model=ConversationRead,
    summary="Add members (admin only)",
)
async def add_members(
    conversation_id: str, payload: AddMembersRequest, user: CurrentUser, db: DbSession
) -> ConversationRead:
    return await GroupService(db).add_members(
        conversation_id=conversation_id, actor_id=user.id, user_ids=payload.user_ids
    )


@router.delete(
    "/{conversation_id}/members/{member_id}",
    response_model=ConversationRead,
    summary="Remove a member (admin only)",
)
async def remove_member(
    conversation_id: str, member_id: str, user: CurrentUser, db: DbSession
) -> ConversationRead:
    return await GroupService(db).remove_member(
        conversation_id=conversation_id, actor_id=user.id, user_id=member_id
    )


@router.patch(
    "/{conversation_id}/members/{member_id}",
    response_model=ConversationRead,
    summary="Promote or demote a member (admin only)",
)
async def change_role(
    conversation_id: str,
    member_id: str,
    payload: ChangeRoleRequest,
    user: CurrentUser,
    db: DbSession,
) -> ConversationRead:
    return await GroupService(db).change_role(
        conversation_id=conversation_id,
        actor_id=user.id,
        user_id=member_id,
        role=ParticipantRole(payload.role),
    )


@router.post(
    "/{conversation_id}/leave",
    response_model=OkResponse,
    summary="Leave a group",
)
async def leave_group(conversation_id: str, user: CurrentUser, db: DbSession) -> OkResponse:
    await GroupService(db).leave(conversation_id=conversation_id, user_id=user.id)
    return OkResponse()


# ---------------------------------------------------------------------------
# Invite links
# ---------------------------------------------------------------------------
@router.post(
    "/{conversation_id}/invites",
    response_model=GroupInviteRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a revocable, expiring group invite link (admin only)",
    dependencies=[Depends(RateLimit("invites:create", 10, 3600))],
)
async def create_group_invite(
    conversation_id: str, payload: GroupInviteCreate, user: CurrentUser, db: DbSession
) -> GroupInviteRead:
    return await GroupInviteService(db).create(
        conversation_id=conversation_id, actor_id=user.id, payload=payload
    )


@router.get(
    "/{conversation_id}/invites",
    response_model=list[GroupInviteRead],
    summary="List group invite links without exposing their bearer tokens",
)
async def list_group_invites(
    conversation_id: str, user: CurrentUser, db: DbSession
) -> list[GroupInviteRead]:
    return await GroupInviteService(db).list(conversation_id=conversation_id, actor_id=user.id)


@router.delete(
    "/{conversation_id}/invites/{invite_id}",
    response_model=OkResponse,
    summary="Revoke a group invite link (admin only)",
)
async def revoke_group_invite(
    conversation_id: str, invite_id: str, user: CurrentUser, db: DbSession
) -> OkResponse:
    await GroupInviteService(db).revoke(
        conversation_id=conversation_id, invite_id=invite_id, actor_id=user.id
    )
    return OkResponse()


@router.post(
    "/invites/{token}/join",
    response_model=ConversationRead,
    summary="Join a group through an active invite link",
    dependencies=[Depends(RateLimit("invites:join", 20, 3600))],
)
async def join_group_invite(token: str, user: CurrentUser, db: DbSession) -> ConversationRead:
    return await GroupInviteService(db).join(token=token, user_id=user.id)


@router.post(
    "/{conversation_id}/pin/{message_id}",
    response_model=MessageRead,
    summary="Pin a message in the conversation",
)
async def pin_message(
    conversation_id: str, message_id: str, user: CurrentUser, db: DbSession
) -> MessageRead:
    return await MessageService(db).pin_message(
        conversation_id=conversation_id, message_id=message_id, user_id=user.id
    )


@router.delete(
    "/{conversation_id}/pin/{message_id}",
    response_model=MessageRead,
    summary="Unpin a message in the conversation",
)
async def unpin_message(
    conversation_id: str, message_id: str, user: CurrentUser, db: DbSession
) -> MessageRead:
    return await MessageService(db).unpin_message(
        conversation_id=conversation_id, message_id=message_id, user_id=user.id
    )


@router.get(
    "/{conversation_id}/pinned",
    response_model=list[MessageRead],
    summary="List pinned messages in the conversation",
)
async def list_pinned_messages(
    conversation_id: str, user: CurrentUser, db: DbSession
) -> list[MessageRead]:
    return await MessageService(db).list_pinned(
        conversation_id=conversation_id, user_id=user.id
    )


@router.post(
    "/{conversation_id}/poll",
    response_model=MessageRead,
    summary="Create a poll in the conversation",
)
async def create_poll(
    conversation_id: str, payload: PollCreateRequest, user: CurrentUser, db: DbSession
) -> MessageRead:
    return await MessageService(db).create_poll(
        conversation_id=conversation_id,
        sender_id=user.id,
        question=payload.question,
        options=payload.options,
    )
