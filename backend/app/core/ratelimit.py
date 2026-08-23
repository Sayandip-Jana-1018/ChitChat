"""In-process rate limiting.

Rate limits are an availability control: every endpoint that writes, sends
mail/SMS, consumes disk, or fans out to other users needs one, or a single client
(malicious or merely buggy) can degrade the service for everyone. Before this, only
OTP requests were limited.

Design -- a sliding-window log keyed by ``(user_id, bucket)``. Each hit records a
monotonic timestamp; a request is allowed while fewer than ``limit`` timestamps
fall inside the trailing ``window``. A log is exact (a fixed-rate token bucket can
let a burst through at a window boundary), and at these limits the per-key deque
holds at most a few dozen entries.

Scope and caveat -- state lives in this process, so with more than one worker each
worker enforces the limit independently and the effective limit is
``limit x workers``. The app runs a single worker today, so it is exact. When it
scales out, swap ``_hit`` for a Redis ``INCR``/``EXPIRE`` (or a sorted-set log) and
keep this module's surface identical; only this file changes.

The bucket store is never pruned between requests beyond dropping each key's own
expired entries on access, so idle keys linger. That is bounded by the number of
distinct users seen since boot and is reclaimed on restart; a Redis backend with
TTLs removes the concern entirely.
"""

from __future__ import annotations

import time
from collections import deque

from app.core.deps import CurrentUser
from app.core.errors import ErrorCode, TooManyRequests

# (user_id, bucket) -> monotonic timestamps of recent hits, oldest first.
_WINDOWS: dict[tuple[str, str], deque[float]] = {}


def _hit(user_id: str, bucket: str, *, limit: int, window: float) -> float | None:
    """Register a hit against a bucket.

    Returns ``None`` when the request is within the limit, otherwise the number of
    seconds the caller should wait before the oldest hit ages out (a ready-made
    ``Retry-After``). When rejected, nothing is recorded -- a blocked request must
    not push the window forward and extend its own penalty.
    """
    now = time.monotonic()
    key = (user_id, bucket)
    log = _WINDOWS.get(key)
    if log is None:
        log = deque()
        _WINDOWS[key] = log

    cutoff = now - window
    while log and log[0] <= cutoff:
        log.popleft()

    if len(log) >= limit:
        return max(log[0] + window - now, 1.0)

    log.append(now)
    return None


def allow(user_id: str, bucket: str, *, limit: int, window: float) -> bool:
    """Non-raising check for non-HTTP callers (e.g. the WebSocket call relay).

    A socket has no response channel to carry a 429, so the caller drops the frame
    rather than surfacing an error.
    """
    return _hit(user_id, bucket, limit=limit, window=window) is None


def reset() -> None:
    """Clear all buckets. For tests, which must not leak limits into each other."""
    _WINDOWS.clear()


class RateLimit:
    """FastAPI dependency form: ``dependencies=[Depends(RateLimit("uploads", 20, 60))]``.

    Composes with existing routes without changing their signatures, and raises the
    shared ``TooManyRequests`` so the response keeps the ``{detail, code}`` envelope
    and carries ``Retry-After``.
    """

    def __init__(self, bucket: str, limit: int, window: float) -> None:
        self.bucket = bucket
        self.limit = limit
        self.window = window

    async def __call__(self, user: CurrentUser) -> None:
        retry_after = _hit(user.id, self.bucket, limit=self.limit, window=self.window)
        if retry_after is not None:
            raise TooManyRequests(
                "You're doing that too fast. Please wait a moment and try again.",
                code=ErrorCode.RATE_LIMITED,
                headers={"Retry-After": str(int(retry_after) + 1)},
            )
