"""The WebSocket event contract.

This module is the authoritative list of every event that crosses the socket. The
frontend mirrors it as a discriminated TypeScript union, so adding an event means
touching exactly two files and the compiler finds every unhandled case.

Division of responsibility (important, and easy to get wrong):

* **REST is the source of truth.** Mutations go through HTTP and return the
  canonical row. A cold page load hydrates entirely from REST.
* **Sockets carry deltas only**, to keep other tabs and other users in sync. The
  UI must remain correct if every socket event were dropped -- the user would just
  have to refresh. That constraint is what makes the reconnect story simple: on
  reconnect the client re-reads from REST and merges.

Consequence: `typing.*` and `message.delivered` are the only events that also flow
*inbound*, because they are ephemeral signals with no REST representation worth
persisting on their own.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field

from app.core.utils import utcnow
from app.schemas.common import to_camel


class EventType(StrEnum):
    # --- outbound: messages ---
    MESSAGE_NEW = "message.new"
    MESSAGE_UPDATED = "message.updated"
    MESSAGE_DELETED = "message.deleted"
    MESSAGE_STATUS = "message.status"
    MESSAGES_EXPIRED = "messages.expired"

    # --- outbound: reactions ---
    REACTION_ADDED = "reaction.added"
    REACTION_REMOVED = "reaction.removed"

    # --- bidirectional: ephemeral signals ---
    TYPING_START = "typing.start"
    TYPING_STOP = "typing.stop"
    MESSAGE_DELIVERED = "message.delivered"

    # --- outbound: presence ---
    PRESENCE_UPDATE = "presence.update"

    # --- outbound: conversations ---
    CONVERSATION_CREATED = "conversation.created"
    CONVERSATION_UPDATED = "conversation.updated"
    CONVERSATION_STATE = "conversation.state"
    CONVERSATION_READ = "conversation.read"

    # --- outbound: group membership ---
    PARTICIPANT_ADDED = "participant.added"
    PARTICIPANT_REMOVED = "participant.removed"
    PARTICIPANT_ROLE_CHANGED = "participant.role_changed"

    # --- outbound: preferences ---
    SETTINGS_UPDATED = "settings.updated"
    USER_UPDATED = "user.updated"

    # --- bidirectional: calling & WebRTC signaling ---
    CALL_START = "call.start"
    CALL_INCOMING = "call.incoming"
    CALL_ACCEPT = "call.accept"
    CALL_REJECT = "call.reject"
    CALL_BUSY = "call.busy"
    CALL_SIGNAL = "call.signal"
    CALL_MEDIA_STATE = "call.media_state"
    CALL_LEAVE = "call.leave"
    CALL_END = "call.end"

    # --- protocol ---
    PING = "ping"
    PONG = "pong"
    READY = "ready"
    ERROR = "error"


class Event(BaseModel):
    """The envelope every frame uses.

    A uniform envelope means the client has one parse step and one router, and
    unknown event types can be ignored safely instead of crashing an older client
    (forward compatibility for free).
    """

    model_config = {"alias_generator": to_camel, "populate_by_name": True}

    type: EventType
    payload: dict[str, Any] = Field(default_factory=dict)
    ts: str = Field(default_factory=lambda: utcnow().isoformat())

    def dump(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, mode="json")


def event(event_type: EventType, **payload: Any) -> Event:
    """Terse constructor: `event(EventType.MESSAGE_NEW, message=...)`."""
    return Event(type=event_type, payload=payload)
