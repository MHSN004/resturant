import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHmac, randomBytes } from 'crypto';
import type { UserRole } from '@dineflow/shared';
import { addDays } from '../common/time';
import type { AccessTokenPayload, SessionTokenPayload } from '../common/types/auth.types';
import type { Env } from '../config/env';

@Injectable()
export class PasswordService {
  private readonly options: argon2.Options;
  private dummy?: Promise<string>;

  constructor(config: ConfigService<Env, true>) {
    this.options = {
      type: argon2.argon2id,
      memoryCost: config.get('ARGON2_MEMORY_KIB', { infer: true }),
      timeCost: config.get('ARGON2_TIME_COST', { infer: true }),
      parallelism: 1,
    };
  }

  hash(plain: string): Promise<string> {
    return argon2.hash(plain, this.options);
  }

  async verify(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  /** Same CPU cost as a real check so unknown accounts are not distinguishable by timing. */
  async dummyVerify(plain: string): Promise<void> {
    this.dummy ??= this.hash('dummy-password-for-timing-equalisation');
    await this.verify(await this.dummy, plain);
  }
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  get accessTtlSeconds(): number {
    return this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
  }

  signAccessToken(user: { id: string; restaurantId: string | null; role: UserRole }): Promise<string> {
    const payload: AccessTokenPayload = { sub: user.id, rid: user.restaurantId, role: user.role, typ: 'access' };
    return this.jwt.signAsync(payload, {
      secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
      algorithm: 'HS256',
      expiresIn: this.accessTtlSeconds,
    });
  }

  signSessionToken(session: { id: string; restaurantId: string; tableId: string }): Promise<string> {
    const payload: SessionTokenPayload = { sid: session.id, rid: session.restaurantId, tid: session.tableId, typ: 'session' };
    return this.jwt.signAsync(payload, {
      secret: this.config.get('SESSION_TOKEN_SECRET', { infer: true }),
      algorithm: 'HS256',
      expiresIn: this.config.get('SESSION_TOKEN_TTL_HOURS', { infer: true }) * 3600,
    });
  }

  verifySessionToken(token: string): Promise<SessionTokenPayload> {
    return this.jwt.verifyAsync<SessionTokenPayload>(token, {
      secret: this.config.get('SESSION_TOKEN_SECRET', { infer: true }),
      algorithms: ['HS256'],
    });
  }

  verifyAccessToken(token: string): Promise<AccessTokenPayload> {
    return this.jwt.verifyAsync<AccessTokenPayload>(token, {
      secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
      algorithms: ['HS256'],
    });
  }

  /** 384-bit opaque token. Only its HMAC is stored. */
  generateOpaqueToken(): string {
    return randomBytes(48).toString('base64url');
  }

  hashToken(token: string): string {
    return createHmac('sha256', this.config.get('JWT_REFRESH_SECRET', { infer: true })).update(token).digest('hex');
  }

  refreshExpiry(now = new Date()): Date {
    return addDays(now, this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true }));
  }
}

/** Random URL-safe token for table QR codes (128 bits). */
export function newQrToken(): string {
  return randomBytes(16).toString('base64url');
}
