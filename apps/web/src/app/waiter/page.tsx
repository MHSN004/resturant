'use client';

import { useCallback, useState } from 'react';
import type { OrderView, ServiceRequestView, TableView } from '@dineflow/shared';
import { PendingPaymentActions, SessionPanel, TableGrid } from '../../components/Floor';
import { StaffShell, useShell } from '../../components/StaffShell';
import { Button, ErrorNote, Modal, cx } from '../../components/ui';
import { api, errorMessage, readAuth } from '../../lib/api';
import { REQUEST_LABEL, money } from '../../lib/format';
import { minutesSince, useChime, useNow, useRealtime } from '../../lib/hooks';

export default function WaiterPage() {
  return (
    <StaffShell roles={['OWNER', 'MANAGER', 'WAITER']}>
      <WaiterBoard />
    </StaffShell>
  );
}

function WaiterBoard() {
  const { user } = useShell();
  const [ready, setReady] = useState<OrderView[]>([]);
  const [requests, setRequests] = useState<ServiceRequestView[]>([]);
  const [tables, setTables] = useState<TableView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [openTable, setOpenTable] = useState<TableView | null>(null);
  const chime = useChime();
  const now = useNow(15_000);
  const token = readAuth()?.accessToken ?? null;

  const load = useCallback(async () => {
    try {
      const [o, r, t] = await Promise.all([
        api<OrderView[]>('/orders?status=READY'),
        api<ServiceRequestView[]>('/requests'),
        api<TableView[]>('/tables'),
      ]);
      setReady(o);
      setRequests(r);
      setTables(t);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  const onOrder = useCallback((o: OrderView) => {
    setReady((list) => {
      const rest = list.filter((x) => x.id !== o.id);
      return o.status === 'READY' ? [...rest, o] : rest;
    });
    if (o.status === 'READY') chime();
  }, [chime]);

  const onRequest = useCallback((r: ServiceRequestView) => {
    setRequests((list) => {
      const rest = list.filter((x) => x.id !== r.id);
      return r.status === 'DONE' ? rest : [...rest, r];
    });
  }, []);

  const live = useRealtime(
    token ? { accessToken: token } : null,
    {
      'order.updated': onOrder,
      'request.created': (r) => { onRequest(r); chime(); },
      'request.updated': onRequest,
      'payment.updated': () => void load(),
      'session.updated': () => void api<TableView[]>('/tables').then(setTables).catch(() => undefined),
    },
    load,
  );

  async function served(o: OrderView) {
    setBusy(o.id);
    try {
      onOrder(await api<OrderView>(`/orders/${o.id}/status`, 'PATCH', { status: 'SERVED' }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function handle(r: ServiceRequestView, status: 'ACKNOWLEDGED' | 'DONE') {
    setBusy(r.id);
    try {
      onRequest(await api<ServiceRequestView>(`/requests/${r.id}`, 'PATCH', { status }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const byTable = new Map<string, OrderView[]>();
  for (const o of [...ready].sort((a, b) => (a.readyAt ?? '').localeCompare(b.readyAt ?? ''))) {
    byTable.set(o.tableLabel, [...(byTable.get(o.tableLabel) ?? []), o]);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <h1 className="text-3xl font-bold">Floor</h1>
        <span className={cx('rounded-full px-2.5 py-0.5 text-xs font-semibold', live ? 'bg-leaf/12 text-leaf' : 'bg-chili/12 text-chili')}>
          {live ? 'Live' : 'Reconnecting'}
        </span>
      </div>
      <ErrorNote message={error} />

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-label="Calls from tables">
          <h2 className="mb-3 text-xl font-bold">Calls from tables</h2>
          <div className="space-y-2">
            {requests.map((r) => (
              <article
                key={r.id}
                className={cx(
                  'flex items-center justify-between gap-3 rounded-xl border-l-8 bg-white p-3',
                  r.type === 'PAY_CASH' ? 'border-accent' : r.type === 'REQUEST_BILL' ? 'border-brand' : 'border-chili',
                  r.status === 'ACKNOWLEDGED' && 'opacity-70',
                )}
              >
                <div>
                  <p className="font-display text-2xl font-bold leading-none">{r.tableLabel}</p>
                  <p className="text-sm">
                    {REQUEST_LABEL[r.type]}{r.amount ? `: ${money(r.amount)}` : ''}
                    <span className="text-muted">, {minutesSince(r.createdAt, now)} min ago</span>
                  </p>
                </div>
                <div className="flex gap-2">
                  {r.type === 'PAY_CASH' && r.paymentId ? (
                    <PendingPaymentActions paymentId={r.paymentId} method="CASH" amount={r.amount ?? 0} onDone={() => void load()} />
                  ) : (
                    <>
                      {r.status === 'OPEN' && (
                        <Button size="sm" variant="secondary" busy={busy === r.id} onClick={() => handle(r, 'ACKNOWLEDGED')}>On my way</Button>
                      )}
                      <Button size="sm" busy={busy === r.id} onClick={() => handle(r, 'DONE')}>Done</Button>
                    </>
                  )}
                </div>
              </article>
            ))}
            {requests.length === 0 && <p className="rounded-xl border border-dashed border-line p-6 text-center text-muted">No calls right now</p>}
          </div>
        </section>

        <section aria-label="Ready to serve">
          <h2 className="mb-3 text-xl font-bold">Ready to serve</h2>
          <div className="space-y-2">
            {[...byTable.entries()].map(([label, orders]) => (
              <article key={label} className="rounded-xl border-2 border-leaf bg-white p-3">
                <div className="flex items-baseline justify-between">
                  <p className="font-display text-3xl font-bold">{label}</p>
                  <p className="text-sm text-muted">ready {minutesSince(orders[0]!.readyAt ?? orders[0]!.placedAt, now)} min</p>
                </div>
                {orders.map((o) => (
                  <div key={o.id} className="mt-2 flex items-start justify-between gap-3 border-t border-line pt-2">
                    <ul className="text-sm">
                      {o.items.filter((i) => i.status === 'ACTIVE').map((i) => (
                        <li key={i.id}>{i.quantity} × {i.name}</li>
                      ))}
                    </ul>
                    <Button size="sm" busy={busy === o.id} onClick={() => served(o)}>Served</Button>
                  </div>
                ))}
              </article>
            ))}
            {byTable.size === 0 && <p className="rounded-xl border border-dashed border-line p-6 text-center text-muted">Nothing waiting at the pass</p>}
          </div>
        </section>
      </div>

      <section aria-label="Tables">
        <h2 className="mb-3 text-xl font-bold">Tables</h2>
        <TableGrid tables={tables} onOpen={setOpenTable} />
      </section>

      <Modal open={!!openTable} onClose={() => setOpenTable(null)} title={`Table ${openTable?.label ?? ''}`}>
        {openTable && user && <SessionPanel table={openTable} role={user.role} onChanged={() => void load()} />}
      </Modal>
    </div>
  );
}
