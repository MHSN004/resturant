'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { REALTIME_NAMESPACE, type AuthUser, type RealtimeAuth, type RealtimeEvent, type RealtimePayloads, type UserRole } from '@dineflow/shared';
import { API_URL, readAuth, type StoredAuth } from './api';

/** Current staff login (localStorage), kept in sync across tabs. `undefined` while loading. */
export function useAuth(): { auth: StoredAuth | null | undefined; user: AuthUser | null } {
  const [auth, setAuth] = useState<StoredAuth | null | undefined>(undefined);
  useEffect(() => {
    const sync = () => setAuth(readAuth());
    sync();
    window.addEventListener('df-auth', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('df-auth', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return { auth, user: auth?.user ?? null };
}

/** Redirects to /login when not signed in or the role is not allowed. Returns the user once allowed. */
export function useRequireRole(roles: UserRole[]): AuthUser | null {
  const { auth, user } = useAuth();
  const allowed = !!user && roles.includes(user.role);
  useEffect(() => {
    if (auth === undefined) return;
    if (!allowed) window.location.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
  }, [auth, allowed]);
  return allowed ? user : null;
}

type Handlers = Partial<{ [E in RealtimeEvent]: (payload: RealtimePayloads[E]) => void }>;

/**
 * Live updates over Socket.IO. `onResync` runs on (re)connect and every `pollMs` as a safety net,
 * so a dropped connection never leaves a screen stale.
 */
export function useRealtime(credentials: RealtimeAuth | null, handlers: Handlers, onResync: () => void, pollMs = 30_000): boolean {
  const [connected, setConnected] = useState(false);
  const handlersRef = useRef(handlers);
  const resyncRef = useRef(onResync);
  handlersRef.current = handlers;
  resyncRef.current = onResync;
  const key = credentials ? JSON.stringify(credentials) : null;

  useEffect(() => {
    if (!key) return;
    const socket: Socket = io(`${API_URL}${REALTIME_NAMESPACE}`, {
      auth: JSON.parse(key) as RealtimeAuth,
      transports: ['websocket', 'polling'],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    });
    socket.on('connect', () => {
      setConnected(true);
      resyncRef.current();
    });
    socket.on('disconnect', () => setConnected(false));
    socket.onAny((event: string, payload: unknown) => {
      const h = (handlersRef.current as Record<string, ((p: unknown) => void) | undefined>)[event];
      h?.(payload);
    });
    const timer = window.setInterval(() => resyncRef.current(), pollMs);
    return () => {
      window.clearInterval(timer);
      socket.disconnect();
    };
  }, [key, pollMs]);
  return connected;
}

/** Re-render every `ms` (for elapsed-time displays). */
export function useNow(ms = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

/** Short two-tone chime for new orders / alerts. Browsers allow it after the first user tap. */
export function useChime(): () => void {
  const ctxRef = useRef<AudioContext | null>(null);
  return useCallback(() => {
    try {
      ctxRef.current ??= new AudioContext();
      const ctx = ctxRef.current;
      [880, 1320].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
        gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.18 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.25);
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.18);
        osc.stop(ctx.currentTime + i * 0.18 + 0.3);
      });
    } catch {
      /* audio unavailable */
    }
  }, []);
}

export function minutesSince(iso: string, now: number): number {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}
