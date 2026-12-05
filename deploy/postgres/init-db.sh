#!/bin/sh
set -e

# Create Saltcorn's dedicated database and least-privilege role.
# Saltcorn uses its own database for UI configuration and connects to the
# read-only/admin metadata views in the main fomm_media database via the
# saltcorn_admin role (never accessing password hashes, API key hashes, or S3 secrets).
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
    DO \$\$
    BEGIN
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${SALTCORN_DB_USER}') THEN
            CREATE ROLE ${SALTCORN_DB_USER} WITH LOGIN PASSWORD '${SALTCORN_DB_PASSWORD}';
        END IF;
    END
    \$\$;

    SELECT 'CREATE DATABASE ${SALTCORN_DB_NAME} OWNER ${SALTCORN_DB_USER}'
    WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${SALTCORN_DB_NAME}')\gexec

    GRANT CONNECT ON DATABASE ${POSTGRES_DB} TO ${SALTCORN_DB_USER};
    CREATE SCHEMA IF NOT EXISTS saltcorn_views;
    GRANT USAGE ON SCHEMA saltcorn_views TO ${SALTCORN_DB_USER};
    ALTER DEFAULT PRIVILEGES IN SCHEMA saltcorn_views GRANT SELECT ON TABLES TO ${SALTCORN_DB_USER};
EOSQL
