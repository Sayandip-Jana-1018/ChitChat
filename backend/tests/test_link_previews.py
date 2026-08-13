"""Link preview service tests.

Tests call the service internals directly rather than going through the send path,
which would require polling for an async background task to complete. Outbound HTTP
is mocked to avoid real network calls.
"""

from __future__ import annotations

import socket
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import LinkPreview, Message
from app.models.enums import LinkPreviewStatus, MessageType
from app.repositories.message_repo import MessageRepository
from app.services.link_preview_service import (
    _is_ip_blocked,
    _parse_og_tags,
    _safe_fetch,
    _fetch_preview,
    _resolve_and_validate,
    URL_PATTERN,
)


OG_HTML = """<!DOCTYPE html>
<html>
<head>
    <meta property="og:title" content="Test Page">
    <meta property="og:description" content="A description">
    <meta property="og:image" content="https://example.com/img.jpg">
    <meta property="og:url" content="https://example.com/canonical">
    <meta property="og:site_name" content="Example">
    <title>Fallback Title</title>
</head>
<body></body>
</html>"""

TITLE_ONLY_HTML = """<!DOCTYPE html>
<html>
<head>
    <title>Just a Title</title>
    <meta name="description" content="Meta description">
</head>
<body></body>
</html>"""


class TestIpBlocking:
    def test_loopback_ipv4_blocked(self) -> None:
        assert _is_ip_blocked("127.0.0.1") is True

    def test_private_10_blocked(self) -> None:
        assert _is_ip_blocked("10.0.0.1") is True

    def test_private_172_blocked(self) -> None:
        assert _is_ip_blocked("172.16.0.1") is True

    def test_private_192_blocked(self) -> None:
        assert _is_ip_blocked("192.168.1.1") is True

    def test_link_local_blocked(self) -> None:
        assert _is_ip_blocked("169.254.169.254") is True

    def test_loopback_ipv6_blocked(self) -> None:
        assert _is_ip_blocked("::1") is True

    def test_ipv6_private_blocked(self) -> None:
        assert _is_ip_blocked("fc00::1") is True

    def test_ipv4_mapped_ipv6_blocked(self) -> None:
        """The classic bypass: ::ffff:127.0.0.1 must be caught."""
        assert _is_ip_blocked("::ffff:127.0.0.1") is True

    def test_ipv4_mapped_private_blocked(self) -> None:
        assert _is_ip_blocked("::ffff:10.0.0.1") is True

    def test_unspecified_blocked(self) -> None:
        assert _is_ip_blocked("0.0.0.0") is True

    def test_cgnat_blocked(self) -> None:
        """CGNAT (100.64.0.0/10) is not covered by Python 3.11 stdlib flags."""
        assert _is_ip_blocked("100.64.0.1") is True
        assert _is_ip_blocked("100.127.255.254") is True

    def test_public_ip_allowed(self) -> None:
        assert _is_ip_blocked("8.8.8.8") is False
        assert _is_ip_blocked("1.1.1.1") is False

    def test_unparseable_blocked(self) -> None:
        assert _is_ip_blocked("not-an-ip") is True


class TestOgParsing:
    def test_og_tags_parsed_correctly(self) -> None:
        result = _parse_og_tags(OG_HTML, "https://example.com")
        assert result["title"] == "Test Page"
        assert result["description"] == "A description"
        assert result["image_url"] == "https://example.com/img.jpg"
        assert result["canonical_url"] == "https://example.com/canonical"
        assert result["site_name"] == "Example"

    def test_fallback_to_title_tag(self) -> None:
        """When OG tags are absent, fall back to <title> and <meta description>."""
        result = _parse_og_tags(TITLE_ONLY_HTML, "https://example.com")
        assert result["title"] == "Just a Title"
        assert result["description"] == "Meta description"
        assert result["image_url"] is None

    def test_empty_html(self) -> None:
        result = _parse_og_tags("<html><body></body></html>", "https://example.com")
        assert result["title"] is None
        assert result["description"] is None


class TestUrlExtraction:
    def test_extracts_first_url_only(self) -> None:
        body = "Check https://first.com and https://second.com out!"
        match = URL_PATTERN.search(body)
        assert match is not None
        assert match.group(0) == "https://first.com"

    def test_no_url_returns_none(self) -> None:
        assert URL_PATTERN.search("no urls here") is None


