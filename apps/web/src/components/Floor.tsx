'use client';

import { useEffect, useState } from 'react';
import {
  PAYMENT_METHODS, isDigitalMethod,
  type MenuCategoryView, type PaymentMethod, type SessionView, type TableView, type UserRole,
} from '@dineflow/shared';
import { api, errorMessage, newRequestId } from '../lib/api';
import { METHOD_LABEL, money, rupeesInput, time, toRupeesField } from '../lib/format';
import { Button, ErrorNote, Field, Input, Modal, Pill, Select, cx } from './ui';

/** Table grid with live session state. */
export function TableGrid({ tables, onOpen }: { tables: TableView[]; onOpen: (t: TableView) => void }) {
  const areas = [...new Set(tables.filter((t) => t.isActive).map((t) => t.area ?? 'Tables'))];
  return (
    <div className="space-y-4">
      {areas.map((area) => (
        <div key={area}>
          <h3 className="mb-2 text-sm font-semibold text-muted">{area}</h3>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6">
            {tables.filter((t) => t.isActive && (t.area ?? 'Tables') === area).map((t) => (
              <button
                key={t.id}
                onClick={() => onOpen(t)}
                className={cx(
                  'rounded-xl border-2 p-3 text-left transition',
                  t.sessionStatus === 'BILL_REQUESTED' ? 'border-accent bg-accent/15'
                    : t.sessionStatus === 'OPEN' ? 'border-brand bg-brand/8' : 'border-line bg-white',
                )}
              >
                <span className="block font-display text-2xl font-bold">{t.label}</span>
                <span className="text-xs text-muted">
                  {t.sessionStatus === 'BILL_REQUESTED' ? 'Bill' : t.sessionStatus === 'OPEN' ? `Since ${time(t.openedAt!)}` : 'Free'}
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Everything a waiter/manager does for one table visit. */
export function SessionPanel({ table, role, onChanged, refreshKey = 0 }: { table: TableView; role: UserRole; onChanged: () => void; refreshKey?: number }) {
  const [session, setSession] = useState<SessionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [ordering, setOrdering] = useState(false);
  const [paying, setPaying] = useState(false);
  const [discounting, setDiscounting] = useState(false);
  const isMgmt = role === 'OWNER' || role === 'MANAGER';

  useEffect(() => {
    if (!table.sessionId) return setSession(null);
    api<SessionView>(`/sessions/${table.sessionId}`).then(setSession).catch((e) => setError(errorMessage(e)));
  }, [table.sessionId, refreshKey]);

  async function run(key: string, fn: () => Promise<SessionView>) {
    setBusy(key);
    setError(null);
    try {
      setSession(await fn());
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  if (!table.sessionId && !session) {
    return (
      <div className="space-y-3">
        <p className="text-muted">Table {table.label} is free.</p>
        <ErrorNote message={error} />
        <div className="flex gap-2">
          <Button busy={busy === 'open'} onClick={() => run('open', () => api(`/sessions/open/${table.id}`, 'POST'))}>Open table</Button>
          <Button variant="secondary" onClick={() => setOrdering(true)}>Take an order</Button>
        </div>
        <Modal open={ordering} onClose={() => setOrdering(false)} title={`Order for ${table.label}`}>
          <AssistedOrder tableId={table.id} onPlaced={() => { setOrdering(false); onChanged(); }} />
        </Modal>
      </div>
    );
  }
  if (!session) return <p className="text-muted">Loading…</p>;
  const b = session.bill;
  const closed = session.status === 'CLOSED';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={closed ? 'neutral' : session.status === 'BILL_REQUESTED' ? 'accent' : 'brand'}>
          {closed ? 'Closed' : session.status === 'BILL_REQUESTED' ? 'Bill requested' : 'Open'}
        </Pill>
        <span className="text-sm text-muted">Opened {time(session.openedAt)}</span>
      </div>

      <ul className="divide-y divide-line rounded-lg border border-line">
        {session.orders.map((o) => (
          <li key={o.id} className="p-3 text-sm">
            <div className="mb-1 flex justify-between font-semibold">
              <span>#{o.orderNo}</span>
              <span className="text-muted">{o.status.toLowerCase()}</span>
            </div>
            {o.items.map((i) => (
              <div key={i.id} className={cx('flex justify-between', (i.status === 'CANCELLED' || o.status === 'CANCELLED') && 'text-muted line-through')}>
                <span>{i.quantity} × {i.name}{i.options.length ? ` (${i.options.map((x) => x.name).join(', ')})` : ''}</span>
                <span>{money(i.lineTotal)}</span>
              </div>
            ))}
          </li>
        ))}
        {session.orders.length === 0 && <li className="p-3 text-sm text-muted">No orders yet.</li>}
      </ul>

      <dl className="space-y-1 text-sm">
        <Line label="Items" value={money(b.subtotal)} />
        {b.discounts.map((d) => (
          <div key={d.id} className="flex justify-between">
            <dt className="text-muted">
              {d.couponCode ? `Coupon ${d.couponCode}` : `Discount ${d.type === 'PERCENT' ? `${d.value / 100}%` : money(d.value)}`}{d.reason ? `, ${d.reason}` : ''}
              {isMgmt && !closed && (
                <button
                  className="ml-2 text-chili"
                  onClick={() => run('rmdisc', () => api(`/sessions/${session.id}/discounts/${d.id}`, 'DELETE'))}
                >
                  remove
                </button>
              )}
            </dt>
          </div>
        ))}
        {b.discount > 0 && <Line label="Discount total" value={`−${money(b.discount)}`} />}
        {b.serviceCharge > 0 && <Line label="Service charge" value={money(b.serviceCharge)} />}
        {b.tax > 0 && <Line label="Tax" value={money(b.tax)} />}
        <div className="flex justify-between border-t border-line pt-1 font-display text-lg font-bold">
          <dt>Total</dt>
          <dd>{money(b.total)}</dd>
        </div>
        <Line label="Paid" value={money(b.paid)} />
        {!closed && <Line label="Balance" value={money(b.balance)} strong />}
      </dl>

      {b.payments.length > 0 && (
        <ul className="space-y-2">
          {b.payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg bg-paper p-2 text-sm">
              <span>
                {METHOD_LABEL[p.method]} {money(p.amount)}
                {p.reference && <span className="text-muted"> ref {p.reference}</span>}
                {p.tendered && p.tendered > p.amount && <span className="text-muted"> change {money(p.tendered - p.amount)}</span>}
              </span>
              {p.status === 'PENDING' ? (
                <PendingPaymentActions paymentId={p.id} method={p.method} amount={p.amount} onDone={(s) => { setSession(s); onChanged(); }} />
              ) : (
                <Pill tone={p.status === 'CONFIRMED' ? 'leaf' : 'chili'}>{p.status === 'CONFIRMED' ? `Confirmed${p.confirmedByName ? ` by ${p.confirmedByName}` : ''}` : 'Rejected'}</Pill>
              )}
            </li>
          ))}
        </ul>
      )}

      <ErrorNote message={error} />
      {!closed && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setOrdering(true)}>Add order</Button>
          {b.balance - b.pending > 0 && <Button onClick={() => setPaying(true)}>Take payment</Button>}
          {isMgmt && <Button variant="secondary" onClick={() => setDiscounting(true)}>Discount</Button>}
          {(b.total === 0 || b.settled) && (
            <Button variant="secondary" busy={busy === 'close'} onClick={() => run('close', () => api(`/sessions/${session.id}/close`, 'POST'))}>
              Close table
            </Button>
          )}
        </div>
      )}

      <Modal open={ordering} onClose={() => setOrdering(false)} title={`Order for ${table.label}`}>
        <AssistedOrder tableId={table.id} onPlaced={async () => { setOrdering(false); setSession(await api(`/sessions/${session.id}`)); onChanged(); }} />
      </Modal>
      <Modal open={paying} onClose={() => setPaying(false)} title={`Payment for ${table.label}`}>
        <RecordPayment sessionId={session.id} balance={b.balance - b.pending} onDone={(s) => { setSession(s); setPaying(false); onChanged(); }} />
      </Modal>
      <Modal open={discounting} onClose={() => setDiscounting(false)} title="Add discount">
        <DiscountForm sessionId={session.id} onDone={(s) => { setSession(s); setDiscounting(false); onChanged(); }} />
      </Modal>
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cx('flex justify-between', strong && 'font-semibold')}>
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** Confirm cash collected (with change) or a digital transaction; or reject it. */
export function PendingPaymentActions({ paymentId, method, amount, onDone }: {
  paymentId: string; method: PaymentMethod; amount: number; onDone: (s: SessionView) => void;
}) {
  const [open, setOpen] = useState(false);
  const [tendered, setTendered] = useState(toRupeesField(amount));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cash = method === 'CASH';
  const given = rupeesInput(tendered);

  async function go(path: string, body: unknown) {
    setBusy(true);
    setError(null);
    try {
      onDone(await api<SessionView>(path, 'POST', body));
      setOpen(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" variant={cash ? 'accent' : 'primary'} onClick={() => setOpen(true)}>{cash ? 'Collect cash' : 'Verify'}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={cash ? `Collect ${money(amount)}` : `Verify ${METHOD_LABEL[method]} ${money(amount)}`}>
        <div className="space-y-4">
          {cash ? (
            <>
              <Field label="Cash received (Rs)">
                <Input inputMode="decimal" value={tendered} onChange={(e) => setTendered(e.target.value)} />
              </Field>
              {given !== null && given >= amount && <p className="font-display text-2xl font-bold">Change: {money(given - amount)}</p>}
              <Button size="lg" className="w-full" busy={busy} disabled={given === null || given < amount}
                onClick={() => go(`/payments/${paymentId}/confirm`, { tendered: given })}>
                Cash received
              </Button>
            </>
          ) : (
            <>
              <p className="text-sm text-muted">Check that the amount arrived in your {METHOD_LABEL[method]} account before confirming.</p>
              <Button size="lg" className="w-full" busy={busy} onClick={() => go(`/payments/${paymentId}/confirm`, {})}>Payment received</Button>
            </>
          )}
          <div className="border-t border-line pt-4">
            <Field label="Reject with a reason">
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={cash ? 'Customer will pay another way' : 'Transaction not found'} />
            </Field>
            <Button variant="danger" className="mt-2 w-full" busy={busy} disabled={reason.trim().length < 2}
              onClick={() => go(`/payments/${paymentId}/reject`, { reason: reason.trim() })}>
              Reject payment
            </Button>
          </div>
          <ErrorNote message={error} />
        </div>
      </Modal>
    </>
  );
}

function RecordPayment({ sessionId, balance, onDone }: { sessionId: string; balance: number; onDone: (s: SessionView) => void }) {
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [amount, setAmount] = useState(toRupeesField(balance));
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestId] = useState(newRequestId);
  const amt = rupeesInput(amount);
  const given = tendered ? rupeesInput(tendered) : null;
  return (
    <div className="space-y-3">
      <Field label="Method">
        <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
          {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
        </Select>
      </Field>
      <Field label="Amount (Rs)" hint={`Balance ${money(balance)}`}>
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      {method === 'CASH' ? (
        <Field label="Cash received (Rs, optional)">
          <Input inputMode="decimal" value={tendered} onChange={(e) => setTendered(e.target.value)} />
        </Field>
      ) : (
        <Field label="Transaction ID">
          <Input value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
      )}
      {given !== null && amt !== null && given >= amt && <p className="font-semibold">Change: {money(given - amt)}</p>}
      {isDigitalMethod(method) && (
        <Field label="Customer mobile for points (optional)">
          <Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="03001234567" />
        </Field>
      )}
      <ErrorNote message={error} />
      <Button
        className="w-full"
        size="lg"
        busy={busy}
        disabled={!amt || (isDigitalMethod(method) && reference.trim().length < 4)}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            onDone(await api<SessionView>(`/sessions/${sessionId}/payments`, 'POST', {
              clientRequestId: requestId, method, amount: amt,
              tendered: method === 'CASH' && given ? given : undefined,
              reference: isDigitalMethod(method) ? reference.trim() : undefined,
              phone: phone.trim() || undefined,
            }));
          } catch (e) {
            setError(errorMessage(e));
            setBusy(false);
          }
        }}
      >
        Record {amt ? money(amt) : 'payment'}
      </Button>
    </div>
  );
}

function DiscountForm({ sessionId, onDone }: { sessionId: string; onDone: (s: SessionView) => void }) {
  const [type, setType] = useState<'PERCENT' | 'FIXED'>('PERCENT');
  const [value, setValue] = useState('10');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const v = type === 'PERCENT' ? Math.round(Number(value) * 100) : rupeesInput(value);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Field label="Type">
          <Select value={type} onChange={(e) => setType(e.target.value as 'PERCENT' | 'FIXED')}>
            <option value="PERCENT">Percent</option>
            <option value="FIXED">Fixed amount</option>
          </Select>
        </Field>
        <Field label={type === 'PERCENT' ? 'Percent' : 'Amount (Rs)'}>
          <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
      </div>
      <Field label="Reason">
        <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Regular customer, late food…" />
      </Field>
      <ErrorNote message={error} />
      <Button
        className="w-full"
        busy={busy}
        disabled={!v || v <= 0 || reason.trim().length < 2}
        onClick={async () => {
          setBusy(true);
          try {
            onDone(await api<SessionView>(`/sessions/${sessionId}/discounts`, 'POST', { type, value: v, reason: reason.trim() }));
          } catch (e) {
            setError(errorMessage(e));
            setBusy(false);
          }
        }}
      >
        Apply discount
      </Button>
    </div>
  );
}

/** Waiter takes an order on behalf of a table. */
export function AssistedOrder({ tableId, onPlaced }: { tableId: string; onPlaced: () => void }) {
  const [menu, setMenu] = useState<MenuCategoryView[] | null>(null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestId] = useState(newRequestId);
  const [search, setSearch] = useState('');
  useEffect(() => {
    api<MenuCategoryView[]>('/menu').then(setMenu).catch((e) => setError(errorMessage(e)));
  }, []);
  const items = (menu ?? []).flatMap((c) => c.items);
  const total = items.reduce((s, i) => s + (qty[i.id] ?? 0) * i.price, 0);
  const count = Object.values(qty).reduce((a, b) => a + b, 0);
  if (!menu) return <p className="text-muted">Loading menu…</p>;
  return (
    <div className="space-y-3">
      <Input placeholder="Search the menu" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="max-h-[45dvh] space-y-3 overflow-y-auto">
        {menu.map((c) => {
          const list = c.items.filter((i) => i.name.toLowerCase().includes(search.toLowerCase()));
          if (!list.length) return null;
          return (
            <div key={c.id}>
              <h3 className="text-sm font-semibold text-muted">{c.name}</h3>
              {list.map((i) => (
                <div key={i.id} className={cx('flex items-center justify-between border-b border-line py-2', !i.isAvailable && 'opacity-50')}>
                  <span>{i.name} <span className="text-sm text-muted">{money(i.price)}</span></span>
                  <span className="flex items-center gap-2">
                    <button className="size-8 rounded-md border border-line" disabled={!qty[i.id]} onClick={() => setQty((q) => ({ ...q, [i.id]: Math.max(0, (q[i.id] ?? 0) - 1) }))} aria-label={`Fewer ${i.name}`}>−</button>
                    <span className="w-5 text-center">{qty[i.id] ?? 0}</span>
                    <button className="size-8 rounded-md border border-line" disabled={!i.isAvailable} onClick={() => setQty((q) => ({ ...q, [i.id]: (q[i.id] ?? 0) + 1 }))} aria-label={`More ${i.name}`}>+</button>
                  </span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      <Input placeholder="Note for the kitchen (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <ErrorNote message={error} />
      <Button
        size="lg"
        className="w-full"
        busy={busy}
        disabled={count === 0}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await api(`/orders/table/${tableId}`, 'POST', {
              clientRequestId: requestId,
              note: note.trim() || undefined,
              items: Object.entries(qty).filter(([, n]) => n > 0).map(([menuItemId, quantity]) => ({ menuItemId, quantity })),
            });
            onPlaced();
          } catch (e) {
            setError(errorMessage(e));
            setBusy(false);
          }
        }}
      >
        Send {count} item{count === 1 ? '' : 's'} to kitchen, {money(total)}
      </Button>
    </div>
  );
}
