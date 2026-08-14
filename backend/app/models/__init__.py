"""SQLAlchemy models.

Importing this package registers every model on `Base.metadata`, which is what
Alembic autogenerate and the test fixtures rely on. 15 tables in total:

    users, user_settings, otp_codes, refresh_tokens, contacts, conversations,
    conversation_participants, messages, message_deletions, message_receipts,
    message_reactions, message_mentions, attachments, link_previews, group_invites

Deliberately absent: a `conversation_events` table. Group/system events are rows
in `messages` with `type='system'`, so they paginate and sort with the thread.
"""

from app.db.base import Base
from app.models.attachment import Attachment
from app.models.auth import OtpCode, RefreshToken
from app.models.contact import Contact
from app.models.conversation import Conversation, ConversationParticipant
from app.models.group_invite import GroupInvite
from app.models.link_preview import LinkPreview
from app.models.message import (
    Message,
    MessageDeletion,
    MessageMention,
    MessageReaction,
    MessageReceipt,
    PinnedMessage,
    PollVote,
    StarredMessage,
)
from app.models.user import User, UserSettings

__all__ = [
    "Attachment",
    "Base",
    "Contact",
    "Conversation",
    "ConversationParticipant",
    "GroupInvite",
    "LinkPreview",
    "Message",
    "MessageDeletion",
    "MessageMention",
    "MessageReaction",
    "MessageReceipt",
    "OtpCode",
    "PinnedMessage",
    "PollVote",
    "RefreshToken",
    "StarredMessage",
    "User",
    "UserSettings",
]
