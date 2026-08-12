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
    "change-me-to-a-long-random-string-before-running",
    "dev-insecure-secret-change-me",
    "change-me-to-another-long-random-string",
    "dev-insecure-pepper-change-me",
}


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
        """Fail fast rather than run production on the shipped placeholder secrets."""
        if not self.is_production:
            return
        problems: list[str] = []
        if self.JWT_SECRET_KEY in _INSECURE_DEFAULTS:
            problems.append("JWT_SECRET_KEY is still the placeholder value")
        if self.OTP_PEPPER in _INSECURE_DEFAULTS:
            problems.append("OTP_PEPPER is still the placeholder value")
        if self.DEV_FIXED_OTP:
            problems.append("DEV_FIXED_OTP must be unset in production")
        if problems:
            raise RuntimeError("Unsafe production configuration: " + "; ".join(problems))


@lru_cache
def get_settings() -> Settings:
    """Cached accessor so the .env file is parsed once per process."""
    return Settings()


settings = get_settings()
