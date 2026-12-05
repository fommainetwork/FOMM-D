# FOMM-D REST & S3 API Reference

Interactive OpenAPI (Swagger) documentation is served locally by your running instance at:
- `http://127.0.0.1:8000/api/docs`
- `http://127.0.0.1:8000/api/openapi.json`

## Authentication

Every protected endpoint enforces authentication and RBAC on the server:
- **Bearer JWT** (user session): `Authorization: Bearer <access_token>`
- **Scoped API Key** (external websites & apps): `X-API-Key: fomm_<secret>` (or `Authorization: ApiKey fomm_<secret>`)

External applications should **only** authenticate with a scoped API key or user JWT and **never** connect directly to PostgreSQL or SeaweedFS.

## Core Endpoints

| Method | Path | Scope / Role | Description |
|---|---|---|---|
| `GET` | `/api/v1/health` | Public | Health check (PostgreSQL, S3 object storage, disk) |
| `GET` | `/api/v1/auth/setup-status` | Public | Check whether initial admin setup is required |
| `POST` | `/api/v1/auth/setup` | Public (1st run only) | Create initial admin user & default project |
| `POST` | `/api/v1/auth/login` | Public | Sign in with email & password → JWT |
| `POST` | `/api/v1/auth/logout` | Authenticated | Revoke current JWT session |
| `GET` | `/api/v1/overview` | `media:read` | Storage totals, counts, quota warning, recent activity |
| `GET` | `/api/v1/projects` | Authenticated | List accessible projects & quota usage |
| `POST` | `/api/v1/projects` | `admin` | Create a project with storage quota |
| `GET` | `/api/v1/folders` | `media:read` | List folders/collections |
| `POST` | `/api/v1/folders` | `media:write` | Create a folder |
| `GET` | `/api/v1/media` | `media:read` | List/search/filter/paginate media files |
| `POST` | `/api/v1/media/upload` | `media:write` | Single-request multipart/form-data upload |
| `POST` | `/api/v1/media/uploads/init` | `media:write` | Start chunked/resumable S3 multipart upload |
| `PUT` | `/api/v1/media/uploads/{id}/parts/{n}` | `media:write` | Upload part `n` (1..10000) |
| `POST` | `/api/v1/media/uploads/{id}/complete` | `media:write` | Finalize multipart upload |
| `GET` | `/api/v1/media/{id}` | `media:read` | Read full file metadata |
| `PATCH` | `/api/v1/media/{id}` | `media:write` (`media:share` for `is_public`) | Rename, move folder, edit tags/metadata, toggle public |
| `GET` | `/api/v1/media/{id}/download` | `media:read` | Download file (supports HTTP `Range`) |
| `GET` | `/api/v1/media/{id}/stream` | `media:read` | Stream inline (supports HTTP `Range` 206 for video/audio seeking) |
| `GET` | `/api/v1/media/{id}/thumbnail` | `media:read` | Retrieve generated WebP thumbnail |
| `DELETE` | `/api/v1/media/{id}` | `media:delete` | Delete file from S3 & PostgreSQL |
| `POST` | `/api/v1/media/{id}/shares` | `media:share` | Create an expiring share link |
| `GET` | `/api/v1/share/{token}` | Public (token) | Access private file via valid, unexpired share link |
| `GET` | `/api/v1/public/media/{id}` | Public | Access file explicitly marked `is_public=true` |
| `POST` | `/api/v1/api-keys` | Authenticated | Create scoped API key |
| `DELETE` | `/api/v1/api-keys/{id}` | Owner / Admin | Revoke API key |
| `GET` | `/api/v1/audit-logs` | Authenticated (Admin: all) | Query audit log records |
| `POST` | `/api/v1/vpn/peers` | `admin` | Provision new WireGuard peer (returns one-time `.conf` + QR SVG) |
| `DELETE` | `/api/v1/vpn/peers/{id}` | `admin` | Revoke WireGuard peer |

## Sample Requests (`curl`)

```bash
# Upload a file with a scoped API key
curl -X POST http://127.0.0.1:8000/api/v1/media/upload \
  -H "X-API-Key: fomm_YOUR_KEY" \
  -F "file=@photo.jpg" \
  -F "tags=nature,summer"

# Search files
curl -H "X-API-Key: fomm_YOUR_KEY" \
  "http://127.0.0.1:8000/api/v1/media?media_kind=image&search=photo"

# Stream a video with HTTP Range seeking
curl -H "X-API-Key: fomm_YOUR_KEY" -H "Range: bytes=0-65535" \
  http://127.0.0.1:8000/api/v1/media/<media_id>/stream -o chunk.bin
```

## Direct S3-Compatible Interface (Admin / Internal Tools)

SeaweedFS exposes an S3-compatible gateway bound to `127.0.0.1:8333` by default (never expose publicly):
- Endpoint: `http://127.0.0.1:8333`
- Region: `us-east-1`
- Bucket: `${S3_BUCKET}` (default `fomm-media`)
- Credentials: `${S3_ACCESS_KEY}` / `${S3_SECRET_KEY}` from `.env`
- Addressing style: path-style (`s3.addressing_style = path`)
