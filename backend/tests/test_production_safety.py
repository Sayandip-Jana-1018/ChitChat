"""The boot-time production configuration gate.

Context, because this test earns its place: the deployed `docker-compose.yml` ran
`ENVIRONMENT=production` with a signing key that was committed to this repository
*and* `DEV_FIXED_OTP=123456`. Together those meant anyone could sign in as any
account by entering a known six-digit code. `validate_production_safety()` existed
and would have prevented it, but the call had been removed from the application
lifespan, so it was dead code.

Two separate failures, so two separate guards:
  * `TestProductionGate` asserts the *rules* reject each unsafe value.
  * `test_lifespan_calls_the_gate` asserts the rules are actually *invoked* on boot.

The second matters more. A correct check that nobody calls is worth nothing, and
that is precisely how this shipped.
"""

from __future__ import annotations

import ast
import inspect
import textwrap

import pytest

from app.core.config import Settings

# The values that were committed to git. Public forever; must never boot again.
BURNED_JWT_KEY = "chitchat-super-secure-production-jwt-token-key-2026-xyz"
BURNED_OTP_PEPPER = "chitchat-production-otp-pepper-security-key-2026-abc"


def build_settings(**overrides: object) -> Settings:
    """A safe production configuration, with individual fields made unsafe."""
    base: dict[str, object] = {
        "ENVIRONMENT": "production",
        "JWT_SECRET_KEY": "s" * 80,
        "OTP_PEPPER": "p" * 80,
        "DEV_FIXED_OTP": None,
        "CORS_ORIGINS": "https://chitchat.example.com",
    }
    base.update(overrides)
    return Settings(**base)  # type: ignore[arg-type]


class TestProductionGate:
    def test_the_exact_configuration_that_was_deployed_is_refused(self) -> None:
        """The regression case: committed secrets plus a fixed OTP."""
        settings = build_settings(
            JWT_SECRET_KEY=BURNED_JWT_KEY,
            OTP_PEPPER=BURNED_OTP_PEPPER,
            DEV_FIXED_OTP="123456",
        )
        with pytest.raises(RuntimeError) as excinfo:
            settings.validate_production_safety()

        message = str(excinfo.value)
        # All problems are reported together, so one boot attempt tells the
        # operator everything that is wrong instead of one item per restart.
        assert "JWT_SECRET_KEY" in message
        assert "OTP_PEPPER" in message
        assert "DEV_FIXED_OTP" in message

    def test_fixed_otp_alone_is_refused(self) -> None:
        """A hard-coded code accepted for every account is an auth bypass."""
        with pytest.raises(RuntimeError, match="DEV_FIXED_OTP"):
            build_settings(DEV_FIXED_OTP="123456").validate_production_safety()

    @pytest.mark.parametrize("burned", [BURNED_JWT_KEY, "dev-insecure-secret-change-me"])
    def test_known_public_signing_keys_are_refused(self, burned: str) -> None:
        with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
            build_settings(JWT_SECRET_KEY=burned).validate_production_safety()

    def test_short_secrets_are_refused(self) -> None:
        """Catches a human-typed value even if it is not on the known-bad list."""
        with pytest.raises(RuntimeError, match="characters"):
            build_settings(JWT_SECRET_KEY="hunter2").validate_production_safety()

    def test_wildcard_cors_is_refused(self) -> None:
        with pytest.raises(RuntimeError, match="CORS_ORIGINS"):
            build_settings(CORS_ORIGINS="*").validate_production_safety()

    def test_a_correct_production_configuration_boots(self) -> None:
        build_settings().validate_production_safety()  # must not raise

    def test_development_may_use_a_fixed_otp(self) -> None:
        """A fresh clone must still run with zero configuration.

        The demo compose file relies on this: it is the only reason the app is
        usable without an SMS gateway. The gate is production-only by design.
        """
        build_settings(
            ENVIRONMENT="development",
            DEV_FIXED_OTP="123456",
            JWT_SECRET_KEY="local-demo-only-not-a-secret-jwt-signing-key",
            OTP_PEPPER="local-demo-only-not-a-secret-otp-pepper",
        ).validate_production_safety()  # must not raise

    def test_test_environment_is_exempt(self) -> None:
        build_settings(ENVIRONMENT="test", DEV_FIXED_OTP="123456").validate_production_safety()


def _lifespan_called_names() -> set[str]:
    """Names of everything invoked inside `app.main.lifespan`.

    Parsed with `ast` rather than substring-matched against the source, because the
    source contains prose explaining why `create_all` was removed -- and a naive
    `"create_all" in source` check matches its own documentation. Inspecting call
    nodes tests the code and ignores the comments.
    """
    from app.main import lifespan

    # The lifespan is wrapped by @asynccontextmanager; unwrap to reach the function.
    target = getattr(lifespan, "__wrapped__", lifespan)
    source = textwrap.dedent(inspect.getsource(target))

    called: set[str] = set()
    for node in ast.walk(ast.parse(source)):
        if not isinstance(node, ast.Call):
            continue
        func = node.func
        if isinstance(func, ast.Name):
            called.add(func.id)
        elif isinstance(func, ast.Attribute):
            called.add(func.attr)
    return called


def test_lifespan_calls_the_gate() -> None:
    """The gate must be wired into boot, not merely defined.

    This is the more important of the two guards: the rules were already correct
    when this shipped, but the call site had been deleted.
    """
    assert "validate_production_safety" in _lifespan_called_names(), (
        "app.main.lifespan no longer calls settings.validate_production_safety(). "
        "The production configuration gate is dead code again."
    )


def test_startup_neither_creates_tables_nor_deletes_data() -> None:
    """Boot must not mutate user data or bypass migrations.

    A previous lifespan ran `DELETE FROM messages WHERE deleted_for_everyone` on
    every start -- destroying the tombstones that "This message was deleted" renders
    from, leaving silent gaps in threads after any restart -- and called
    `Base.metadata.create_all`, which made Alembic dead code (it creates missing
    tables but never alters existing ones, so live databases silently stopped
    receiving schema changes).
    """
    called = _lifespan_called_names()
    assert "create_all" not in called, (
        "lifespan calls create_all again; migrations must be the only schema "
        "mechanism (see scripts/entrypoint.sh)."
    )
    assert "delete" not in called, (
        "lifespan issues a delete() again; startup must not mutate user data."
    )
