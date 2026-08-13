"""Security headers for the /media static file mount.

Uploaded files are served back to the browser, so without these headers a
mislabelled file (or one that slipped past content sniffing) could be rendered
inline by the browser as HTML/SVG/PDF-with-JS and execute in the origin's
context.

- ``X-Content-Type-Options: nosniff`` prevents the browser from ignoring the
  declared Content-Type and guessing its own (which is exactly how an uploaded
  ``.html`` served as ``application/octet-stream`` becomes an XSS vector).
- ``Content-Disposition: attachment`` for non-image types forces a download prompt
  instead of inline rendering (PDFs and SVGs can contain JavaScript).
- ``Content-Security-Policy: default-src 'none'`` sandboxes any served file,
  blocking scripts/styles/frames even if the browser does render it inline.
"""

from __future__ import annotations

from starlette.types import ASGIApp, Receive, Scope, Send


class MediaSecurityMiddleware:
    """ASGI wrapper injecting security headers on responses from the /media mount."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: dict) -> None:
            if message["type"] == "http.response.start":
                headers = dict(message.get("headers", []))
                content_type = headers.get(b"content-type", b"").decode("latin-1").lower()

                extra_headers: list[tuple[bytes, bytes]] = [
                    (b"x-content-type-options", b"nosniff"),
                    (b"content-security-policy", b"default-src 'none'"),
                ]

                # Images are the only type safe to render inline; everything else
                # (PDFs, audio, video, text) gets forced to download.
                if not content_type.startswith("image/"):
                    extra_headers.append(
                        (b"content-disposition", b"attachment")
                    )

                message = {
                    **message,
                    "headers": list(message.get("headers", [])) + extra_headers,
                }
            await send(message)

        await self.app(scope, receive, send_with_headers)
