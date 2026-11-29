/**
 * One-time, idempotent database bootstrap for managed Postgres (Railway, Neon, RDS…).
 * Creates the two roles the app relies on — the same thing docker/postgres/init does locally:
 *   dineflow_migrator : owns the schema, runs migrations (NOSUPERUSER, NOBYPASSRLS)
 *   dineflow_app      : runtime role (NOSUPERUSER, NOBYPASSRLS) — RLS applies to it
 *
 * Usage (admin connection string from your provider):
 *   DATABASE_ADMIN_URL=postgresql://postgres:...@host:port/railway \
 *   DINEFLOW_MIGRATOR_PASSWORD=... DINEFLOW_APP_PASSWORD=... node scripts/bootstrap-db.cjs
 *
 * Safe to re-run: existing roles get their password re-applied.
 */
const { PrismaClient } = require('@prisma/client');

const need = (k) => {
  const v = process.env[k];
  if (!v) { console.error(`Missing ${k}`); process.exit(1); }
  return v;
};
const adminUrl = need('DATABASE_ADMIN_URL');
const migratorPw = need('DINEFLOW_MIGRATOR_PASSWORD');
const appPw = need('DINEFLOW_APP_PASSWORD');
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

async function main() {
  const db = new PrismaClient({ datasourceUrl: adminUrl });
  try {
    const [{ current_database: dbName }] = await db.$queryRawUnsafe('SELECT current_database()');
    const roles = [
      ['dineflow_migrator', migratorPw, 'NOSUPERUSER NOBYPASSRLS NOCREATEROLE CREATEDB'],
      ['dineflow_app', appPw, 'NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOINHERIT'],
    ];
    for (const [name, pw, attrs] of roles) {
      const exists = await db.$queryRawUnsafe('SELECT 1 FROM pg_roles WHERE rolname = $1', name);
      const verb = exists.length ? 'ALTER' : 'CREATE';
      await db.$executeRawUnsafe(`${verb} ROLE ${name} LOGIN PASSWORD ${lit(pw)} ${attrs}`);
      console.log(`${verb === 'CREATE' ? 'created' : 'updated'} role ${name}`);
    }
    const q = `"${dbName.replace(/"/g, '""')}"`;
    await db.$executeRawUnsafe(`ALTER DATABASE ${q} OWNER TO dineflow_migrator`);
    await db.$executeRawUnsafe('ALTER SCHEMA public OWNER TO dineflow_migrator');
    await db.$executeRawUnsafe(`REVOKE ALL ON DATABASE ${q} FROM PUBLIC`);
    await db.$executeRawUnsafe(`GRANT CONNECT ON DATABASE ${q} TO dineflow_app, dineflow_migrator`);
    console.log(`database ${dbName} ready — now run: prisma migrate deploy`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
