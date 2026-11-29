'use client';

import type { ApiErrorBody, AuthResponse, AuthUser } from '@dineflow/shared';

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/$/, '');
const BASE = `${API_URL}/api/v1`;
const AUTH_KEY = 'df.auth';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface StoredAuth {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

function safeStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readAuth(): StoredAuth | null {
  const raw = safeStorage()?.getItem(AUTH_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredAuth;
  } catch {
    return null;
  }
}

export function writeAuth(a: StoredAuth | null): void {
  const s = safeStorage();
  if (!s) return;
  if (a) s.setItem(AUTH_KEY, JSON.stringify(a));
  else s.removeItem(AUTH_KEY);
  window.dispatchEvent(new Event('df-auth'));
}

export function saveLogin(res: AuthResponse): StoredAuth {
  const a = { accessToken: res.accessToken, refreshToken: res.refreshToken, user: res.user };
  writeAuth(a);
  return a;
}

async function parse<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const body = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const e = (body ?? {}) as Partial<ApiErrorBody>;
    throw new ApiError(res.status, e.code ?? 'ERROR', e.message ?? `Request failed (${res.status})`);
  }
  return body as T;
}

let refreshing: Promise<StoredAuth | null> | null = null;

async function refreshTokens(): Promise<StoredAuth | null> {
  const current = readAuth();
  if (!current) return null;
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
      if (!res.ok) {
        writeAuth(null);
        return null;
      }
      return saveLogin((await res.json()) as AuthResponse);
    } catch {
      return null;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/** Staff API call with bearer token and one automatic refresh on 401. */
export async function api<T>(path: string, method: Method = 'GET', body?: unknown): Promise<T> {
  const send = (token?: string) =>
    fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  let res = await send(readAuth()?.accessToken);
  if (res.status === 401 && readAuth()) {
    const fresh = await refreshTokens();
    if (fresh) res = await send(fresh.accessToken);
  }
  return parse<T>(res);
}

/** Customer API call, authorised by the table-session token. */
export async function publicApi<T>(path: string, method: Method = 'GET', body?: unknown, sessionToken?: string | null): Promise<T> {
  const res = await fetch(`${BASE}/public${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(sessionToken ? { 'X-Session-Token': sessionToken } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return parse<T>(res);
}

/** Unauthenticated auth calls (login). */
export async function authApi<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return parse<T>(res);
}

export async function logout(): Promise<void> {
  const a = readAuth();
  writeAuth(null);
  if (a) {
    await fetch(`${BASE}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: a.refreshToken }),
    }).catch(() => undefined);
  }
}

export const newRequestId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().replace(/-/g, '')
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
