import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCode,
  type JoinSessionResponse, type LoyaltyResult, type MenuItemView, type PublicMenu, type SessionView,
} from '@dineflow/shared';
import { TokenService } from '../auth/crypto.services';
import { apiError, conflict, notFound } from '../common/http-errors';
import type { StaffPrincipal } from '../common/types/auth.types';
import { AuditAction, AuditService } from '../core.module';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.module';
import { sessionInclude, toBillView, toOrderView, toRequestView } from './views';

export const restaurantSettingsSelect = {
  id: true, name: true, slug: true, logoUrl: true, primaryColor: true, accentColor: true, taxBp: true,
  serviceChargeBp: true, requireWaiterToOpen: true, loyaltyEnabled: true, pointsPer100: true, pointValuePaisa: true,
  isActive: true, subscriptionEndsAt: true, paymentTiming: true, paymentInstructions: true,
} satisfies Prisma.RestaurantSelect;
export type RestaurantSettingsRow = Prisma.RestaurantGetPayload<{ select: typeof restaurantSettingsSelect }>;

/** Business rule 9: suspended or expired restaurants do not take customer orders. */
export function acceptingOrders(r: Pick<RestaurantSettingsRow, 'isActive' | 'subscriptionEndsAt'>, now = new Date()): boolean {
  return r.isActive && (r.subscriptionEndsAt === null || r.subscriptionEndsAt > now);
}

const menuItemSelect = {
  id: true, categoryId: true, name: true, description: true, price: true, imageUrl: true, isAvailable: true,
  isFeatured: true, sortOrder: true,
  options: { orderBy: [{ groupName: 'asc' }, { sortOrder: 'asc' }], select: { id: true, groupName: true, name: true, priceDelta: true } },
} satisfies Prisma.MenuItemSelect;
type MenuItemRow = Prisma.MenuItemGetPayload<{ select: typeof menuItemSelect }>;

