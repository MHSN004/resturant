import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ACTIVE_ORDER_STATUSES, canCancelItems, canTransition, ErrorCode, ORDER_STATUS_LABEL,
  type OrderSource, type OrderStatus, type OrderView, type UserRole,
} from '@dineflow/shared';
import { apiError, badRequest, conflict, notFound } from '../common/http-errors';
import type { StaffPrincipal } from '../common/types/auth.types';
import { AuditAction, AuditService } from '../core.module';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.module';
import type { PlaceOrderDto } from './dining.dto';
import { acceptingOrders, SessionService } from './session.service';
import { orderInclude, toOrderView } from './views';

interface PlaceContext {
  restaurantId: string;
  sessionId: string;
  source: OrderSource;
  userId: string | null;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Shared by the customer QR flow and waiter-assisted ordering. Idempotent on clientRequestId. */
  async place(ctx: PlaceContext, dto: PlaceOrderDto): Promise<OrderView> {
    const { view, created } = await this.prisma.withTenant(ctx.restaurantId, async (tx) => {
      const existing = await tx.order.findUnique({
        where: { restaurantId_clientRequestId: { restaurantId: ctx.restaurantId, clientRequestId: dto.clientRequestId } },
        include: orderInclude,
      });
      if (existing) return { view: toOrderView(existing), created: false };

      const settings = await this.sessions.loadSettings(tx, ctx.restaurantId);
      if (ctx.source === 'CUSTOMER' && !acceptingOrders(settings)) {
        throw apiError(HttpStatus.FORBIDDEN, ErrorCode.SUBSCRIPTION_EXPIRED, 'This restaurant is not accepting online orders right now. Please ask a waiter.');
      }
      const session = await tx.tableSession.findUnique({ where: { id: ctx.sessionId }, select: { id: true, tableId: true, status: true } });
      if (!session) throw notFound('Table session');
      if (session.status === 'CLOSED') throw conflict(ErrorCode.SESSION_CLOSED, 'This table visit is closed. Scan the QR code again to start a new one.');

      const lines = await this.buildLines(tx, dto);
      const { orderSeq } = await tx.restaurant.update({
        where: { id: ctx.restaurantId }, data: { orderSeq: { increment: 1 } }, select: { orderSeq: true },
      });
      const order = await tx.order.create({
        data: {
          restaurantId: ctx.restaurantId,
          sessionId: session.id,
          tableId: session.tableId,
          orderNo: orderSeq,
          source: ctx.source,
          note: dto.note?.trim() || null,
          clientRequestId: dto.clientRequestId,
          placedById: ctx.userId,
          items: { create: lines.map((l) => ({ ...l, restaurantId: ctx.restaurantId })) },
        },
        include: orderInclude,
      });
      if (session.status === 'BILL_REQUESTED') {
        await tx.tableSession.update({ where: { id: session.id }, data: { status: 'OPEN' } });
      }
      return { view: toOrderView(order), created: true };
    });
    if (created) this.realtime.toBoth(ctx.restaurantId, view.sessionId, 'order.created', view);
    return view;
  }

  private async buildLines(tx: Tx, dto: PlaceOrderDto) {
    const itemIds = [...new Set(dto.items.map((i) => i.menuItemId))];
    const menuItems = await tx.menuItem.findMany({
      where: { id: { in: itemIds }, isActive: true },
      select: { id: true, name: true, price: true, isAvailable: true, options: { select: { id: true, name: true, priceDelta: true } } },
    });
    const byId = new Map(menuItems.map((m) => [m.id, m]));
    return dto.items.map((line) => {
      const item = byId.get(line.menuItemId);
      if (!item) throw badRequest('One of the items is no longer on the menu. Refresh the menu and try again.');
      if (!item.isAvailable) throw conflict(ErrorCode.ITEM_UNAVAILABLE, `Sorry, "${item.name}" is not available right now.`);
      const optionIds = [...new Set(line.optionIds ?? [])];
      const chosen = optionIds.map((id) => {
        const opt = item.options.find((o) => o.id === id);
        if (!opt) throw badRequest(`An add-on for "${item.name}" is no longer available.`);
        return opt;
      });
      return {
        menuItemId: item.id,
        name: item.name,
        unitPrice: item.price,
        optionsTotal: chosen.reduce((s, o) => s + o.priceDelta, 0),
        quantity: line.quantity,
        options: chosen.map((o) => ({ name: o.name, priceDelta: o.priceDelta })) as Prisma.InputJsonValue,
        note: line.note?.trim() || null,
      };
    });
  }

