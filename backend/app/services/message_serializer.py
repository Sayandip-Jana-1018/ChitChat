"""Message -> schema conversion, including receipt and reaction aggregation.

Kept separate from `serializers.py` (users) because message serialisation carries
real logic: tombstoning deleted content, collapsing per-recipient receipts into
the single check-mark state a sender sees, and grouping reactions by emoji.
"""

from __future__ import annotations

from app.core.config import settings
from app.models import Message
from app.models.enums import RECEIPT_RANK, MessageType, ReceiptStatus
from app.schemas.message import (
    AttachmentRead,
    LinkPreviewRead,
    MentionRead,
    MessageRead,
    QuotedMessage,
    ReactionSummary,
)
from app.services.serializers import serialize_user


def attachment_url(stored_filename: str) -> str:
    """Public URL for an uploaded file, served by the /media static mount."""
    return f"/media/{stored_filename}"


def serialize_attachment(attachment) -> AttachmentRead:  # noqa: ANN001 - ORM row
    return AttachmentRead(
        id=attachment.id,
        kind=attachment.kind,
        url=attachment_url(attachment.stored_filename),
        original_filename=attachment.original_filename,
        mime_type=attachment.mime_type,
        size_bytes=attachment.size_bytes,
        width=attachment.width,
        height=attachment.height,
        duration_ms=attachment.duration_ms,
        waveform=attachment.waveform,
    )


def _aggregate_reactions(message: Message, viewer_id: str) -> list[ReactionSummary]:
    grouped: dict[str, list] = {}
    for reaction in message.reactions:
        grouped.setdefault(reaction.emoji, []).append(reaction)

    summaries = [
        ReactionSummary(
            emoji=emoji,
            count=len(rows),
            users=[serialize_user(row.user, viewer_id=viewer_id) for row in rows if row.user],
            reacted_by_me=any(row.user_id == viewer_id for row in rows),
        )
        # Most-reacted first, then alphabetically, so the order is stable between
        # renders instead of drifting with insertion order.
        for emoji, rows in sorted(grouped.items(), key=lambda item: (-len(item[1]), item[0]))
    ]
    return summaries


def _aggregate_status(message: Message, viewer_id: str) -> tuple[ReceiptStatus | None, int, int, int]:
    """Collapse per-recipient receipts into the sender's single status.

    Only the sender sees status. The aggregate is the *weakest* status across
    recipients, which is what Signal's check marks mean in a group: double-grey
    appears once everyone has received it, and turns accent-coloured only once
    everyone has read it.
    """
    if message.sender_id != viewer_id:
        return None, 0, 0, 0

    receipts = [receipt for receipt in message.receipts if receipt.user_id != viewer_id]
    if not receipts:
        # No other recipients yet (e.g. a group of one, or the row is mid-flight).
        return ReceiptStatus.SENT, 0, 0, 0

    weakest = min(receipts, key=lambda receipt: RECEIPT_RANK[receipt.status]).status
    delivered = sum(1 for r in receipts if RECEIPT_RANK[r.status] >= RECEIPT_RANK[ReceiptStatus.DELIVERED])
    read = sum(1 for r in receipts if r.status is ReceiptStatus.READ)
    return weakest, read, delivered, len(receipts)


def _serialize_quote(original: Message | None) -> QuotedMessage | None:
    if original is None:
        return None
    deleted = original.deleted_for_everyone
    return QuotedMessage(
        id=original.id,
        sender_id=original.sender_id,
        sender_display_name=original.sender.display_name if original.sender else None,
        type=original.type,
        # A quote of a deleted message must not resurrect its text.
        body=None if deleted else original.body,
        is_deleted=deleted,
        attachment_kind=original.attachments[0].kind if original.attachments and not deleted else None,
    )


import json


