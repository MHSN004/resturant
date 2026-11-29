import { DiscountType } from './enums';
import { applyBasisPoints, assertPaisa, PAISA_PER_RUPEE } from './money';

/** Business rule 7: floor(amount / Rs 100) × pointsPer100. */
export function pointsForPayment(amountPaisa: number, pointsPer100: number): number {
  assertPaisa(amountPaisa);
  if (!Number.isInteger(pointsPer100) || pointsPer100 < 0) throw new RangeError('pointsPer100 must be a non-negative integer');
  if (amountPaisa <= 0) return 0;
  return Math.floor(amountPaisa / (100 * PAISA_PER_RUPEE)) * pointsPer100;
}

/** Value of redeeming `points` (capped by what the bill can absorb). */
export function pointsValue(points: number, pointValuePaisa: number): number {
  if (!Number.isInteger(points) || points < 0) throw new RangeError('points must be a non-negative integer');
  return points * pointValuePaisa;
}

export interface OfferTerms {
  discountType: DiscountType;
  /** PERCENT: bp, FIXED: paisa */
  discountValue: number;
  minBillAmount: number;
  /** Cap for percent offers (paisa); null = no cap */
  maxDiscount: number | null;
}

/** Discount (paisa) a coupon for this offer gives on a bill subtotal; 0 when the minimum is not met. */
export function offerDiscount(offer: OfferTerms, subtotal: number): number {
  assertPaisa(subtotal, 'subtotal');
  if (subtotal < offer.minBillAmount) return 0;
  let amount =
    offer.discountType === DiscountType.PERCENT ? applyBasisPoints(subtotal, offer.discountValue) : offer.discountValue;
  if (offer.maxDiscount !== null) amount = Math.min(amount, offer.maxDiscount);
  return Math.min(amount, subtotal);
}

const COUPON_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

/** Human-friendly coupon code, e.g. "DF-7KQ2-M9XA". `random` returns bytes 0..255. */
export function makeCouponCode(randomBytes: (n: number) => Uint8Array, prefix = 'DF'): string {
  const bytes = randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) out += COUPON_ALPHABET[(bytes[i] ?? 0) % COUPON_ALPHABET.length];
  return `${prefix}-${out.slice(0, 4)}-${out.slice(4)}`;
}
