import { BadRequestException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { ErrorCode, type AuthResponse, type AuthUser } from '@dineflow/shared';
import { apiError } from '../common/http-errors';
import { addMinutes } from '../common/time';
import type { RequestMeta } from '../common/types/auth.types';
import type { Env } from '../config/env';
import { AuditAction, AuditService } from '../core.module';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import type { ChangePasswordDto, LoginDto, RefreshDto, StaffLoginDto } from './auth.dto';
import { PasswordService, TokenService } from './crypto.services';

const GENERIC_INVALID = 'Invalid credentials';

const userSelect = {
  id: true, email: true, username: true, fullName: true, role: true, restaurantId: true, passwordHash: true,
  isActive: true, lockedUntil: true, restaurant: { select: { slug: true, isActive: true } },
} satisfies Prisma.UserSelect;
type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Owners and the super admin sign in with email. */
  async login(dto: LoginDto, meta: RequestMeta): Promise<AuthResponse> {
    const user = await this.prisma.withPlatform((tx) =>
      tx.user.findUnique({ where: { email: dto.email }, select: userSelect }),
    );
    return this.completeLogin(user, dto.password, meta, dto.email);
  }

  /** Managers, kitchen and waiters sign in with restaurant code + username. */
  async staffLogin(dto: StaffLoginDto, meta: RequestMeta): Promise<AuthResponse> {
    const user = await this.prisma.withPlatform((tx) =>
      tx.user.findFirst({ where: { username: dto.username, restaurant: { slug: dto.restaurant } }, select: userSelect }),
    );
    return this.completeLogin(user, dto.password, meta, `${dto.restaurant}/${dto.username}`);
  }

  private async completeLogin(user: UserRow | null, password: string, meta: RequestMeta, login: string): Promise<AuthResponse> {
    if (!user) {
      await this.passwords.dummyVerify(password);
      await this.audit.recordStandalone({ action: AuditAction.LOGIN_FAILED, entityType: 'user', data: { login, reason: 'unknown' }, meta });
      throw new UnauthorizedException(GENERIC_INVALID);
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw apiError(HttpStatus.TOO_MANY_REQUESTS, ErrorCode.ACCOUNT_LOCKED, 'Too many failed attempts. Try again in a few minutes.');
    }
    const ok = await this.passwords.verify(user.passwordHash, password);
    if (!ok || !user.isActive) {
      await this.recordFailure(user, ok ? 'inactive' : 'bad_password', meta);
      throw new UnauthorizedException(GENERIC_INVALID);
    }
    if (user.restaurant && !user.restaurant.isActive) {
      throw apiError(HttpStatus.FORBIDDEN, ErrorCode.RESTAURANT_SUSPENDED, 'This restaurant account is suspended. Contact support.');
    }
    return this.prisma.withPlatform(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
      const res = await this.startSession(tx, user, randomUUID(), meta);
      await this.audit.record(tx, {
        restaurantId: user.restaurantId, userId: user.id, action: AuditAction.LOGIN, entityType: 'user', entityId: user.id, meta,
      });
      return res;
    });
  }

  private async recordFailure(user: UserRow, reason: string, meta: RequestMeta): Promise<void> {
    const max = this.config.get('LOGIN_MAX_FAILURES', { infer: true });
    const lockMinutes = this.config.get('LOGIN_LOCK_MINUTES', { infer: true });
    await this.prisma.withPlatform(async (tx) => {
      const updated = await tx.user.update({
        where: { id: user.id }, data: { failedLoginCount: { increment: 1 } }, select: { failedLoginCount: true },
      });
      const locked = updated.failedLoginCount >= max;
      if (locked) {
        await tx.user.update({ where: { id: user.id }, data: { lockedUntil: addMinutes(new Date(), lockMinutes), failedLoginCount: 0 } });
      }
      await this.audit.record(tx, {
        restaurantId: user.restaurantId, userId: user.id, action: AuditAction.LOGIN_FAILED, entityType: 'user',
        entityId: user.id, data: { reason, locked }, meta,
      });
    });
  }

  /** Rotation with reuse detection: presenting a revoked token revokes the whole family. */
  async refresh(dto: RefreshDto, meta: RequestMeta): Promise<AuthResponse> {
    const tokenHash = this.tokens.hashToken(dto.refreshToken);
    const now = new Date();
    type Outcome = { kind: 'ok'; result: AuthResponse } | { kind: 'invalid' };

    const outcome = await this.prisma.withPlatform<Outcome>(async (tx) => {
      const row = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (!row) return { kind: 'invalid' };
      if (row.revokedAt) {
        await this.revokeFamily(tx, row.familyId, now);
        await this.audit.record(tx, {
          restaurantId: row.restaurantId, userId: row.userId, action: AuditAction.TOKEN_REUSE,
          entityType: 'refresh_token_family', entityId: row.familyId, meta,
        });
        return { kind: 'invalid' };
      }
      if (row.expiresAt <= now) return { kind: 'invalid' };
      const user = await tx.user.findUnique({ where: { id: row.userId }, select: userSelect });
      if (!user || !user.isActive || (user.restaurant && !user.restaurant.isActive)) {
        await this.revokeFamily(tx, row.familyId, now);
        return { kind: 'invalid' };
      }
      const claimed = await tx.refreshToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: now } });
      if (claimed.count !== 1) {
        await this.revokeFamily(tx, row.familyId, now);
        return { kind: 'invalid' };
      }
      const next = await this.createRefreshToken(tx, user, row.familyId, meta);
      await tx.refreshToken.update({ where: { id: row.id }, data: { replacedById: next.id } });
      const accessToken = await this.tokens.signAccessToken(user);
      return { kind: 'ok', result: this.toResponse(user, accessToken, next.token) };
    });
    if (outcome.kind !== 'ok') throw new UnauthorizedException('Invalid refresh token');
    return outcome.result;
  }

  async logout(dto: RefreshDto, meta: RequestMeta): Promise<void> {
    const tokenHash = this.tokens.hashToken(dto.refreshToken);
    await this.prisma.withPlatform(async (tx) => {
      const row = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (!row) return;
      await this.revokeFamily(tx, row.familyId, new Date());
      await this.audit.record(tx, {
        restaurantId: row.restaurantId, userId: row.userId, action: AuditAction.LOGOUT,
        entityType: 'refresh_token_family', entityId: row.familyId, meta,
      });
    });
  }

  async me(userId: string): Promise<AuthUser> {
    const user = await this.prisma.withPlatform((tx) => tx.user.findUnique({ where: { id: userId }, select: userSelect }));
    if (!user || !user.isActive) throw new UnauthorizedException('Account not found');
    return this.toAuthUser(user);
  }

  async changePassword(userId: string, dto: ChangePasswordDto, meta: RequestMeta): Promise<void> {
    const user = await this.prisma.withPlatform((tx) => tx.user.findUnique({ where: { id: userId }, select: userSelect }));
    if (!user || !(await this.passwords.verify(user.passwordHash, dto.currentPassword))) {
      throw new BadRequestException('Current password is incorrect');
    }
    const hash = await this.passwords.hash(dto.newPassword);
    await this.prisma.withPlatform(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash: hash } });
      await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(tx, {
        restaurantId: user.restaurantId, userId, action: AuditAction.PASSWORD_CHANGED, entityType: 'user', entityId: userId, meta,
      });
    });
  }

  private revokeFamily(tx: Tx, familyId: string, now: Date) {
    return tx.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: now } });
  }

  private async startSession(tx: Tx, user: UserRow, familyId: string, meta: RequestMeta): Promise<AuthResponse> {
    const refresh = await this.createRefreshToken(tx, user, familyId, meta);
    const accessToken = await this.tokens.signAccessToken(user);
    return this.toResponse(user, accessToken, refresh.token);
  }

  private async createRefreshToken(tx: Tx, user: { id: string; restaurantId: string | null }, familyId: string, meta: RequestMeta) {
    const token = this.tokens.generateOpaqueToken();
    const row = await tx.refreshToken.create({
      data: {
        userId: user.id, restaurantId: user.restaurantId, tokenHash: this.tokens.hashToken(token), familyId,
        expiresAt: this.tokens.refreshExpiry(), userAgent: meta.userAgent, ipAddress: meta.ip,
      },
      select: { id: true },
    });
    return { id: row.id, token };
  }

  private toAuthUser(user: UserRow): AuthUser {
    return {
      id: user.id, email: user.email, username: user.username, fullName: user.fullName, role: user.role,
      restaurantId: user.restaurantId, restaurantSlug: user.restaurant?.slug ?? null,
    };
  }

  private toResponse(user: UserRow, accessToken: string, refreshToken: string): AuthResponse {
    return { accessToken, refreshToken, tokenType: 'Bearer', expiresIn: this.tokens.accessTtlSeconds, user: this.toAuthUser(user) };
  }
}