export const toMenuItemView = (i: MenuItemRow): MenuItemView => ({ ...i, options: i.options });

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Platform-scope lookup of a printed QR code. The only cross-tenant read on the customer path. */
  async resolveQr(qrToken: string): Promise<{ tableId: string; restaurantId: string }> {
    if (!/^[A-Za-z0-9_-]{10,64}$/.test(qrToken)) throw notFound('Table');
    const table = await this.prisma.withPlatform((tx) =>
      tx.diningTable.findUnique({ where: { qrToken }, select: { id: true, restaurantId: true, isActive: true } }),
    );
    if (!table || !table.isActive) throw notFound('Table');
    return { tableId: table.id, restaurantId: table.restaurantId };
  }

  async loadSettings(tx: Tx, restaurantId: string): Promise<RestaurantSettingsRow> {
    const r = await tx.restaurant.findUnique({ where: { id: restaurantId }, select: restaurantSettingsSelect });
    if (!r) throw notFound('Restaurant');
    return r;
  }

  async publicMenu(tx: Tx, restaurant: RestaurantSettingsRow, tableId: string): Promise<PublicMenu> {
    const [table, categories] = await Promise.all([
      tx.diningTable.findUnique({ where: { id: tableId }, select: { id: true, label: true, area: true } }),
      tx.menuCategory.findMany({
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: {
          id: true, name: true, sortOrder: true, isActive: true,
          items: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: menuItemSelect },
        },
      }),
    ]);
    if (!table) throw notFound('Table');
    const cats = categories.map((c) => ({ ...c, items: c.items.map(toMenuItemView) }));
    return {
      restaurant: {
        name: restaurant.name, slug: restaurant.slug, logoUrl: restaurant.logoUrl, primaryColor: restaurant.primaryColor,
        accentColor: restaurant.accentColor, acceptingOrders: acceptingOrders(restaurant),
        requireWaiterToOpen: restaurant.requireWaiterToOpen, loyaltyEnabled: restaurant.loyaltyEnabled,
        taxBp: restaurant.taxBp, serviceChargeBp: restaurant.serviceChargeBp, paymentInstructions: restaurant.paymentInstructions,
      },
      table,
      featured: cats.flatMap((c) => c.items).filter((i) => i.isFeatured),
      categories: cats.filter((c) => c.items.length > 0),
    };
  }

  /** Menu + whether the table currently has an open session (no session is created). */
  async preview(qrToken: string): Promise<JoinSessionResponse> {
    const { tableId, restaurantId } = await this.resolveQr(qrToken);
    return this.prisma.withTenant(restaurantId, async (tx) => {
      const settings = await this.loadSettings(tx, restaurantId);
      return { sessionToken: null, session: null, menu: await this.publicMenu(tx, settings, tableId) };
    });
  }

  /** Business rule 1: join the table's open session, or open one (unless a waiter must open it). */
  async join(qrToken: string): Promise<JoinSessionResponse> {
    const { tableId, restaurantId } = await this.resolveQr(qrToken);
    const result = await this.prisma.withTenant(restaurantId, async (tx) => {
      const settings = await this.loadSettings(tx, restaurantId);
      if (!settings.isActive) throw apiError(HttpStatus.FORBIDDEN, ErrorCode.RESTAURANT_SUSPENDED, 'This restaurant is not available right now');
      const menu = await this.publicMenu(tx, settings, tableId);
      let session = await tx.tableSession.findFirst({ where: { tableId, status: { not: 'CLOSED' } }, select: { id: true } });
      let created = false;
      if (!session) {
        if (settings.requireWaiterToOpen) return { sessionToken: null, session: null, menu, created };
        session = await this.createSessionRace(tx, restaurantId, tableId, null);
        created = true;
      }
      const view = await this.view(tx, settings, session.id);
      const sessionToken = await this.tokens.signSessionToken({ id: session.id, restaurantId, tableId });
      return { sessionToken, session: view, menu, created };
    });
    if (result.created && result.session) {
      this.realtime.toStaff(restaurantId, 'session.updated', { sessionId: result.session.id, tableId, status: 'OPEN' });
    }
    const { created: _created, ...response } = result;
    return response;
  }

  /**
   * Insert a session; if a concurrent request opened one first (partial unique index), use theirs.
   * A savepoint keeps the outer transaction usable after the unique violation.
   */
  private async createSessionRace(tx: Tx, restaurantId: string, tableId: string, openedById: string | null): Promise<{ id: string }> {
    await tx.$executeRaw`SAVEPOINT open_session`;
    try {
      const s = await tx.tableSession.create({ data: { restaurantId, tableId, openedById }, select: { id: true } });
      await tx.$executeRaw`RELEASE SAVEPOINT open_session`;
      return s;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT open_session`;
        const existing = await tx.tableSession.findFirst({ where: { tableId, status: { not: 'CLOSED' } }, select: { id: true } });
        if (existing) return existing;
      }
      throw e;
    }
  }

  /** Serialise money changes on one session (payments, discounts, closing). */
  async lock(tx: Tx, sessionId: string): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM table_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`;
    if (rows.length === 0) throw notFound('Table session');
  }

  async view(tx: Tx, settings: RestaurantSettingsRow, sessionId: string): Promise<SessionView> {
    const s = await tx.tableSession.findUnique({ where: { id: sessionId }, include: sessionInclude });
    if (!s) throw notFound('Table session');
    return {
      id: s.id,
      tableId: s.table.id,
      tableLabel: s.table.label,
      status: s.status,
      openedAt: s.openedAt.toISOString(),
      closedAt: s.closedAt ? s.closedAt.toISOString() : null,
      orders: s.orders.map(toOrderView),
      bill: toBillView(s.orders, s.discounts, s.payments, settings),
      requests: s.requests.map(toRequestView),
      reviewSubmitted: s.review !== null,
      loyalty: await this.loyaltyFor(tx, s.id),
    };
  }

  async viewById(restaurantId: string, sessionId: string): Promise<SessionView> {
    return this.prisma.withTenant(restaurantId, async (tx) => this.view(tx, await this.loadSettings(tx, restaurantId), sessionId));
  }

  /** Loyalty screen data: shown once a digital payment with a phone number is confirmed for this visit. */
  private async loyaltyFor(tx: Tx, sessionId: string): Promise<LoyaltyResult | null> {
    const paid = await tx.payment.findFirst({
      where: { sessionId, status: 'CONFIRMED', method: { not: 'CASH' }, customerPhone: { not: null } },
      orderBy: { confirmedAt: 'asc' },
      select: { customerPhone: true },
    });
    if (!paid?.customerPhone) return null;
    const customer = await tx.customer.findFirst({ where: { phone: paid.customerPhone }, select: { id: true, phone: true, pointsBalance: true } });
    if (!customer) return null;
    const earned = await tx.loyaltyTransaction.aggregate({
      where: { customerId: customer.id, reason: 'EARN', payment: { sessionId } },
      _sum: { points: true },
    });
    const coupon = await tx.coupon.findUnique({
      where: { sourceSessionId: sessionId },
      select: { code: true, status: true, expiresAt: true, offer: { select: { title: true, description: true } } },
    });
    return {
      phone: customer.phone,
      pointsEarned: earned._sum.points ?? 0,
      balance: customer.pointsBalance,
      coupon: coupon
        ? { code: coupon.code, title: coupon.offer.title, description: coupon.offer.description, status: coupon.status, expiresAt: coupon.expiresAt.toISOString() }
        : null,
    };
  }

  // ───────────── staff operations ─────────────

  async staffOpen(staff: StaffPrincipal, tableId: string): Promise<SessionView> {
    const view = await this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const table = await tx.diningTable.findUnique({ where: { id: tableId }, select: { id: true, isActive: true } });
      if (!table || !table.isActive) throw notFound('Table');
      const s = await this.createSessionRace(tx, staff.restaurantId, tableId, staff.userId);
      return this.view(tx, await this.loadSettings(tx, staff.restaurantId), s.id);
    });
    this.realtime.toStaff(staff.restaurantId, 'session.updated', { sessionId: view.id, tableId, status: view.status });
    return view;
  }

  /** Close a session: allowed when the bill is settled or nothing billable was ordered. */
  async staffClose(staff: StaffPrincipal, sessionId: string): Promise<SessionView> {
    const view = await this.prisma.withTenant(staff.restaurantId, async (tx) => {
      await this.lock(tx, sessionId);
      const settings = await this.loadSettings(tx, staff.restaurantId);
      const current = await this.view(tx, settings, sessionId);
      if (current.status === 'CLOSED') return current;
      if (current.bill.total > 0 && !current.bill.settled) {
        throw conflict(ErrorCode.CONFLICT, 'The bill is not fully paid yet. Collect the balance before closing the table.');
      }
      await this.closeInTx(tx, sessionId, staff.userId);
      await this.audit.record(tx, {
        restaurantId: staff.restaurantId, userId: staff.userId, action: AuditAction.SESSION_CLOSED, entityType: 'table_session', entityId: sessionId,
      });
      return this.view(tx, settings, sessionId);
    });
    this.realtime.toBoth(staff.restaurantId, sessionId, 'session.updated', { sessionId, tableId: view.tableId, status: view.status });
    return view;
  }

  async closeInTx(tx: Tx, sessionId: string, userId: string | null): Promise<void> {
    const now = new Date();
    await tx.tableSession.update({ where: { id: sessionId }, data: { status: 'CLOSED', closedAt: now, closedById: userId } });
    await tx.serviceRequest.updateMany({ where: { sessionId, status: { not: 'DONE' } }, data: { status: 'DONE', doneAt: now } });
  }

  async listOpen(staff: StaffPrincipal): Promise<SessionView[]> {
    return this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const settings = await this.loadSettings(tx, staff.restaurantId);
      const open = await tx.tableSession.findMany({ where: { status: { not: 'CLOSED' } }, orderBy: { openedAt: 'asc' }, select: { id: true } });
      const views: SessionView[] = [];
      for (const s of open) views.push(await this.view(tx, settings, s.id));
      return views;
    });
  }
}
