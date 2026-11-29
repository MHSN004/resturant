-- ═══════════════════════════════════════════════════════════════════════════
--  Integrity + Row-Level Security layer. Runs as dineflow_migrator (schema owner).
--   1  Preconditions
--   2  Tenant-context helpers
--   3  CHECK constraints
--   4  Partial unique indexes
--   5  Append-only audit log
--   6  Row-Level Security
--   7  Privileges for the runtime role
--   8  Default subscription plans (placeholder prices, editable by the super admin)
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. Preconditions ──────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dineflow_app') THEN
    RAISE EXCEPTION 'Role dineflow_app does not exist. Run docker/postgres/init (or scripts/bootstrap-db.cjs) first.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dineflow_app' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'dineflow_app must be NOSUPERUSER and NOBYPASSRLS, otherwise RLS is void.';
  END IF;
END $$;

-- ─── 2. Tenant-context helpers ─────────────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS app;
GRANT USAGE ON SCHEMA app TO dineflow_app;

-- Fail-closed: unset / empty context => NULL => `restaurant_id = NULL` matches no rows.
CREATE OR REPLACE FUNCTION app.current_restaurant_id() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT NULLIF(current_setting('app.current_restaurant_id', true), '')::uuid $$;

-- Platform scope: set only by PrismaService.withPlatform() (auth lookups, QR resolution, super admin).
CREATE OR REPLACE FUNCTION app.is_platform() RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT COALESCE(current_setting('app.scope', true), '') = 'platform' $$;

-- ─── 3. CHECK constraints ──────────────────────────────────────────────────
ALTER TABLE subscription_plans
  ADD CONSTRAINT plans_limits_chk CHECK (price_monthly >= 0 AND max_tables > 0 AND max_staff > 0);

ALTER TABLE restaurants
  ADD CONSTRAINT restaurants_bp_chk     CHECK (tax_bp BETWEEN 0 AND 10000 AND service_charge_bp BETWEEN 0 AND 10000),
  ADD CONSTRAINT restaurants_colors_chk CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$' AND accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  ADD CONSTRAINT restaurants_loyalty_chk CHECK (points_per_100 >= 0 AND point_value_paisa >= 0),
  ADD CONSTRAINT restaurants_slug_chk   CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$');

ALTER TABLE users
  ADD CONSTRAINT users_super_admin_scope_chk CHECK ((role = 'SUPER_ADMIN') = (restaurant_id IS NULL)),
  ADD CONSTRAINT users_login_chk CHECK (
    (role IN ('SUPER_ADMIN', 'OWNER') AND email IS NOT NULL)
    OR (role IN ('MANAGER', 'KITCHEN', 'WAITER') AND username IS NOT NULL)
  );

ALTER TABLE menu_items        ADD CONSTRAINT menu_items_price_chk CHECK (price >= 0);
ALTER TABLE menu_item_options ADD CONSTRAINT menu_options_price_chk CHECK (price_delta >= 0);
ALTER TABLE dining_tables     ADD CONSTRAINT tables_seats_chk CHECK (seats BETWEEN 1 AND 100);

ALTER TABLE table_sessions
  ADD CONSTRAINT sessions_closed_chk CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL));

ALTER TABLE order_items
  ADD CONSTRAINT order_items_qty_chk    CHECK (quantity BETWEEN 1 AND 99),
  ADD CONSTRAINT order_items_prices_chk CHECK (unit_price >= 0 AND options_total >= 0);

ALTER TABLE bill_discounts
  ADD CONSTRAINT discounts_value_chk CHECK (value >= 0 AND (type <> 'PERCENT' OR value <= 10000));

ALTER TABLE payments
  ADD CONSTRAINT payments_amount_chk    CHECK (amount > 0 AND (tendered IS NULL OR tendered >= amount)),
  ADD CONSTRAINT payments_confirmed_chk CHECK ((status = 'CONFIRMED') = (confirmed_at IS NOT NULL));

