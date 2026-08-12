"""Shared schema base classes and helpers."""

from __future__ import annotations

from typing import Generic, TypeVar

from pydantic import BaseModel, ConfigDict

T = TypeVar("T")


def to_camel(value: str) -> str:
    head, *rest = value.split("_")
    return head + "".join(word.capitalize() for word in rest)


class AppModel(BaseModel):
    """Base for request bodies.

    Accepts camelCase (what the TypeScript client naturally sends) *and*
    snake_case via `populate_by_name`, so the wire format is consistent in both
    directions while Python code stays idiomatic. `extra="forbid"` means a typo'd
    field is a loud 422 rather than a silently ignored value -- the difference
    between "your privacy toggle didn't save" being a bug report and being a
    mystery.
    """

    model_config = ConfigDict(
        from_attributes=True,
        str_strip_whitespace=True,
        extra="forbid",
        alias_generator=to_camel,
        populate_by_name=True,
    )


class ResponseModel(BaseModel):
    """Base for responses.

    Serialises to camelCase (via alias) so the TypeScript client reads naturally,
    while the Python side keeps snake_case. `populate_by_name` lets tests and
    internal code construct these with either spelling.
    """

    model_config = ConfigDict(
        from_attributes=True,
        alias_generator=to_camel,
        populate_by_name=True,
    )


class Page(ResponseModel, Generic[T]):
    """Keyset-paginated envelope.

    `next_cursor` is the id to pass as `before` for the following page. It is
    explicit rather than computed by the client because the ordering key (ULID
    id) is an implementation detail of the server.
    """

    items: list[T]
    next_cursor: str | None = None
    has_more: bool = False


class OkResponse(ResponseModel):
    ok: bool = True
