'use client';

import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { BRAND } from '@dineflow/shared';
import { Button, ErrorNote, Field, Input, Modal, Panel, Pill, Select, Spinner, Stat } from '../../components/ui';
import { api, errorMessage, logout } from '../../lib/api';
import { money, rupeesInput, toRupeesField } from '../../lib/format';
import { useRequireRole } from '../../lib/hooks';

interface Overview { restaurants: number; active: number; expired: number; ordersToday: number; gmvToday: number }
interface Plan { id: string; code: string; name: string; priceMonthly: number; maxTables: number; maxStaff: number; isActive: boolean; sortOrder: number }
interface RestaurantRow {
  id: string; name: string; slug: string; city: string | null; phone: string | null; isActive: boolean; subscriptionEndsAt: string | null;
  plan: { id: string; code: string; name: string } | null; owner: { fullName: string; email: string | null } | null; tables: number; orders: number;
}

export default function AdminPage() {
  const user = useRequireRole(['SUPER_ADMIN']);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [rows, setRows] = useState<RestaurantRow[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [onboarding, setOnboarding] = useState(false);
  const [editing, setEditing] = useState<RestaurantRow | null>(null);
  const [editingPlan, setEditingPlan] = useState<Plan | 'new' | null>(null);

  const load = useCallback(async () => {
    try {
      const [o, p, r] = await Promise.all([
        api<Overview>('/admin/overview'),
        api<Plan[]>('/admin/plans'),
        api<RestaurantRow[]>(`/admin/restaurants${search ? `?search=${encodeURIComponent(search)}` : ''}`),
      ]);
      setOverview(o);
      setPlans(p);
      setRows(r);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [search]);
  useEffect(() => {
    if (!user) return;
    const t = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(t);
  }, [user, load]);

  if (!user) return <Spinner label="Checking your sign-in" />;
  const now = Date.now();

  return (
    <div className="min-h-dvh">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <span className="font-display text-xl font-bold text-brand">{BRAND.name} platform</span>
          <button className="text-sm font-medium text-muted hover:text-ink" onClick={async () => { await logout(); window.location.href = '/login'; }}>Sign out</button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        <ErrorNote message={error} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label="Restaurants" value={overview?.restaurants ?? '…'} />
          <Stat label="Active subscriptions" value={overview?.active ?? '…'} />
          <Stat label="Expired" value={overview?.expired ?? '…'} />
          <Stat label="Orders today" value={overview?.ordersToday ?? '…'} />
          <Stat label="Paid through restaurants today" value={overview ? money(overview.gmvToday) : '…'} />
        </div>

        <Panel
          title="Restaurants"
          actions={
            <>
              <Input className="w-56" placeholder="Search name, code or city" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search restaurants" />
              <Button onClick={() => setOnboarding(true)}>Add restaurant</Button>
            </>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted">
                <tr>
                  <th className="py-2 font-medium">Restaurant</th><th className="font-medium">Owner</th><th className="font-medium">Plan</th>
                  <th className="font-medium">Ends</th><th className="font-medium">Tables</th><th className="font-medium">Orders</th><th />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => {
                  const expired = r.subscriptionEndsAt && new Date(r.subscriptionEndsAt).getTime() < now;
                  return (
                    <tr key={r.id}>
                      <td className="py-2">
                        <p className="font-semibold">{r.name} {!r.isActive && <Pill tone="chili">Suspended</Pill>}</p>
                        <p className="text-muted">{r.slug}{r.city ? `, ${r.city}` : ''}</p>
                      </td>
                      <td>{r.owner?.fullName}<p className="text-muted">{r.owner?.email}</p></td>
                      <td>{r.plan?.name ?? '–'}</td>
                      <td className={expired ? 'font-semibold text-chili' : ''}>{r.subscriptionEndsAt ? new Date(r.subscriptionEndsAt).toLocaleDateString('en-PK') : '–'}</td>
                      <td>{r.tables}</td>
                      <td>{r.orders}</td>
                      <td className="text-right"><Button size="sm" variant="secondary" onClick={() => setEditing(r)}>Manage</Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Plans" actions={<Button size="sm" variant="secondary" onClick={() => setEditingPlan('new')}>New plan</Button>}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {plans.map((p) => (
              <button key={p.id} onClick={() => setEditingPlan(p)} className="rounded-xl border border-line p-4 text-left hover:border-brand">
                <p className="font-display text-lg font-bold">{p.name} {!p.isActive && <Pill>Off</Pill>}</p>
                <p className="text-2xl font-bold">{money(p.priceMonthly)}<span className="text-sm font-normal text-muted"> a month</span></p>
                <p className="text-sm text-muted">Up to {p.maxTables} tables and {p.maxStaff} staff</p>
              </button>
            ))}
          </div>
        </Panel>
      </main>

      <Modal open={onboarding} onClose={() => setOnboarding(false)} title="Add restaurant">
        <OnboardForm plans={plans} onDone={() => { setOnboarding(false); void load(); }} />
      </Modal>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.name ?? ''}>
        {editing && <ManageForm row={editing} plans={plans} onDone={() => { setEditing(null); void load(); }} />}
      </Modal>
      <Modal open={!!editingPlan} onClose={() => setEditingPlan(null)} title={editingPlan === 'new' ? 'New plan' : 'Edit plan'}>
        {editingPlan && <PlanForm plan={editingPlan === 'new' ? null : editingPlan} onDone={() => { setEditingPlan(null); void load(); }} />}
      </Modal>
    </div>
  );
}

function OnboardForm({ plans, onDone }: { plans: Plan[]; onDone: () => void }) {
  const [f, setF] = useState({ name: '', slug: '', city: '', phone: '', ownerName: '', ownerEmail: '', ownerPassword: '', planCode: 'TRIAL' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ slug: string } | null>(null);
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  if (done) {
    return (
      <div className="space-y-3">
        <p className="font-display text-xl font-bold">Restaurant created</p>
        <p>The owner signs in with <strong>{f.ownerEmail}</strong>. Staff will use the restaurant code <strong>{done.slug}</strong>.</p>
        <Button className="w-full" onClick={onDone}>Done</Button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Field label="Restaurant name"><Input value={f.name} onChange={set('name')} /></Field>
        <Field label="Restaurant code (optional)" hint="Made from the name if empty"><Input value={f.slug} onChange={set('slug')} /></Field>
        <Field label="City"><Input value={f.city} onChange={set('city')} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Owner name"><Input value={f.ownerName} onChange={set('ownerName')} /></Field>
        <Field label="Owner email"><Input type="email" value={f.ownerEmail} onChange={set('ownerEmail')} /></Field>
        <Field label="Owner password"><Input type="password" value={f.ownerPassword} onChange={set('ownerPassword')} autoComplete="new-password" /></Field>
        <Field label="Plan">
          <Select value={f.planCode} onChange={set('planCode')}>
            {plans.filter((p) => p.isActive).map((p) => <option key={p.id} value={p.code}>{p.name}</option>)}
          </Select>
        </Field>
      </div>
      <ErrorNote message={error} />
      <Button
        className="w-full"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const res = await api<{ slug: string }>('/admin/restaurants', 'POST', {
              ...f, slug: f.slug || undefined, city: f.city || undefined, phone: f.phone || undefined,
            });
            setDone(res);
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        Create restaurant and owner login
      </Button>
    </div>
  );
}

function ManageForm({ row, plans, onDone }: { row: RestaurantRow; plans: Plan[]; onDone: () => void }) {
  const [planId, setPlanId] = useState(row.plan?.id ?? '');
  const [ends, setEnds] = useState(row.subscriptionEndsAt ? row.subscriptionEndsAt.slice(0, 10) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await api(`/admin/restaurants/${row.id}`, 'PATCH', body);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      <Field label="Plan">
        <Select value={planId} onChange={(e) => setPlanId(e.target.value)}>
          {plans.map((p) => <option key={p.id} value={p.id}>{p.name} ({money(p.priceMonthly)})</option>)}
        </Select>
      </Field>
      <Field label="Subscription ends on" hint="Customers can order by QR until the end of this day">
        <Input type="date" value={ends} onChange={(e) => setEnds(e.target.value)} />
      </Field>
      <ErrorNote message={error} />
      <div className="flex justify-between">
        <Button variant={row.isActive ? 'danger' : 'secondary'} busy={busy} onClick={() => save({ isActive: !row.isActive })}>
          {row.isActive ? 'Suspend restaurant' : 'Reactivate restaurant'}
        </Button>
        <Button busy={busy} onClick={() => save({ planId: planId || undefined, subscriptionEndsAt: ends || undefined })}>Save</Button>
      </div>
    </div>
  );
}

function PlanForm({ plan, onDone }: { plan: Plan | null; onDone: () => void }) {
  const [code, setCode] = useState(plan?.code ?? '');
  const [name, setName] = useState(plan?.name ?? '');
  const [price, setPrice] = useState(toRupeesField(plan?.priceMonthly));
  const [maxTables, setMaxTables] = useState(String(plan?.maxTables ?? 20));
  const [maxStaff, setMaxStaff] = useState(String(plan?.maxStaff ?? 10));
  const [isActive, setIsActive] = useState(plan?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      {!plan && <Field label="Code" hint="Short id, e.g. BASIC"><Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /></Field>}
      <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <div className="grid grid-cols-3 gap-2">
        <Field label="Price a month (Rs)"><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Tables"><Input type="number" value={maxTables} onChange={(e) => setMaxTables(e.target.value)} /></Field>
        <Field label="Staff"><Input type="number" value={maxStaff} onChange={(e) => setMaxStaff(e.target.value)} /></Field>
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} /> Offer this plan</label>
      <ErrorNote message={error} />
      <Button
        className="w-full"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const body = { name, priceMonthly: rupeesInput(price) ?? 0, maxTables: Number(maxTables), maxStaff: Number(maxStaff), isActive };
          try {
            if (plan) await api(`/admin/plans/${plan.id}`, 'PATCH', body);
            else await api('/admin/plans', 'POST', { ...body, code });
            onDone();
          } catch (e) {
            setError(errorMessage(e));
            setBusy(false);
          }
        }}
      >
        Save plan
      </Button>
    </div>
  );
}
