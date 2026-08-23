"""The in-process rate limiter.

Covers the sliding-window primitive and the FastAPI dependency wrapper directly,
which is where all the logic lives -- driving a real endpoint 61 times to observe a
429 would be slow and would test FastAPI, not this code. `reset()` runs via the
autouse fixture in conftest, but these tests also reset explicitly so they read as
self-contained.
"""

from __future__ import annotations

import pytest

from app.core import ratelimit
from app.core.errors import ErrorCode, TooManyRequests


class _User:
    """Stand-in for the authenticated user the dependency reads `.id` from."""

    def __init__(self, user_id: str) -> None:
        self.id = user_id


def test_hits_are_allowed_up_to_the_limit_then_blocked() -> None:
    ratelimit.reset()
    for _ in range(3):
        assert ratelimit._hit("u1", "bucket", limit=3, window=60) is None
    retry_after = ratelimit._hit("u1", "bucket", limit=3, window=60)
    assert retry_after is not None
    assert retry_after > 0


def test_buckets_are_isolated_per_user() -> None:
    ratelimit.reset()
    for _ in range(3):
        assert ratelimit._hit("u1", "bucket", limit=3, window=60) is None
    # A different user's quota is untouched by u1 exhausting theirs.
    assert ratelimit._hit("u2", "bucket", limit=3, window=60) is None


def test_buckets_are_isolated_per_name() -> None:
    ratelimit.reset()
    for _ in range(3):
        assert ratelimit._hit("u1", "uploads", limit=3, window=60) is None
    assert ratelimit._hit("u1", "messages", limit=3, window=60) is None


def test_the_window_slides(monkeypatch: pytest.MonkeyPatch) -> None:
    ratelimit.reset()
    clock = [1000.0]
    monkeypatch.setattr(ratelimit.time, "monotonic", lambda: clock[0])

    for _ in range(3):
        assert ratelimit._hit("u1", "bucket", limit=3, window=10) is None
    assert ratelimit._hit("u1", "bucket", limit=3, window=10) is not None

    # Once the whole window has passed, the log has drained and hits are allowed.
    clock[0] += 11
    assert ratelimit._hit("u1", "bucket", limit=3, window=10) is None


def test_a_blocked_hit_does_not_extend_its_own_penalty(monkeypatch: pytest.MonkeyPatch) -> None:
    ratelimit.reset()
    clock = [0.0]
    monkeypatch.setattr(ratelimit.time, "monotonic", lambda: clock[0])

    # Fill the window at t=0, then get blocked at t=5.
    for _ in range(2):
        assert ratelimit._hit("u1", "bucket", limit=2, window=10) is None
    clock[0] = 5.0
    assert ratelimit._hit("u1", "bucket", limit=2, window=10) is not None

    # The block did not record a hit, so the oldest entry is still the t=0 one and
    # the window opens at t=10, not t=15. If a rejected hit were recorded, this
    # would still be blocked.
    clock[0] = 10.5
    assert ratelimit._hit("u1", "bucket", limit=2, window=10) is None


def test_allow_is_the_non_raising_form() -> None:
    ratelimit.reset()
    assert ratelimit.allow("u1", "calls:start", limit=1, window=60) is True
    assert ratelimit.allow("u1", "calls:start", limit=1, window=60) is False


async def test_dependency_raises_429_with_code_and_retry_after() -> None:
    ratelimit.reset()
    guard = ratelimit.RateLimit("bucket", 2, 60)
    user = _User("u1")

    await guard(user)
    await guard(user)
    with pytest.raises(TooManyRequests) as exc_info:
        await guard(user)

    error = exc_info.value
    assert error.status_code == 429
    assert error.code is ErrorCode.RATE_LIMITED
    assert error.headers is not None
    assert int(error.headers["Retry-After"]) >= 1
