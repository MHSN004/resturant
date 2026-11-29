import { OrderStatus, UserRole } from './enums';

/** Allowed order status transitions and which roles may perform each one. */
const TRANSITIONS: Record<OrderStatus, Partial<Record<OrderStatus, readonly UserRole[]>>> = {
  PLACED: {
    PREPARING: [UserRole.KITCHEN, UserRole.MANAGER, UserRole.OWNER],
    CANCELLED: [UserRole.KITCHEN, UserRole.MANAGER, UserRole.OWNER],
  },
  PREPARING: {
    READY: [UserRole.KITCHEN, UserRole.MANAGER, UserRole.OWNER],
    CANCELLED: [UserRole.KITCHEN, UserRole.MANAGER, UserRole.OWNER],
  },
  READY: {
    SERVED: [UserRole.WAITER, UserRole.MANAGER, UserRole.OWNER],
  },
  SERVED: {},
  CANCELLED: {},
};

export function canTransition(from: OrderStatus, to: OrderStatus, role: UserRole): boolean {
  return TRANSITIONS[from][to]?.includes(role) ?? false;
}

export function nextStatuses(from: OrderStatus, role: UserRole): OrderStatus[] {
  return (Object.keys(TRANSITIONS[from]) as OrderStatus[]).filter((to) => canTransition(from, to, role));
}

export const ACTIVE_ORDER_STATUSES: readonly OrderStatus[] = [OrderStatus.PLACED, OrderStatus.PREPARING, OrderStatus.READY];

export const isTerminal = (s: OrderStatus): boolean => s === OrderStatus.SERVED || s === OrderStatus.CANCELLED;

/** Items can be cancelled individually only while the order is not yet ready. */
export const canCancelItems = (s: OrderStatus): boolean => s === OrderStatus.PLACED || s === OrderStatus.PREPARING;

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  PLACED: 'Placed',
  PREPARING: 'Preparing',
  READY: 'Ready to serve',
  SERVED: 'Served',
  CANCELLED: 'Cancelled',
};
