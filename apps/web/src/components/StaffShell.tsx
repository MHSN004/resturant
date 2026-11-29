'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { BRAND, type AuthUser, type RestaurantSettings, type UserRole } from '@dineflow/shared';
import { api, logout } from '../lib/api';
import { useRequireRole } from '../lib/hooks';
import { cx, Spinner } from './ui';

interface ShellContext {
  user: AuthUser;
  restaurant: RestaurantSettings | null;
  reloadRestaurant: () => void;
}

const Ctx = createContext<ShellContext | null>(null);

export function useShell(): ShellContext {
  const v = useContext(Ctx);
  if (!v) throw new Error('useShell must be used inside <StaffShell>');
  return v;
}

const NAV: Array<{ href: string; label: string; roles: UserRole[] }> = [
  { href: '/dashboard', label: 'Today', roles: ['OWNER', 'MANAGER'] },
  { href: '/dashboard/floor', label: 'Tables & bills', roles: ['OWNER', 'MANAGER'] },
  { href: '/kitchen', label: 'Kitchen', roles: ['OWNER', 'MANAGER', 'KITCHEN'] },
  { href: '/waiter', label: 'Waiter', roles: ['OWNER', 'MANAGER', 'WAITER'] },
  { href: '/dashboard/menu', label: 'Menu', roles: ['OWNER', 'MANAGER'] },
  { href: '/dashboard/tables', label: 'QR codes', roles: ['OWNER', 'MANAGER'] },
  { href: '/dashboard/reviews', label: 'Reviews', roles: ['OWNER', 'MANAGER'] },
  { href: '/dashboard/loyalty', label: 'Loyalty', roles: ['OWNER', 'MANAGER'] },
  { href: '/dashboard/staff', label: 'Staff', roles: ['OWNER', 'MANAGER'] },
  { href: '/dashboard/finance', label: 'Money', roles: ['OWNER'] },
  { href: '/dashboard/settings', label: 'Settings', roles: ['OWNER'] },
];

export function brandStyle(r: { primaryColor: string; accentColor: string } | null | undefined): CSSProperties {
  return r ? ({ '--brand': r.primaryColor, '--accent': r.accentColor } as CSSProperties) : {};
}

export function StaffShell({ roles, children, wide }: { roles: UserRole[]; children: ReactNode; wide?: boolean }) {
  const user = useRequireRole(roles);
  const pathname = usePathname();
  const [restaurant, setRestaurant] = useState<RestaurantSettings | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!user?.restaurantId) return;
    api<RestaurantSettings>('/restaurant').then(setRestaurant).catch(() => setRestaurant(null));
  }, [user?.restaurantId, tick]);

  if (!user) return <Spinner label="Checking your sign-in" />;
  const links = NAV.filter((n) => n.roles.includes(user.role));
  const expired = restaurant?.subscriptionEndsAt && new Date(restaurant.subscriptionEndsAt) < new Date();

  return (
    <Ctx.Provider value={{ user, restaurant, reloadRestaurant: () => setTick((t) => t + 1) }}>
      <div style={brandStyle(restaurant)} className="min-h-dvh">
        <header className="no-print sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur">
          <div className={cx('mx-auto flex items-center gap-4 px-4 py-2', wide ? 'max-w-none' : 'max-w-7xl')}>
            <Link href={links[0]?.href ?? '/'} className="flex min-w-0 items-center gap-2">
              {restaurant?.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={restaurant.logoUrl} alt="" className="size-8 rounded-md object-cover" />
              ) : (
                <span className="grid size-8 place-items-center rounded-md bg-brand font-display font-bold text-white">
                  {(restaurant?.name ?? BRAND.name).slice(0, 1)}
                </span>
              )}
              <span className="truncate font-display text-lg font-bold">{restaurant?.name ?? BRAND.name}</span>
            </Link>
            <nav className="flex flex-1 gap-1 overflow-x-auto" aria-label="Main">
              {links.length > 1 &&
                links.map((l) => {
                  const active = l.href === '/dashboard' ? pathname === l.href : pathname.startsWith(l.href);
                  return (
                    <Link
                      key={l.href}
                      href={l.href}
                      aria-current={active ? 'page' : undefined}
                      className={cx(
                        'whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium',
                        active ? 'bg-brand text-white' : 'text-muted hover:bg-black/5 hover:text-ink',
                      )}
                    >
                      {l.label}
                    </Link>
                  );
                })}
            </nav>
            <div className="flex items-center gap-3">
              <span className="hidden text-sm text-muted sm:inline">{user.fullName}</span>
              <button
                className="rounded-md px-2 py-1 text-sm font-medium text-muted hover:bg-black/5 hover:text-ink"
                onClick={async () => {
                  await logout();
                  window.location.href = '/login';
                }}
              >
                Sign out
              </button>
            </div>
          </div>
        </header>
        {expired && (
          <div className="bg-chili px-4 py-2 text-center text-sm font-medium text-white">
            Your subscription has ended. Customers cannot order by QR until it is renewed. Contact {BRAND.name} support.
          </div>
        )}
        <main className={cx('mx-auto px-4 py-6', wide ? 'max-w-none' : 'max-w-7xl')}>{children}</main>
      </div>
    </Ctx.Provider>
  );
}
