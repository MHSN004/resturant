/**
 * Creates the platform operator (SUPER_ADMIN) login. Idempotent and safe to run on every deploy.
 *
 *   SUPER_ADMIN_EMAIL=you@example.com  SUPER_ADMIN_PASSWORD=...   (set in Railway, never committed)
 *   optional: SUPER_ADMIN_NAME="Your Name"
 *             SUPER_ADMIN_RESET_PASSWORD=true   -> replaces the password of an existing admin once
 *
 * An existing account is left untouched unless SUPER_ADMIN_RESET_PASSWORD=true. The password is never printed.
 * Runs as the schema owner (MIGRATION_DATABASE_URL) and enters platform scope for the insert, because
 * row-level security applies to the users table.
 */
const { PrismaClient } = require('@prisma/client');
const argon2 = require('argon2');

const email = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
const password = process.env.SUPER_ADMIN_PASSWORD || '';
const name = (process.env.SUPER_ADMIN_NAME || 'Platform Admin').trim();
const reset = process.env.SUPER_ADMIN_RESET_PASSWORD === 'true';
const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;

function fail(msg) { console.error(`create-super-admin: ${msg}`); process.exit(1); }

if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('SUPER_ADMIN_EMAIL is missing or invalid');
if (password.length < 12 || password.length > 128 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
  fail('SUPER_ADMIN_PASSWORD must be 12-128 characters with a lowercase letter, an uppercase letter and a digit');
}
if (!url) fail('no database URL');

async function main() {
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    const hash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: Number(process.env.ARGON2_MEMORY_KIB || 19456),
      timeCost: Number(process.env.ARGON2_TIME_COST || 2),
      parallelism: 1,
    });
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT set_config('app.scope', 'platform', true)`);
      const rows = await tx.$queryRawUnsafe('SELECT id, role FROM users WHERE email = $1', email);
      if (rows.length) {
        if (rows[0].role !== 'SUPER_ADMIN') fail('that email already belongs to a restaurant user; choose another email');
        if (!reset) { console.log('create-super-admin: admin already exists (unchanged)'); return; }
        await tx.$executeRawUnsafe(
          'UPDATE users SET password_hash = $1, is_active = true, failed_login_count = 0, locked_until = NULL, updated_at = now() WHERE id = $2::uuid',
          hash, rows[0].id,
        );
        await tx.$executeRawUnsafe('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1::uuid AND revoked_at IS NULL', rows[0].id);
        console.log('create-super-admin: password reset; remove SUPER_ADMIN_RESET_PASSWORD now');
        return;
      }
      await tx.$executeRawUnsafe(
        `INSERT INTO users (id, restaurant_id, email, password_hash, full_name, role, is_active, created_at, updated_at)
         VALUES (gen_random_uuid(), NULL, $1, $2, $3, 'SUPER_ADMIN', true, now(), now())`,
        email, hash, name,
      );
      console.log('create-super-admin: admin created');
    });
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => fail(e && e.message ? e.message.split('\n').slice(-3).join(' ') : String(e)));
