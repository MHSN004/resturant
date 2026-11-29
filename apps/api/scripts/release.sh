#!/bin/sh
# Railway pre-deploy (release) step for the api service.
# 1) If DATABASE_ADMIN_URL is set, (re)create the least-privilege roles — idempotent.
#    Remove DATABASE_ADMIN_URL from the service once the first deploy has succeeded.
# 2) Apply pending migrations as dineflow_migrator (MIGRATION_DATABASE_URL).
# 3) If SUPER_ADMIN_EMAIL + SUPER_ADMIN_PASSWORD are set, create the platform admin login (idempotent; never fails the deploy).
set -e
if [ -n "${DATABASE_ADMIN_URL:-}" ]; then
  echo "release: bootstrapping database roles"
  node scripts/bootstrap-db.cjs
fi
echo "release: applying migrations"
./node_modules/.bin/prisma migrate deploy
if [ -n "${SUPER_ADMIN_EMAIL:-}" ] && [ -n "${SUPER_ADMIN_PASSWORD:-}" ]; then
  node scripts/create-super-admin.cjs || echo "release: super admin step skipped (see message above)"
fi
if [ "${SEED_DEMO:-}" = "true" ]; then
  node scripts/seed-demo.cjs || echo "release: demo seed skipped (see message above)"
fi
