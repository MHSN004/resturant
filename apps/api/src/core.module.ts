import { Global, Injectable, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { validateEnv } from './config/env';
import type { RequestMeta } from './common/types/auth.types';
import { PrismaService, type Tx } from './prisma/prisma.service';

export const AuditAction = {
  LOGIN: 'auth.login',
  LOGIN_FAILED: 'auth.login_failed',
  LOGOUT: 'auth.logout',
  TOKEN_REUSE: 'auth.token_reuse_detected',
  PASSWORD_CHANGED: 'auth.password_changed',
  STAFF_CREATED: 'staff.created',
  STAFF_UPDATED: 'staff.updated',
  SETTINGS_UPDATED: 'restaurant.settings_updated',
  ORDER_CANCELLED: 'order.cancelled',
  ORDER_ITEM_CANCELLED: 'order.item_cancelled',
  DISCOUNT_ADDED: 'bill.discount_added',
  DISCOUNT_REMOVED: 'bill.discount_removed',
  COUPON_REDEEMED: 'bill.coupon_redeemed',
  PAYMENT_CONFIRMED: 'payment.confirmed',
  PAYMENT_REJECTED: 'payment.rejected',
  SESSION_CLOSED: 'session.closed',
  QR_REGENERATED: 'table.qr_regenerated',
  EXPENSE_CREATED: 'expense.created',
  EXPENSE_DELETED: 'expense.deleted',
  ADMIN_RESTAURANT_CREATED: 'admin.restaurant_created',
  ADMIN_RESTAURANT_UPDATED: 'admin.restaurant_updated',
  ADMIN_PLAN_SAVED: 'admin.plan_saved',
} as const;

export interface AuditEntry {
  restaurantId?: string | null;
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  data?: unknown;
  meta?: RequestMeta;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Write inside the caller's transaction so the audit row commits or rolls back with the change. */
  async record(tx: Tx, e: AuditEntry): Promise<void> {
    await tx.auditLog.create({
      data: {
        restaurantId: e.restaurantId ?? null,
        userId: e.userId ?? null,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId ?? null,
        data: e.data === undefined ? undefined : (JSON.parse(JSON.stringify(e.data)) as Prisma.InputJsonValue),
        ipAddress: e.meta?.ip ?? null,
      },
    });
  }

  /** For events that must be kept even when the surrounding operation fails (e.g. failed logins). */
  recordStandalone(e: AuditEntry): Promise<void> {
    return this.prisma.withPlatform((tx) => this.record(tx, e));
  }
}

/** Config, database and audit — shared by every feature module. */
@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['../../.env', '.env'],
      validate: validateEnv,
    }),
  ],
  providers: [PrismaService, AuditService],
  exports: [PrismaService, AuditService],
})
export class CoreModule {}
