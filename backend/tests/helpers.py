"""Test helpers for building conversations and sending messages over HTTP."""

from __future__ import annotations

import httpx

from tests.test_auth import auth_headers, register


class Actor:
    """A registered, onboarded user plus a pre-authenticated request helper."""

    def __init__(self, client: httpx.AsyncClient, token: str, payload: dict) -> None:
        self.client = client
        self.token = token
        self.id: str = payload["id"]
        self.username: str | None = payload.get("username")
        self.display_name: str = payload["displayName"]

    @property
    def headers(self) -> dict[str, str]:
        return auth_headers(self.token)

    async def get(self, url: str, **kwargs) -> httpx.Response:
        return await self.client.get(url, headers=self.headers, **kwargs)

    async def post(self, url: str, **kwargs) -> httpx.Response:
        return await self.client.post(url, headers=self.headers, **kwargs)

    async def patch(self, url: str, **kwargs) -> httpx.Response:
        return await self.client.patch(url, headers=self.headers, **kwargs)

    async def put(self, url: str, **kwargs) -> httpx.Response:
        return await self.client.put(url, headers=self.headers, **kwargs)

    async def delete(self, url: str, **kwargs) -> httpx.Response:
        return await self.client.delete(url, headers=self.headers, **kwargs)


async def make_actor(client: httpx.AsyncClient, username: str, display_name: str | None = None) -> Actor:
    """Register a user and complete onboarding so they have a real display name.

    Registering several actors on one client would clobber the refresh cookie, so
    each actor keeps its own bearer token and the cookie jar is irrelevant.
    """
    token, payload = await register(client, username)
    response = await client.post(
        "/api/v1/auth/complete-profile",
        headers=auth_headers(token),
        json={"displayName": display_name or username.title()},
    )
    assert response.status_code == 200, response.text
    return Actor(client, token, response.json())


async def open_direct(actor: Actor, other: Actor) -> str:
    response = await actor.post(
        "/api/v1/conversations/direct", json={"userId": other.id}
    )
    assert response.status_code == 200, response.text
    return response.json()["id"]


async def create_group(actor: Actor, title: str, members: list[Actor]) -> str:
    response = await actor.post(
        "/api/v1/conversations/group",
        json={"title": title, "memberIds": [member.id for member in members]},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def send(actor: Actor, conversation_id: str, body: str, **extra) -> dict:
    response = await actor.post(
        f"/api/v1/conversations/{conversation_id}/messages",
        json={"body": body, **extra},
    )
    assert response.status_code == 201, response.text
    return response.json()


async def thread(actor: Actor, conversation_id: str, **params) -> dict:
    response = await actor.get(
        f"/api/v1/conversations/{conversation_id}/messages", params=params
    )
    assert response.status_code == 200, response.text
    return response.json()


async def conversation_list(actor: Actor, **params) -> list[dict]:
    response = await actor.get("/api/v1/conversations", params=params)
    assert response.status_code == 200, response.text
    return response.json()
