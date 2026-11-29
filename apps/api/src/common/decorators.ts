import {
  createParamDecorator, ExecutionContext, ForbiddenException, SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import type { UserRole } from '@dineflow/shared';
import type { AuthedRequest, CustomerPrincipal, RequestMeta, StaffPrincipal } from './types/auth.types';

export const IS_PUBLIC_KEY = 'isPublic';
/** Opt a route (or controller) out of the global JwtAuthGuard. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const ROLES_KEY = 'roles';
/** Restrict a route/controller to the listed roles. Every business route declares its roles. */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

/** { userId, restaurantId, role } from the verified JWT. Rejects super admin tokens (no restaurant). */
export const CurrentStaff = createParamDecorator((_data: unknown, ctx: ExecutionContext): StaffPrincipal => {
  const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
  if (!auth) throw new UnauthorizedException('Not authenticated');
  if (!auth.restaurantId) throw new ForbiddenException('This endpoint requires a restaurant account');
  return { userId: auth.userId, restaurantId: auth.restaurantId, role: auth.role };
});

export interface AdminPrincipal {
  userId: string;
}

/** The signed-in platform operator. Only a SUPER_ADMIN token (never bound to a restaurant) qualifies. */
export const CurrentAdmin = createParamDecorator((_data: unknown, ctx: ExecutionContext): AdminPrincipal => {
  const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
  if (!auth) throw new UnauthorizedException('Not authenticated');
  if (auth.role !== 'SUPER_ADMIN' || auth.restaurantId) throw new ForbiddenException('Platform administrators only');
  return { userId: auth.userId };
});

/** The customer's table session (set by SessionTokenGuard). */
export const CurrentCustomer = createParamDecorator((_data: unknown, ctx: ExecutionContext): CustomerPrincipal => {
  const customer = ctx.switchToHttp().getRequest<AuthedRequest>().customer;
  if (!customer) throw new UnauthorizedException('Missing table session');
  return customer;
});

export const ReqMeta = createParamDecorator((_data: unknown, ctx: ExecutionContext): RequestMeta => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  const ua = req.headers['user-agent'];
  return { ip: req.ip, userAgent: typeof ua === 'string' ? ua.slice(0, 255) : undefined, requestId: req.requestId };
});
