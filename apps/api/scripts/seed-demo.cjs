/**
 * Demo data for local development and sales demos. Idempotent: does nothing if the demo restaurant exists.
 *   pnpm db:seed
 * Creates restaurant "Demo Bistro" (code: demo-bistro) with:
 *   owner   owner@demo.test / DemoOwner123          (email sign-in)
 *   manager demo-bistro / manager / DemoStaff123    (staff sign-in)
 *   kitchen demo-bistro / chef    / DemoStaff123
 *   waiter  demo-bistro / waiter  / DemoStaff123
 * Also creates the SUPER_ADMIN from SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD when set.
 * Runs as the schema owner (MIGRATION_DATABASE_URL) in platform scope.
 */
const { PrismaClient } = require('@prisma/client');
const argon2 = require('argon2');
const { randomBytes } = require('crypto');

const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
const qr = () => randomBytes(16).toString('base64url');
const hash = (pw) => argon2.hash(pw, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });

const MENU = [
  ['Starters', [
    ['Chicken Corn Soup', 45000, 'Classic, served hot', false],
    ['Dynamite Prawns', 120000, 'Crispy prawns in spicy mayo', true],
    ['Loaded Fries', 65000, 'Cheese, jalapeños and sauce', false],
  ]],
  ['BBQ & Karahi', [
    ['Chicken Tikka', 80000, 'Charcoal grilled quarter', true],
    ['Seekh Kebab (4 pcs)', 90000, 'Beef, served with chutney', false],
    ['Chicken Karahi', 160000, 'Half / full, with naan on the side', true],
  ]],
  ['Burgers', [
    ['Zinger Burger', 75000, 'Crispy fillet, lettuce, mayo', false],
    ['Smash Beef Burger', 110000, 'Double patty, cheese', true],
  ]],
  ['Drinks', [
    ['Mint Margarita', 40000, null, false],
    ['Fresh Lime', 30000, null, false],
    ['Doodh Patti Chai', 15000, null, false],
  ]],
];

async function main() {
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT set_config('app.scope', 'platform', true)`);

      const adminEmail = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
      if (adminEmail && process.env.SUPER_ADMIN_PASSWORD) {
        const exists = await tx.user.findUnique({ where: { email: adminEmail } });
        if (!exists) {
          await tx.user.create({ data: { email: adminEmail, fullName: 'Platform Admin', role: 'SUPER_ADMIN', passwordHash: await hash(process.env.SUPER_ADMIN_PASSWORD) } });
          console.log(`seed: super admin ${adminEmail} created`);
        }
      }

      if (await tx.restaurant.findUnique({ where: { slug: 'demo-bistro' } })) {
        console.log('seed: demo restaurant already exists (unchanged)');
        return;
      }
      const plan = await tx.subscriptionPlan.findUnique({ where: { code: 'GROWTH' } });
      const r = await tx.restaurant.create({
        data: {
          name: 'Demo Bistro', slug: 'demo-bistro', city: 'Lahore', phone: '03001234567', taxBp: 1600, serviceChargeBp: 500,
          primaryColor: '#0F766E', accentColor: '#F59E0B',
          paymentInstructions: 'JazzCash / Easypaisa: 0300-1234567 (Demo Bistro). Bank: Meezan 0101-0101010101.',
          planId: plan ? plan.id : null,
          subscriptionEndsAt: new Date(Date.now() + 365 * 86400000),
        },
      });
      const staffHash = await hash('DemoStaff123');
      await tx.user.create({ data: { restaurantId: r.id, email: 'owner@demo.test', fullName: 'Demo Owner', role: 'OWNER', passwordHash: await hash('DemoOwner123') } });
      for (const [username, fullName, role] of [['manager', 'Sana (Manager)', 'MANAGER'], ['chef', 'Bilal (Kitchen)', 'KITCHEN'], ['waiter', 'Ali (Waiter)', 'WAITER']]) {
        await tx.user.create({ data: { restaurantId: r.id, username, fullName, role, passwordHash: staffHash } });
      }
      let sort = 0;
      for (const [catName, items] of MENU) {
        const cat = await tx.menuCategory.create({ data: { restaurantId: r.id, name: catName, sortOrder: sort++ } });
        let i = 0;
        for (const [name, price, description, featured] of items) {
          const item = await tx.menuItem.create({
            data: { restaurantId: r.id, categoryId: cat.id, name, price, description, isFeatured: featured, sortOrder: i++ },
          });
          if (name === 'Chicken Karahi') {
            await tx.menuItemOption.createMany({ data: [
              { restaurantId: r.id, menuItemId: item.id, groupName: 'Size', name: 'Full (+Rs 1,400)', priceDelta: 140000, sortOrder: 0 },
              { restaurantId: r.id, menuItemId: item.id, groupName: 'Extras', name: 'Extra naan', priceDelta: 5000, sortOrder: 1 },
            ] });
          }
          if (name.includes('Burger')) {
            await tx.menuItemOption.createMany({ data: [
              { restaurantId: r.id, menuItemId: item.id, groupName: 'Extras', name: 'Extra cheese', priceDelta: 10000, sortOrder: 0 },
              { restaurantId: r.id, menuItemId: item.id, groupName: 'Extras', name: 'Make it a meal', priceDelta: 35000, sortOrder: 1 },
            ] });
          }
        }
      }
      for (let n = 1; n <= 8; n++) {
        await tx.diningTable.create({ data: { restaurantId: r.id, label: `T${n}`, area: n <= 5 ? 'Hall' : 'Terrace', seats: 4, qrToken: qr() } });
      }
      await tx.offer.create({
        data: { restaurantId: r.id, title: '10% off your next visit', description: 'Valid on bills above Rs 1,000', discountType: 'PERCENT', discountValue: 1000, minBillAmount: 100000, maxDiscount: 50000, validDays: 30 },
      });
      const t1 = await tx.diningTable.findFirst({ where: { restaurantId: r.id, label: 'T1' } });
      console.log(`seed: demo restaurant created. Customer menu for T1: ${process.env.APP_WEB_URL || 'http://localhost:3000'}/t/${t1.qrToken}`);
    });
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
