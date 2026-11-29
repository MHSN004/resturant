import { Injectable } from '@nestjs/common';
import {
  ErrorCode, normalizePkPhone,
  type ReviewSummary, type ServiceRequestType, type ServiceRequestView, type SessionView,
} from '@dineflow/shared';
import { badRequest, conflict, notFound } from '../common/http-errors';
import type { CustomerPrincipal, StaffPrincipal } from '../common/types/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.module';
import type { ReviewDto } from './dining.dto';
import { SessionService } from './session.service';
import { requestInclude, toRequestView } from './views';

@Injectable()
export class RequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly realtime: RealtimeService,
  ) {}

  /** FR-C6: call waiter / request bill. Repeat taps return the existing open request. */
  async create(c: CustomerPrincipal, type: Extract<ServiceRequestType, 'CALL_WAITER' | 'REQUEST_BILL'>): Promise<SessionView> {
    let created: ServiceRequestView | null = null;
    const view = await this.prisma.withTenant(c.restaurantId, async (tx) => {
      const settings = await this.sessions.loadSettings(tx, c.restaurantId);
      const session = await tx.tableSession.findUnique({ where: { id: c.sessionId }, select: { status: true } });
      if (!session) throw notFound('Table session');
      if (session.status === 'CLOSED') throw conflict(ErrorCode.SESSION_CLOSED, 'This table visit is closed');
      const open = await tx.serviceRequest.findFirst({ where: { sessionId: c.sessionId, type, status: { not: 'DONE' } }, select: { id: true } });
      if (!open) {
        const r = await tx.serviceRequest.create({
          data: { restaurantId: c.restaurantId, sessionId: c.sessionId, tableId: c.tableId, type },
          include: requestInclude,
        });
        created = toRequestView(r);
        if (type === 'REQUEST_BILL') await tx.tableSession.update({ where: { id: c.sessionId }, data: { status: 'BILL_REQUESTED' } });
      }
      return this.sessions.view(tx, settings, c.sessionId);
    });
    if (created) this.realtime.toBoth(c.restaurantId, c.sessionId, 'request.created', created);
    return view;
  }

  async listOpen(staff: StaffPrincipal): Promise<ServiceRequestView[]> {
    return this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const rows = await tx.serviceRequest.findMany({
        where: { status: { not: 'DONE' } }, orderBy: { createdAt: 'asc' }, include: requestInclude,
      });
      return rows.map(toRequestView);
    });
  }

  async update(staff: StaffPrincipal, id: string, status: 'ACKNOWLEDGED' | 'DONE'): Promise<ServiceRequestView> {
    const view = await this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const r = await tx.serviceRequest.findUnique({ where: { id }, select: { status: true, type: true } });
      if (!r) throw notFound('Request');
      if (r.type === 'PAY_CASH' && status === 'DONE') {
        throw conflict(ErrorCode.CONFLICT, 'Confirm (or reject) the cash payment to complete this request');
      }
      const now = new Date();
      const updated = await tx.serviceRequest.update({
        where: { id },
        data: {
          status,
          handledById: staff.userId,
          ...(status === 'ACKNOWLEDGED' ? { acknowledgedAt: now } : { doneAt: now }),
        },
        include: requestInclude,
      });
      return toRequestView(updated);
    });
    this.realtime.toBoth(staff.restaurantId, view.sessionId, 'request.updated', view);
    return view;
  }
}

@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  /** FR-C9 / business rule 8: one review per visit, after at least one order. */
  async submit(c: CustomerPrincipal, dto: ReviewDto): Promise<SessionView> {
    const phone = dto.phone ? normalizePkPhone(dto.phone) : null;
    if (dto.phone && !phone) throw badRequest('Enter a valid Pakistani mobile number');
    return this.prisma.withTenant(c.restaurantId, async (tx) => {
      const settings = await this.sessions.loadSettings(tx, c.restaurantId);
      const orders = await tx.order.count({ where: { sessionId: c.sessionId, status: { not: 'CANCELLED' } } });
      if (orders === 0) throw conflict(ErrorCode.CONFLICT, 'You can leave a review after ordering');
      const existing = await tx.review.findUnique({ where: { sessionId: c.sessionId }, select: { id: true } });
      if (existing) throw conflict(ErrorCode.CONFLICT, 'Thanks — you already reviewed this visit');
      await tx.review.create({
        data: {
          restaurantId: c.restaurantId, sessionId: c.sessionId, foodRating: dto.foodRating, serviceRating: dto.serviceRating,
          foodComment: dto.foodComment || null, serviceComment: dto.serviceComment || null, customerPhone: phone,
        },
      });
      return this.sessions.view(tx, settings, c.sessionId);
    });
  }

  async summary(staff: StaffPrincipal, days: number): Promise<ReviewSummary> {
    return this.prisma.withTenant(staff.restaurantId, async (tx) => {
      const since = new Date(Date.now() - days * 86_400_000);
      const rows = await tx.review.findMany({
        where: { createdAt: { gte: since } },
        orderBy: { createdAt: 'desc' },
        take: 500,
        include: { session: { select: { table: { select: { label: true } } } } },
      });
      const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
      return {
        count: rows.length,
        foodAverage: avg(rows.map((r) => r.foodRating)),
        serviceAverage: avg(rows.map((r) => r.serviceRating)),
        lowRatings: rows.filter((r) => r.foodRating <= 2 || r.serviceRating <= 2).length,
        reviews: rows.map((r) => ({
          id: r.id, tableLabel: r.session.table.label, foodRating: r.foodRating, serviceRating: r.serviceRating,
          foodComment: r.foodComment, serviceComment: r.serviceComment, customerPhone: r.customerPhone,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    });
  }
}
