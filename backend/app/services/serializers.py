"""Model -> schema conversion, and the single place privacy rules are applied.

Serialisation is centralised here rather than spread across routers because the
privacy settings must be enforced on the way *out* of the server. If each router
decided for itself whether to include `last_seen_at`, one forgotten branch would
silently leak it -- and the leak would be invisible in the UI, because the client
simply would not render what it was not expecting.
"""

from __future__ import annotations

from app.models import User
from app.models.enums import ThemeMode
from app.realtime.presence import presence
from app.schemas.user import UserMe, UserPublic, UserSettingsRead


def _last_seen_is_visible(target: User, viewer_id: str | None) -> bool:
    """Whether `viewer_id` may see `target`'s presence at all.

    Own presence is always visible. Otherwise it depends on the target's
    `last_seen_visible` preference, which gates *both* the online flag and the
    last-seen timestamp: revealing "online now" while hiding "last seen 2m ago"
    would make the setting meaningless.
    """
    if viewer_id is not None and viewer_id == target.id:
        return True
    settings = target.settings
    if settings is None:
        return True
    return settings.last_seen_visible


def serialize_user(target: User, *, viewer_id: str | None = None) -> UserPublic:
    visible = _last_seen_is_visible(target, viewer_id)
    return UserPublic(
        id=target.id,
        username=target.username,
        display_name=target.display_name,
        about=target.about,
        avatar_url=target.avatar_url,
        is_online=presence.is_online(target.id) if visible else False,
        last_seen_at=target.last_seen_at if visible else None,
    )


def serialize_me(target: User) -> UserMe:
    return UserMe(
        id=target.id,
        username=target.username,
        phone=target.phone,
        display_name=target.display_name,
        about=target.about,
        avatar_url=target.avatar_url,
        is_online=presence.is_online(target.id),
        last_seen_at=target.last_seen_at,
        created_at=target.created_at,
    )


def serialize_settings(user: User) -> UserSettingsRead:
    """Settings for the owning user.

    Falls back to the documented defaults when no row exists yet, so a client
    never has to handle a null settings object.
    """
    settings = user.settings
    if settings is None:
        return UserSettingsRead(
            accent_hex="#3A6FF7",
            accent_name="Cobalt",
            theme_mode=ThemeMode.SYSTEM,
            reduce_motion=False,
            read_receipts_enabled=True,
            last_seen_visible=True,
            typing_indicators_enabled=True,
            notification_sound=True,
            notification_toasts=True,
        )
    return UserSettingsRead.model_validate(settings)
