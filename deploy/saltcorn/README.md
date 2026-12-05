# Saltcorn Visual Admin Interface (Optional Profile)

FOMM-D includes [Saltcorn](https://saltcorn.com/) (MIT License) as an optional visual database administration interface (`docker compose --profile saltcorn up -d`).

## Security Boundary: Saltcorn vs. Media API

| Task | Handled By | Why |
|---|---|---|
| Browse users, roles, quotas, last login | **Saltcorn** (`saltcorn_views.v_users`) or Web UI | Metadata-only view; `password_hash` is excluded |
| Browse projects & storage usage | **Saltcorn** (`saltcorn_views.v_projects`, `v_storage_usage`) or Web UI | Aggregated read-only SQL views |
| Browse media metadata & audit logs | **Saltcorn** (`saltcorn_views.v_media_metadata`, `v_audit_logs`) or Web UI | Excludes `storage_key`, `thumbnail_key`, and share tokens |
| Upload, download, stream, delete media | **FastAPI Media API ONLY** | Enforces RBAC, quotas, validation, S3 credentials, and audit logging |
| Create/revoke API keys & share links | **FastAPI Media API ONLY** | Handles cryptographic generation, hashing, and secret isolation |
| Manage WireGuard VPN keys | **FastAPI Media API / CLI ONLY** | Keeps private keys out of the database |

Saltcorn connects to PostgreSQL using the least-privilege `saltcorn_admin` role:
- It owns only its own `saltcorn` configuration database.
- In `fomm_media`, it has `SELECT` privilege **only** on the five views inside the `saltcorn_views` schema.
- It has **no** S3 credentials, **no** access to `users.password_hash`, `api_keys.key_hash`, `share_links.token`, or `media_files.storage_key`.
- It is bound to `127.0.0.1:3000` by default and must never be exposed directly to the public internet.

## Starting Saltcorn

```bash
docker compose --profile saltcorn up -d
```

Open `http://127.0.0.1:3000`, create the initial Saltcorn admin account (no default password is shipped), and discover the external views in schema `saltcorn_views` (`v_users`, `v_projects`, `v_media_metadata`, `v_storage_usage`, `v_audit_logs`) using PostgreSQL host `postgres`, database `fomm_media`, user `saltcorn_admin`.
