"""Combined search across conversations, contacts and messages."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.enums import ConversationType
from app.repositories.conversation_repo import ConversationRepository
from app.repositories.message_repo import MessageRepository
from app.repositories.user_repo import UserRepository
from app.schemas.common import ResponseModel
from app.schemas.conversation import ConversationFilter, ConversationRead
from app.schemas.message import MessageRead
from app.schemas.user import UserPublic
from app.services.conversation_service import ConversationService
from app.services.message_serializer import serialize_message
from app.services.serializers import serialize_user


class SearchResults(ResponseModel):
    conversations: list[ConversationRead]
    users: list[UserPublic]
    messages: list[MessageRead]


class SearchService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.conversations = ConversationRepository(db)
        self.messages = MessageRepository(db)
        self.users = UserRepository(db)
        self.conversation_service = ConversationService(db)

    async def search(self, *, viewer_id: str, term: str, limit: int = 20) -> SearchResults:
        """Search everything the viewer is allowed to see.

        Message hits go through `MessageRepository.search`, which is built on the
        shared `visible_messages_for()` query -- so search inherits participant
        scoping, deleted-for-me filtering, tombstone exclusion and disappearing-
        message expiry from the same definition the thread uses. Search cannot
        become a back door to other people's conversations, because it does not
        get to decide what "visible" means.
        """
        needle = term.strip().lower()
        if not needle:
            return SearchResults(conversations=[], users=[], messages=[])

        # Conversation titles: match group names and the counterpart's name for
        # direct chats (which have no stored title).
        conversation_rows = await self.conversations.list_for_user(
            viewer_id, conversation_filter=ConversationFilter.ALL
        )
        conversation_hits: list[ConversationRead] = []
        for conversation in conversation_rows:
            haystack: list[str] = []
            if conversation.title:
                haystack.append(conversation.title.lower())
            if conversation.type is ConversationType.DIRECT:
                haystack.extend(
                    participant.user.display_name.lower()
                    for participant in conversation.participants
                    if participant.user is not None and participant.user_id != viewer_id
                )
                haystack.extend(
                    participant.user.username.lower()
                    for participant in conversation.participants
                    if participant.user is not None
                    and participant.user.username
                    and participant.user_id != viewer_id
                )
            if any(needle in candidate for candidate in haystack):
                conversation_hits.append(
                    await self.conversation_service.serialize(conversation, viewer_id=viewer_id)
                )
            if len(conversation_hits) >= limit:
                break

        user_rows = await self.users.search(query=needle, viewer_id=viewer_id, limit=limit)
        message_rows = await self.messages.search(viewer_id=viewer_id, term=needle, limit=limit)

        return SearchResults(
            conversations=conversation_hits,
            users=[serialize_user(user, viewer_id=viewer_id) for user in user_rows],
            messages=[serialize_message(row, viewer_id=viewer_id) for row in message_rows],
        )
