"""Authentication request/response schemas."""

from __future__ import annotations

from typing import Literal

from pydantic import Field, model_validator

from app.models.enums import OtpPurpose
from app.schemas.common import AppModel, ResponseModel
from app.schemas.user import UserMe, normalize_phone, normalize_username


class OtpRequest(AppModel):
    """Start registration or login with a phone number *or* a username.

    `intent` tells the server which screen the user is on, so the two flows can
    mean different things. Without it, "sign in" and "sign up" were the same
    request: verifying a code for an unknown identifier silently created a blank
    account, so a typo on the login screen produced a brand-new user and dropped
    the person into onboarding instead of telling them the account did not exist.

    Optional for backwards compatibility -- omitting it preserves the old
    get-or-create behaviour for any client that has not been updated.
    """

    phone: str | None = None
    username: str | None = None
    intent: Literal["login", "register"] | None = None

    @model_validator(mode="after")
    def _exactly_one_identifier(self) -> OtpRequest:
        if bool(self.phone) == bool(self.username):
            raise ValueError("Provide exactly one of phone or username.")
        if self.phone:
            self.phone = normalize_phone(self.phone)
        if self.username:
            self.username = normalize_username(self.username)
        return self

    @property
    def identifier(self) -> str:
        return self.phone or self.username or ""


class OtpRequestResult(ResponseModel):
    """Response to an OTP request.

    `dev_code` is populated only when DEV_FIXED_OTP is configured, which is how
    the frontend renders its "development mode" banner. In a real deployment the
    field is null and the code would arrive by SMS.
    """

    identifier: str
    purpose: OtpPurpose
    expires_in_seconds: int
    dev_code: str | None = None
    is_new_user: bool


class OtpVerify(AppModel):
    phone: str | None = None
    username: str | None = None
    code: str = Field(min_length=4, max_length=8)

    @model_validator(mode="after")
    def _exactly_one_identifier(self) -> OtpVerify:
        if bool(self.phone) == bool(self.username):
            raise ValueError("Provide exactly one of phone or username.")
        if self.phone:
            self.phone = normalize_phone(self.phone)
        if self.username:
            self.username = normalize_username(self.username)
        return self

    @property
    def identifier(self) -> str:
        return self.phone or self.username or ""


class SessionResponse(ResponseModel):
    """Issued after a successful OTP verification or refresh.

    Only the access token is in the body; the refresh token is set as an httpOnly
    cookie by the route so JavaScript can never read it (XSS cannot exfiltrate a
    session). `needs_profile` tells the client to route into onboarding rather
    than the inbox.
    """

    access_token: str
    token_type: str = "bearer"
    expires_in_seconds: int
    user: UserMe
    needs_profile: bool = False


class CompleteProfileRequest(AppModel):
    """Onboarding: claim a display name, optional username and avatar."""

    display_name: str = Field(min_length=1, max_length=64)
    username: str | None = None
    about: str | None = Field(default=None, max_length=160)
    avatar_url: str | None = Field(default=None, max_length=512)

    @model_validator(mode="after")
    def _normalize(self) -> CompleteProfileRequest:
        if self.username:
            self.username = normalize_username(self.username)
        return self


class WsTicketResponse(ResponseModel):
    ticket: str
    expires_in_seconds: int