  async list(staff: StaffPrincipal, statuses: OrderStatus[] | undefined, sinceHours: number): Promise<OrderView[]> {
    return this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const rows = await tx.order.findMany({
        where: statuses?.length
          ? { status: { in: statuses } }
          : { placedAt: { gte: new Date(Date.now() - sinceHours * 3_600_000) } },
        orderBy: { placedAt: statuses?.length ? 'asc' : 'desc' },
        take: 300,
        include: orderInclude,
      });
      return rows.map(toOrderView);
    });
  }

  async active(staff: StaffPrincipal): Promise<OrderView[]> {
    return this.list(staff, [...ACTIVE_ORDER_STATUSES], 24);
  }

  async updateStatus(staff: StaffPrincipal, orderId: string, to: OrderStatus, reason?: string): Promise<OrderView> {
    const view = await this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, status: true } });
      if (!order) throw notFound('Order');
      if (order.status === to) return toOrderView(await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude }));
      if (!canTransition(order.status, to, staff.role as UserRole)) {
        throw conflict(ErrorCode.INVALID_TRANSITION, `Cannot change an order from "${ORDER_STATUS_LABEL[order.status]}" to "${ORDER_STATUS_LABEL[to]}".`);
      }
      if (to === 'CANCELLED' && !reason?.trim()) throw badRequest('Give a reason for cancelling the order');
      const now = new Date();
      // Optimistic guard against two devices updating at once.
      const updated = await tx.order.updateMany({
        where: { id: orderId, status: order.status },
        data: {
          status: to,
          ...(to === 'PREPARING' ? { preparingAt: now } : {}),
          ...(to === 'READY' ? { readyAt: now } : {}),
          ...(to === 'SERVED' ? { servedAt: now } : {}),
          ...(to === 'CANCELLED' ? { cancelledAt: now, cancelReason: reason!.trim() } : {}),
        },
      });
      if (updated.count !== 1) throw conflict(ErrorCode.CONFLICT, 'The order was just updated on another device. Refresh and try again.');
      if (to === 'CANCELLED') {
        await this.audit.record(tx, {
          restaurantId: staff.restaurantId, userId: staff.userId, action: AuditAction.ORDER_CANCELLED, entityType: 'order', entityId: orderId,
          data: { from: order.status, reason },
        });
      }
      return toOrderView(await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude }));
    });
    this.realtime.toBoth(staff.restaurantId, view.sessionId, 'order.updated', view);
    return view;
  }

  /** Kitchen cannot make an item (e.g. ran out): remove it from the order and the bill. */
  async cancelItem(staff: StaffPrincipal, orderId: string, itemId: string, reason: string): Promise<OrderView> {
    const view = await this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const item = await tx.orderItem.findFirst({
        where: { id: itemId, orderId }, select: { id: true, status: true, order: { select: { status: true } } },
      });
      if (!item) throw notFound('Order item');
      if (!canCancelItems(item.order.status)) throw conflict(ErrorCode.INVALID_TRANSITION, 'Items can only be removed before the order is ready');
      if (item.status === 'ACTIVE') {
        await tx.orderItem.update({ where: { id: itemId }, data: { status: 'CANCELLED', cancelReason: reason.trim() } });
        await this.audit.record(tx, {
          restaurantId: staff.restaurantId, userId: staff.userId, action: AuditAction.ORDER_ITEM_CANCELLED, entityType: 'order_item',
          entityId: itemId, data: { orderId, reason },
        });
        const remaining = await tx.orderItem.count({ where: { orderId, status: 'ACTIVE' } });
        if (remaining === 0) {
          await tx.order.update({ where: { id: orderId }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'All items removed' } });
        }
      }
      return toOrderView(await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude }));
    });
    this.realtime.toBoth(staff.restaurantId, view.sessionId, 'order.updated', view);
    return view;
  }

  /** Waiter-assisted order for a table: joins (or opens) the table's session. */
  async placeForTable(staff: StaffPrincipal, tableId: string, dto: PlaceOrderDto): Promise<OrderView> {
    const sessionId = await this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const open = await tx.tableSession.findFirst({ where: { tableId, status: { not: 'CLOSED' } }, select: { id: true } });
      return open?.id ?? null;
    });
    const sid = sessionId ?? (await this.sessions.staffOpen(staff, tableId)).id;
    return this.place({ restaurantId: staff.restaurantId, sessionId: sid, source: 'STAFF', userId: staff.userId }, dto);
  }
}
