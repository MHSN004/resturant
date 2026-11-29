import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { computeBill, discountAmount, payableNow, paymentState } from './billing';
import { DiscountType, OrderStatus, UserRole } from './enums';
import { makeCouponCode, offerDiscount, pointsForPayment } from './loyalty';
import { applyBasisPoints, divRoundHalfUp, formatPKR } from './money';
import { canCancelItems, canTransition, nextStatuses } from './order-flow';
import { normalizePkPhone, slugify } from './validation';

const line = (unitPrice: number, quantity = 1, optionsTotal = 0, status: 'ACTIVE' | 'CANCELLED' = 'ACTIVE') => ({
  unitPrice, quantity, optionsTotal, status,
});

describe('money', () => {
  it('rounds half up', () => {
    assert.equal(divRoundHalfUp(5, 2), 3);
    assert.equal(divRoundHalfUp(4, 2), 2);
    assert.equal(divRoundHalfUp(7, 3), 2);
    assert.equal(divRoundHalfUp(-5, 2), -3);
  });
  it('applies basis points to paisa', () => {
    assert.equal(applyBasisPoints(100_000, 1600), 16_000); // 16% of Rs 1000
    assert.equal(applyBasisPoints(1_005, 500), 50); // 50.25 -> 50
    assert.equal(applyBasisPoints(1_010, 500), 51); // 50.5 -> 51
    assert.throws(() => applyBasisPoints(10.5, 100));
    assert.throws(() => applyBasisPoints(100, 10_001));
  });
  it('formats rupees', () => {
    assert.equal(formatPKR(125_000), 'Rs 1,250');
    assert.equal(formatPKR(125_050), 'Rs 1,250.50');
    assert.equal(formatPKR(0), 'Rs 0');
    assert.equal(formatPKR(-5_000), '-Rs 50');
  });
});

describe('bill', () => {
  const settings = { serviceChargeBp: 500, taxBp: 1600 };

  it('computes subtotal, service charge and tax in order', () => {
    const b = computeBill([line(50_000, 2), line(30_000, 1, 5_000)], [], settings);
    assert.equal(b.subtotal, 135_000);
    assert.equal(b.discount, 0);
    assert.equal(b.serviceCharge, 6_750);
    assert.equal(b.tax, 22_680); // 16% of 141 750
    assert.equal(b.total, 164_430);
  });

  it('ignores cancelled lines', () => {
    const b = computeBill([line(50_000), line(99_900, 1, 0, 'CANCELLED')], [], { serviceChargeBp: 0, taxBp: 0 });
    assert.equal(b.total, 50_000);
  });

  it('applies discounts before service charge and tax, never below zero', () => {
    const b = computeBill([line(100_000)], [{ type: DiscountType.PERCENT, value: 1000 }], settings);
    assert.equal(b.discount, 10_000);
    assert.equal(b.serviceCharge, 4_500);
    assert.equal(b.tax, 15_120);
    assert.equal(b.total, 109_620);
    assert.equal(discountAmount(5_000, [{ type: DiscountType.FIXED, value: 9_000 }]), 5_000);
  });

  it('rejects invalid lines', () => {
    assert.throws(() => computeBill([line(100, 0)], [], settings));
    assert.throws(() => computeBill([line(10.5)], [], settings));
  });

  it('tracks payment state with only confirmed payments counting', () => {
    const payments = [
      { amount: 60_000, status: 'CONFIRMED' as const },
      { amount: 30_000, status: 'PENDING' as const },
      { amount: 99_000, status: 'REJECTED' as const },
    ];
    assert.deepEqual(paymentState(100_000, payments), { paid: 60_000, pending: 30_000, balance: 40_000, settled: false });
    assert.equal(payableNow(100_000, payments), 10_000);
    assert.equal(paymentState(100_000, [{ amount: 100_000, status: 'CONFIRMED' }]).settled, true);
    assert.equal(paymentState(0, []).settled, false);
  });
});

describe('order flow', () => {
  it('allows the kitchen path and blocks skipping', () => {
    assert.ok(canTransition(OrderStatus.PLACED, OrderStatus.PREPARING, UserRole.KITCHEN));
    assert.ok(canTransition(OrderStatus.PREPARING, OrderStatus.READY, UserRole.KITCHEN));
    assert.ok(!canTransition(OrderStatus.PLACED, OrderStatus.READY, UserRole.KITCHEN));
    assert.ok(!canTransition(OrderStatus.READY, OrderStatus.SERVED, UserRole.KITCHEN));
    assert.ok(canTransition(OrderStatus.READY, OrderStatus.SERVED, UserRole.WAITER));
    assert.ok(!canTransition(OrderStatus.PLACED, OrderStatus.CANCELLED, UserRole.WAITER));
    assert.ok(!canTransition(OrderStatus.SERVED, OrderStatus.CANCELLED, UserRole.OWNER));
  });
  it('lists next statuses per role', () => {
    assert.deepEqual(nextStatuses(OrderStatus.PLACED, UserRole.KITCHEN), ['PREPARING', 'CANCELLED']);
    assert.deepEqual(nextStatuses(OrderStatus.PLACED, UserRole.WAITER), []);
  });
  it('item cancellation only before ready', () => {
    assert.ok(canCancelItems(OrderStatus.PREPARING));
    assert.ok(!canCancelItems(OrderStatus.READY));
  });
});

describe('loyalty', () => {
  it('earns points per full Rs 100', () => {
    assert.equal(pointsForPayment(99_99, 1), 0);
    assert.equal(pointsForPayment(10_000, 1), 1);
    assert.equal(pointsForPayment(254_900, 2), 50);
  });
  it('computes offer discounts with minimum and cap', () => {
    const pct = { discountType: DiscountType.PERCENT, discountValue: 1500, minBillAmount: 100_000, maxDiscount: 20_000 };
    assert.equal(offerDiscount(pct, 50_000), 0);
    assert.equal(offerDiscount(pct, 100_000), 15_000);
    assert.equal(offerDiscount(pct, 500_000), 20_000);
    const fixed = { discountType: DiscountType.FIXED, discountValue: 30_000, minBillAmount: 0, maxDiscount: null };
    assert.equal(offerDiscount(fixed, 10_000), 10_000);
  });
  it('makes readable coupon codes', () => {
    const code = makeCouponCode((n) => Uint8Array.from({ length: n }, (_, i) => i * 37));
    assert.match(code, /^DF-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  });
});

describe('validation', () => {
  it('normalises Pakistani mobile numbers', () => {
    assert.equal(normalizePkPhone('+92 300 1234567'), '03001234567');
    assert.equal(normalizePkPhone('0300-1234567'), '03001234567');
    assert.equal(normalizePkPhone('3001234567'), '03001234567');
    assert.equal(normalizePkPhone('0423456789'), null);
    assert.equal(normalizePkPhone('12345'), null);
  });
  it('slugifies names', () => {
    assert.equal(slugify('Café Karachi Grill!'), 'cafe-karachi-grill');
  });
});
