import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@prisma/client';
import type { Env } from '../config/env';

export type Tx = Prisma.TransactionClient;

export interface TxOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  maxWait?: number;
  timeout?: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * PrismaClient with transaction-local tenant context.
 *
 * RULES
 *  1. Tenant data is accessed ONLY via withTenant(). Querying this.prisma.<model> directly sees ZERO tenant rows
 *     (RLS fails closed) — by design.
 *  2. Context is set with set_config(..., is_local = true): discarded at COMMIT/ROLLBACK, so it can never leak to
 *     another request on a pooled connection.
 *  3. withPlatform() widens RLS to all tenants. Use only for auth lookups, QR resolution and super admin work.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(private readonly config: ConfigService<Env, true>) {
    super({
      log:
        config.get('NODE_ENV', { infer: true }) === 'development'
          ? [{ emit: 'stdout', level: 'warn' }, { emit: 'stdout', level: 'error' }]
          : [{ emit: 'stdout', level: 'error' }],
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    await this.assertSafeDatabaseRole();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  withTenant<T>(restaurantId: string, fn: (tx: Tx) => Promise<T>, options: TxOptions = {}): Promise<T> {
    if (!UUID_RE.test(restaurantId)) throw new Error('withTenant: restaurantId must be a UUID');
    return this.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_restaurant_id', ${restaurantId}, true), set_config('app.scope', '', true)`;
      return fn(tx);
    }, this.txOptions(options));
  }

  withPlatform<T>(fn: (tx: Tx) => Promise<T>, options: TxOptions = {}): Promise<T> {
    return this.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_restaurant_id', '', true), set_config('app.scope', 'platform', true)`;
      return fn(tx);
    }, this.txOptions(options));
  }

  private txOptions(o: TxOptions) {
    return {
      isolationLevel: o.isolationLevel,
      maxWait: o.maxWait ?? this.config.get('PRISMA_TX_MAX_WAIT_MS', { infer: true }),
      timeout: o.timeout ?? this.config.get('PRISMA_TX_TIMEOUT_MS', { infer: true }),
    };
  }

  /** Refuse to boot if the connection role could bypass RLS. */
  private async assertSafeDatabaseRole(): Promise<void> {
    const rows = await this.$queryRaw<Array<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>>`
      SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    const role = rows[0];
    if (!role) throw new Error('Could not determine current database role');
    if ((role.rolsuper || role.rolbypassrls) && this.config.get('ALLOW_UNSAFE_DB_ROLE', { infer: true }) !== 'true') {
      throw new Error(
        `Database role "${role.rolname}" is SUPERUSER or BYPASSRLS — Row-Level Security would be ineffective. ` +
          'Point DATABASE_URL at dineflow_app.',
      );
    }
    this.logger.log(`Connected as "${role.rolname}" (RLS enforced)`);
  }
}
