"""Application configuration.

All settings are read from environment variables (or a local `.env` file) via
pydantic-settings, so the app is configured identically in dev, tests, Docker and
a PaaS deploy. Defaults are deliberately safe-but-insecure so a fresh clone runs
immediately; `validate_production_safety()` refuses to boot with those defaults
when ENVIRONMENT=production.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_INSECURE_DEFAULTS = {
    # Shipped placeholders.
    "change-me-to-a-long-random-string-before-running",
    "dev-insecure-secret-change-me",
    "change-me-to-another-long-random-string",
    "dev-insecure-pepper-change-me",
    # Burned values. These were committed to git (docker-compose.yml and
    # backend/.env.production) and are therefore public forever, regardless of
    # any later rotation. They are listed here so the application physically
    # cannot be started in production with them again.
    "chitchat-super-secure-production-jwt-token-key-2026-xyz",
    "chitchat-production-otp-pepper-security-key-2026-abc",
}

# A real CSPRNG secret is far longer than this; the floor only catches values a
# human typed. `secrets.token_urlsafe(64)` yields ~86 characters.
_MIN_SECRET_LENGTH = 32


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # --- Database ---------------------------------------------------------
    DATABASE_URL: str = "sqlite+aiosqlite:///./vellum.db"

    # --- JWT / sessions ---------------------------------------------------
    JWT_SECRET_KEY: str = "dev-insecure-secret-change-me"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    REFRESH_COOKIE_NAME: str = "vellum_refresh"

    # WebSocket handshake tickets are single-use and very short-lived: they only
    # need to survive the round trip from `POST /auth/ws-ticket` to `GET /ws`.
    WS_TICKET_EXPIRE_SECONDS: int = 30

    # --- OTP (mocked SMS delivery) ---------------------------------------
    OTP_PEPPER: str = "dev-insecure-pepper-change-me"
    DEV_FIXED_OTP: str | None = "123456"
    OTP_EXPIRE_MINUTES: int = 10
    OTP_MAX_ATTEMPTS: int = 5

    # --- HTTP -------------------------------------------------------------
    CORS_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Optional, and empty by default. Only set this to a pattern scoped to your
    # own deployment (e.g. r"^https://chitchat-[a-z0-9-]+\.vercel\.app$"). A broad
    # pattern such as r"^https://.*\.vercel\.app$" is equivalent to trusting every
    # user of that hosting platform, because the parent domain is a public suffix.
    CORS_ORIGIN_REGEX: str = ""

    # --- Uploads ----------------------------------------------------------
    UPLOAD_DIR: Path = Path("./uploads")
    MAX_UPLOAD_SIZE_MB: int = 25

    # --- Runtime ----------------------------------------------------------
    ENVIRONMENT: Literal["development", "test", "production"] = "development"
    DISAPPEARING_SWEEP_INTERVAL_SECONDS: int = 15
    DELETE_FOR_EVERYONE_WINDOW_MINUTES: int = 180
    MIGRATE_AND_SEED_ON_BOOT: bool = False

    # Link-preview fetching guardrails.
    LINK_PREVIEW_TIMEOUT_SECONDS: float = 5.0
    LINK_PREVIEW_MAX_BYTES: int = 512_000

    @field_validator("UPLOAD_DIR")
    @classmethod
    def _resolve_upload_dir(cls, value: Path) -> Path:
        return value.expanduser().resolve()

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

    @property
    def max_upload_bytes(self) -> int:
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024

    @property
    def is_production(self) -> bool:
        return self.ENVIRONMENT == "production"

    @property
    def is_testing(self) -> bool:
        return self.ENVIRONMENT == "test"

    @property
    def cookie_secure(self) -> bool:
        """Refresh cookies are only marked Secure in production; localhost is http."""
        return self.is_production

    def validate_production_safety(self) -> None:
        """Refuse to start a production process that is trivially compromised.

        This must be called from the application lifespan. It was previously
        bypassed, and the deployed configuration ended up running
        ENVIRONMENT=production with a git-committed signing key *and*
        DEV_FIXED_OTP=123456 -- which together let anyone sign in as any user by
        typing a known six-digit code. A guard that is easy to skip is not a
        guard, so the checks below are aggregated and raised as one hard failure:
        crashing on boot is dramatically cheaper than serving an open door.

        Development and test environments are intentionally exempt; a fresh clone
        must still run with zero configuration.
        """
        if not self.is_production:
            return

        problems: list[str] = []

        for name, value in (
            ("JWT_SECRET_KEY", self.JWT_SECRET_KEY),
            ("OTP_PEPPER", self.OTP_PEPPER),
        ):
            if value in _INSECURE_DEFAULTS:
                problems.append(
                    f"{name} is a known-public value. Generate a new one with "
                    "`python -c \"import secrets; print(secrets.token_urlsafe(64))\"`"
                )
            elif len(value) < _MIN_SECRET_LENGTH:
                problems.append(
                    f"{name} is only {len(value)} characters; use at least "
                    f"{_MIN_SECRET_LENGTH} of CSPRNG output"
                )

        if self.DEV_FIXED_OTP:
            problems.append(
                "DEV_FIXED_OTP is set, which accepts one hard-coded code for every "
                "account. It must be empty in production"
            )

        if "*" in self.CORS_ORIGINS:
            problems.append("CORS_ORIGINS must not contain a wildcard")

        if problems:
            raise RuntimeError(
                "Refusing to start: unsafe production configuration.\n  - "
                + "\n  - ".join(problems)
            )


@lru_cache
def get_settings() -> Settings:
    """Cached accessor so the .env file is parsed once per process."""
    return Settings()


settings = get_settings()
