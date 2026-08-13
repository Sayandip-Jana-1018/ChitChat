"""Open Graph link preview fetching with SSRF protection.

Called after a message is committed and broadcast, so send latency never depends
on a third-party fetch. Results are persisted as ``LinkPreview`` rows and the
message is re-broadcast with the preview data attached.

SSRF mitigation (three layers):
1. Resolve the hostname and reject private/loopback/link-local/reserved/CGNAT IPs.
2. Follow redirects manually (up to 3 hops), re-validating the target IP at each
   hop — this prevents a redirect chain from escaping the IP blocklist.
3. Only allow http/https schemes.

Residual TOCTOU risk: the DNS lookup happens before the TCP connection, so a
sufficiently fast DNS rebind could resolve to a different IP by the time httpx
connects. A production system would pin to the resolved IP via a custom transport.
This is documented as an assumption.
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import re
import socket

import httpx
from bs4 import BeautifulSoup
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.utils import utcnow
from app.db.session import SessionFactory
from app.models import LinkPreview, Message
from app.models.enums import LinkPreviewStatus
from app.realtime.connection_manager import manager
from app.realtime.events import EventType, event
from app.repositories.conversation_repo import ConversationRepository
from app.repositories.message_repo import MessageRepository
from app.services.message_serializer import serialize_message

logger = logging.getLogger("vellum.link_previews")

# Only extract the first URL, like Signal. Fetching all 20 URLs from a message
# concurrently is wasteful and harder to manage.
URL_PATTERN = re.compile(
    r"https?://[^\s<>\"')\]]+",
    re.IGNORECASE,
)

# CGNAT range is not covered by Python 3.11's ipaddress flags (verified).
_CGNAT_NETWORK = ipaddress.ip_network("100.64.0.0/10")

MAX_REDIRECTS = 3

# Strong references to in-flight fetches.
#
# This must NOT be a WeakSet. asyncio only holds weak references to running
# tasks, which is why the docs tell you to keep your own -- a WeakSet would add
# no retention at all and quietly re-create the exact footgun it looks like it is
# guarding against. In practice CPython usually keeps a task alive via its
# scheduled callback, which makes the bug rare and therefore worse.
#
# The set doubles as the shutdown drain list (see `shutdown_background_tasks`),
# so a fetch can never outlive the event loop holding its database session.
_background_tasks: set[asyncio.Task] = set()


def _is_ip_blocked(ip_str: str) -> bool:
    """Check whether an IP address is in a blocked range.

    Uses the standard library's ``ipaddress`` module rather than hand-rolling
    range checks — it covers private, loopback, link-local, reserved, multicast,
    unspecified, and documentation ranges. Python 3.11's ``is_private`` also
    correctly handles IPv4-mapped IPv6 addresses like ``::ffff:127.0.0.1``.

    CGNAT (100.64.0.0/10) is the one gap: the stdlib does not flag it on 3.11,
    so we check explicitly.
    """
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return True  # unparseable = blocked

    if ip.is_private or ip.is_loopback or ip.is_link_local:
        return True
    if ip.is_reserved or ip.is_multicast or ip.is_unspecified:
        return True

    # CGNAT range: not flagged by stdlib on Python 3.11.
    try:
        if ip in _CGNAT_NETWORK:
            return True
        # Also check IPv4-mapped IPv6 against CGNAT.
        if hasattr(ip, "ipv4_mapped") and ip.ipv4_mapped is not None:
            if ip.ipv4_mapped in _CGNAT_NETWORK:
                return True
    except TypeError:
        pass

    return False


def _resolve_and_validate(hostname: str) -> None:
    """DNS-resolve a hostname and reject blocked IPs.

    Runs synchronously because ``socket.getaddrinfo`` is the only portable way
    to resolve hostnames in Python, and this happens in a background task that is
    already off the request path.
    """
    try:
        results = socket.getaddrinfo(hostname, None, socket.AF_UNSPEC, socket.SOCK_STREAM)
    except socket.gaierror:
        raise ValueError(f"Could not resolve hostname: {hostname}")

    if not results:
        raise ValueError(f"No DNS results for: {hostname}")

    for family, _, _, _, sockaddr in results:
        ip_str = sockaddr[0]
        if _is_ip_blocked(ip_str):
            raise ValueError(f"Blocked IP {ip_str} for hostname {hostname}")


async def _safe_fetch(url: str) -> bytes:
    """Fetch a URL with SSRF protection, returning at most MAX_BYTES of body.

    Auto-redirects are disabled. At each hop the target hostname is re-resolved
    and re-validated, preventing the classic attack where a redirect escapes the
    IP blocklist by pointing at a private address.
    """
    from urllib.parse import urlparse

    current_url = url

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(settings.LINK_PREVIEW_TIMEOUT_SECONDS),
        follow_redirects=False,
        # Identify ourselves honestly; some sites block bare user-agents.
        headers={"User-Agent": "VellumBot/1.0 (link preview)"},
    ) as client:
        for hop in range(MAX_REDIRECTS + 1):
            parsed = urlparse(current_url)

            if parsed.scheme not in ("http", "https"):
                raise ValueError(f"Blocked scheme: {parsed.scheme}")

            hostname = parsed.hostname
            if not hostname:
                raise ValueError("Missing hostname in URL")

            # Re-resolve and validate at each hop. getaddrinfo is blocking, so it
            # goes to a thread rather than stalling the event loop.
            await asyncio.get_running_loop().run_in_executor(
                None, _resolve_and_validate, hostname
            )

            # Streamed, so the body can be abandoned the moment it exceeds the cap
            # instead of being buffered in full first.
            async with client.stream("GET", current_url) as response:
                if response.is_redirect:
                    location = response.headers.get("location")
                    if not location:
                        raise ValueError("Redirect without Location header")
                    current_url = str(response.url.join(location))
                    continue

                content_type = response.headers.get("content-type", "")
                if "text/html" not in content_type.lower():
                    raise ValueError(f"Not an HTML page: {content_type}")

                chunks: list[bytes] = []
                total = 0
                async for chunk in response.aiter_bytes():
                    total += len(chunk)
                    if total > settings.LINK_PREVIEW_MAX_BYTES:
                        # Keep what we have: OG tags live in <head>, so a truncated
                        # document is still perfectly parseable. The point is to
                        # stop reading, not to fail.
                        chunks.append(chunk)
                        break
                    chunks.append(chunk)

                return b"".join(chunks)[: settings.LINK_PREVIEW_MAX_BYTES]

    raise ValueError(f"Too many redirects (>{MAX_REDIRECTS})")


def _parse_og_tags(html: str, url: str) -> dict:
    """Extract Open Graph metadata from HTML, with fallbacks.

    Falls back to ``<title>`` and ``<meta name="description">`` when OG tags are
    absent, since many sites omit OG but still have basic meta tags.
    """
    soup = BeautifulSoup(html, "html.parser")

    def og(prop: str) -> str | None:
        tag = soup.find("meta", property=f"og:{prop}")
        if tag and tag.get("content"):
            return str(tag["content"]).strip()[:2048]
        return None

    title = og("title")
    if not title:
        title_tag = soup.find("title")
        if title_tag and title_tag.string:
            title = title_tag.string.strip()[:512]

    description = og("description")
    if not description:
        meta_desc = soup.find("meta", attrs={"name": "description"})
        if meta_desc and meta_desc.get("content"):
            description = str(meta_desc["content"]).strip()[:2048]

    return {
        "title": title,
        "description": description,
        "image_url": og("image"),
        "canonical_url": og("url"),
        "site_name": og("site_name"),
    }


async def _fetch_preview(url: str) -> dict:
    """Fetch and parse Open Graph metadata for a single URL."""
    body = await _safe_fetch(url)
    return _parse_og_tags(body.decode("utf-8", errors="replace"), url)


async def _process_preview(message_id: str) -> None:
    """Background task: fetch the first URL in a message and store the preview.

    Uses ``SessionFactory`` directly (the pattern from ``ws_router.py``) since
    this runs outside the request lifecycle. Failures are recorded as
    ``status='failed'`` and logged, never raised — a site blocking scrapers
    must degrade to a plain link, not break the message.
    """
    async with SessionFactory() as db:
        message = await db.get(Message, message_id)
        if message is None or not message.body:
            return

        match = URL_PATTERN.search(message.body)
        if match is None:
            return

        url = match.group(0)
        now = utcnow()

        try:
            og_data = await _fetch_preview(url)
            preview = LinkPreview(
                message_id=message_id,
                url=url,
                canonical_url=og_data.get("canonical_url"),
                title=og_data.get("title"),
                description=og_data.get("description"),
                image_url=og_data.get("image_url"),
                site_name=og_data.get("site_name"),
                status=LinkPreviewStatus.OK,
                fetched_at=now,
            )
        except Exception as exc:
            logger.info("Link preview failed for %s: %s", url, exc)
            preview = LinkPreview(
                message_id=message_id,
                url=url,
                status=LinkPreviewStatus.FAILED,
                fetched_at=now,
            )

        db.add(preview)
        await db.commit()

        # Broadcast the updated message so the UI appends the preview card.
        if preview.status is LinkPreviewStatus.OK:
            await _broadcast_updated_message(db, message_id)


async def _broadcast_updated_message(db: AsyncSession, message_id: str) -> None:
    """Re-broadcast a message after a link preview is attached."""
    messages_repo = MessageRepository(db)
    stored = await messages_repo.get(message_id)
    if stored is None:
        return

    conversations_repo = ConversationRepository(db)
    for user_id in await conversations_repo.active_participant_ids(stored.conversation_id):
        await manager.send_to_user(
            user_id,
            event(
                EventType.MESSAGE_UPDATED,
                message=serialize_message(stored, viewer_id=user_id).model_dump(
                    by_alias=True, mode="json"
                ),
            ),
        )


def schedule_preview_fetch(message_id: str, body: str | None) -> None:
    """Schedule a link preview fetch as a background task.

    Called by ``MessageService.send()`` after the message is committed and
    broadcast. The task reference is stored in a ``WeakSet`` to prevent garbage
    collection mid-execution (Python's documented footgun with fire-and-forget
    ``asyncio.create_task``).
    """
    if not body or not URL_PATTERN.search(body):
        return

    task = asyncio.create_task(_process_preview(message_id))
    _background_tasks.add(task)

    def _done_callback(finished: asyncio.Task) -> None:
        _background_tasks.discard(finished)
        if finished.cancelled():
            return
        exc = finished.exception()
        if exc is not None:
            logger.error("Link preview task failed: %s", exc, exc_info=exc)

    task.add_done_callback(_done_callback)


async def shutdown_background_tasks(timeout: float = 5.0) -> None:
    """Wait for in-flight preview fetches, cancelling any stragglers.

    Called from the application lifespan. Without this, a fetch still holding an
    aiosqlite session when the loop closes raises "Event loop is closed" from the
    driver's worker thread -- an error with no useful stack trace that only shows
    up intermittently under load or in CI.
    """
    if not _background_tasks:
        return

    pending = set(_background_tasks)
    done, still_running = await asyncio.wait(pending, timeout=timeout)
    for task in still_running:
        task.cancel()
    if still_running:
        await asyncio.gather(*still_running, return_exceptions=True)
    logger.info(
        "Drained %d link-preview task(s), cancelled %d", len(done), len(still_running)
    )
