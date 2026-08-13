"""Queries for secure group invite links."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import GroupInvite


class GroupInviteRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def create(self, invite: GroupInvite) -> GroupInvite:
        self.db.add(invite)
        await self.db.flush()
        return invite

    async def get(self, invite_id: str, conversation_id: str) -> GroupInvite | None:
        return await self.db.scalar(select(GroupInvite).where(GroupInvite.id == invite_id, GroupInvite.conversation_id == conversation_id))

    async def get_by_token_hash(self, token_hash: str) -> GroupInvite | None:
        return await self.db.scalar(select(GroupInvite).where(GroupInvite.token_hash == token_hash))

    async def list_for_conversation(self, conversation_id: str) -> list[GroupInvite]:
        return list(await self.db.scalars(select(GroupInvite).where(GroupInvite.conversation_id == conversation_id).order_by(GroupInvite.created_at.desc())))
