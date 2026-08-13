"""Upload endpoint tests.

Covers the security-critical upload pipeline: size enforcement, MIME validation,
content sniffing (a declared image/png that is actually a script must be
rejected), EXIF stripping, filename sanitisation, and ownership enforcement on
attachment claiming.
"""

from __future__ import annotations

import io
import json
import struct

import httpx
import pytest
from PIL import Image

from tests.helpers import Actor, make_actor, open_direct, send


def _make_png(width: int = 4, height: int = 4) -> bytes:
    """Generate a minimal valid PNG in memory."""
    buf = io.BytesIO()
    img = Image.new("RGB", (width, height), color=(255, 0, 0))
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_jpeg_with_exif() -> bytes:
    """Generate a JPEG with a fake EXIF block so we can verify stripping."""
    buf = io.BytesIO()
    img = Image.new("RGB", (8, 8), color=(0, 128, 255))
    # Pillow can embed EXIF data via the exif parameter.
    from PIL.ExifTags import Base as ExifBase

    exif_data = img.getexif()
    exif_data[ExifBase.Make] = "TestCamera"
    exif_data[ExifBase.Model] = "TestModel"
    img.save(buf, format="JPEG", exif=exif_data.tobytes())
    return buf.getvalue()


def _make_oversized_payload(size_mb: int = 30) -> bytes:
    """Generate a payload larger than the default 25 MB limit."""
    return b"\x00" * (size_mb * 1024 * 1024)


