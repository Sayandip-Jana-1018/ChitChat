"""The single definition of "which messages may this user see".

Why this exists as its own module
---------------------------------
Three different features read messages: the conversation thread, the
conversation-list last-message preview, and search. If each one wrote its own
WHERE clause, they would inevitably disagree -- and the disagreement would be a
*privacy leak*, not a rendering bug. The classic version of this mistake is
fixing search to exclude other people's conversations while the list preview
happily keeps showing a snippet of a message the user deleted.

So visibility is defined once, here, and every read path composes it.

A message is visible to a user when all of the following hold:

1. The user is (or was) a participant of its conversation. Left participants keep
   read access to history up to the point they left, which is what makes "X left
   the group" threads still render for them.
2. It was not deleted for everyone -- unless we explicitly want the tombstone, as
   the thread does, to render "This message was deleted".
3. The user has not deleted it for themselves.
4. Its disappearing-message timer has not elapsed. The sweeper deletes expired
   content on a timer, but reads must not depend on sweep timing, otherwise a
   message could linger visibly for up to one sweep interval past its expiry.
"""

from __future__ import annotations

from sqlalchemy import Select, and_, exists, or_, select

from app.core.utils import utcnow
from app.models import ConversationParticipant, Message, MessageDeletion


def participant_conversation_ids(user_id: str, *, active_only: bool = True):
    """Scalar subquery of conversation ids the user participates in."""
    query = select(ConversationParticipant.conversation_id).where(
        ConversationParticipant.user_id == user_id
    )
    if active_only:
        query = query.where(ConversationParticipant.left_at.is_(None))
    return query.scalar_subquery()


def deleted_for_me(user_id: str):
    """EXISTS clause matching messages the user removed from their own view."""
    return exists().where(
        and_(
            MessageDeletion.message_id == Message.id,
            MessageDeletion.user_id == user_id,
        )
    )


def not_expired():
    """Messages whose disappearing timer has not yet elapsed."""
    return or_(Message.expires_at.is_(None), Message.expires_at > utcnow())


def visible_messages_for(
    user_id: str,
    *,
    include_tombstones: bool = True,
    conversation_id: str | None = None,
) -> Select[tuple[Message]]:
    """Build a SELECT over the messages `user_id` is allowed to read.

    `include_tombstones=True` keeps deleted-for-everyone rows so a thread can
    render "This message was deleted" in place. Search passes False, because a
    tombstone has no text to match and surfacing one as a result would be noise
    at best and a leak of the fact-of-deletion at worst.
    """
    conditions = [
        Message.conversation_id.in_(participant_conversation_ids(user_id, active_only=False)),
        ~deleted_for_me(user_id),
        not_expired(),
    ]
    if conversation_id is not None:
        conditions.append(Message.conversation_id == conversation_id)
    if not include_tombstones:
        conditions.append(
            or_(
                Message.deleted_for_everyone == False,
                Message.deleted_for_everyone.is_(None),
            )
        )

    return select(Message).where(*conditions)
