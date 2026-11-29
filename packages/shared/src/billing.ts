import { DiscountType, OrderItemStatus, PaymentStatus } from './enums';
import { applyBasisPoints, assertPaisa, MAX_BP } from './money';

/** One order line as far as the bill is concerned. `optionsTotal` is the per-unit price of chosen add-ons. */
export interface BillLineInput {
  unitPrice: number;
  optionsTotal: number;
  quantity: number;
  status: OrderItemStatus;
}

export interface DiscountInput {
  type: DiscountType;
  /** PERCENT: basis points (1000 = 10%). FIXED: paisa. */
  value: number;
}

export interface BillSettings {
  serviceChargeBp: number;
  taxBp: number;
}

export interface BillBreakdown {
  subtotal: number;
  discount: number;
  serviceCharge: number;
  tax: number;
  total: number;
}

export function lineTotal(line: Pick<BillLineInput, 'unitPrice' | 'optionsTotal' | 'quantity'>): number {
  assertPaisa(line.unitPrice, 'unitPrice');
  assertPaisa(line.optionsTotal, 'optionsTotal');
  if (!Number.isInteger(line.quantity) || line.quantity <= 0) throw new RangeError('quantity must be a positive integer');
  return (line.unitPrice + line.optionsTotal) * line.quantity;
}

export function discountAmount(subtotal: number, discounts: DiscountInput[]): number {
  let total = 0;
  for (const d of discounts) {
    if (d.type === DiscountType.PERCENT) {
      if (d.value < 0 || d.value > MAX_BP) throw new RangeError('percent discount must be 0..10000 bp');
      total += applyBasisPoints(subtotal, d.value);
    } else {
      assertPaisa(d.value, 'fixed discount');
      if (d.value < 0) throw new RangeError('fixed discount cannot be negative');
      total += d.value;
    }
  }
  return Math.min(total, subtotal); // a bill can never go below zero
}

/**
 * Business rule 3 (docs/requirements.md):
 *   subtotal       = Σ active lines
 *   discount       ≤ subtotal
 *   service charge = (subtotal − discount) × serviceChargeBp
 *   tax            = (subtotal − discount + service charge) × taxBp
 *   total          = subtotal − discount + service charge + tax
 */
export function computeBill(lines: BillLineInput[], discounts: DiscountInput[], settings: BillSettings): BillBreakdown {
  const subtotal = lines
    .filter((l) => l.status === OrderItemStatus.ACTIVE)
    .reduce((sum, l) => sum + lineTotal(l), 0);
  const discount = discountAmount(subtotal, discounts);
  const afterDiscount = subtotal - discount;
  const serviceCharge = applyBasisPoints(afterDiscount, settings.serviceChargeBp);
  const tax = applyBasisPoints(afterDiscount + serviceCharge, settings.taxBp);
  return { subtotal, discount, serviceCharge, tax, total: afterDiscount + serviceCharge + tax };
}

export interface PaymentLike {
  amount: number;
  status: PaymentStatus;
}

export interface PaymentState {
  paid: number;
  pending: number;
  balance: number;
  settled: boolean;
}

/** Only CONFIRMED payments count as paid. Business rule 4: settled once paid ≥ total (and total > 0). */
export function paymentState(total: number, payments: PaymentLike[]): PaymentState {
  const paid = payments.filter((p) => p.status === PaymentStatus.CONFIRMED).reduce((s, p) => s + p.amount, 0);
  const pending = payments.filter((p) => p.status === PaymentStatus.PENDING).reduce((s, p) => s + p.amount, 0);
  const balance = Math.max(total - paid, 0);
  return { paid, pending, balance, settled: total > 0 && paid >= total };
}

/** The largest amount a new payment may claim right now (balance minus what is already pending). */
export function payableNow(total: number, payments: PaymentLike[]): number {
  const s = paymentState(total, payments);
  return Math.max(s.balance - s.pending, 0);
}
