import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  ErrorCode, PAYMENT_METHODS,
  type DailyReport, type FinanceReport, type MenuCategoryView, type PaymentMethod, type RestaurantSettings, type TableView,
} from '@dineflow/shared';
import { newQrToken, PasswordService } from '../auth/crypto.services';
import { apiError, badRequest, conflict, forbidden, notFound } from '../common/http-errors';
import { eachDay, pktDateString, pktDayRange } from '../common/time';
import type { StaffPrincipal } from '../common/types/auth.types';
import { AuditAction, AuditService } from '../core.module';
import { toMenuItemView } from '../dining/session.service';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.module';
import type {
  AvailabilityDto, BulkTablesDto, CategoryDto, CreateStaffDto, ExpenseDto, MenuItemDto, OfferDto, TableDto,
  UpdateCategoryDto, UpdateMenuItemDto, UpdateOfferDto, UpdateRestaurantDto, UpdateStaffDto, UpdateTableDto,
} from './management.dto';

const settingsSelect = {
  id: true, name: true, slug: true, logoUrl: true, primaryColor: true, accentColor: true, phone: true, email: true,
  address: true, city: true, taxBp: true, serviceChargeBp: true, paymentTiming: true, requireWaiterToOpen: true,
  loyaltyEnabled: true, pointsPer100: true, pointValuePaisa: true, paymentInstructions: true, isActive: true, subscriptionEndsAt: true,
  plan: { select: { name: true, maxTables: true, maxStaff: true } },
} satisfies Prisma.RestaurantSelect;
type SettingsRow = Prisma.RestaurantGetPayload<{ select: typeof settingsSelect }>;

const toSettings = (r: SettingsRow): RestaurantSettings => ({
  id: r.id, name: r.name, slug: r.slug, logoUrl: r.logoUrl, primaryColor: r.primaryColor, accentColor: r.accentColor,
  phone: r.phone, email: r.email, address: r.address, city: r.city, taxBp: r.taxBp, serviceChargeBp: r.serviceChargeBp,
  paymentTiming: r.paymentTiming, requireWaiterToOpen: r.requireWaiterToOpen, loyaltyEnabled: r.loyaltyEnabled,
  pointsPer100: r.pointsPer100, pointValuePaisa: r.pointValuePaisa, paymentInstructions: r.paymentInstructions, isActive: r.isActive, planName: r.plan?.name ?? null,
  subscriptionEndsAt: r.subscriptionEndsAt ? r.subscriptionEndsAt.toISOString() : null,
});

const menuItemSelect = {
  id: true, categoryId: true, name: true, description: true, price: true, imageUrl: true, isAvailable: true,
  isFeatured: true, sortOrder: true,
  options: { orderBy: [{ groupName: 'asc' }, { sortOrder: 'asc' }], select: { id: true, groupName: true, name: true, priceDelta: true } },
} satisfies Prisma.MenuItemSelect;

const staffSelect = {
  id: true, fullName: true, username: true, email: true, role: true, phone: true, isActive: true, lastLoginAt: true, createdAt: true,
} satisfies Prisma.UserSelect;

