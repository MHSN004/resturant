import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { UserRole } from '@dineflow/shared';
import type { Env } from '../config/env';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators';
import type { AccessTokenPayload, AuthedRequest, SessionTokenPayload } from './types/auth.types';

/** Global guard. Verifies the Bearer access token (HS256, typ=access) and attaches `req.auth`. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    const [scheme, token] = typeof header === 'string' ? header.split(' ') : [];
    if (scheme?.toLowerCase() !== 'bearer' || !token) throw new UnauthorizedException('Missing bearer token');
    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
        algorithms: ['HS256'],
      });
      if (payload.typ !== 'access' || !payload.sub || !payload.role) throw new Error('bad payload');
      req.auth = { userId: payload.sub, restaurantId: payload.rid ?? null, role: payload.role };
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
    return true;
  }
}

/**
 * Runs after JwtAuthGuard. Enforces @Roles(...). Default-deny: an authenticated route without @Roles is open only to
 * OWNER and SUPER_ADMIN, so a forgotten decorator never exposes data to kitchen/waiter accounts.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const required = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const role = context.switchToHttp().getRequest<AuthedRequest>().auth?.role;
    const allowed = required && required.length > 0 ? required : (['OWNER', 'SUPER_ADMIN'] as UserRole[]);
    if (!role || !allowed.includes(role)) throw new ForbiddenException('Insufficient role for this action');
    return true;
  }
}

export const SESSION_TOKEN_HEADER = 'x-session-token';

/** For customer routes (which are @Public for the JWT guard): verifies the table-session token header. */
@Injectable()
export class SessionTokenGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const token = req.headers[SESSION_TOKEN_HEADER];
    if (typeof token !== 'string' || !token) throw new UnauthorizedException('Missing table session. Scan the QR code again.');
    try {
      const p = await this.jwt.verifyAsync<SessionTokenPayload>(token, {
        secret: this.config.get('SESSION_TOKEN_SECRET', { infer: true }),
        algorithms: ['HS256'],
      });
      if (p.typ !== 'session' || !p.sid || !p.rid || !p.tid) throw new Error('bad payload');
      req.customer = { sessionId: p.sid, restaurantId: p.rid, tableId: p.tid };
    } catch {
      throw new UnauthorizedException('Your table session has expired. Scan the QR code again.');
    }
    return true;
  }
}
