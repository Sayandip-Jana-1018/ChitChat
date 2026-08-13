"""Expiring, revocable group invitation links."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, Timestamped, ULIDPrimaryKey


class GroupInvite(Base, ULIDPrimaryKey, Timestamped):
    """A bearer link stored as a hash, never as a recoverable token.

    The raw token is returned exactly once when an admin creates an invite. This
    means a database leak cannot be turned directly into a list of join links.
    """

    __tablename__ = "group_invites"

    conversation_id: Mapped[str] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), index=True
    )
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(index=True)
    max_uses: Mapped[int | None] = mapped_column(Integer)
    use_count: Mapped[int] = mapped_column(Integer, default=0)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