@Injectable()
export class ManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  private tenant<T>(s: StaffPrincipal, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.withTenant(s.restaurantId, fn);
  }

  /** Staff may change settings but not after the subscription ended (soft restriction, rule 9). */
  private async assertWritable(tx: Tx): Promise<void> {
    const r = await tx.restaurant.findFirstOrThrow({ select: { isActive: true, subscriptionEndsAt: true } });
    if (!r.isActive) throw forbidden('This restaurant is suspended', ErrorCode.RESTAURANT_SUSPENDED);
    if (r.subscriptionEndsAt && r.subscriptionEndsAt <= new Date()) {
      throw apiError(HttpStatus.PAYMENT_REQUIRED, ErrorCode.SUBSCRIPTION_EXPIRED, 'Your subscription has expired. Renew it to make changes.');
    }
  }

  // ───────────── settings ─────────────
  getSettings(s: StaffPrincipal): Promise<RestaurantSettings> {
    return this.tenant(s, async (tx) => toSettings(await tx.restaurant.findUniqueOrThrow({ where: { id: s.restaurantId }, select: settingsSelect })));
  }

  updateSettings(s: StaffPrincipal, dto: UpdateRestaurantDto): Promise<RestaurantSettings> {
    return this.tenant(s, async (tx) => {
      const r = await tx.restaurant.update({ where: { id: s.restaurantId }, data: dto, select: settingsSelect });
      await this.audit.record(tx, {
        restaurantId: s.restaurantId, userId: s.userId, action: AuditAction.SETTINGS_UPDATED, entityType: 'restaurant', entityId: s.restaurantId, data: dto,
      });
      return toSettings(r);
    });
  }

  // ───────────── menu ─────────────
  menu(s: StaffPrincipal): Promise<MenuCategoryView[]> {
    return this.tenant(s, async (tx) => {
      const cats = await tx.menuCategory.findMany({
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: {
          id: true, name: true, sortOrder: true, isActive: true,
          items: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: menuItemSelect },
        },
      });
      return cats.map((c) => ({ ...c, items: c.items.map(toMenuItemView) }));
    });
  }

  createCategory(s: StaffPrincipal, dto: CategoryDto) {
    return this.tenant(s, async (tx) => {
      await this.assertWritable(tx);
      return tx.menuCategory.create({ data: { ...dto, restaurantId: s.restaurantId } });
    });
  }

  updateCategory(s: StaffPrincipal, id: string, dto: UpdateCategoryDto) {
    return this.tenant(s, async (tx) => {
      await this.mustExist(tx.menuCategory.findUnique({ where: { id }, select: { id: true } }), 'Category');
      return tx.menuCategory.update({ where: { id }, data: dto });
    });
  }

  deleteCategory(s: StaffPrincipal, id: string) {
    return this.tenant(s, async (tx) => {
      await this.mustExist(tx.menuCategory.findUnique({ where: { id }, select: { id: true } }), 'Category');
      const items = await tx.menuItem.count({ where: { categoryId: id, isActive: true } });
      if (items > 0) throw conflict(ErrorCode.CONFLICT, 'Move or delete the items in this category first');
      const used = await tx.menuItem.count({ where: { categoryId: id } });
      if (used > 0) return tx.menuCategory.update({ where: { id }, data: { isActive: false } });
      return tx.menuCategory.delete({ where: { id } });
    });
  }

  createItem(s: StaffPrincipal, dto: MenuItemDto) {
    return this.tenant(s, async (tx) => {
      await this.assertWritable(tx);
      await this.mustExist(tx.menuCategory.findUnique({ where: { id: dto.categoryId }, select: { id: true } }), 'Category');
      const { options, ...data } = dto;
      const item = await tx.menuItem.create({
        data: {
          ...data,
          restaurantId: s.restaurantId,
          options: options?.length
            ? { create: options.map((o, i) => ({ ...o, sortOrder: i, restaurantId: s.restaurantId })) }
            : undefined,
        },
        select: menuItemSelect,
      });
      return toMenuItemView(item);
    });
  }

  updateItem(s: StaffPrincipal, id: string, dto: UpdateMenuItemDto) {
    return this.tenant(s, async (tx) => {
      await this.mustExist(tx.menuItem.findFirst({ where: { id, isActive: true }, select: { id: true } }), 'Menu item');
      if (dto.categoryId) await this.mustExist(tx.menuCategory.findUnique({ where: { id: dto.categoryId }, select: { id: true } }), 'Category');
      const { options, ...data } = dto;
      if (options) {
        await tx.menuItemOption.deleteMany({ where: { menuItemId: id } });
        if (options.length) {
          await tx.menuItemOption.createMany({
            data: options.map((o, i) => ({ ...o, sortOrder: i, menuItemId: id, restaurantId: s.restaurantId })),
          });
        }
      }
      const item = await tx.menuItem.update({ where: { id }, data, select: menuItemSelect });
      return toMenuItemView(item);
    });
  }

  /** Soft delete: past orders keep their snapshot; the item disappears from the menu. */
  deleteItem(s: StaffPrincipal, id: string) {
    return this.tenant(s, async (tx) => {
      await this.mustExist(tx.menuItem.findUnique({ where: { id }, select: { id: true } }), 'Menu item');
      await tx.menuItem.update({ where: { id }, data: { isActive: false, isAvailable: false } });
      return { ok: true };
    });
  }

  /** FR-K3: mark an item sold out / back in stock. Pushed live to menus. */
  async setAvailability(s: StaffPrincipal, id: string, dto: AvailabilityDto) {
    const item = await this.tenant(s, async (tx) => {
      await this.mustExist(tx.menuItem.findFirst({ where: { id, isActive: true }, select: { id: true } }), 'Menu item');
      return tx.menuItem.update({ where: { id }, data: { isAvailable: dto.isAvailable }, select: menuItemSelect });
    });
    this.realtime.toStaff(s.restaurantId, 'menu.item.updated', { itemId: id, isAvailable: dto.isAvailable });
    return toMenuItemView(item);
  }

  // ───────────── tables ─────────────
  tables(s: StaffPrincipal): Promise<TableView[]> {
    return this.tenant(s, async (tx) => {
      const rows = await tx.diningTable.findMany({
        orderBy: [{ area: 'asc' }, { label: 'asc' }],
        include: { sessions: { where: { status: { not: 'CLOSED' } }, select: { id: true, status: true, openedAt: true }, take: 1 } },
      });
      return rows.map((t) => {
        const open = t.sessions[0];
        return {
          id: t.id, label: t.label, area: t.area, seats: t.seats, qrToken: t.qrToken, isActive: t.isActive,
          sessionId: open?.id ?? null, sessionStatus: open?.status ?? null, openedAt: open ? open.openedAt.toISOString() : null,
        };
      });
    });
  }

  private async assertTableLimit(tx: Tx, adding: number): Promise<void> {
    const r = await tx.restaurant.findFirstOrThrow({ select: { plan: { select: { maxTables: true, name: true } } } });
    if (!r.plan) return;
    const count = await tx.diningTable.count({ where: { isActive: true } });
    if (count + adding > r.plan.maxTables) {
      throw conflict(ErrorCode.PLAN_LIMIT_REACHED, `Your ${r.plan.name} plan allows ${r.plan.maxTables} tables. Upgrade to add more.`);
    }
  }

  createTable(s: StaffPrincipal, dto: TableDto) {
    return this.tenant(s, async (tx) => {
      await this.assertWritable(tx);
      await this.assertTableLimit(tx, 1);
      return tx.diningTable.create({ data: { ...dto, restaurantId: s.restaurantId, qrToken: newQrToken() } });
    });
  }

  bulkCreateTables(s: StaffPrincipal, dto: BulkTablesDto) {
    if (dto.to < dto.from) throw badRequest('"to" must be greater than or equal to "from"');
    if (dto.to - dto.from >= 100) throw badRequest('Create at most 100 tables at once');
    return this.tenant(s, async (tx) => {
      await this.assertWritable(tx);
      const labels = Array.from({ length: dto.to - dto.from + 1 }, (_, i) => `${dto.prefix}${dto.from + i}`);
      const existing = new Set((await tx.diningTable.findMany({ where: { label: { in: labels } }, select: { label: true } })).map((t) => t.label));
      const fresh = labels.filter((l) => !existing.has(l));
      await this.assertTableLimit(tx, fresh.length);
      await tx.diningTable.createMany({
        data: fresh.map((label) => ({ label, area: dto.area ?? null, seats: dto.seats ?? 4, restaurantId: s.restaurantId, qrToken: newQrToken() })),
      });
      return { created: fresh.length, skipped: labels.length - fresh.length };
    });
  }

  updateTable(s: StaffPrincipal, id: string, dto: UpdateTableDto) {
    return this.tenant(s, async (tx) => {
      const t = await this.mustExist(tx.diningTable.findUnique({ where: { id }, select: { id: true, isActive: true } }), 'Table');
      if (dto.isActive === true && !t.isActive) await this.assertTableLimit(tx, 1);
      return tx.diningTable.update({ where: { id }, data: dto });
    });
  }

  /** Invalidates the printed QR code (e.g. copied or damaged). */
  regenerateQr(s: StaffPrincipal, id: string) {
    return this.tenant(s, async (tx) => {
      await this.mustExist(tx.diningTable.findUnique({ where: { id }, select: { id: true } }), 'Table');
      const t = await tx.diningTable.update({ where: { id }, data: { qrToken: newQrToken() } });
      await this.audit.record(tx, {
        restaurantId: s.restaurantId, userId: s.userId, action: AuditAction.QR_REGENERATED, entityType: 'dining_table', entityId: id,
      });
      return t;
    });
  }

  // ───────────── staff ─────────────
  staff(s: StaffPrincipal) {
    return this.tenant(s, (tx) => tx.user.findMany({ orderBy: [{ role: 'asc' }, { fullName: 'asc' }], select: staffSelect }));
  }

  /** Owners create any staff role; managers create kitchen and waiter accounts only. */
  private assertCanManageRole(s: StaffPrincipal, role: string): void {
    if (role === 'MANAGER' && s.role !== 'OWNER') throw forbidden('Only the owner can manage manager accounts');
  }

  async createStaff(s: StaffPrincipal, dto: CreateStaffDto) {
    this.assertCanManageRole(s, dto.role);
    const passwordHash = await this.passwords.hash(dto.password);
    return this.tenant(s, async (tx) => {
      await this.assertWritable(tx);
      const r = await tx.restaurant.findFirstOrThrow({ select: { plan: { select: { maxStaff: true, name: true } } } });
      if (r.plan) {
        const count = await tx.user.count({ where: { isActive: true, role: { in: ['MANAGER', 'KITCHEN', 'WAITER'] } } });
        if (count >= r.plan.maxStaff) {
          throw conflict(ErrorCode.PLAN_LIMIT_REACHED, `Your ${r.plan.name} plan allows ${r.plan.maxStaff} staff accounts. Upgrade to add more.`);
        }
      }
      const user = await tx.user.create({
        data: { restaurantId: s.restaurantId, fullName: dto.fullName, username: dto.username, role: dto.role, phone: dto.phone ?? null, passwordHash },
        select: staffSelect,
      });
      await this.audit.record(tx, {
        restaurantId: s.restaurantId, userId: s.userId, action: AuditAction.STAFF_CREATED, entityType: 'user', entityId: user.id,
        data: { username: dto.username, role: dto.role },
      });
      return user;
    });
  }

  async updateStaff(s: StaffPrincipal, id: string, dto: UpdateStaffDto) {
    const passwordHash = dto.password ? await this.passwords.hash(dto.password) : undefined;
    return this.tenant(s, async (tx) => {
      const target = await this.mustExist(tx.user.findUnique({ where: { id }, select: { id: true, role: true } }), 'Staff member');
      if (target.role === 'OWNER') throw forbidden('The owner account cannot be changed here');
      if (id === s.userId) throw forbidden('You cannot change your own account here');
      this.assertCanManageRole(s, target.role);
      if (dto.role) this.assertCanManageRole(s, dto.role);
      const user = await tx.user.update({
        where: { id },
        data: {
          fullName: dto.fullName, role: dto.role, isActive: dto.isActive, phone: dto.phone,
          ...(passwordHash ? { passwordHash, failedLoginCount: 0, lockedUntil: null } : {}),
        },
        select: staffSelect,
      });
      if (dto.isActive === false || passwordHash) {
        await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      await this.audit.record(tx, {
        restaurantId: s.restaurantId, userId: s.userId, action: AuditAction.STAFF_UPDATED, entityType: 'user', entityId: id,
        data: { ...dto, password: dto.password ? '[changed]' : undefined },
      });
      return user;
    });
  }

  // ───────────── offers & customers ─────────────
  offers(s: StaffPrincipal) {
    return this.tenant(s, async (tx) => {
      const rows = await tx.offer.findMany({ orderBy: { createdAt: 'desc' }, include: { _count: { select: { coupons: true } } } });
      const redeemed = await tx.coupon.groupBy({ by: ['offerId'], where: { status: 'REDEEMED' }, _count: { _all: true } });
      const map = new Map(redeemed.map((r) => [r.offerId, r._count._all]));
      return rows.map(({ _count, ...o }) => ({ ...o, issued: _count.coupons, redeemed: map.get(o.id) ?? 0 }));
    });
  }

  createOffer(s: StaffPrincipal, dto: OfferDto) {
    if (dto.discountType === 'PERCENT' && dto.discountValue > 10_000) throw badRequest('Percentage cannot exceed 100%');
    return this.tenant(s, async (tx) => {
      await this.assertWritable(tx);
      return tx.offer.create({ data: { ...dto, restaurantId: s.restaurantId } });
    });
  }

  updateOffer(s: StaffPrincipal, id: string, dto: UpdateOfferDto) {
    return this.tenant(s, async (tx) => {
      await this.mustExist(tx.offer.findUnique({ where: { id }, select: { id: true } }), 'Offer');
      return tx.offer.update({ where: { id }, data: dto });
    });
  }

  customers(s: StaffPrincipal, search?: string) {
    return this.tenant(s, (tx) =>
      tx.customer.findMany({
        where: search ? { OR: [{ phone: { contains: search } }, { name: { contains: search, mode: 'insensitive' } }] } : undefined,
        orderBy: [{ lastVisitAt: { sort: 'desc', nulls: 'last' } }],
        take: 200,
        select: { id: true, phone: true, name: true, pointsBalance: true, visits: true, totalSpent: true, lastVisitAt: true },
      }),
    );
  }

  // ───────────── expenses ─────────────
  expenses(s: StaffPrincipal, from: string, to: string) {
    if (from > to) throw badRequest('"from" must not be after "to"');
    return this.tenant(s, (tx) =>
      tx.expense.findMany({
        where: { spentOn: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
        orderBy: [{ spentOn: 'desc' }, { createdAt: 'desc' }],
        take: 1000,
      }),
    );
  }

  createExpense(s: StaffPrincipal, dto: ExpenseDto) {
    return this.tenant(s, async (tx) => {
      const e = await tx.expense.create({
        data: { restaurantId: s.restaurantId, category: dto.category, amount: dto.amount, spentOn: new Date(`${dto.spentOn}T00:00:00Z`), note: dto.note ?? null, createdById: s.userId },
      });
      await this.audit.record(tx, {
        restaurantId: s.restaurantId, userId: s.userId, action: AuditAction.EXPENSE_CREATED, entityType: 'expense', entityId: e.id, data: dto,
      });
      return e;
    });
  }

  deleteExpense(s: StaffPrincipal, id: string) {
    return this.tenant(s, async (tx) => {
      const e = await this.mustExist(tx.expense.findUnique({ where: { id } }), 'Expense');
      await tx.expense.delete({ where: { id } });
      await this.audit.record(tx, {
        restaurantId: s.restaurantId, userId: s.userId, action: AuditAction.EXPENSE_DELETED, entityType: 'expense', entityId: id,
        data: { category: e.category, amount: e.amount, spentOn: e.spentOn.toISOString().slice(0, 10) },
      });
      return { ok: true };
    });
  }

  // ───────────── reports ─────────────
  private emptyByMethod(): Record<PaymentMethod, number> {
    return Object.fromEntries(PAYMENT_METHODS.map((m) => [m, 0])) as Record<PaymentMethod, number>;
  }

  /** FR-M7: today's activity (PKT day). */
  daily(s: StaffPrincipal, date = pktDateString()): Promise<DailyReport> {
    const { start, end } = pktDayRange(date);
    return this.tenant(s, async (tx) => {
      const [payments, orders, items, openTables] = await Promise.all([
        tx.payment.findMany({
          where: { status: 'CONFIRMED', confirmedAt: { gte: start, lt: end } },
          select: { amount: true, method: true, confirmedById: true, confirmedBy: { select: { fullName: true } } },
        }),
        tx.order.count({ where: { placedAt: { gte: start, lt: end }, status: { not: 'CANCELLED' } } }),
        tx.orderItem.findMany({
          where: { status: 'ACTIVE', order: { placedAt: { gte: start, lt: end }, status: { not: 'CANCELLED' } } },
          select: { name: true, quantity: true, unitPrice: true, optionsTotal: true },
        }),
        tx.tableSession.count({ where: { status: { not: 'CLOSED' } } }),
      ]);
      const byMethod = this.emptyByMethod();
      const cash = new Map<string, { userId: string; name: string; amount: number }>();
      for (const p of payments) {
        byMethod[p.method] += p.amount;
        if (p.method === 'CASH' && p.confirmedById) {
          const cur = cash.get(p.confirmedById) ?? { userId: p.confirmedById, name: p.confirmedBy?.fullName ?? 'Unknown', amount: 0 };
          cur.amount += p.amount;
          cash.set(p.confirmedById, cur);
        }
      }
      const top = new Map<string, { name: string; quantity: number; amount: number }>();
      for (const i of items) {
        const cur = top.get(i.name) ?? { name: i.name, quantity: 0, amount: 0 };
        cur.quantity += i.quantity;
        cur.amount += (i.unitPrice + i.optionsTotal) * i.quantity;
        top.set(i.name, cur);
      }
      return {
        date,
        orders,
        revenue: payments.reduce((sum, p) => sum + p.amount, 0),
        byMethod,
        cashByWaiter: [...cash.values()].sort((a, b) => b.amount - a.amount),
        topItems: [...top.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 10),
        openTables,
      };
    });
  }

  /** FR-O2/O3: revenue, expenses and profit over a range (owner only). */
  finance(s: StaffPrincipal, from: string, to: string): Promise<FinanceReport> {
    if (from > to) throw badRequest('"from" must not be after "to"');
    const days = eachDay(from, to);
    if (days.length > 366) throw badRequest('Choose a range of at most one year');
    const start = pktDayRange(from).start;
    const end = pktDayRange(to).end;
    return this.tenant(s, async (tx) => {
      const [payments, expenses] = await Promise.all([
        tx.payment.findMany({ where: { status: 'CONFIRMED', confirmedAt: { gte: start, lt: end } }, select: { amount: true, method: true, confirmedAt: true } }),
        tx.expense.findMany({
          where: { spentOn: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
          select: { amount: true, category: true, spentOn: true },
        }),
      ]);
      const byDay = new Map(days.map((d) => [d, { date: d, revenue: 0, expenses: 0 }]));
      const byMethod = this.emptyByMethod();
      for (const p of payments) {
        byMethod[p.method] += p.amount;
        const d = byDay.get(pktDateString(p.confirmedAt!));
        if (d) d.revenue += p.amount;
      }
      const byCat = new Map<string, number>();
      for (const e of expenses) {
        const d = byDay.get(e.spentOn.toISOString().slice(0, 10));
        if (d) d.expenses += e.amount;
        byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.amount);
      }
      const revenue = payments.reduce((sum, p) => sum + p.amount, 0);
      const expenseTotal = expenses.reduce((sum, e) => sum + e.amount, 0);
      return {
        from, to, revenue, expenses: expenseTotal, profit: revenue - expenseTotal,
        byDay: [...byDay.values()],
        byMethod,
        expensesByCategory: [...byCat.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
      };
    });
  }

  private async mustExist<T>(p: Promise<T | null>, what: string): Promise<T> {
    const v = await p;
    if (!v) throw notFound(what);
    return v;
  }
}
