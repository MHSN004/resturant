'use client';

import { useCallback, useEffect, useState } from 'react';
import type { UserRole } from '@dineflow/shared';
import { useShell } from '../../../components/StaffShell';
import { Button, ErrorNote, Field, Input, Modal, Panel, Pill, Select } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';
import { dateTime } from '../../../lib/format';

interface StaffRow {
  id: string;
  fullName: string;
  username: string | null;
  email: string | null;
  role: UserRole;
  phone: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
}

const ROLE_LABEL: Record<UserRole, string> = { SUPER_ADMIN: 'Platform admin', OWNER: 'Owner', MANAGER: 'Manager', KITCHEN: 'Kitchen', WAITER: 'Waiter' };

export default function StaffPage() {
  const { user, restaurant } = useShell();
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [editing, setEditing] = useState<StaffRow | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<StaffRow[]>('/staff').then(setStaff).catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);
  const roles: Array<'MANAGER' | 'KITCHEN' | 'WAITER'> = user.role === 'OWNER' ? ['MANAGER', 'KITCHEN', 'WAITER'] : ['KITCHEN', 'WAITER'];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Staff</h1>
          <p className="text-muted">Staff sign in with restaurant code <strong className="text-ink">{restaurant?.slug}</strong>, their username and password.</p>
        </div>
        <Button onClick={() => setEditing('new')}>Add staff</Button>
      </div>
      <ErrorNote message={error} />
      <Panel>
        <ul className="divide-y divide-line">
          {staff.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{s.fullName} {!s.isActive && <Pill tone="chili">Disabled</Pill>}</p>
                <p className="text-sm text-muted">
                  {s.username ?? s.email}{s.lastLoginAt ? `, last signed in ${dateTime(s.lastLoginAt)}` : ', never signed in'}
                </p>
              </div>
              <Pill tone={s.role === 'OWNER' ? 'brand' : 'neutral'}>{ROLE_LABEL[s.role]}</Pill>
              {s.role !== 'OWNER' && s.id !== user.id && (user.role === 'OWNER' || s.role !== 'MANAGER') && (
                <Button size="sm" variant="secondary" onClick={() => setEditing(s)}>Edit</Button>
              )}
            </li>
          ))}
        </ul>
      </Panel>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add staff' : `Edit ${editing ? editing.fullName : ''}`}>
        {editing && <StaffForm row={editing === 'new' ? null : editing} roles={roles} onDone={() => { setEditing(null); load(); }} />}
      </Modal>
    </div>
  );
}

function StaffForm({ row, roles, onDone }: { row: StaffRow | null; roles: Array<'MANAGER' | 'KITCHEN' | 'WAITER'>; onDone: () => void }) {
  const [fullName, setFullName] = useState(row?.fullName ?? '');
  const [username, setUsername] = useState(row?.username ?? '');
  const [role, setRole] = useState<string>(row?.role ?? 'WAITER');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState(row?.phone ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(extra: Record<string, unknown> = {}) {
    setBusy(true);
    setError(null);
    try {
      if (row) await api(`/staff/${row.id}`, 'PATCH', { fullName, role, phone: phone || null, ...(password ? { password } : {}), ...extra });
      else await api('/staff', 'POST', { fullName, username, role, password, phone: phone || null });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      <Field label="Full name"><Input value={fullName} onChange={(e) => setFullName(e.target.value)} /></Field>
      {!row && (
        <Field label="Username" hint="Lowercase, e.g. ali or chef.bilal">
          <Input value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} autoCapitalize="none" />
        </Field>
      )}
      <Field label="Role">
        <Select value={role} onChange={(e) => setRole(e.target.value)}>
          {roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </Select>
      </Field>
      <Field label={row ? 'New password (leave empty to keep)' : 'Password'} hint="8+ characters with upper and lowercase letters and a number">
        <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
      </Field>
      <Field label="Mobile (optional)"><Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
      <ErrorNote message={error} />
      <div className="flex justify-between">
        {row ? (
          <Button variant="ghost" className={row.isActive ? 'text-chili' : ''} onClick={() => save({ isActive: !row.isActive })}>
            {row.isActive ? 'Disable account' : 'Enable account'}
          </Button>
        ) : <span />}
        <Button busy={busy} disabled={!fullName.trim() || (!row && (!username || password.length < 8))} onClick={() => save()}>
          {row ? 'Save changes' : 'Create account'}
        </Button>
      </div>
    </div>
  );
}
