import type { UserRole } from '@dineflow/shared';

export function homeFor(role: UserRole): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return '/admin';
    case 'KITCHEN':
      return '/kitchen';
    case 'WAITER':
      return '/waiter';
    default:
      return '/dashboard';
  }
}
