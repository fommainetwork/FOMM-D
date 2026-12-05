#!/usr/bin/env python3
"""
Standalone Sample Client Application for FOMM-D Media Storage BaaS.

Demonstrates how a separate website or backend service connects to FOMM-D
strictly through the documented HTTP REST API (never accessing PostgreSQL
or S3 storage credentials directly):
  1. Authenticate using a scoped API key (or user email/password)
  2. Upload a media file
  3. List and search media
  4. Retrieve metadata and download the uploaded file, verifying integrity

Usage:
  FOMM_URL=http://127.0.0.1:8000 FOMM_API_KEY=fomm_... python3 examples/sample-web-app/verify_client.py
"""
import hashlib
import io
import json
import os
import sys
import uuid
import urllib.request


def _multipart_body(field_name: str, filename: str, content_type: str, data: bytes, fields: dict[str, str]):
    boundary = f"----FommBoundary{uuid.uuid4().hex}"
    buf = io.BytesIO()
    for k, v in fields.items():
        buf.write(f"--{boundary}\r\n".encode())
        buf.write(f'Content-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    buf.write(f"--{boundary}\r\n".encode())
    buf.write(f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'.encode())
    buf.write(f"Content-Type: {content_type}\r\n\r\n".encode())
    buf.write(data)
    buf.write(f"\r\n--{boundary}--\r\n".encode())
    return buf.getvalue(), f"multipart/form-data; boundary={boundary}"


def main() -> None:
    base = os.environ.get("FOMM_URL", "http://127.0.0.1:8000").rstrip("/")
    api_key = os.environ.get("FOMM_API_KEY")
    if not api_key:
        sys.exit("Please set FOMM_API_KEY (a scoped API key created in FOMM-D).")

    auth_headers = {"X-API-Key": api_key}

    # 1. Check health & discover accessible projects
    with urllib.request.urlopen(f"{base}/api/v1/health") as resp:
        health = json.loads(resp.read().decode())
    print(f"[1/4] Connected to FOMM-D ({base}) — health: {health['status']}")

    req = urllib.request.Request(f"{base}/api/v1/projects", headers=auth_headers)
    with urllib.request.urlopen(req) as resp:
        projects = json.loads(resp.read().decode())
    assert projects, "No accessible projects found for this API key."
    project_id = projects[0]["id"]
    print(f"      Using project: {projects[0]['name']} ({project_id})")

    # 2. Upload a file via REST API
    sample_payload = f"Hello from standalone FOMM-D sample app! nonce={uuid.uuid4()}\n".encode("utf-8")
    expected_sha = hashlib.sha256(sample_payload).hexdigest()
    body, ctype = _multipart_body(
        "file",
        "sample-integration.txt",
        "text/plain",
        sample_payload,
        {"project_id": project_id, "tags": "sample-app,integration"},
    )
    up_req = urllib.request.Request(
        f"{base}/api/v1/media/upload",
        data=body,
        headers={**auth_headers, "Content-Type": ctype},
        method="POST",
    )
    with urllib.request.urlopen(up_req) as resp:
        uploaded = json.loads(resp.read().decode())
    media_id = uploaded["id"]
    print(f"[2/4] Uploaded media_id={media_id} filename={uploaded['filename']} size={uploaded['size_bytes']}B")

    # 3. Search/list media via REST API
    list_req = urllib.request.Request(
        f"{base}/api/v1/media?search=sample-integration",
        headers=auth_headers,
    )
    with urllib.request.urlopen(list_req) as resp:
        listing = json.loads(resp.read().decode())
    found_ids = [item["id"] for item in listing["items"]]
    assert media_id in found_ids, "Uploaded file was not returned by search API."
    print(f"[3/4] Verified search/list API returned uploaded file ({listing['total']} matches)")

    # 4. Download file and verify SHA-256 integrity
    dl_req = urllib.request.Request(f"{base}/api/v1/media/{media_id}/download", headers=auth_headers)
    with urllib.request.urlopen(dl_req) as resp:
        downloaded = resp.read()
    actual_sha = hashlib.sha256(downloaded).hexdigest()
    assert actual_sha == expected_sha, f"Checksum mismatch: {actual_sha} != {expected_sha}"
    print(f"[4/4] Downloaded and verified SHA-256 integrity: {actual_sha[:16]}...")
    print("SUCCESS: Standalone sample application authenticated, uploaded, searched, and retrieved media.")


if __name__ == "__main__":
    main()
