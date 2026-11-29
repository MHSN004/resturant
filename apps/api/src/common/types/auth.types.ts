import type { Request } from 'express';
import type { UserRole } from '@dineflow/shared';

/** Derived ONLY from the verified access token. */
export interface AuthContext {
  userId: string;
  restaurantId: string | null; // null for SUPER_ADMIN
  role: UserRole;
}

/** A signed-in restaurant user (never a super admin). */
export interface StaffPrincipal {
  userId: string;
  restaurantId: string;
  role: UserRole;
}

export interface AccessTokenPayload {
  sub: string;
  rid: string | null;
  role: UserRole;
  typ: 'access';
}

/** Customer table-session token (no user account). */
export interface SessionTokenPayload {
  sid: string;
  rid: string;
  tid: string;
  typ: 'session';
}

export interface CustomerPrincipal {
  sessionId: string;
  restaurantId: string;
  tableId: string;
}

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

export type AuthedRequest = Request & { auth?: AuthContext; customer?: CustomerPrincipal; requestId?: string };