class TestDnsValidation:
    def test_private_ip_rejected(self) -> None:
        """A hostname resolving to a private IP must be rejected."""
        with patch("socket.getaddrinfo") as mock_resolve:
            mock_resolve.return_value = [
                (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("127.0.0.1", 0))
            ]
            with pytest.raises(ValueError, match="Blocked IP"):
                _resolve_and_validate("evil.example.com")

    def test_cgnat_ip_rejected(self) -> None:
        with patch("socket.getaddrinfo") as mock_resolve:
            mock_resolve.return_value = [
                (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("100.64.0.1", 0))
            ]
            with pytest.raises(ValueError, match="Blocked IP"):
                _resolve_and_validate("cgnat.example.com")

    def test_unresolvable_hostname_rejected(self) -> None:
        with patch("socket.getaddrinfo", side_effect=socket.gaierror("nope")):
            with pytest.raises(ValueError, match="Could not resolve"):
                _resolve_and_validate("nxdomain.invalid")


class TestResponseSizeCap:
    """The fetcher must stop reading, not download-then-truncate.

    An earlier implementation called `client.get()` and sliced the result, which
    means a malicious or merely enormous page was fully buffered into memory
    first -- the cap protected the database column but not the process.
    """

    async def test_body_is_capped_and_the_stream_is_abandoned_early(self) -> None:
        from app.core.config import settings
        from app.services.link_preview_service import _safe_fetch

        cap = settings.LINK_PREVIEW_MAX_BYTES
        chunk = b"x" * 64_000
        # Enough chunks to be ~4x the cap if it were read to completion.
        total_chunks = (cap // len(chunk)) * 4
        consumed: list[int] = []

        class FakeStream:
            is_redirect = False
            headers = {"content-type": "text/html; charset=utf-8"}

            async def aiter_bytes(self):
                for index in range(total_chunks):
                    consumed.append(index)
                    yield chunk

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_exc) -> bool:
                return False

        class FakeClient:
            def __init__(self, **_kwargs) -> None:
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_exc) -> bool:
                return False

            def stream(self, _method: str, _url: str):
                return FakeStream()

        with patch("app.services.link_preview_service.httpx.AsyncClient", FakeClient):
            with patch("app.services.link_preview_service._resolve_and_validate"):
                body = await _safe_fetch("https://example.com/huge")

        assert len(body) <= cap
        # The decisive assertion: we stopped pulling chunks rather than reading
        # the whole response and slicing afterwards.
        assert len(consumed) * len(chunk) < total_chunks * len(chunk)
        assert len(consumed) <= (cap // len(chunk)) + 1

    async def test_non_html_content_type_is_rejected_before_reading(self) -> None:
        """No point downloading a 2 GB video to look for OG tags."""
        from app.services.link_preview_service import _safe_fetch

        class FakeStream:
            is_redirect = False
            headers = {"content-type": "video/mp4"}

            async def aiter_bytes(self):  # pragma: no cover - must not be reached
                raise AssertionError("body should not be read for non-HTML")
                yield b""

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_exc) -> bool:
                return False

        class FakeClient:
            def __init__(self, **_kwargs) -> None:
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_exc) -> bool:
                return False

            def stream(self, _method: str, _url: str):
                return FakeStream()

        with patch("app.services.link_preview_service.httpx.AsyncClient", FakeClient):
            with patch("app.services.link_preview_service._resolve_and_validate"):
                with pytest.raises(ValueError, match="Not an HTML page"):
                    await _safe_fetch("https://example.com/video.mp4")