ALTER TABLE reviews
  ADD CONSTRAINT reviews_ratings_chk CHECK (food_rating BETWEEN 1 AND 5 AND service_rating BETWEEN 1 AND 5);

ALTER TABLE customers
  ADD CONSTRAINT customers_phone_chk  CHECK (phone ~ '^03[0-9]{9}$'),
  ADD CONSTRAINT customers_points_chk CHECK (points_balance >= 0 AND visits >= 0 AND total_spent >= 0);

ALTER TABLE loyalty_transactions
  ADD CONSTRAINT loyalty_points_chk CHECK (points <> 0);

ALTER TABLE offers
  ADD CONSTRAINT offers_value_chk CHECK (
    discount_value > 0 AND (discount_type <> 'PERCENT' OR discount_value <= 10000)
    AND min_bill_amount >= 0 AND (max_discount IS NULL OR max_discount > 0) AND valid_days BETWEEN 1 AND 365
  );

ALTER TABLE expenses ADD CONSTRAINT expenses_amount_chk CHECK (amount > 0);

-- ─── 4. Partial unique indexes ─────────────────────────────────────────────
-- Business rule 1: at most one open (not CLOSED) session per table.
CREATE UNIQUE INDEX table_sessions_one_open_per_table ON table_sessions (table_id) WHERE status <> 'CLOSED';

-- One open service request of each type per session (repeat taps do not spam the waiter).
CREATE UNIQUE INDEX service_requests_one_open_per_type
  ON service_requests (session_id, type) WHERE status <> 'DONE';

-- ─── 5. Append-only audit log ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION app.reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '42501'; END $$;

CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- ─── 6. Row-Level Security ─────────────────────────────────────────────────
-- Tenant tables: visible only inside the current restaurant's context (or platform scope).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'menu_categories', 'menu_items', 'menu_item_options', 'dining_tables', 'table_sessions', 'orders', 'order_items',
    'bill_discounts', 'payments', 'service_requests', 'reviews', 'customers', 'loyalty_transactions', 'offers',
    'coupons', 'expenses', 'users', 'refresh_tokens', 'audit_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (restaurant_id = app.current_restaurant_id() OR app.is_platform()) '
      'WITH CHECK (restaurant_id = app.current_restaurant_id() OR app.is_platform())', t);
  END LOOP;
END $$;

ALTER TABLE restaurants ENABLE ROW LEVEL SECURITY;
ALTER TABLE restaurants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON restaurants
  USING (id = app.current_restaurant_id() OR app.is_platform())
  WITH CHECK (id = app.current_restaurant_id() OR app.is_platform());

-- subscription_plans is platform reference data (no tenant column): readable by everyone, written by the super admin.

-- ─── 7. Privileges ─────────────────────────────────────────────────────────
GRANT USAGE ON SCHEMA public TO dineflow_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dineflow_app;
DO $$
BEGIN
  -- Absent in Prisma's shadow database (drift check), present in real deployments.
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON TABLE _prisma_migrations FROM dineflow_app;
  END IF;
END $$;
REVOKE UPDATE, DELETE ON TABLE audit_logs FROM dineflow_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dineflow_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO dineflow_app;

-- ─── 8. Default plans (prices in paisa; change them from the super admin screen) ───
INSERT INTO subscription_plans (id, code, name, price_monthly, max_tables, max_staff, sort_order, updated_at) VALUES
  (gen_random_uuid(), 'TRIAL',   'Free trial (14 days)',       0, 10,  5, 0, now()),
  (gen_random_uuid(), 'STARTER', 'Starter',               499900, 15, 10, 1, now()),
  (gen_random_uuid(), 'GROWTH',  'Growth',                999900, 50, 30, 2, now()),
  (gen_random_uuid(), 'PRO',     'Pro',                  1999900, 200, 100, 3, now())
ON CONFLICT (code) DO NOTHING;
