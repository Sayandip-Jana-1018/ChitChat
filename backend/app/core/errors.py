"""Application error types and the consistent HTTP error envelope.

Every failure the API returns has the shape ``{"detail": str, "code": str}``.
The machine-readable ``code`` is what the frontend switches on -- matching against
prose in ``detail`` would break the moment someone rewords a message, and it lets
the UI turn specific failures into specific affordances (e.g. YOU_BLOCKED_RECIPIENT
renders an "Unblock to send" banner rather than a generic red toast).
"""

from __future__ import annotations

from enum import StrEnum
from typing import Any

from fastapi import HTTPException, status


class ErrorCode(StrEnum):
    # --- auth ---
    INVALID_CREDENTIALS = "INVALID_CREDENTIALS"
    OTP_INVALID = "OTP_INVALID"
    OTP_EXPIRED = "OTP_EXPIRED"
    OTP_ATTEMPTS_EXCEEDED = "OTP_ATTEMPTS_EXCEEDED"
    OTP_RATE_LIMITED = "OTP_RATE_LIMITED"
    TOKEN_INVALID = "TOKEN_INVALID"
    TOKEN_EXPIRED = "TOKEN_EXPIRED"
    REFRESH_TOKEN_REUSED = "REFRESH_TOKEN_REUSED"
    NOT_AUTHENTICATED = "NOT_AUTHENTICATED"
    PROFILE_INCOMPLETE = "PROFILE_INCOMPLETE"

    # --- registration / identity ---
    IDENTIFIER_TAKEN = "IDENTIFIER_TAKEN"
    IDENTIFIER_REQUIRED = "IDENTIFIER_REQUIRED"
    USER_NOT_FOUND = "USER_NOT_FOUND"
    ALREADY_REGISTERED = "ALREADY_REGISTERED"

    # --- authorization ---
    NOT_A_PARTICIPANT = "NOT_A_PARTICIPANT"
    NOT_AN_ADMIN = "NOT_AN_ADMIN"
    NOT_THE_SENDER = "NOT_THE_SENDER"
    LAST_ADMIN = "LAST_ADMIN"
    DELETE_WINDOW_EXPIRED = "DELETE_WINDOW_EXPIRED"
    EDIT_NOT_ALLOWED = "EDIT_NOT_ALLOWED"

    # --- blocking ---
    BLOCKED_BY_RECIPIENT = "BLOCKED_BY_RECIPIENT"
    YOU_BLOCKED_RECIPIENT = "YOU_BLOCKED_RECIPIENT"

    # --- resources ---
    NOT_FOUND = "NOT_FOUND"
    CONVERSATION_NOT_FOUND = "CONVERSATION_NOT_FOUND"
    MESSAGE_NOT_FOUND = "MESSAGE_NOT_FOUND"
    CONFLICT = "CONFLICT"
    VALIDATION_ERROR = "VALIDATION_ERROR"

    # --- uploads ---
    FILE_TOO_LARGE = "FILE_TOO_LARGE"
    UNSUPPORTED_MEDIA_TYPE = "UNSUPPORTED_MEDIA_TYPE"

    # --- generic ---
    INTERNAL_ERROR = "INTERNAL_ERROR"
    RATE_LIMITED = "RATE_LIMITED"


class AppError(HTTPException):
    """Base for all deliberate API failures.

    Subclasses HTTPException so FastAPI's existing handling still applies, but
    carries a stable `code` and renders the standard envelope.
    """

    status_code: int = status.HTTP_400_BAD_REQUEST
    code: ErrorCode = ErrorCode.VALIDATION_ERROR
    message: str = "Request could not be processed."

    def __init__(
        self,
        message: str | None = None,
        *,
        code: ErrorCode | None = None,
        status_code: int | None = None,
        headers: dict[str, str] | None = None,
        extra: dict[str, Any] | None = None,
    ) -> None:
        self.code = code or self.code
        self.extra = extra or {}
        detail = message or self.message
        super().__init__(
            status_code=status_code or self.status_code,
            detail=detail,
            headers=headers,
        )

    def to_payload(self) -> dict[str, Any]:
        payload: dict[str, Any] = {"detail": self.detail, "code": str(self.code)}
        if self.extra:
            payload.update(self.extra)
        return payload


class BadRequest(AppError):
    status_code = status.HTTP_400_BAD_REQUEST
    code = ErrorCode.VALIDATION_ERROR
    message = "Invalid request."


class Unauthorized(AppError):
    status_code = status.HTTP_401_UNAUTHORIZED
    code = ErrorCode.NOT_AUTHENTICATED
    message = "Authentication required."


class Forbidden(AppError):
    status_code = status.HTTP_403_FORBIDDEN
    code = ErrorCode.NOT_A_PARTICIPANT
    message = "You do not have access to this resource."


class NotFound(AppError):
    status_code = status.HTTP_404_NOT_FOUND
    code = ErrorCode.NOT_FOUND
    message = "Resource not found."


class Conflict(AppError):
    status_code = status.HTTP_409_CONFLICT
    code = ErrorCode.CONFLICT
    message = "Request conflicts with the current state."


class TooManyRequests(AppError):
    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    code = ErrorCode.OTP_RATE_LIMITED
    message = "Too many requests. Please wait and try again."


class PayloadTooLarge(AppError):
    status_code = status.HTTP_413_CONTENT_TOO_LARGE
    code = ErrorCode.FILE_TOO_LARGE
    message = "File is too large."


class UnsupportedMediaType(AppError):
    status_code = status.HTTP_415_UNSUPPORTED_MEDIA_TYPE
    code = ErrorCode.UNSUPPORTED_MEDIA_TYPE
    message = "This file type is not supported."
