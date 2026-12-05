import io
import os
import tempfile
import uuid

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

# Configure test environment before importing app modules
_tmp_dir = tempfile.mkdtemp(prefix="fomm_test_")
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp_dir}/test.db"
os.environ["FOMM_JWT_SECRET"] = "test-jwt-secret-key-at-least-32-bytes-long"
os.environ["FOMM_SHARE_SIGNING_SECRET"] = "test-share-secret-key-at-least-32-bytes"
os.environ["WG_CONFIG_DIR"] = os.path.join(_tmp_dir, "wg")
os.environ["FOMM_RATE_LIMIT_PER_MINUTE"] = "10000"
os.environ["FOMM_UPLOAD_RATE_LIMIT_PER_MINUTE"] = "10000"

from app.core.config import get_settings

get_settings.cache_clear()

from app.db.session import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import storage as storage_mod  # noqa: E402


class InMemoryS3Storage:
    """In-memory S3-compatible double for fast, deterministic unit/integration tests."""

    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.multiparts: dict[str, tuple[str, str, dict[int, bytes]]] = {}

    def ensure_bucket(self) -> None:
        return None

    def health_check(self) -> bool:
        return True

    def put_bytes(self, key: str, data: bytes, content_type: str) -> None:
        self.objects[key] = (data, content_type)

    def put_fileobj(self, key: str, fileobj, content_type: str) -> None:
        self.objects[key] = (fileobj.read(), content_type)

    def get_object(self, key: str, range_header: str | None = None):
        if key not in self.objects:
            raise KeyError("NoSuchKey")
        data, content_type = self.objects[key]
        total = len(data)
        if range_header and range_header.startswith("bytes="):
            spec = range_header[len("bytes=") :]
            start_s, end_s = spec.split("-", 1)
            start = int(start_s) if start_s else 0
            end = int(end_s) if end_s else total - 1
            if start >= total or end < start:
                raise ValueError("InvalidRange")
            end = min(end, total - 1)
            sliced = data[start : end + 1]
            return {
                "Body": io.BytesIO(sliced),
                "ContentLength": len(sliced),
                "ContentRange": f"bytes {start}-{end}/{total}",
                "ContentType": content_type,
            }
        return {
            "Body": io.BytesIO(data),
            "ContentLength": total,
            "ContentType": content_type,
        }

    def delete_object(self, key: str) -> None:
        self.objects.pop(key, None)

    def create_multipart_upload(self, key: str, content_type: str) -> str:
        uid = str(uuid.uuid4())
        self.multiparts[uid] = (key, content_type, {})
        return uid

    def upload_part(self, key: str, upload_id: str, part_number: int, data: bytes) -> str:
        _, _, parts = self.multiparts[upload_id]
        parts[part_number] = data
        return f'"etag-{part_number}"'

    def complete_multipart_upload(self, key: str, upload_id: str, parts: list[dict]) -> None:
        stored_key, content_type, part_map = self.multiparts.pop(upload_id)
        combined = b"".join(part_map[p["PartNumber"]] for p in sorted(parts, key=lambda x: x["PartNumber"]))
        self.objects[stored_key] = (combined, content_type)

    def abort_multipart_upload(self, key: str, upload_id: str) -> None:
        self.multiparts.pop(upload_id, None)


def _make_png_bytes(width: int = 120, height: int = 80, color=(37, 99, 235)) -> bytes:
    img = Image.new("RGB", (width, height), color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture()
def client():
    engine = create_engine(os.environ["DATABASE_URL"], connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)

    fake_s3 = InMemoryS3Storage()
    storage_mod._storage_service = fake_s3

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def _setup_admin(client: TestClient) -> tuple[dict, str]:
    status_resp = client.get("/api/v1/auth/setup-status")
    assert status_resp.status_code == 200
    assert status_resp.json()["needs_setup"] is True

    resp = client.post(
        "/api/v1/auth/setup",
        json={
            "email": "admin@local.test",
            "full_name": "Local Admin",
            "password": "SuperSecurePassword123!",
            "default_project_name": "Main Media",
        },
    )
    assert resp.status_code == 201, resp.text
    token = resp.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Second setup must be rejected
    second = client.post(
        "/api/v1/auth/setup",
        json={
            "email": "other@local.test",
            "full_name": "Other",
            "password": "SuperSecurePassword123!",
        },
    )
    assert second.status_code == 409

    projects = client.get("/api/v1/projects", headers=headers).json()
    assert len(projects) == 1
    return headers, projects[0]["id"]


def test_auth_login_logout_and_revocation(client: TestClient):
    headers, _ = _setup_admin(client)

    # Bad password rejected
    bad = client.post("/api/v1/auth/login", json={"email": "admin@local.test", "password": "wrong"})
    assert bad.status_code == 401

    # Valid login
    ok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "SuperSecurePassword123!"},
    )
    assert ok.status_code == 200
    tok = ok.json()["access_token"]
    auth_h = {"Authorization": f"Bearer {tok}"}

    assert client.get("/api/v1/auth/me", headers=auth_h).status_code == 200

    # Logout revokes JWT
    assert client.post("/api/v1/auth/logout", headers=auth_h).status_code == 204
    assert client.get("/api/v1/auth/me", headers=auth_h).status_code == 401

    # Audit log recorded login + failure + logout
    logs = client.get("/api/v1/audit-logs", headers=headers).json()
    actions = {l["action"] for l in logs}
    assert {"auth.initial_setup", "auth.login_failed", "auth.login", "auth.logout"}.issubset(actions)


