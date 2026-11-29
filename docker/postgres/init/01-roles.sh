#!/bin/bash
# Runs once, as the bootstrap superuser, on first container start (and in CI).
#  - dineflow_migrator : owns the schema, runs Prisma migrations. Not superuser, no BYPASSRLS.
#  - dineflow_app      : used by the API at runtime. DML only. NOSUPERUSER, NOBYPASSRLS.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  CREATE ROLE dineflow_migrator LOGIN PASSWORD '${DINEFLOW_MIGRATOR_PASSWORD}'
    NOSUPERUSER NOBYPASSRLS NOCREATEROLE CREATEDB;
  CREATE ROLE dineflow_app LOGIN PASSWORD '${DINEFLOW_APP_PASSWORD}'
    NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOINHERIT;
  ALTER DATABASE "$POSTGRES_DB" OWNER TO dineflow_migrator;
  ALTER SCHEMA public OWNER TO dineflow_migrator;
  REVOKE ALL ON DATABASE "$POSTGRES_DB" FROM PUBLIC;
  GRANT CONNECT ON DATABASE "$POSTGRES_DB" TO dineflow_app, dineflow_migrator;
EOSQL
