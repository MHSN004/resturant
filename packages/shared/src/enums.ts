/**
 * Domain enums. Values are identical to the PostgreSQL / Prisma enums so they can cross the wire unchanged.
 * Declared as const objects (not TS enums) so they work in both Node and the browser bundle.
 */
const values = <T extends Record<string, string>>(o: T) => Object.values(o) as Array<T[keyof T]>;

export const UserRole = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  OWNER: 'OWNER',
  MANAGER: 'MANAGER',
  KITCHEN: 'KITCHEN',
  WAITER: 'WAITER',
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];
export const USER_ROLES = values(UserRole);
/** Staff roles an owner/manager may create inside a restaurant. */
export const STAFF_ROLES = [UserRole.MANAGER, UserRole.KITCHEN, UserRole.WAITER] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const SessionStatus = {
  OPEN: 'OPEN',
  BILL_REQUESTED: 'BILL_REQUESTED',
  CLOSED: 'CLOSED',
} as const;
export type SessionStatus = (typeof SessionStatus)[keyof typeof SessionStatus];

export const OrderStatus = {
  PLACED: 'PLACED',
  PREPARING: 'PREPARING',
  READY: 'READY',
  SERVED: 'SERVED',
  CANCELLED: 'CANCELLED',
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];
export const ORDER_STATUSES = values(OrderStatus);

export const OrderItemStatus = {
  ACTIVE: 'ACTIVE',
  CANCELLED: 'CANCELLED',
} as const;
export type OrderItemStatus = (typeof OrderItemStatus)[keyof typeof OrderItemStatus];

export const OrderSource = {
  CUSTOMER: 'CUSTOMER',
  STAFF: 'STAFF',
} as const;
export type OrderSource = (typeof OrderSource)[keyof typeof OrderSource];

export const PaymentMethod = {
  CASH: 'CASH',
  JAZZCASH: 'JAZZCASH',
  EASYPAISA: 'EASYPAISA',
  RAAST: 'RAAST',
  CARD: 'CARD',
  BANK_TRANSFER: 'BANK_TRANSFER',
} as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];
export const PAYMENT_METHODS = values(PaymentMethod);
export const DIGITAL_PAYMENT_METHODS = PAYMENT_METHODS.filter((m) => m !== PaymentMethod.CASH);
export const isDigitalMethod = (m: PaymentMethod): boolean => m !== PaymentMethod.CASH;

export const PaymentStatus = {
  PENDING: 'PENDING',
  CONFIRMED: 'CONFIRMED',
  REJECTED: 'REJECTED',
} as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export const ServiceRequestType = {
  CALL_WAITER: 'CALL_WAITER',
  REQUEST_BILL: 'REQUEST_BILL',
  PAY_CASH: 'PAY_CASH',
} as const;
export type ServiceRequestType = (typeof ServiceRequestType)[keyof typeof ServiceRequestType];
export const SERVICE_REQUEST_TYPES = values(ServiceRequestType);

export const ServiceRequestStatus = {
  OPEN: 'OPEN',
  ACKNOWLEDGED: 'ACKNOWLEDGED',
  DONE: 'DONE',
} as const;
export type ServiceRequestStatus = (typeof ServiceRequestStatus)[keyof typeof ServiceRequestStatus];

export const DiscountType = {
  PERCENT: 'PERCENT',
  FIXED: 'FIXED',
} as const;
export type DiscountType = (typeof DiscountType)[keyof typeof DiscountType];

export const PaymentTiming = {
  PAY_AFTER: 'PAY_AFTER',
  PAY_FIRST: 'PAY_FIRST',
} as const;
export type PaymentTiming = (typeof PaymentTiming)[keyof typeof PaymentTiming];

export const CouponStatus = {
  ISSUED: 'ISSUED',
  REDEEMED: 'REDEEMED',
  EXPIRED: 'EXPIRED',
} as const;
export type CouponStatus = (typeof CouponStatus)[keyof typeof CouponStatus];

export const LoyaltyReason = {
  EARN: 'EARN',
  REDEEM: 'REDEEM',
  ADJUST: 'ADJUST',
} as const;
export type LoyaltyReason = (typeof LoyaltyReason)[keyof typeof LoyaltyReason];

export const EXPENSE_CATEGORIES = [
  'Ingredients',
  'Salaries',
  'Rent',
  'Utilities',
  'Gas',
  'Maintenance',
  'Marketing',
  'Packaging',
  'Other',
] as const;