def test_upload_validation_thumbnails_range_sharing_and_delete(client: TestClient):
    headers, project_id = _setup_admin(client)

    # Disallowed extension rejected
    bad_ext = client.post(
        "/api/v1/media/upload",
        headers=headers,
        data={"project_id": project_id},
        files={"file": ("malware.exe", b"MZ\x90\x00", "application/octet-stream")},
    )
    assert bad_ext.status_code == 400

    # Spoofed magic bytes rejected (HTML disguised as .png)
    spoof = client.post(
        "/api/v1/media/upload",
        headers=headers,
        data={"project_id": project_id},
        files={"file": ("fake.png", b"<html><script>alert(1)</script></html>", "image/png")},
    )
    assert spoof.status_code == 400

    # Valid PNG upload with traversal attempt in filename
    png = _make_png_bytes(160, 120)
    up = client.post(
        "/api/v1/media/upload",
        headers=headers,
        data={"project_id": project_id, "tags": "nature, landscape"},
        files={"file": ("../../mountain-lake.png", png, "image/png")},
    )
    assert up.status_code == 201, up.text
    media = up.json()
    assert media["filename"] == "mountain-lake.png"
    assert media["width"] == 160
    assert media["height"] == 120
    assert media["has_thumbnail"] is True
    assert media["is_public"] is False
    assert set(media["tags"]) == {"nature", "landscape"}

    media_id = media["id"]

    # Thumbnail retrievable
    thumb = client.get(f"/api/v1/media/{media_id}/thumbnail", headers=headers)
    assert thumb.status_code == 200
    assert thumb.headers["content-type"] == "image/webp"

    # Private by default: public endpoint returns 404
    assert client.get(f"/api/v1/public/media/{media_id}").status_code == 404

    # HTTP Range request (206 Partial Content)
    rng = client.get(
        f"/api/v1/media/{media_id}/stream",
        headers={**headers, "Range": "bytes=0-15"},
    )
    assert rng.status_code == 206
    assert len(rng.content) == 16
    assert rng.content == png[:16]

    # Create expiring share link with max_downloads=1
    share = client.post(
        f"/api/v1/media/{media_id}/shares",
        headers=headers,
        json={"expires_in_hours": 12, "max_downloads": 1},
    )
    assert share.status_code == 201
    token = share.json()["token"]

    # Anonymous access via share link succeeds once, then 410 Gone
    s1 = client.get(f"/api/v1/share/{token}")
    assert s1.status_code == 200
    assert s1.content == png
    s2 = client.get(f"/api/v1/share/{token}")
    assert s2.status_code == 410

    # Make public -> accessible without auth
    upd = client.patch(f"/api/v1/media/{media_id}", headers=headers, json={"is_public": True})
    assert upd.status_code == 200
    assert upd.json()["is_public"] is True
    pub = client.get(f"/api/v1/public/media/{media_id}")
    assert pub.status_code == 200
    assert pub.content == png

    # Create folder, move & rename
    folder = client.post(
        "/api/v1/folders",
        headers=headers,
        json={"project_id": project_id, "name": "Wallpapers"},
    ).json()
    moved = client.patch(
        f"/api/v1/media/{media_id}",
        headers=headers,
        json={"filename": "alpine-lake.png", "folder_id": folder["id"]},
    )
    assert moved.status_code == 200
    assert moved.json()["filename"] == "alpine-lake.png"
    assert moved.json()["folder_id"] == folder["id"]

    # Delete removes media
    assert client.delete(f"/api/v1/media/{media_id}", headers=headers).status_code == 204
    assert client.get(f"/api/v1/media/{media_id}", headers=headers).status_code == 404