def serialize_poll_data(raw_body: str | None, votes: list | None, viewer_id: str) -> dict | None:
    if not raw_body:
        return None
    try:
        data = json.loads(raw_body)
        question = data.get("question", "")
        raw_options = data.get("options", [])
        vote_list = votes or []
        total_votes = len(vote_list)

        counts: dict[int, int] = {}
        my_votes: set[int] = set()
        for v in vote_list:
            opt_idx = getattr(v, "option_index", None)
            u_id = getattr(v, "user_id", None)
            if opt_idx is not None:
                counts[opt_idx] = counts.get(opt_idx, 0) + 1
                if u_id == viewer_id:
                    my_votes.add(opt_idx)

        options = []
        for idx, opt_text in enumerate(raw_options):
            count = counts.get(idx, 0)
            percentage = round((count / total_votes * 100)) if total_votes > 0 else 0
            options.append({
                "index": idx,
                "text": opt_text,
                "votes": count,
                "votedByMe": idx in my_votes,
                "percentage": percentage,
            })

        return {
            "question": question,
            "options": options,
            "totalVotes": total_votes,
        }
    except Exception:
        return None


def serialize_message(
    message: Message,
    *,
    viewer_id: str,
    is_pinned: bool = False,
    is_starred: bool = False,
    poll_votes: list | None = None,
) -> MessageRead:
    """Render a message for one viewer.

    Deleted-for-everyone messages are returned as tombstones with all content
    stripped -- body, attachments, previews and reactions. The row stays so the
    thread can render "This message was deleted" in place, but nothing recoverable
    is sent to the client.
    """
    deleted = message.deleted_for_everyone
    status, read_count, delivered_count, recipient_count = _aggregate_status(message, viewer_id)

    poll_data = None
    if message.type == MessageType.POLL and not deleted:
        poll_data = serialize_poll_data(message.body, poll_votes, viewer_id)

    return MessageRead(
        id=message.id,
        conversation_id=message.conversation_id,
        sender=serialize_user(message.sender, viewer_id=viewer_id) if message.sender else None,
        type=message.type,
        body=None if deleted else message.body,
        created_at=message.created_at,
        is_edited=message.is_edited,
        edited_at=message.edited_at,
        is_deleted=deleted,
        reply_to=None if deleted else _serialize_quote(message.reply_to),
        attachments=[] if deleted else [serialize_attachment(a) for a in message.attachments],
        reactions=[] if deleted else _aggregate_reactions(message, viewer_id),
        mentions=[]
        if deleted
        else [
            MentionRead(user_id=m.user_id, offset=m.offset, length=m.length)
            for m in message.mentions
        ],
        link_previews=[]
        if deleted
        else [LinkPreviewRead.model_validate(p) for p in message.link_previews],
        system_event=message.system_event,
        system_meta=message.system_meta,
        expires_at=message.expires_at,
        status=status,
        read_count=read_count,
        delivered_count=delivered_count,
        recipient_count=recipient_count,
        client_nonce=message.client_nonce,
        is_pinned=is_pinned,
        is_starred=is_starred,
        poll=poll_data,
    )


def last_message_preview(message: Message | None) -> str:
    """One-line preview for the conversation list.

    Non-text messages get a labelled icon rather than an empty string, matching
    Signal's behaviour, so a photo-only conversation does not look broken.
    """
    if message is None or message.deleted_for_everyone:
        return ""
    if message.type is MessageType.SYSTEM:
        return message.body or "Updated the group"
    if message.type is MessageType.IMAGE:
        return f"\U0001F4F7 Photo{f': {message.body}' if message.body else ''}"
    if message.type is MessageType.VOICE:
        return "\U0001F3A4 Voice message"
    if message.type is MessageType.FILE:
        name = message.attachments[0].original_filename if message.attachments else "Document"
        return f"\U0001F4CE {name}"
    return message.body or ""


def is_within_delete_window(message: Message) -> bool:
    """Delete-for-everyone is only allowed for a limited time after sending."""
    from app.core.utils import utcnow

    age = utcnow() - message.created_at
    return age.total_seconds() <= settings.DELETE_FOR_EVERYONE_WINDOW_MINUTES * 60