class TestLinkPreviewIntegration:
    """End-to-end tests with the message DB, using mocked HTTP."""

    async def test_og_tags_parsed_into_link_preview_row(self, db: AsyncSession) -> None:
        """A message containing a URL should get a LinkPreview row with the OG data."""
        from app.core.utils import new_ulid
        from app.db.session import SessionFactory

        # Create a minimal message with a URL in the body.
        messages_repo = MessageRepository(db)
        # We need a conversation and user first.
        from app.models import User, Conversation, ConversationParticipant
        from app.models.enums import ConversationType, ParticipantRole

        user = User(phone="+15550000001", display_name="Tester")
        db.add(user)
        await db.flush()

        conv = Conversation(
            type=ConversationType.DIRECT,
            created_by=user.id,
            direct_key=f"{user.id}:{user.id}",
        )
        db.add(conv)
        await db.flush()

        part = ConversationParticipant(
            conversation_id=conv.id,
            user_id=user.id,
            role=ParticipantRole.MEMBER,
        )
        db.add(part)
        await db.flush()

        message = await messages_repo.create(
            conversation_id=conv.id,
            sender_id=user.id,
            body="Check out https://example.com/page",
            message_type=MessageType.TEXT,
        )
        await db.commit()

        # _safe_fetch streams the body and returns bytes (capped at
        # LINK_PREVIEW_MAX_BYTES), rather than handing back a fully-buffered
        # httpx.Response -- so the stub returns bytes too.
        with patch(
            "app.services.link_preview_service._safe_fetch",
            return_value=OG_HTML.encode(),
        ):
            with patch("app.services.link_preview_service.SessionFactory") as mock_factory:
                # Make SessionFactory return our test session.
                mock_ctx = AsyncMock()
                mock_ctx.__aenter__ = AsyncMock(return_value=db)
                mock_ctx.__aexit__ = AsyncMock(return_value=False)
                mock_factory.return_value = mock_ctx

                from app.services.link_preview_service import _process_preview

                await _process_preview(message.id)

        # Verify the preview was created.
        previews = list(
            await db.scalars(
                select(LinkPreview).where(LinkPreview.message_id == message.id)
            )
        )
        assert len(previews) == 1
        preview = previews[0]
        assert preview.status == LinkPreviewStatus.OK
        assert preview.title == "Test Page"
        assert preview.description == "A description"
        assert preview.image_url == "https://example.com/img.jpg"
        assert preview.site_name == "Example"

    async def test_timeout_produces_failed_status(self, db: AsyncSession) -> None:
        from app.models import User, Conversation, ConversationParticipant
        from app.models.enums import ConversationType, ParticipantRole

        user = User(phone="+15550000002", display_name="Timeout Tester")
        db.add(user)
        await db.flush()

        conv = Conversation(
            type=ConversationType.DIRECT,
            created_by=user.id,
            direct_key=f"{user.id}:timeout",
        )
        db.add(conv)
        await db.flush()

        part = ConversationParticipant(
            conversation_id=conv.id, user_id=user.id, role=ParticipantRole.MEMBER
        )
        db.add(part)
        await db.flush()

        messages_repo = MessageRepository(db)
        message = await messages_repo.create(
            conversation_id=conv.id,
            sender_id=user.id,
            body="Timeout: https://slow.example.com",
            message_type=MessageType.TEXT,
        )
        await db.commit()

        with patch(
            "app.services.link_preview_service._safe_fetch",
            side_effect=httpx.TimeoutException("timed out"),
        ):
            with patch("app.services.link_preview_service.SessionFactory") as mock_factory:
                mock_ctx = AsyncMock()
                mock_ctx.__aenter__ = AsyncMock(return_value=db)
                mock_ctx.__aexit__ = AsyncMock(return_value=False)
                mock_factory.return_value = mock_ctx

                from app.services.link_preview_service import _process_preview

                await _process_preview(message.id)

        previews = list(
            await db.scalars(
                select(LinkPreview).where(LinkPreview.message_id == message.id)
            )
        )
        assert len(previews) == 1
        assert previews[0].status == LinkPreviewStatus.FAILED

    async def test_only_first_url_is_fetched(self, db: AsyncSession) -> None:
        """A message with multiple URLs should only produce one preview (first URL)."""
        from app.models import User, Conversation, ConversationParticipant
        from app.models.enums import ConversationType, ParticipantRole

        user = User(phone="+15550000003", display_name="Multi URL")
        db.add(user)
        await db.flush()

        conv = Conversation(
            type=ConversationType.DIRECT,
            created_by=user.id,
            direct_key=f"{user.id}:multi",
        )
        db.add(conv)
        await db.flush()

        part = ConversationParticipant(
            conversation_id=conv.id, user_id=user.id, role=ParticipantRole.MEMBER
        )
        db.add(part)
        await db.flush()

        messages_repo = MessageRepository(db)
        message = await messages_repo.create(
            conversation_id=conv.id,
            sender_id=user.id,
            body="See https://first.com and https://second.com and https://third.com",
            message_type=MessageType.TEXT,
        )
        await db.commit()

        with patch(
            "app.services.link_preview_service._safe_fetch",
            return_value=OG_HTML.encode(),
        ):
            with patch("app.services.link_preview_service.SessionFactory") as mock_factory:
                mock_ctx = AsyncMock()
                mock_ctx.__aenter__ = AsyncMock(return_value=db)
                mock_ctx.__aexit__ = AsyncMock(return_value=False)
                mock_factory.return_value = mock_ctx

                from app.services.link_preview_service import _process_preview

                await _process_preview(message.id)

        previews = list(
            await db.scalars(
                select(LinkPreview).where(LinkPreview.message_id == message.id)
            )
        )
        # Only one preview (first URL), not three.
        assert len(previews) == 1
        assert "first.com" in previews[0].url
