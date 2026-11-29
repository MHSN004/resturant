'use client';

import type { ReactNode } from 'react';
import { StaffShell } from '../../components/StaffShell';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <StaffShell roles={['OWNER', 'MANAGER']}>{children}</StaffShell>;
}
