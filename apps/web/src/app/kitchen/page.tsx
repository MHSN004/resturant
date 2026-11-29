'use client';

import { useCallback, useEffect, useState } from 'react';
import type { MenuCategoryView, OrderStatus, OrderView } from '@dineflow/shared';
import { StaffShell, useShell } from '../../components/StaffShell';
import { Button, ErrorNote, Field, Input, Modal, Toggle, cx } from '../../components/ui';
import { api, errorMessage, readAuth } from '../../lib/api';
import { minutesSince, useChime, useNow, useRealtime } from '../../lib/hooks';

const COLUMNS: Array<{ status: OrderStatus; title: string; action?: { to: OrderStatus; label: string } }> = [
  { status: 'PLACED', title: 'New', action: { to: 'PREPARING', label: 'Start cooking' } },
  { status: 'PREPARING', title: 'Cooking', action: { to: 'READY', label: 'Ready to serve' } },
  { status: 'READY', title: 'Waiting for waiter' },
];

export default function KitchenPage() {
  return (
    <StaffShell roles={['OWNER', 'MANAGER', 'KITCHEN']} wide>
      <KitchenBoard />
    </StaffShell>
  );
}

function KitchenBoard() {
  useShell();
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<{ order: OrderView; itemId: string } | null>(null);
  const [stockOpen, setStockOpen] = useState(false);
  const chime = useChime();
  const now = useNow(15_000);
  const token = readAuth()?.accessToken ?? null;

  const load = useCallback(async () => {
    try {
      setOrders(await api<OrderView[]>('/orders'));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  const upsert = useCallback((o: OrderView) => {
    setOrders((list) => {
      const rest = list.filter((x) => x.id !== o.id);
      return ['PLACED', 'PREPARING', 'READY'].includes(o.status) ? [...rest, o] : rest;
    });
  }, []);

  const live = useRealtime(
    token ? { accessToken: token } : null,
    {
      'order.created': (o) => {
        upsert(o);
        chime();
        setFresh((s) => new Set(s).add(o.id));
        window.setTimeout(() => setFresh((s) => { const n = new Set(s); n.delete(o.id); return n; }), 8000);
      },
      'order.updated': upsert,
    },
    load,
  );

  async function move(o: OrderView, to: OrderStatus) {
    setBusy(o.id);
    try {
      upsert(await api<OrderView>(`/orders/${o.id}/status`, 'PATCH', { status: to }));
    } catch (e) {
      setError(errorMessage(e));
      await load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-bold">Kitchen</h1>
          <span className={cx('rounded-full px-2.5 py-0.5 text-xs font-semibold', live ? 'bg-leaf/12 text-leaf' : 'bg-chili/12 text-chili')}>
            {live ? 'Live' : 'Reconnecting'}
          </span>
        </div>
        <Button variant="secondary" onClick={() => setStockOpen(true)}>Sold-out items</Button>
      </div>
      <ErrorNote message={error} />

      <div className="mt-2 grid gap-5 lg:grid-cols-3">
        {COLUMNS.map((col) => {
          const list = orders
            .filter((o) => o.status === col.status)
            .sort((a, b) => a.placedAt.localeCompare(b.placedAt));
          return (
            <section key={col.status} className="min-h-40 rounded-2xl bg-[#e8ece9] p-3" aria-label={col.title}>
              <h2 className="mb-3 flex items-baseline justify-between px-1 text-xl font-bold">
                {col.title}
                <span className="font-sans text-base font-semibold text-muted">{list.length}</span>
              </h2>
              <div className="space-y-4">
                {list.map((o) => {
                  const since = col.status === 'READY' ? (o.readyAt ?? o.placedAt) : o.placedAt;
                  const mins = minutesSince(since, now);
                  const late = col.status !== 'READY' ? mins >= 20 : mins >= 5;
                  return (
                    <article key={o.id} className={cx('chit rounded-t-lg p-4', fresh.has(o.id) && 'arrive ring-4 ring-accent')}>
                      <header className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-display text-4xl font-extrabold leading-none">{o.tableLabel}</p>
                          <p className="mt-1 text-sm text-muted">Order #{o.orderNo}{o.source === 'STAFF' ? ', by waiter' : ''}</p>
                        </div>
                        <p className={cx('rounded-md px-2 py-1 font-display text-2xl font-bold tabular-nums', late ? 'bg-chili text-white' : 'bg-black/5')}>
                          {mins}m
                        </p>
                      </header>
                      <ul className="mt-3 space-y-2 border-t border-dashed border-[#d9d1b8] pt-3">
                        {o.items.map((i) => (
                          <li key={i.id} className={cx('flex items-start justify-between gap-2', i.status === 'CANCELLED' && 'opacity-40 line-through')}>
                            <div>
                              <p className="font-display text-xl font-semibold leading-tight">
                                <span className="mr-1.5 inline-block min-w-7 rounded bg-ink px-1.5 text-center text-white">{i.quantity}</span>
                                {i.name}
                              </p>
                              {i.options.length > 0 && <p className="ml-9 text-sm font-medium">+ {i.options.map((x) => x.name).join(', ')}</p>}
                              {i.note && <p className="ml-9 rounded bg-accent/30 px-1.5 text-sm font-semibold">{i.note}</p>}
                            </div>
                            {i.status === 'ACTIVE' && col.status !== 'READY' && o.items.filter((x) => x.status === 'ACTIVE').length > 0 && (
                              <button
                                className="shrink-0 rounded px-1.5 text-xs font-semibold text-chili hover:bg-chili/10"
                                onClick={() => setCancelling({ order: o, itemId: i.id })}
                              >
                                Can’t make
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                      {o.note && <p className="mt-3 rounded-md bg-accent/30 px-2 py-1.5 text-sm font-semibold">{o.note}</p>}
                      {col.action && (
                        <Button
                          size="lg"
                          variant={col.status === 'PLACED' ? 'accent' : 'primary'}
                          className="mt-4 w-full"
                          busy={busy === o.id}
                          onClick={() => move(o, col.action!.to)}
                        >
                          {col.action.label}
                        </Button>
                      )}
                    </article>
                  );
                })}
                {list.length === 0 && <p className="px-1 py-6 text-center text-muted">Nothing here</p>}
              </div>
            </section>
          );
        })}
      </div>

      <Modal open={!!cancelling} onClose={() => setCancelling(null)} title="Remove item from order">
        {cancelling && (
          <CancelItem
            order={cancelling.order}
            itemId={cancelling.itemId}
            onDone={(o) => { upsert(o); setCancelling(null); }}
          />
        )}
      </Modal>
      <Modal open={stockOpen} onClose={() => setStockOpen(false)} title="Sold-out items">
        <StockList />
      </Modal>
    </div>
  );
}

function CancelItem({ order, itemId, onDone }: { order: OrderView; itemId: string; onDone: (o: OrderView) => void }) {
  const item = order.items.find((i) => i.id === itemId);
  const [reason, setReason] = useState('Out of stock');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <p>
        Remove <strong>{item?.quantity} × {item?.name}</strong> from table {order.tableLabel}. It will come off the guest’s bill and
        they will see it was removed.
      </p>
      <Field label="Reason">
        <Input value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorNote message={error} />
      <Button
        variant="danger"
        className="w-full"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          try {
            onDone(await api<OrderView>(`/orders/${order.id}/items/${itemId}/cancel`, 'POST', { reason }));
          } catch (e) {
            setError(errorMessage(e));
            setBusy(false);
          }
        }}
      >
        Remove item
      </Button>
    </div>
  );
}

function StockList() {
  const [menu, setMenu] = useState<MenuCategoryView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<MenuCategoryView[]>('/menu').then(setMenu).catch((e) => setError(errorMessage(e)));
  }, []);
  async function toggle(id: string, isAvailable: boolean) {
    setMenu((m) => m?.map((c) => ({ ...c, items: c.items.map((i) => (i.id === id ? { ...i, isAvailable } : i)) })) ?? null);
    try {
      await api(`/menu/items/${id}/availability`, 'PATCH', { isAvailable });
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  if (!menu) return <p className="text-muted">Loading menu…</p>;
  return (
    <div>
      <p className="mb-3 text-sm text-muted">Switch an item off and guests stop seeing it right away.</p>
      <ErrorNote message={error} />
      {menu.map((c) => (
        <div key={c.id} className="mb-3">
          <h3 className="font-bold">{c.name}</h3>
          <div className="divide-y divide-line">
            {c.items.map((i) => (
              <Toggle key={i.id} label={i.name} checked={i.isAvailable} onChange={(v) => toggle(i.id, v)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
