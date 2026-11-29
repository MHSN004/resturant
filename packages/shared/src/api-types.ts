/** Wire types shared by the API (responses) and the web app (consumers). Money fields are paisa. */
import type { BillBreakdown, PaymentState } from './billing';
import type {
  CouponStatus, DiscountType, OrderItemStatus, OrderSource, OrderStatus, PaymentMethod, PaymentStatus, PaymentTiming,
  ServiceRequestStatus, ServiceRequestType, SessionStatus, UserRole,
} from './enums';

// ── Auth ──────────────────────────────────────────────────────────────
export interface AuthUser {
  id: string;
  email: string | null;
  username: string | null;
  fullName: string;
  role: UserRole;
  restaurantId: string | null;
  restaurantSlug: string | null;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: AuthUser;
}

// ── Restaurant / branding ─────────────────────────────────────────────
export interface Branding {
  name: string;
  slug: string;
  logoUrl: string | null;
  primaryColor: string;
  accentColor: string;
}

export interface RestaurantSettings extends Branding {
  id: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  taxBp: number;
  serviceChargeBp: number;
  paymentTiming: PaymentTiming;
  requireWaiterToOpen: boolean;
  loyaltyEnabled: boolean;
  pointsPer100: number;
  pointValuePaisa: number;
  paymentInstructions: string | null;
  isActive: boolean;
  planName: string | null;
  subscriptionEndsAt: string | null;
}

// ── Menu ──────────────────────────────────────────────────────────────
export interface MenuOptionView {
  id: string;
  groupName: string;
  name: string;
  priceDelta: number;
}

export interface MenuItemView {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  price: number;
  imageUrl: string | null;
  isAvailable: boolean;
  isFeatured: boolean;
  sortOrder: number;
  options: MenuOptionView[];
}

export interface MenuCategoryView {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  items: MenuItemView[];
}

export interface PublicMenu {
  restaurant: Branding & {
    acceptingOrders: boolean;
    requireWaiterToOpen: boolean;
    loyaltyEnabled: boolean;
    taxBp: number;
    serviceChargeBp: number;
    paymentInstructions: string | null;
  };
  table: { id: string; label: string; area: string | null };
  featured: MenuItemView[];
  categories: MenuCategoryView[];
}

// ── Tables ────────────────────────────────────────────────────────────
export interface TableView {
  id: string;
  label: string;
  area: string | null;
  seats: number;
  qrToken: string;
  isActive: boolean;
  sessionId: string | null;
  sessionStatus: SessionStatus | null;
  openedAt: string | null;
}

// ── Orders ────────────────────────────────────────────────────────────
export interface OrderItemView {
  id: string;
  menuItemId: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
  optionsTotal: number;
  options: Array<{ name: string; priceDelta: number }>;
  note: string | null;
  status: OrderItemStatus;
  cancelReason: string | null;
  lineTotal: number;
}

export interface OrderView {
  id: string;
  orderNo: number;
  sessionId: string;
  tableId: string;
  tableLabel: string;
  status: OrderStatus;
  source: OrderSource;
  note: string | null;
  placedAt: string;
  preparingAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
  total: number;
  items: OrderItemView[];
}

// ── Bill & payments ───────────────────────────────────────────────────
export interface PaymentView {
  id: string;
  method: PaymentMethod;
  status: PaymentStatus;
  amount: number;
  tendered: number | null;
  reference: string | null;
  createdAt: string;
  confirmedAt: string | null;
  confirmedByName: string | null;
}

export interface BillDiscountView {
  id: string;
  type: DiscountType;
  value: number;
  reason: string | null;
  couponCode: string | null;
}

export interface BillView extends BillBreakdown, PaymentState {
  discounts: BillDiscountView[];
  payments: PaymentView[];
}

// ── Service requests ──────────────────────────────────────────────────
export interface ServiceRequestView {
  id: string;
  sessionId: string;
  tableId: string;
  tableLabel: string;
  type: ServiceRequestType;
  status: ServiceRequestStatus;
  paymentId: string | null;
  amount: number | null;
  createdAt: string;
}

// ── Customer session ──────────────────────────────────────────────────
export interface SessionView {
  id: string;
  tableId: string;
  tableLabel: string;
  status: SessionStatus;
  openedAt: string;
  closedAt: string | null;
  orders: OrderView[];
  bill: BillView;
  requests: ServiceRequestView[];
  reviewSubmitted: boolean;
  loyalty: LoyaltyResult | null;
}

export interface JoinSessionResponse {
  sessionToken: string | null;
  session: SessionView | null;
  menu: PublicMenu;
}

export interface CouponView {
  code: string;
  title: string;
  description: string | null;
  status: CouponStatus;
  expiresAt: string;
}

export interface LoyaltyResult {
  phone: string;
  pointsEarned: number;
  balance: number;
  coupon: CouponView | null;
}

// ── Reviews ───────────────────────────────────────────────────────────
export interface ReviewView {
  id: string;
  tableLabel: string;
  foodRating: number;
  serviceRating: number;
  foodComment: string | null;
  serviceComment: string | null;
  customerPhone: string | null;
  createdAt: string;
}

export interface ReviewSummary {
  count: number;
  foodAverage: number | null;
  serviceAverage: number | null;
  lowRatings: number;
  reviews: ReviewView[];
}

// ── Reports ───────────────────────────────────────────────────────────
export interface DailyReport {
  date: string;
  orders: number;
  revenue: number;
  byMethod: Record<PaymentMethod, number>;
  cashByWaiter: Array<{ userId: string; name: string; amount: number }>;
  topItems: Array<{ name: string; quantity: number; amount: number }>;
  openTables: number;
}

export interface FinanceReport {
  from: string;
  to: string;
  revenue: number;
  expenses: number;
  profit: number;
  byDay: Array<{ date: string; revenue: number; expenses: number }>;
  byMethod: Record<PaymentMethod, number>;
  expensesByCategory: Array<{ category: string; amount: number }>;
}
