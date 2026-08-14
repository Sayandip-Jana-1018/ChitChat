"""The authenticated WebSocket endpoint.

Protocol summary (also documented in the README):

* Connect to ``/ws?ticket=<single-use ticket>``. Tickets come from
  ``POST /api/v1/auth/ws-ticket``.
* The server immediately sends ``ready`` with the connection's user id.
* Inbound frames the client may send: ``ping``, ``typing.start``, ``typing.stop``,
  ``message.delivered``.
* Everything else is server -> client. Unknown inbound types are answered with an
  ``error`` frame rather than closing the socket, so a newer client talking to an
  older server degrades instead of thrashing reconnects.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.security import decode_token
from app.db.session import SessionFactory
from app.realtime.connection_manager import Connection, manager
from app.realtime.events import EventType, event
from app.repositories.user_repo import UserRepository
from app.services.presence_service import PresenceService

logger = logging.getLogger("vellum.realtime")

router = APIRouter()

# The only event types a client is permitted to originate. Everything else is
# server -> client, so a forged frame (e.g. a fake presence.update) is rejected.
CLIENT_EVENTS = {
    EventType.PING,
    EventType.TYPING_START,
    EventType.TYPING_STOP,
    EventType.MESSAGE_DELIVERED,
    EventType.CALL_START,
    EventType.CALL_ACCEPT,
    EventType.CALL_REJECT,
    EventType.CALL_BUSY,
    EventType.CALL_SIGNAL,
    EventType.CALL_MEDIA_STATE,
    EventType.CALL_END,
}


async def _handle_client_frame(
    frame: dict, *, connection: Connection, db: AsyncSession
) -> None:
    from app.repositories.conversation_repo import ConversationRepository
    from app.repositories.user_repo import UserRepository
    from app.services.message_service import MessageService

    raw_type = frame.get("type")
    try:
        event_type = EventType(raw_type)
    except ValueError:
        await manager.broadcast_error(connection, f"Unknown event type: {raw_type!r}")
        return

    if event_type not in CLIENT_EVENTS:
        await manager.broadcast_error(
            connection, f"Event {event_type} cannot be sent by a client."
        )
        return

    payload = frame.get("payload") or {}

    if event_type is EventType.PING:
        connection.enqueue(event(EventType.PONG))
        return

    service = MessageService(db)

    if event_type in (EventType.TYPING_START, EventType.TYPING_STOP):
        conversation_id = payload.get("conversationId") or payload.get("conversation_id")
        if not isinstance(conversation_id, str):
            return
        await service.broadcast_typing(
            conversation_id=conversation_id,
            user_id=connection.user_id,
            is_typing=event_type is EventType.TYPING_START,
        )
        return

    if event_type is EventType.MESSAGE_DELIVERED:
        message_ids = payload.get("messageIds") or payload.get("message_ids") or []
        if isinstance(message_ids, list):
            await service.acknowledge_delivery(
                message_ids=[mid for mid in message_ids if isinstance(mid, str)],
                user_id=connection.user_id,
            )
        return

    # Call signaling event routing
    if event_type in (
        EventType.CALL_START,
        EventType.CALL_ACCEPT,
        EventType.CALL_REJECT,
        EventType.CALL_BUSY,
        EventType.CALL_SIGNAL,
        EventType.CALL_MEDIA_STATE,
        EventType.CALL_LEAVE,
        EventType.CALL_END,
    ):
        conversation_id = payload.get("conversationId") or payload.get("conversation_id")
        to_user_id = payload.get("toUserId") or payload.get("to_user_id")
        
        # Caller info
        caller = await UserRepository(db).get(connection.user_id)
        caller_data = {
            "id": caller.id,
            "displayName": caller.display_name,
            "username": caller.username,
            "avatarUrl": caller.avatar_url,
        } if caller else {"id": connection.user_id, "displayName": "Caller"}

        # If directed to a single user
        if isinstance(to_user_id, str):
            await manager.send_to_user(
                to_user_id,
                event(
                    event_type,
                    fromUserId=connection.user_id,
                    fromUser=caller_data,
                    **payload,
                ),
            )
            return

        # If broadcast to a conversation room
        if isinstance(conversation_id, str):
            participant_ids = await ConversationRepository(db).active_participant_ids(conversation_id)
            for pid in participant_ids:
                if pid != connection.user_id:
                    await manager.send_to_user(
                        pid,
                        event(
                            event_type,
                            fromUserId=connection.user_id,
                            fromUser=caller_data,
                            **payload,
                        ),
                    )
            return



@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, ticket: str = Query(...)) -> None:
    try:
        payload = decode_token(ticket, expected_type="ws_ticket")
    except AppError:
        # 1008 = policy violation. Closing before accept avoids a half-open socket.
        await websocket.close(code=1008, reason="Invalid or expired ticket")
        return

    user_id = payload.get("sub")
    if not isinstance(user_id, str):
        await websocket.close(code=1008, reason="Invalid ticket")
        return

    async with SessionFactory() as db:
        user = await UserRepository(db).get(user_id)
        if user is None:
            await websocket.close(code=1008, reason="Account not found")
            return

    await websocket.accept()
    connection = await manager.connect(websocket, user_id)
    connection.enqueue(event(EventType.READY, userId=user_id))

    if manager.socket_count(user_id) == 1:
        async with SessionFactory() as db:
            await PresenceService(db).announce_online(user_id)

    try:
        while True:
            frame = await websocket.receive_json()
            if not isinstance(frame, dict):
                continue
            # A fresh session per frame: sockets are long-lived, and holding one
            # session open for hours would pin a connection and accumulate stale
            # identity-map state.
            async with SessionFactory() as db:
                await _handle_client_frame(frame, connection=connection, db=db)
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("WebSocket error for user %s", user_id)
    finally:
        went_offline = await manager.disconnect(connection)
        if went_offline:
            # Only on the *final* socket: closing one of several tabs must not make
            # the user look offline or reset their last-seen timestamp.
            async with SessionFactory() as db:
                await PresenceService(db).announce_offline(user_id)