class TestUploadFile:
    async def test_upload_image_returns_attachment_with_dimensions(
        self, client: httpx.AsyncClient
    ) -> None:
        actor = await make_actor(client, "uploader")
        png = _make_png(width=16, height=8)

        response = await actor.client.post(
            "/api/v1/uploads",
            headers=actor.headers,
            files={"file": ("test.png", png, "image/png")},
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["kind"] == "image"
        assert body["width"] == 16
        assert body["height"] == 8
        assert body["originalFilename"] == "test.png"
        assert body["mimeType"] == "image/png"
        assert body["sizeBytes"] > 0
        assert body["url"].startswith("/media/")
        assert body["id"]

    async def test_upload_rejects_oversized_file(
        self, client: httpx.AsyncClient
    ) -> None:
        """The byte counter enforces MAX_UPLOAD_SIZE_MB during streaming,
        regardless of what Content-Length claims."""
        actor = await make_actor(client, "toobig")
        # Create a file just over the limit by generating chunks.
        # Default is 25 MB; we send 26 MB of zeros wrapped in a PNG header.
        # Simpler: just send raw bytes with image/png declared.
        big = b"\x89PNG\r\n\x1a\n" + (b"\x00" * (26 * 1024 * 1024))

        response = await actor.client.post(
            "/api/v1/uploads",
            headers=actor.headers,
            files={"file": ("big.png", big, "image/png")},
        )
        assert response.status_code == 413
        assert response.json()["code"] == "FILE_TOO_LARGE"

    async def test_upload_rejects_unsupported_mime(
        self, client: httpx.AsyncClient
    ) -> None:
        actor = await make_actor(client, "badmime")
        response = await actor.client.post(
            "/api/v1/uploads",
            headers=actor.headers,
            files={"file": ("evil.exe", b"\x00" * 100, "application/octet-stream")},
        )
        assert response.status_code == 415
        assert response.json()["code"] == "UNSUPPORTED_MEDIA_TYPE"

    async def test_upload_rejects_content_type_mismatch(
        self, client: httpx.AsyncClient
    ) -> None:
        """A file declaring image/png but containing non-image bytes must be
        caught by content sniffing, not just the MIME allow-list."""
        actor = await make_actor(client, "fakepng")
        # Not a valid PNG: random bytes.
        fake = b"This is definitely not an image file at all."

        response = await actor.client.post(
            "/api/v1/uploads",
            headers=actor.headers,
            files={"file": ("fake.png", fake, "image/png")},
        )
        assert response.status_code == 415

    async def test_upload_sanitizes_filename(
        self, client: httpx.AsyncClient
    ) -> None:
        """A path-traversal attempt in the filename must be stripped to just the
        basename, and the stored filename on disk must be a server-generated ULID."""
        actor = await make_actor(client, "pathtraversal")
        png = _make_png()

        response = await actor.client.post(
            "/api/v1/uploads",
            headers=actor.headers,
            files={"file": ("../../etc/passwd", png, "image/png")},
        )
        assert response.status_code == 200
        body = response.json()
        # The original filename should be sanitised to just "passwd".
        assert body["originalFilename"] == "passwd"
        # The URL uses a server-generated name, not the client's.
        assert "etc" not in body["url"]
        assert "passwd" not in body["url"]

    async def test_cannot_attach_someone_elses_upload(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice_own")
        bob = await make_actor(client, "bob_own")

        # Alice uploads a file.
        png = _make_png()
        upload_response = await alice.client.post(
            "/api/v1/uploads",
            headers=alice.headers,
            files={"file": ("mine.png", png, "image/png")},
        )
        assert upload_response.status_code == 200
        attachment_id = upload_response.json()["id"]

        # Open a DM between them.
        convo_id = await open_direct(bob, alice)

        # Bob tries to attach Alice's upload to his message.
        response = await bob.post(
            f"/api/v1/conversations/{convo_id}/messages",
            json={"body": "Stolen!", "attachmentIds": [attachment_id]},
        )
        assert response.status_code == 400

    async def test_cannot_reattach_already_sent_attachment(
        self, client: httpx.AsyncClient
    ) -> None:
        actor = await make_actor(client, "reattacher")
        other = await make_actor(client, "reattach_other")
        convo_id = await open_direct(actor, other)

        # Upload and send.
        png = _make_png()
        upload_response = await actor.client.post(
            "/api/v1/uploads",
            headers=actor.headers,
            files={"file": ("once.png", png, "image/png")},
        )
        attachment_id = upload_response.json()["id"]
        msg = await send(actor, convo_id, "With image", attachmentIds=[attachment_id])

        # Try to reuse the same attachment in another message.
        response = await actor.post(
            f"/api/v1/conversations/{convo_id}/messages",
            json={"body": "Reuse!", "attachmentIds": [attachment_id]},
        )
        assert response.status_code == 400

    async def test_image_exif_stripped(
        self, client: httpx.AsyncClient
    ) -> None:
        """Uploaded JPEG images should have EXIF metadata stripped (GPS, camera
        serial, etc.) for privacy. Verify by checking the saved file has no EXIF."""
        actor = await make_actor(client, "exif_strip")
        jpeg_with_exif = _make_jpeg_with_exif()

        response = await actor.client.post(
            "/api/v1/uploads",
            headers=actor.headers,
            files={"file": ("photo.jpg", jpeg_with_exif, "image/jpeg")},
        )
        assert response.status_code == 200
        body = response.json()
        assert body["width"] == 8
        assert body["height"] == 8

        # Verify the saved file has EXIF stripped by fetching it back.
        media_response = await actor.client.get(body["url"])
        assert media_response.status_code == 200

        # Open the served image and check EXIF is gone.
        saved_img = Image.open(io.BytesIO(media_response.content))
        exif = saved_img.getexif()
        from PIL.ExifTags import Base as ExifBase

        assert ExifBase.Make not in exif, "EXIF Make tag should have been stripped"


class TestWaveformValidation:
    async def test_waveform_validation_rejects_oversized_array(
        self, client: httpx.AsyncClient
    ) -> None:
        actor = await make_actor(client, "bigwave")
        png = _make_png()
        # 513 peaks exceeds the 512 limit.
        waveform = json.dumps([0.5] * 513)

        response = await actor.client.post(
            "/api/v1/uploads",
            headers=actor.headers,
            files={"file": ("voice.png", png, "image/png")},
            data={"waveform": waveform},
        )
        assert response.status_code == 400

    async def test_waveform_validation_rejects_out_of_range(
        self, client: httpx.AsyncClient
    ) -> None:
        actor = await make_actor(client, "badwave")
        png = _make_png()
        waveform = json.dumps([0.5, 1.5, -0.1])

        response = await actor.client.post(
            "/api/v1/uploads",
            headers=actor.headers,
            files={"file": ("voice.png", png, "image/png")},
            data={"waveform": waveform},
        )
        assert response.status_code == 400


class TestAvatarUpload:
    async def test_avatar_upload_returns_url_and_resizes(
        self, client: httpx.AsyncClient
    ) -> None:
        actor = await make_actor(client, "avatar_user")
        # Create a 1024x1024 image that should be resized to 512x512.
        buf = io.BytesIO()
        img = Image.new("RGB", (1024, 1024), color=(0, 255, 0))
        img.save(buf, format="PNG")
        png = buf.getvalue()

        response = await actor.client.post(
            "/api/v1/uploads/avatar",
            headers=actor.headers,
            files={"file": ("avatar.png", png, "image/png")},
        )
        assert response.status_code == 200
        body = response.json()
        assert body["url"].startswith("/media/")
        assert body["url"].endswith(".webp")

        # Verify the saved file is ≤512×512.
        media_response = await actor.client.get(body["url"])
        assert media_response.status_code == 200
        saved = Image.open(io.BytesIO(media_response.content))
        assert saved.width <= 512
        assert saved.height <= 512

    async def test_avatar_upload_accepts_jpeg_with_generic_browser_mime(
        self, client: httpx.AsyncClient
    ) -> None:
        actor = await make_actor(client, "jpeg_avatar_user")
        buf = io.BytesIO()
        Image.new("RGB", (960, 640), color=(230, 180, 90)).save(buf, format="JPEG")

        # Some mobile/desktop pickers send a generic MIME despite a .jpg name.
        # The server must rely on safe image decoding, not reject the user over
        # that unreliable metadata.
        response = await actor.client.post(
            "/api/v1/uploads/avatar",
            headers=actor.headers,
            files={"file": ("profile.jpg", buf.getvalue(), "application/octet-stream")},
        )

        assert response.status_code == 200
        assert response.json()["url"].endswith(".webp")


class TestUploadAuthentication:
    async def test_upload_requires_authentication(
        self, client: httpx.AsyncClient
    ) -> None:
        response = await client.post(
            "/api/v1/uploads",
            files={"file": ("test.png", b"\x89PNG", "image/png")},
        )
        assert response.status_code == 401