def test_permissions_api_keys_and_quotas(client: TestClient):
    admin_h, project_id = _setup_admin(client)

    # Create viewer user with small quota (2 MiB)
    viewer_resp = client.post(
        "/api/v1/users",
        headers=admin_h,
        json={
            "email": "viewer@local.test",
            "full_name": "Viewer User",
            "password": "ViewerPassword123!",
            "role": "viewer",
            "quota_bytes": 1_048_576,
        },
    )
    assert viewer_resp.status_code == 201
    viewer_id = viewer_resp.json()["id"]

    # Add viewer to project
    client.post(
        f"/api/v1/projects/{project_id}/members",
        headers=admin_h,
        json={"user_id": viewer_id, "role": "viewer"},
    )

    viewer_login = client.post(
        "/api/v1/auth/login",
        json={"email": "viewer@local.test", "password": "ViewerPassword123!"},
    ).json()
    viewer_h = {"Authorization": f"Bearer {viewer_login['access_token']}"}

    # Viewer cannot upload or list users
    assert client.get("/api/v1/users", headers=viewer_h).status_code == 403
    up_denied = client.post(
        "/api/v1/media/upload",
        headers=viewer_h,
        data={"project_id": project_id},
        files={"file": ("test.txt", b"hello", "text/plain")},
    )
    assert up_denied.status_code == 403

    # Scoped read-only API key cannot upload, write key can
    ro_key = client.post(
        "/api/v1/api-keys",
        headers=admin_h,
        json={"name": "Read Only Key", "project_id": project_id, "scopes": ["media:read"]},
    ).json()
    assert client.get("/api/v1/media", headers={"X-API-Key": ro_key["raw_key"]}).status_code == 200
    assert (
        client.post(
            "/api/v1/media/upload",
            headers={"X-API-Key": ro_key["raw_key"]},
            data={"project_id": project_id},
            files={"file": ("hello.txt", b"hello", "text/plain")},
        ).status_code
        == 403
    )

    # Revoke key -> 401
    assert client.delete(f"/api/v1/api-keys/{ro_key['id']}", headers=admin_h).status_code == 204
    assert client.get("/api/v1/media", headers={"X-API-Key": ro_key["raw_key"]}).status_code == 401

    # Quota enforcement: tighten project quota to 1 MiB and attempt 1.2 MiB upload -> 507
    client.patch(
        f"/api/v1/projects/{project_id}",
        headers=admin_h,
        json={"quota_bytes": 1_048_576},
    )
    too_big = client.post(
        "/api/v1/media/upload",
        headers=admin_h,
        data={"project_id": project_id},
        files={"file": ("big.txt", b"a" * 1_200_000, "text/plain")},
    )
    assert too_big.status_code == 507


def test_multipart_upload_and_wireguard_vpn(client: TestClient):
    admin_h, project_id = _setup_admin(client)

    part1 = b"part-one-content-" * 100
    part2 = b"part-two-content-" * 100
    init = client.post(
        "/api/v1/media/uploads/init",
        headers=admin_h,
        json={
            "project_id": project_id,
            "filename": "notes.txt",
            "content_type": "text/plain",
            "total_size_bytes": len(part1) + len(part2),
            "tags": ["resumable"],
        },
    )
    assert init.status_code == 201
    upload_id = init.json()["upload_id"]

    p1 = client.put(f"/api/v1/media/uploads/{upload_id}/parts/1", headers=admin_h, content=part1)
    p2 = client.put(f"/api/v1/media/uploads/{upload_id}/parts/2", headers=admin_h, content=part2)
    assert p1.status_code == 200 and p2.status_code == 200

    done = client.post(f"/api/v1/media/uploads/{upload_id}/complete", headers=admin_h)
    assert done.status_code == 200
    media_id = done.json()["id"]

    dl = client.get(f"/api/v1/media/{media_id}/download", headers=admin_h)
    assert dl.status_code == 200
    assert dl.content == part1 + part2

    # WireGuard peer creation & revocation
    peer = client.post("/api/v1/vpn/peers", headers=admin_h, json={"device_name": "ThinkPad-X1"})
    assert peer.status_code == 201
    p_data = peer.json()
    assert "PrivateKey =" in p_data["client_config"]
    assert "AllowedIPs = 10.66.66.0/24" in p_data["client_config"]
    assert "<svg" in p_data["qr_svg"]

    # Listing peers never exposes private key
    listed = client.get("/api/v1/vpn/peers", headers=admin_h).json()
    assert len(listed) == 1
    assert "client_config" not in listed[0]
    assert "private_key" not in listed[0]

    assert client.delete(f"/api/v1/vpn/peers/{p_data['id']}", headers=admin_h).status_code == 204
