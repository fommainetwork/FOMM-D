-- Idempotent setup of least-privilege read-only views for Saltcorn visual admin.
-- Automatically applied by Alembic migration 0001_initial_schema, and provided here
-- for manual verification or re-granting after custom database restores.

CREATE SCHEMA IF NOT EXISTS saltcorn_views;

CREATE OR REPLACE VIEW saltcorn_views.v_users AS
SELECT id, email, full_name, role, is_active, quota_bytes, created_at, last_login_at
FROM users;

CREATE OR REPLACE VIEW saltcorn_views.v_projects AS
SELECT id, name, slug, description, quota_bytes, created_by, created_at
FROM projects;

CREATE OR REPLACE VIEW saltcorn_views.v_media_metadata AS
SELECT m.id, m.project_id, p.name AS project_name, m.owner_id, u.email AS owner_email,
       m.filename, m.extension, m.content_type, m.media_kind, m.size_bytes,
       m.width, m.height, m.duration_seconds, m.is_public, m.download_count,
       m.created_at, m.updated_at
FROM media_files m
LEFT JOIN projects p ON p.id = m.project_id
LEFT JOIN users u ON u.id = m.owner_id;

CREATE OR REPLACE VIEW saltcorn_views.v_storage_usage AS
SELECT p.id AS project_id, p.name AS project_name, p.quota_bytes,
       COUNT(m.id) AS file_count,
       COALESCE(SUM(m.size_bytes), 0) AS used_bytes
FROM projects p
LEFT JOIN media_files m ON m.project_id = p.id
GROUP BY p.id, p.name, p.quota_bytes;

CREATE OR REPLACE VIEW saltcorn_views.v_audit_logs AS
SELECT id, actor_user_id, actor_email, action, resource_type, resource_id, ip_address, created_at
FROM audit_logs;
