/**
 * Full happy path + security checks against a real PostgreSQL (CI service container).
 * Requires DATABASE_URL (dineflow_app) and MIGRATION_DATABASE_URL (dineflow_migrator) with migrations applied.
 */
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

const ADMIN_EMAIL = 'admin@e2e.test';
const ADMIN_PASSWORD = 'AdminPass123';
const uid = () => Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);

describe('DineFlow end-to-end flow', () => {
  let app: NestExpressApplication;
  let http: ReturnType<typeof request>;
  const migrator = new PrismaClient({ datasourceUrl: process.env.MIGRATION_DATABASE_URL });

  beforeAll(async () => {
    const hash = await argon2.hash(ADMIN_PASSWORD, { type: argon2.argon2id });
    await migrator.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT set_config('app.scope', 'platform', true)`);
      await tx.$executeRawUnsafe(
        `INSERT INTO users (id, restaurant_id, email, password_hash, full_name, role, is_active, created_at, updated_at)
         VALUES (gen_random_uuid(), NULL, $1, $2, 'E2E Admin', 'SUPER_ADMIN', true, now(), now())
         ON CONFLICT (email) DO NOTHING`,
        ADMIN_EMAIL, hash,
      );
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
    await migrator.$disconnect();
  });

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function onboard(adminToken: string, name: string) {
    const email = `owner-${uid()}@e2e.test`;
    const res = await http.post('/api/v1/admin/restaurants').set(bearer(adminToken)).send({
      name, ownerName: 'Owner', ownerEmail: email, ownerPassword: 'OwnerPass123', city: 'Lahore', planCode: 'STARTER',
    }).expect(201);
    const login = await http.post('/api/v1/auth/login').send({ email, password: 'OwnerPass123' }).expect(200);
    return { restaurant: res.body as { id: string; slug: string }, ownerToken: login.body.accessToken as string, email };
  }

  it('health check works', async () => {
    const res = await http.get('/api/v1/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  it('runs a complete dine-in visit', async () => {
    // ── platform admin onboards a restaurant ──
    const adminLogin = await http.post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }).expect(200);
    const adminToken = adminLogin.body.accessToken as string;
    expect(adminLogin.body.user.role).toBe('SUPER_ADMIN');
    const { restaurant, ownerToken } = await onboard(adminToken, `Karachi Grill ${uid()}`);

    // ── owner configures the restaurant ──
    await http.patch('/api/v1/restaurant').set(bearer(ownerToken))
      .send({ taxBp: 1600, serviceChargeBp: 500, primaryColor: '#B91C1C' }).expect(200);
    const cat = await http.post('/api/v1/menu/categories').set(bearer(ownerToken)).send({ name: 'BBQ' }).expect(201);
    const item = await http.post('/api/v1/menu/items').set(bearer(ownerToken)).send({
      categoryId: cat.body.id, name: 'Chicken Tikka', price: 80_000, isFeatured: true,
      options: [{ groupName: 'Extras', name: 'Raita', priceDelta: 10_000 }],
    }).expect(201);
    const drink = await http.post('/api/v1/menu/items').set(bearer(ownerToken)).send({
      categoryId: cat.body.id, name: 'Mint Margarita', price: 40_000,
    }).expect(201);
    const table = await http.post('/api/v1/tables').set(bearer(ownerToken)).send({ label: 'T1', area: 'Hall' }).expect(201);
    await http.post('/api/v1/offers').set(bearer(ownerToken)).send({
      title: '10% off next visit', discountType: 'PERCENT', discountValue: 1000, validDays: 30,
    }).expect(201);

    // ── staff accounts ──
    for (const [username, role] of [['chef', 'KITCHEN'], ['ali', 'WAITER']] as const) {
      await http.post('/api/v1/staff').set(bearer(ownerToken)).send({ fullName: username, username, role, password: 'StaffPass123' }).expect(201);
    }
    const kitchen = (await http.post('/api/v1/auth/staff-login').send({ restaurant: restaurant.slug, username: 'chef', password: 'StaffPass123' }).expect(200)).body.accessToken as string;
    const waiter = (await http.post('/api/v1/auth/staff-login').send({ restaurant: restaurant.slug, username: 'ali', password: 'StaffPass123' }).expect(200)).body.accessToken as string;

    // Kitchen cannot read finances; waiter cannot edit the menu.
    await http.get('/api/v1/reports/finance').set(bearer(kitchen)).expect(403);
    await http.post('/api/v1/menu/categories').set(bearer(waiter)).send({ name: 'X' }).expect(403);

    // ── customer scans the QR code ──
    const preview = await http.get(`/api/v1/public/tables/${table.body.qrToken}`).expect(200);
    expect(preview.body.menu.featured.map((i: { name: string }) => i.name)).toContain('Chicken Tikka');
    const join = await http.post(`/api/v1/public/tables/${table.body.qrToken}/session`).expect(200);
    const sessionToken = join.body.sessionToken as string;
    expect(sessionToken).toBeTruthy();
    const cust = { 'x-session-token': sessionToken };

    // A second phone at the same table joins the same session.
    const join2 = await http.post(`/api/v1/public/tables/${table.body.qrToken}/session`).expect(200);
    expect(join2.body.session.id).toBe(join.body.session.id);

    const raitaId = item.body.options[0].id as string;
    const clientRequestId = uid();
    const orderBody = {
      clientRequestId,
      items: [
        { menuItemId: item.body.id, quantity: 2, optionIds: [raitaId], note: 'extra spicy' },
        { menuItemId: drink.body.id, quantity: 1 },
      ],
    };
    const order = await http.post('/api/v1/public/session/orders').set(cust).send(orderBody).expect(201);
    expect(order.body.total).toBe(2 * 90_000 + 40_000);
    // Idempotent resend (double tap / retry on weak network).
    const again = await http.post('/api/v1/public/session/orders').set(cust).send(orderBody).expect(201);
    expect(again.body.id).toBe(order.body.id);

    // ── kitchen & waiter ──
    const board = await http.get('/api/v1/orders').set(bearer(kitchen)).expect(200);
    expect(board.body).toHaveLength(1);
    await http.patch(`/api/v1/orders/${order.body.id}/status`).set(bearer(kitchen)).send({ status: 'READY' }).expect(409); // cannot skip
    await http.patch(`/api/v1/orders/${order.body.id}/status`).set(bearer(kitchen)).send({ status: 'PREPARING' }).expect(200);
    await http.patch(`/api/v1/orders/${order.body.id}/status`).set(bearer(kitchen)).send({ status: 'READY' }).expect(200);
    await http.patch(`/api/v1/orders/${order.body.id}/status`).set(bearer(kitchen)).send({ status: 'SERVED' }).expect(409); // waiter's job
    await http.patch(`/api/v1/orders/${order.body.id}/status`).set(bearer(waiter)).send({ status: 'SERVED' }).expect(200);

    // ── bill ──
    await http.post('/api/v1/public/session/requests').set(cust).send({ type: 'REQUEST_BILL' }).expect(201);
    const requests = await http.get('/api/v1/requests').set(bearer(waiter)).expect(200);
    expect(requests.body.some((r: { type: string }) => r.type === 'REQUEST_BILL')).toBe(true);

    const session = await http.get('/api/v1/public/session').set(cust).expect(200);
    // subtotal 220 000; service 5% = 11 000; tax 16% of 231 000 = 36 960; total 267 960
    expect(session.body.bill).toMatchObject({ subtotal: 220_000, serviceCharge: 11_000, tax: 36_960, total: 267_960, balance: 267_960 });

    // ── digital payment, confirmed by staff ──
    const pay = await http.post('/api/v1/public/session/payments').set(cust).send({
      clientRequestId: uid(), method: 'JAZZCASH', reference: 'TXN123456', phone: '0300-1234567',
    }).expect(201);
    const pendingPayment = pay.body.bill.payments.find((p: { status: string }) => p.status === 'PENDING');
    expect(pendingPayment.amount).toBe(267_960);
    // Cannot pay twice while one is pending.
    await http.post('/api/v1/public/session/payments').set(cust).send({ clientRequestId: uid(), method: 'CASH' }).expect(409);

    const confirmed = await http.post(`/api/v1/payments/${pendingPayment.id}/confirm`).set(bearer(ownerToken)).send({}).expect(200);
    expect(confirmed.body.status).toBe('CLOSED');
    expect(confirmed.body.bill.settled).toBe(true);
    expect(confirmed.body.loyalty).toMatchObject({ phone: '03001234567', pointsEarned: 26, balance: 26 });
    expect(confirmed.body.loyalty.coupon.code).toMatch(/^DF-/);

    // Ordering on a closed visit is refused.
    await http.post('/api/v1/public/session/orders').set(cust).send({ ...orderBody, clientRequestId: uid() }).expect(409);

    // ── review ──
    await http.post('/api/v1/public/session/review').set(cust).send({ foodRating: 5, serviceRating: 2, serviceComment: 'slow' }).expect(201);
    await http.post('/api/v1/public/session/review').set(cust).send({ foodRating: 5, serviceRating: 5 }).expect(409);
    const reviews = await http.get('/api/v1/reviews').set(bearer(ownerToken)).expect(200);
    expect(reviews.body).toMatchObject({ count: 1, foodAverage: 5, serviceAverage: 2, lowRatings: 1 });

    // ── reports ──
    const daily = await http.get('/api/v1/reports/daily').set(bearer(ownerToken)).expect(200);
    expect(daily.body.revenue).toBe(267_960);
    expect(daily.body.byMethod.JAZZCASH).toBe(267_960);

    // ── next visit: coupon redemption + cash via waiter ──
    const visit2 = await http.post(`/api/v1/public/tables/${table.body.qrToken}/session`).expect(200);
    expect(visit2.body.session.id).not.toBe(join.body.session.id);
    const cust2 = { 'x-session-token': visit2.body.sessionToken as string };
    await http.post('/api/v1/public/session/orders').set(cust2).send({ clientRequestId: uid(), items: [{ menuItemId: drink.body.id, quantity: 2 }] }).expect(201);
    await http.post('/api/v1/public/session/coupon').set(cust2).send({ code: confirmed.body.loyalty.coupon.code, phone: '03009999999' }).expect(409); // wrong phone
    const withCoupon = await http.post('/api/v1/public/session/coupon').set(cust2).send({ code: confirmed.body.loyalty.coupon.code, phone: '03001234567' }).expect(201);
    expect(withCoupon.body.bill.discount).toBe(8_000);
    const cashReq = await http.post('/api/v1/public/session/payments').set(cust2).send({ clientRequestId: uid(), method: 'CASH' }).expect(201);
    const cashPayment = cashReq.body.bill.payments[0];
    const waiterAlerts = await http.get('/api/v1/requests').set(bearer(waiter)).expect(200);
    expect(waiterAlerts.body.find((r: { type: string }) => r.type === 'PAY_CASH').amount).toBe(cashPayment.amount);
    const closed2 = await http.post(`/api/v1/payments/${cashPayment.id}/confirm`).set(bearer(waiter)).send({ tendered: 100_000 }).expect(200);
    expect(closed2.body.status).toBe('CLOSED');
    expect(closed2.body.loyalty).toBeNull(); // cash earns no points

    // ── tenant isolation ──
    const other = await onboard(adminToken, `Other Diner ${uid()}`);
    const otherOrders = await http.get('/api/v1/orders?history=1').set(bearer(other.ownerToken)).expect(200);
    expect(otherOrders.body).toHaveLength(0);
    await http.patch(`/api/v1/orders/${order.body.id}/status`).set(bearer(other.ownerToken)).send({ status: 'CANCELLED', reason: 'x' }).expect(404);
    await http.get(`/api/v1/sessions/${join.body.session.id}`).set(bearer(other.ownerToken)).expect(404);
    const otherMenu = await http.get('/api/v1/menu').set(bearer(other.ownerToken)).expect(200);
    expect(otherMenu.body).toHaveLength(0);

    // ── suspension blocks sign-in ──
    await http.patch(`/api/v1/admin/restaurants/${other.restaurant.id}`).set(bearer(adminToken)).send({ isActive: false }).expect(200);
    const blocked = await http.post('/api/v1/auth/login').send({ email: other.email, password: 'OwnerPass123' }).expect(403);
    expect(blocked.body.code).toBe('RESTAURANT_SUSPENDED');
    // Restaurant owners can never reach platform endpoints.
    await http.get('/api/v1/admin/overview').set(bearer(ownerToken)).expect(403);
  });

  it('rejects requests without credentials', async () => {
    await http.get('/api/v1/orders').expect(401);
    await http.get('/api/v1/public/session').expect(401);
    await http.get('/api/v1/public/session').set('x-session-token', 'forged.token.value').expect(401);
  });
});
