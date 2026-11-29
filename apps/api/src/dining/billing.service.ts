import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import {
  ErrorCode, isDigitalMethod, makeCouponCode, normalizePkPhone, offerDiscount, payableNow, pointsForPayment,
  type PaymentView, type SessionView,
} from '@dineflow/shared';
import { addDays } from '../common/time';
import { badRequest, conflict, notFound } from '../common/http-errors';
import type { CustomerPrincipal, StaffPrincipal } from '../common/types/auth.types';
import { AuditAction, AuditService } from '../core.module';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.module';
import type { CouponDto, CustomerPaymentDto, DiscountDto, StaffPaymentDto } from './dining.dto';
import { SessionService, type RestaurantSettingsRow } from './session.service';
import { paymentInclude, requestInclude, toPaymentView, toRequestView } from './views';

interface Broadcast {
  restaurantId: string;
  sessionId: string;
  tableId: string;
  tableLabel: string;
  payment?: PaymentView;
  closed: boolean;
}

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  private phoneOrNull(raw: string | undefined): string | null {
    if (!raw) return null;
    const phone = normalizePkPhone(raw);
    if (!phone) throw badRequest('Enter a valid Pakistani mobile number, e.g. 03001234567');
    return phone;
  }

  // ───────────── customer ─────────────

  /** FR-C8: customer starts a payment. Cash alerts the waiter; digital waits for staff confirmation (pre-gateway). */
  async customerPay(c: CustomerPrincipal, dto: CustomerPaymentDto): Promise<SessionView> {
    const phone = this.phoneOrNull(dto.phone);
    if (isDigitalMethod(dto.method) && !dto.reference) throw badRequest('Enter the transaction ID shown in your payment app');
    let broadcast: { payment: PaymentView; request?: ReturnType<typeof toRequestView>; tableLabel: string } | null = null;

    const view = await this.prisma.withTenant(c.restaurantId, async (tx) => {
      const existing = await tx.payment.findUnique({
        where: { restaurantId_clientRequestId: { restaurantId: c.restaurantId, clientRequestId: dto.clientRequestId } },
        select: { id: true },
      });
      const settings = await this.sessions.loadSettings(tx, c.restaurantId);
      if (existing) return this.sessions.view(tx, settings, c.sessionId);

      await this.sessions.lock(tx, c.sessionId);
      const current = await this.sessions.view(tx, settings, c.sessionId);
      if (current.status === 'CLOSED') throw conflict(ErrorCode.SESSION_CLOSED, 'This bill is already closed');
      const payable = payableNow(current.bill.total, current.bill.payments);
      if (payable <= 0) {
        throw conflict(ErrorCode.PAYMENT_EXCEEDS_BALANCE, current.bill.pending > 0
          ? 'A payment is already waiting for confirmation'
          : 'There is nothing to pay yet');
      }
      const amount = dto.amount ?? payable;
      if (amount > payable) throw conflict(ErrorCode.PAYMENT_EXCEEDS_BALANCE, 'Amount is more than the remaining balance');

      const payment = await tx.payment.create({
        data: {
          restaurantId: c.restaurantId, sessionId: c.sessionId, method: dto.method, amount,
          reference: dto.reference ?? null, customerPhone: phone, clientRequestId: dto.clientRequestId,
        },
        include: paymentInclude,
      });
      let request: ReturnType<typeof toRequestView> | undefined;
      if (dto.method === 'CASH') {
        // Replace any earlier open cash request so the waiter sees one alert with the current amount.
        await tx.serviceRequest.updateMany({
          where: { sessionId: c.sessionId, type: 'PAY_CASH', status: { not: 'DONE' } }, data: { status: 'DONE', doneAt: new Date() },
        });
        const r = await tx.serviceRequest.create({
          data: { restaurantId: c.restaurantId, sessionId: c.sessionId, tableId: c.tableId, type: 'PAY_CASH', paymentId: payment.id },
          include: requestInclude,
        });
        request = toRequestView(r);
      }
      await tx.tableSession.update({ where: { id: c.sessionId }, data: { status: 'BILL_REQUESTED' } });
      broadcast = { payment: toPaymentView(payment), request, tableLabel: current.tableLabel };
      return this.sessions.view(tx, settings, c.sessionId);
    });

    if (broadcast) {
      const b = broadcast as { payment: PaymentView; request?: ReturnType<typeof toRequestView>; tableLabel: string };
      this.realtime.toBoth(c.restaurantId, c.sessionId, 'payment.updated', { sessionId: c.sessionId, tableLabel: b.tableLabel, payment: b.payment });
      if (b.request) this.realtime.toStaff(c.restaurantId, 'request.created', b.request);
      this.realtime.toStaff(c.restaurantId, 'session.updated', { sessionId: c.sessionId, tableId: c.tableId, status: 'BILL_REQUESTED' });
    }
    return view;
  }

  /** FR-C11: redeem a coupon from an earlier visit. The phone must match the coupon owner. */
  async customerCoupon(c: CustomerPrincipal, dto: CouponDto): Promise<SessionView> {
    const phone = this.phoneOrNull(dto.phone)!;
    return this.redeemCoupon(c.restaurantId, c.sessionId, dto.code, phone, null);
  }

  // ───────────── staff ─────────────

  /** Staff records money received at the table/counter: created and confirmed in one step. */
  async staffRecordPayment(staff: StaffPrincipal, sessionId: string, dto: StaffPaymentDto): Promise<SessionView> {
    const phone = this.phoneOrNull(dto.phone);
    if (dto.tendered !== undefined && dto.tendered < dto.amount) throw badRequest('Cash received cannot be less than the amount');
    let b: Broadcast | null = null;
    const view = await this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const settings = await this.sessions.loadSettings(tx, staff.restaurantId);
      const existing = await tx.payment.findUnique({
        where: { restaurantId_clientRequestId: { restaurantId: staff.restaurantId, clientRequestId: dto.clientRequestId } },
        select: { id: true },
      });
      if (existing) return this.sessions.view(tx, settings, sessionId);
      await this.sessions.lock(tx, sessionId);
      const current = await this.sessions.view(tx, settings, sessionId);
      if (current.status === 'CLOSED') throw conflict(ErrorCode.SESSION_CLOSED, 'This bill is already closed');
      const payable = payableNow(current.bill.total, current.bill.payments);
      if (dto.amount > payable) {
        throw conflict(ErrorCode.PAYMENT_EXCEEDS_BALANCE, payable === 0 && current.bill.pending > 0
          ? 'Confirm or reject the pending payment first'
          : 'Amount is more than the remaining balance');
      }
      const payment = await tx.payment.create({
        data: {
          restaurantId: staff.restaurantId, sessionId, method: dto.method, amount: dto.amount, tendered: dto.tendered ?? null,
          reference: dto.reference ?? null, customerPhone: phone, clientRequestId: dto.clientRequestId,
        },
        select: { id: true },
      });
      b = await this.confirmInTx(tx, staff, settings, payment.id, dto.tendered);
      return this.sessions.view(tx, settings, sessionId);
    });
    if (b) this.broadcast(b);
    return view;
  }

  /** Waiter collected the cash / manager verified the transaction ID. */
  async confirm(staff: StaffPrincipal, paymentId: string, tendered?: number): Promise<SessionView> {
    let b: Broadcast | null = null;
    const view = await this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const p = await tx.payment.findUnique({ where: { id: paymentId }, select: { sessionId: true } });
      if (!p) throw notFound('Payment');
      await this.sessions.lock(tx, p.sessionId);
      const settings = await this.sessions.loadSettings(tx, staff.restaurantId);
      b = await this.confirmInTx(tx, staff, settings, paymentId, tendered);
      return this.sessions.view(tx, settings, p.sessionId);
    });
    if (b) this.broadcast(b);
    return view;
  }

  async reject(staff: StaffPrincipal, paymentId: string, reason: string): Promise<SessionView> {
    let b: Broadcast | null = null;
    const view = await this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const p = await tx.payment.findUnique({ where: { id: paymentId }, select: { sessionId: true, status: true } });
      if (!p) throw notFound('Payment');
      await this.sessions.lock(tx, p.sessionId);
      if (p.status !== 'PENDING') throw conflict(ErrorCode.CONFLICT, 'Only a pending payment can be rejected');
      const updated = await tx.payment.update({
        where: { id: paymentId }, data: { status: 'REJECTED', rejectedReason: reason }, include: paymentInclude,
      });
      await tx.serviceRequest.updateMany({ where: { paymentId, status: { not: 'DONE' } }, data: { status: 'DONE', doneAt: new Date(), handledById: staff.userId } });
      await this.audit.record(tx, {
        restaurantId: staff.restaurantId, userId: staff.userId, action: AuditAction.PAYMENT_REJECTED, entityType: 'payment', entityId: paymentId,
        data: { reason, amount: updated.amount, method: updated.method },
      });
      const settings = await this.sessions.loadSettings(tx, staff.restaurantId);
      const v = await this.sessions.view(tx, settings, p.sessionId);
      b = { restaurantId: staff.restaurantId, sessionId: p.sessionId, tableId: v.tableId, tableLabel: v.tableLabel, payment: toPaymentView(updated), closed: false };
      return v;
    });
    if (b) this.broadcast(b);
    return view;
  }

  /**
   * Core of payment confirmation (session already locked):
   *   PENDING -> CONFIRMED, linked cash alert done, loyalty for digital payments, session closed once settled.
   */
  private async confirmInTx(
    tx: Tx, staff: StaffPrincipal, settings: RestaurantSettingsRow, paymentId: string, tendered?: number,
  ): Promise<Broadcast> {
    const p = await tx.payment.findUnique({ where: { id: paymentId }, include: paymentInclude });
    if (!p) throw notFound('Payment');
    if (p.status !== 'PENDING') throw conflict(ErrorCode.CONFLICT, `This payment is already ${p.status.toLowerCase()}`);
    if (tendered !== undefined && tendered < p.amount) throw badRequest('Cash received cannot be less than the amount');
    const now = new Date();
    const confirmed = await tx.payment.update({
      where: { id: paymentId },
      data: { status: 'CONFIRMED', confirmedAt: now, confirmedById: staff.userId, ...(tendered !== undefined ? { tendered } : {}) },
      include: paymentInclude,
    });
    await tx.serviceRequest.updateMany({ where: { paymentId, status: { not: 'DONE' } }, data: { status: 'DONE', doneAt: now, handledById: staff.userId } });
    await this.audit.record(tx, {
      restaurantId: staff.restaurantId, userId: staff.userId, action: AuditAction.PAYMENT_CONFIRMED, entityType: 'payment', entityId: paymentId,
      data: { amount: p.amount, method: p.method, reference: p.reference },
    });

    if (settings.loyaltyEnabled && isDigitalMethod(p.method) && p.customerPhone) {
      await this.awardLoyalty(tx, settings, p.sessionId, paymentId, p.amount, p.customerPhone);
    }

    const v = await this.sessions.view(tx, settings, p.sessionId);
    let closed = false;
    if (v.bill.settled && v.status !== 'CLOSED') {
      await this.sessions.closeInTx(tx, p.sessionId, staff.userId);
      closed = true;
    }
    return { restaurantId: staff.restaurantId, sessionId: p.sessionId, tableId: v.tableId, tableLabel: v.tableLabel, payment: toPaymentView(confirmed), closed };
  }

  /** Business rule 7: points for confirmed digital payments + one offer coupon per paid visit. */
  private async awardLoyalty(
    tx: Tx, settings: RestaurantSettingsRow, sessionId: string, paymentId: string, amount: number, phone: string,
  ): Promise<void> {
    const points = pointsForPayment(amount, settings.pointsPer100);
    const customer = await tx.customer.upsert({
      where: { restaurantId_phone: { restaurantId: settings.id, phone } },
      create: { restaurantId: settings.id, phone },
      update: {},
      select: { id: true },
    });
    const earlierThisVisit = await tx.payment.count({
      where: { sessionId, customerPhone: phone, status: 'CONFIRMED', id: { not: paymentId } },
    });
    if (points > 0) {
      await tx.loyaltyTransaction.create({
        data: { restaurantId: settings.id, customerId: customer.id, paymentId, points, reason: 'EARN' },
      });
    }
    await tx.customer.update({
      where: { id: customer.id },
      data: {
        pointsBalance: { increment: points },
        totalSpent: { increment: amount },
        lastVisitAt: new Date(),
        ...(earlierThisVisit === 0 ? { visits: { increment: 1 } } : {}),
      },
    });
    const offer = await tx.offer.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'desc' } });
    const alreadyIssued = await tx.coupon.findUnique({ where: { sourceSessionId: sessionId }, select: { id: true } });
    if (offer && !alreadyIssued) {
      await tx.coupon.create({
        data: {
          restaurantId: settings.id, offerId: offer.id, customerId: customer.id, sourceSessionId: sessionId,
          code: makeCouponCode((n) => randomBytes(n)), expiresAt: addDays(new Date(), offer.validDays),
        },
      });
    }
  }

  async addDiscount(staff: StaffPrincipal, sessionId: string, dto: DiscountDto): Promise<SessionView> {
    if (dto.type === 'PERCENT' && dto.value > 10_000) throw badRequest('A percentage discount cannot exceed 100%');
    const view = await this.prisma.withTenant(staff.restaurantId, async (tx) => {
      await this.sessions.lock(tx, sessionId);
      const settings = await this.sessions.loadSettings(tx, staff.restaurantId);
      const current = await this.sessions.view(tx, settings, sessionId);
      if (current.status === 'CLOSED') throw conflict(ErrorCode.SESSION_CLOSED, 'This bill is already closed');
      const d = await tx.billDiscount.create({
        data: { restaurantId: staff.restaurantId, sessionId, type: dto.type, value: dto.value, reason: dto.reason, createdById: staff.userId },
      });
      await this.audit.record(tx, {
        restaurantId: staff.restaurantId, userId: staff.userId, action: AuditAction.DISCOUNT_ADDED, entityType: 'bill_discount', entityId: d.id,
        data: { sessionId, type: dto.type, value: dto.value, reason: dto.reason },
      });
      return this.sessions.view(tx, settings, sessionId);
    });
    this.realtime.toBoth(staff.restaurantId, sessionId, 'session.updated', { sessionId, tableId: view.tableId, status: view.status });
    return view;
  }

  async removeDiscount(staff: StaffPrincipal, sessionId: string, discountId: string): Promise<SessionView> {
    const view = await this.prisma.withTenant(staff.restaurantId, async (tx) => {
      await this.sessions.lock(tx, sessionId);
      const d = await tx.billDiscount.findFirst({ where: { id: discountId, sessionId } });
      if (!d) throw notFound('Discount');
      const session = await tx.tableSession.findUniqueOrThrow({ where: { id: sessionId }, select: { status: true } });
      if (session.status === 'CLOSED') throw conflict(ErrorCode.SESSION_CLOSED, 'This bill is already closed');
      await tx.billDiscount.delete({ where: { id: discountId } });
      if (d.couponId) await tx.coupon.update({ where: { id: d.couponId }, data: { status: 'ISSUED', redeemedAt: null } });
      await this.audit.record(tx, {
        restaurantId: staff.restaurantId, userId: staff.userId, action: AuditAction.DISCOUNT_REMOVED, entityType: 'bill_discount', entityId: discountId,
        data: { sessionId, type: d.type, value: d.value },
      });
      return this.sessions.view(tx, await this.sessions.loadSettings(tx, staff.restaurantId), sessionId);
    });
    this.realtime.toBoth(staff.restaurantId, sessionId, 'session.updated', { sessionId, tableId: view.tableId, status: view.status });
    return view;
  }

  async staffCoupon(staff: StaffPrincipal, sessionId: string, dto: CouponDto): Promise<SessionView> {
    return this.redeemCoupon(staff.restaurantId, sessionId, dto.code, this.phoneOrNull(dto.phone)!, staff.userId);
  }

  private async redeemCoupon(restaurantId: string, sessionId: string, code: string, phone: string, userId: string | null): Promise<SessionView> {
    const view = await this.prisma.withTenant(restaurantId, async (tx) => {
      await this.sessions.lock(tx, sessionId);
      const settings = await this.sessions.loadSettings(tx, restaurantId);
      const current = await this.sessions.view(tx, settings, sessionId);
      if (current.status === 'CLOSED') throw conflict(ErrorCode.SESSION_CLOSED, 'This bill is already closed');
      if (current.bill.paid > 0 || current.bill.pending > 0) throw conflict(ErrorCode.COUPON_INVALID, 'Apply coupons before paying');
      if (current.bill.discounts.some((d) => d.couponCode)) throw conflict(ErrorCode.COUPON_INVALID, 'Only one coupon per bill');
      const coupon = await tx.coupon.findUnique({
        where: { restaurantId_code: { restaurantId, code } },
        include: { offer: true, customer: { select: { phone: true } } },
      });
      const invalid = () => conflict(ErrorCode.COUPON_INVALID, 'This coupon is not valid');
      if (!coupon || coupon.customer.phone !== phone || coupon.sourceSessionId === sessionId) throw invalid();
      if (coupon.status !== 'ISSUED') throw conflict(ErrorCode.COUPON_INVALID, 'This coupon has already been used');
      if (coupon.expiresAt <= new Date()) {
        await tx.coupon.update({ where: { id: coupon.id }, data: { status: 'EXPIRED' } });
        throw conflict(ErrorCode.COUPON_INVALID, 'This coupon has expired');
      }
      const value = offerDiscount(coupon.offer, current.bill.subtotal - current.bill.discount);
      if (value <= 0) throw conflict(ErrorCode.COUPON_INVALID, 'The bill does not meet the minimum amount for this coupon');
      await tx.billDiscount.create({
        data: { restaurantId, sessionId, type: 'FIXED', value, reason: coupon.offer.title, couponId: coupon.id, createdById: userId },
      });
      await tx.coupon.update({ where: { id: coupon.id }, data: { status: 'REDEEMED', redeemedAt: new Date() } });
      await this.audit.record(tx, {
        restaurantId, userId, action: AuditAction.COUPON_REDEEMED, entityType: 'coupon', entityId: coupon.id, data: { sessionId, value },
      });
      return this.sessions.view(tx, settings, sessionId);
    });
    this.realtime.toBoth(restaurantId, sessionId, 'session.updated', { sessionId, tableId: view.tableId, status: view.status });
    return view;
  }

  async pendingPayments(staff: StaffPrincipal) {
    return this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const rows = await tx.payment.findMany({
        where: { status: 'PENDING' },
        orderBy: { createdAt: 'asc' },
        include: { ...paymentInclude, session: { select: { id: true, table: { select: { label: true } } } } },
      });
      return rows.map((p) => ({ ...toPaymentView(p), sessionId: p.session.id, tableLabel: p.session.table.label, customerPhone: p.customerPhone }));
    });
  }

  private broadcast(b: Broadcast): void {
    if (b.payment) {
      this.realtime.toBoth(b.restaurantId, b.sessionId, 'payment.updated', { sessionId: b.sessionId, tableLabel: b.tableLabel, payment: b.payment });
    }
    this.realtime.toBoth(b.restaurantId, b.sessionId, 'session.updated', {
      sessionId: b.sessionId, tableId: b.tableId, status: b.closed ? 'CLOSED' : 'BILL_REQUESTED',
    });
  }
}
