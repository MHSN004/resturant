/** Pure mappers from Prisma rows to wire types (packages/shared/api-types). No I/O here. */
import type { Prisma } from '@prisma/client';
import {
  computeBill, lineTotal, paymentState,
  type BillLineInput, type BillView, type DiscountInput, type OrderItemView, type OrderView, type PaymentView,
  type ServiceRequestView,
} from '@dineflow/shared';

export const orderInclude = {
  items: { orderBy: { createdAt: 'asc' } },
  table: { select: { label: true } },
} satisfies Prisma.OrderInclude;
export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export const paymentInclude = { confirmedBy: { select: { fullName: true } } } satisfies Prisma.PaymentInclude;
export type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

export const requestInclude = {
  table: { select: { label: true } },
  payment: { select: { amount: true } },
} satisfies Prisma.ServiceRequestInclude;
export type RequestRow = Prisma.ServiceRequestGetPayload<{ include: typeof requestInclude }>;

export const sessionInclude = {
  table: { select: { id: true, label: true } },
  orders: { orderBy: { placedAt: 'asc' }, include: orderInclude },
  discounts: { orderBy: { createdAt: 'asc' }, include: { coupon: { select: { code: true } } } },
  payments: { orderBy: { createdAt: 'asc' }, include: paymentInclude },
  requests: { where: { status: { not: 'DONE' } }, orderBy: { createdAt: 'asc' }, include: requestInclude },
  review: { select: { id: true } },
} satisfies Prisma.TableSessionInclude;
export type SessionRow = Prisma.TableSessionGetPayload<{ include: typeof sessionInclude }>;

type ItemRow = OrderRow['items'][number];
type DiscountRow = SessionRow['discounts'][number];

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

function parseOptions(raw: Prisma.JsonValue): Array<{ name: string; priceDelta: number }> {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((o) => {
    if (o && typeof o === 'object' && !Array.isArray(o) && typeof o.name === 'string') {
      return [{ name: o.name, priceDelta: typeof o.priceDelta === 'number' ? o.priceDelta : 0 }];
    }
    return [];
  });
}

export function toOrderItemView(item: ItemRow): OrderItemView {
  return {
    id: item.id,
    menuItemId: item.menuItemId,
    name: item.name,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    optionsTotal: item.optionsTotal,
    options: parseOptions(item.options),
    note: item.note,
    status: item.status,
    cancelReason: item.cancelReason,
    lineTotal: lineTotal(item),
  };
}

export function toOrderView(order: OrderRow): OrderView {
  const items = order.items.map(toOrderItemView);
  const total = order.status === 'CANCELLED' ? 0 : items.filter((i) => i.status === 'ACTIVE').reduce((s, i) => s + i.lineTotal, 0);
  return {
    id: order.id,
    orderNo: order.orderNo,
    sessionId: order.sessionId,
    tableId: order.tableId,
    tableLabel: order.table.label,
    status: order.status,
    source: order.source,
    note: order.note,
    placedAt: order.placedAt.toISOString(),
    preparingAt: iso(order.preparingAt),
    readyAt: iso(order.readyAt),
    servedAt: iso(order.servedAt),
    total,
    items,
  };
}

/** Bill lines: items of cancelled orders count as cancelled. */
export function billLines(orders: Array<{ status: string; items: ItemRow[] }>): BillLineInput[] {
  return orders.flatMap((o) =>
    o.items.map((i) => ({
      unitPrice: i.unitPrice,
      optionsTotal: i.optionsTotal,
      quantity: i.quantity,
      status: o.status === 'CANCELLED' ? 'CANCELLED' : i.status,
    })),
  );
}

export function discountInputs(discounts: Array<{ type: DiscountInput['type']; value: number }>): DiscountInput[] {
  return discounts.map((d) => ({ type: d.type, value: d.value }));
}

export function toPaymentView(p: PaymentRow): PaymentView {
  return {
    id: p.id,
    method: p.method,
    status: p.status,
    amount: p.amount,
    tendered: p.tendered,
    reference: p.reference,
    createdAt: p.createdAt.toISOString(),
    confirmedAt: iso(p.confirmedAt),
    confirmedByName: p.confirmedBy?.fullName ?? null,
  };
}

export interface BillSettingsRow {
  taxBp: number;
  serviceChargeBp: number;
}

export function toBillView(
  orders: Array<{ status: string; items: ItemRow[] }>,
  discounts: DiscountRow[],
  payments: PaymentRow[],
  settings: BillSettingsRow,
): BillView {
  const breakdown = computeBill(billLines(orders), discountInputs(discounts), {
    taxBp: settings.taxBp,
    serviceChargeBp: settings.serviceChargeBp,
  });
  return {
    ...breakdown,
    ...paymentState(breakdown.total, payments),
    discounts: discounts.map((d) => ({
      id: d.id, type: d.type, value: d.value, reason: d.reason, couponCode: d.coupon?.code ?? null,
    })),
    payments: payments.map(toPaymentView),
  };
}

export function toRequestView(r: RequestRow): ServiceRequestView {
  return {
    id: r.id,
    sessionId: r.sessionId,
    tableId: r.tableId,
    tableLabel: r.table.label,
    type: r.type,
    status: r.status,
    paymentId: r.paymentId,
    amount: r.payment?.amount ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}
