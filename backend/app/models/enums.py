"""Domain enumerations shared by models, schemas and services.

These are `StrEnum`s so they compare equal to plain strings (convenient in JSON
payloads and tests) while still giving the ORM a closed value set. They are
persisted with `native_enum=False`, i.e. as VARCHAR plus a CHECK constraint,
which is what SQLite supports and keeps the DB readable with any client.
"""

from __future__ import annotations

from enum import StrEnum


class ConversationType(StrEnum):
    DIRECT = "direct"
    GROUP = "group"


class ParticipantRole(StrEnum):
    ADMIN = "admin"
    MEMBER = "member"


class MessageType(StrEnum):
    TEXT = "text"
    IMAGE = "image"
    FILE = "file"
    VOICE = "voice"
    POLL = "poll"
    SYSTEM = "system"


class SystemEvent(StrEnum):
    """Group lifecycle events, rendered inline in the thread like Signal does."""

    GROUP_CREATED = "group_created"
    GROUP_RENAMED = "group_renamed"
    GROUP_AVATAR_CHANGED = "group_avatar_changed"
    MEMBER_ADDED = "member_added"
    MEMBER_REMOVED = "member_removed"
    MEMBER_LEFT = "member_left"
    ROLE_CHANGED = "role_changed"
    DISAPPEARING_CHANGED = "disappearing_changed"


class ReceiptStatus(StrEnum):
    """Per-recipient delivery state. Ordered: SENT < DELIVERED < READ."""

    SENT = "sent"
    DELIVERED = "delivered"
    READ = "read"


class AttachmentKind(StrEnum):
    IMAGE = "image"
    VIDEO = "video"
    AUDIO = "audio"
    FILE = "file"


class LinkPreviewStatus(StrEnum):
    OK = "ok"
    FAILED = "failed"


class OtpPurpose(StrEnum):
    REGISTER = "register"
    LOGIN = "login"


class ThemeMode(StrEnum):
    LIGHT = "light"
    DARK = "dark"
    SYSTEM = "system"


# Ranked so a receipt can only ever move forwards (a late DELIVERED event must
# not downgrade a message the recipient has already READ).
RECEIPT_RANK: dict[ReceiptStatus, int] = {
    ReceiptStatus.SENT: 0,
    ReceiptStatus.DELIVERED: 1,
    ReceiptStatus.READ: 2,
}
