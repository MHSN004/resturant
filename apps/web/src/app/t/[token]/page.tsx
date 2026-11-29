'use client';

import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DIGITAL_PAYMENT_METHODS, ORDER_STATUS_LABEL, isDigitalMethod, normalizePkPhone, payableNow,
  type JoinSessionResponse, type MenuItemView, type OrderStatus, type PaymentMethod, type PublicMenu, type SessionView,
} from '@dineflow/shared';
import { brandStyle } from '../../../components/StaffShell';
import { Button, ErrorNote, Field, Input, Modal, Pill, Spinner, Textarea, cx } from '../../../components/ui';
import { errorMessage, newRequestId, publicApi } from '../../../lib/api';
import { METHOD_LABEL, money, pct } from '../../../lib/format';
import { useRealtime } from '../../../lib/hooks';

interface CartLine {
  key: string;
  item: MenuItemView;
  quantity: number;
  optionIds: string[];
  note: string;
}

type Tab = 'menu' | 'orders' | 'bill';

const tokenKey = (qr: string) => `df.session.${qr}`;
const store = {
  get: (k: string) => { try { return window.localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v) window.localStorage.setItem(k, v); else window.localStorage.removeItem(k); } catch { /* private mode */ } },
};

const STEPS: OrderStatus[] = ['PLACED', 'PREPARING', 'READY', 'SERVED'];

export default function CustomerPage() {
  const { token: qr } = useParams<{ token: string }>();
  const [menu, setMenu] = useState<PublicMenu | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [session, setSession] = useState<SessionView | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [waitingForWaiter, setWaitingForWaiter] = useState(false);
  const [tab, setTab] = useState<Tab>('menu');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [picking, setPicking] = useState<MenuItemView | null>(null);
  const [cartOpen, setCartOpen] = useState(false);

  const join = useCallback(async () => {
    const res = await publicApi<JoinSessionResponse>(`/tables/${qr}/session`, 'POST');
    setMenu(res.menu);
    setSessionToken(res.sessionToken);
    setSession(res.session);
    setWaitingForWaiter(!res.sessionToken);
    store.set(tokenKey(qr), res.sessionToken);
  }, [qr]);

  // Initial load: resume a stored visit, otherwise join (or open) the table's session.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stored = store.get(tokenKey(qr));
        if (stored) {
          try {
            const [preview, s] = await Promise.all([
              publicApi<JoinSessionResponse>(`/tables/${qr}`),
              publicApi<SessionView>('/session', 'GET', undefined, stored),
            ]);
            if (cancelled) return;
            const recent = !s.closedAt || Date.now() - new Date(s.closedAt).getTime() < 3 * 3600_000;
            if (recent) {
              setMenu(preview.menu);
              setSessionToken(stored);
              setSession(s);
              if (s.status === 'CLOSED') setTab('bill');
              return;
            }
          } catch {
            store.set(tokenKey(qr), null);
          }
        }
        await join();
      } catch (e) {
        if (!cancelled) setFatal(errorMessage(e));
      }
    })();
    return () => { cancelled = true; };
  }, [qr, join]);

  const refresh = useCallback(async () => {
    if (!sessionToken) return;
    try {
      setSession(await publicApi<SessionView>('/session', 'GET', undefined, sessionToken));
    } catch { /* keep last state; next resync retries */ }
  }, [sessionToken]);

  const live = useRealtime(
    sessionToken ? { sessionToken } : null,
    {
      'order.created': refresh, 'order.updated': refresh, 'payment.updated': refresh,
      'session.updated': refresh, 'request.updated': refresh, 'request.created': refresh,
    },
    refresh,
    20_000,
  );

  const cartTotal = cart.reduce((s, l) => s + (l.item.price + optionsTotal(l.item, l.optionIds)) * l.quantity, 0);
  const cartCount = cart.reduce((s, l) => s + l.quantity, 0);

  if (fatal) {
    return (
      <main className="grid min-h-dvh place-items-center p-6 text-center">
        <div>
          <h1 className="text-2xl font-bold">This QR code is not working</h1>
          <p className="mt-2 text-muted">{fatal}</p>
          <p className="mt-1 text-muted">Ask a waiter for help.</p>
        </div>
      </main>
    );
  }
  if (!menu) return <Spinner label="Opening the menu" />;

  const r = menu.restaurant;
  const closed = session?.status === 'CLOSED';
  const canOrder = !!sessionToken && !closed && r.acceptingOrders;

  return (
    <div style={brandStyle(r)} className="mx-auto min-h-dvh max-w-xl bg-paper pb-28">
      <header className="sticky top-0 z-20 bg-brand text-white">
        <div className="flex items-center gap-3 px-4 pt-4 pb-3">
          {r.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={r.logoUrl} alt="" className="size-11 rounded-xl bg-white object-cover" />
          ) : (
            <span className="grid size-11 place-items-center rounded-xl bg-white/15 font-display text-xl font-bold">{r.name.slice(0, 1)}</span>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-bold leading-tight">{r.name}</h1>
            <p className="text-sm text-white/80">Table {menu.table.label}{menu.table.area ? `, ${menu.table.area}` : ''}</p>
          </div>
          {sessionToken && (
            <span className={cx('size-2.5 rounded-full', live ? 'bg-accent' : 'bg-white/40')} title={live ? 'Live updates on' : 'Reconnecting'} />
          )}
        </div>
        <nav className="grid grid-cols-3 text-sm font-semibold" aria-label="Sections">
          {(['menu', 'orders', 'bill'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              aria-current={tab === t ? 'page' : undefined}
              className={cx('border-b-3 py-2.5', tab === t ? 'border-accent text-white' : 'border-transparent text-white/70')}
            >
              {t === 'menu' ? 'Menu' : t === 'orders' ? `My orders${session?.orders.length ? ` (${session.orders.length})` : ''}` : 'Bill'}
            </button>
          ))}
        </nav>
      </header>

      {!r.acceptingOrders && (
        <p className="m-4 rounded-lg bg-chili/10 p-3 text-sm text-chili">Online ordering is paused here right now. Please order with a waiter.</p>
      )}
      {waitingForWaiter && (
        <div className="m-4 rounded-lg bg-accent/20 p-3 text-sm">
          A waiter will open your table shortly. You can browse the menu meanwhile.
          <Button size="sm" variant="secondary" className="ml-2" onClick={() => join().catch(() => undefined)}>Check again</Button>
        </div>
      )}

      {tab === 'menu' && <MenuView menu={menu} canOrder={canOrder} onPick={setPicking} />}
      {tab === 'orders' && <OrdersView session={session} onBrowse={() => setTab('menu')} />}
      {tab === 'bill' && session && sessionToken && (
        <BillView menu={menu} session={session} token={sessionToken} onUpdate={setSession} onNewVisit={async () => { store.set(tokenKey(qr), null); setCart([]); setTab('menu'); await join(); }} />
      )}
      {tab === 'bill' && !session && <p className="p-6 text-center text-muted">Your bill appears here after you order.</p>}

      {cartCount > 0 && canOrder && (
        <div className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-xl p-3">
          <Button size="lg" className="w-full justify-between shadow-lg" onClick={() => setCartOpen(true)}>
            <span>View order ({cartCount})</span>
            <span>{money(cartTotal)}</span>
          </Button>
        </div>
      )}

      <Modal open={!!picking} onClose={() => setPicking(null)} title={picking?.name ?? ''}>
        {picking && (
          <ItemPicker
            item={picking}
            onAdd={(line) => {
              setCart((c) => [...c, line]);
              setPicking(null);
            }}
          />
        )}
      </Modal>

      <Modal open={cartOpen} onClose={() => setCartOpen(false)} title="Your order">
        {sessionToken && (
          <CartView
            cart={cart}
            setCart={setCart}
            token={sessionToken}
            onPlaced={async () => {
              setCart([]);
              setCartOpen(false);
              setTab('orders');
              await refresh();
            }}
          />
        )}
      </Modal>
    </div>
  );
}

function optionsTotal(item: MenuItemView, ids: string[]): number {
  return item.options.filter((o) => ids.includes(o.id)).reduce((s, o) => s + o.priceDelta, 0);
}

function MenuView({ menu, canOrder, onPick }: { menu: PublicMenu; canOrder: boolean; onPick: (i: MenuItemView) => void }) {
  const [active, setActive] = useState(menu.categories[0]?.id ?? '');
  return (
    <div>
      {menu.featured.length > 0 && (
        <section className="px-4 pt-5">
          <h2 className="text-lg font-bold">House favourites</h2>
          <div className="-mx-4 mt-3 flex snap-x gap-3 overflow-x-auto px-4 pb-2">
            {menu.featured.map((i) => (
              <button
                key={i.id}
                disabled={!canOrder || !i.isAvailable}
                onClick={() => onPick(i)}
                className="w-40 shrink-0 snap-start overflow-hidden rounded-xl border border-line bg-white text-left disabled:opacity-60"
              >
                {i.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={i.imageUrl} alt="" className="h-24 w-full object-cover" />
                ) : (
                  <div className="h-24 bg-brand/10" />
                )}
                <div className="p-2.5">
                  <p className="line-clamp-2 font-display font-semibold leading-tight">{i.name}</p>
                  <p className="mt-1 text-sm text-muted">{money(i.price)}</p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      <nav className="sticky top-[104px] z-10 mt-3 flex gap-2 overflow-x-auto bg-paper px-4 py-2" aria-label="Categories">
        {menu.categories.map((c) => (
          <a
            key={c.id}
            href={`#cat-${c.id}`}
            onClick={() => setActive(c.id)}
            className={cx('whitespace-nowrap rounded-full border px-3 py-1 text-sm font-medium', active === c.id ? 'border-brand bg-brand text-white' : 'border-line bg-white')}
          >
            {c.name}
          </a>
        ))}
      </nav>

      {menu.categories.map((c) => (
        <section key={c.id} id={`cat-${c.id}`} className="scroll-mt-40 px-4 pt-4">
          <h2 className="text-xl font-bold">{c.name}</h2>
          <ul className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line bg-white">
            {c.items.map((i) => (
              <li key={i.id} className={cx('flex gap-3 p-3', !i.isAvailable && 'opacity-55')}>
                <div className="min-w-0 flex-1">
                  <p className="font-display text-[17px] font-semibold leading-snug">{i.name}</p>
                  {i.description && <p className="mt-0.5 line-clamp-2 text-sm text-muted">{i.description}</p>}
                  <p className="mt-1 font-semibold">{money(i.price)}</p>
                  {!i.isAvailable && <p className="text-sm font-medium text-chili">Sold out for now</p>}
                </div>
                <div className="flex flex-col items-end justify-between gap-2">
                  {i.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={i.imageUrl} alt="" className="size-20 rounded-lg object-cover" />
                  )}
                  {canOrder && i.isAvailable && (
                    <Button size="sm" onClick={() => onPick(i)} aria-label={`Add ${i.name}`}>Add</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {menu.categories.length === 0 && <p className="p-8 text-center text-muted">The menu is being prepared. Please ask a waiter.</p>}
    </div>
  );
}

function ItemPicker({ item, onAdd }: { item: MenuItemView; onAdd: (l: CartLine) => void }) {
  const [qty, setQty] = useState(1);
  const [optionIds, setOptionIds] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const groups = useMemo(() => {
    const m = new Map<string, MenuItemView['options']>();
    for (const o of item.options) m.set(o.groupName, [...(m.get(o.groupName) ?? []), o]);
    return [...m.entries()];
  }, [item]);
  const unit = item.price + optionsTotal(item, optionIds);
  return (
    <div className="space-y-4">
      {item.description && <p className="text-muted">{item.description}</p>}
      {groups.map(([group, opts]) => (
        <fieldset key={group}>
          <legend className="mb-1 font-semibold">{group}</legend>
          {opts.map((o) => (
            <label key={o.id} className="flex items-center justify-between border-b border-line py-2 last:border-0">
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--brand)]"
                  checked={optionIds.includes(o.id)}
                  onChange={(e) => setOptionIds((ids) => (e.target.checked ? [...ids, o.id] : ids.filter((x) => x !== o.id)))}
                />
                {o.name}
              </span>
              <span className="text-sm text-muted">{o.priceDelta ? `+${money(o.priceDelta)}` : 'Free'}</span>
            </label>
          ))}
        </fieldset>
      ))}
      <Field label="Note for the kitchen (optional)">
        <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Less spicy, no onions…" />
      </Field>
      <div className="flex items-center gap-3">
        <div className="flex items-center rounded-lg border border-line">
          <button className="h-11 w-11 text-xl" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Fewer">−</button>
          <span className="w-8 text-center font-semibold" aria-live="polite">{qty}</span>
          <button className="h-11 w-11 text-xl" onClick={() => setQty((q) => Math.min(99, q + 1))} aria-label="More">+</button>
        </div>
        <Button size="lg" className="flex-1" onClick={() => onAdd({ key: newRequestId(), item, quantity: qty, optionIds, note: note.trim() })}>
          Add {money(unit * qty)}
        </Button>
      </div>
    </div>
  );
}

function CartView({ cart, setCart, token, onPlaced }: {
  cart: CartLine[]; setCart: (f: (c: CartLine[]) => CartLine[]) => void; token: string; onPlaced: () => Promise<void>;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Same id for retries of this cart so a double tap or a timeout never creates two orders.
  const [requestId, setRequestId] = useState(newRequestId);
  const total = cart.reduce((s, l) => s + (l.item.price + optionsTotal(l.item, l.optionIds)) * l.quantity, 0);

  async function place() {
    setBusy(true);
    setError(null);
    try {
      await publicApi('/session/orders', 'POST', {
        clientRequestId: requestId,
        note: note.trim() || undefined,
        items: cart.map((l) => ({ menuItemId: l.item.id, quantity: l.quantity, optionIds: l.optionIds, note: l.note || undefined })),
      }, token);
      setRequestId(newRequestId());
      await onPlaced();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (cart.length === 0) return <p className="text-muted">Your order is empty.</p>;
  return (
    <div className="space-y-4">
      <ul className="divide-y divide-line">
        {cart.map((l) => (
          <li key={l.key} className="flex items-start justify-between gap-3 py-3">
            <div>
              <p className="font-semibold">{l.quantity} × {l.item.name}</p>
              {l.optionIds.length > 0 && (
                <p className="text-sm text-muted">{l.item.options.filter((o) => l.optionIds.includes(o.id)).map((o) => o.name).join(', ')}</p>
              )}
              {l.note && <p className="text-sm italic text-muted">“{l.note}”</p>}
            </div>
            <div className="text-right">
              <p>{money((l.item.price + optionsTotal(l.item, l.optionIds)) * l.quantity)}</p>
              <button className="text-sm text-chili" onClick={() => setCart((c) => c.filter((x) => x.key !== l.key))}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
      <Field label="Anything else? (optional)">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} />
      </Field>
      <div className="flex items-center justify-between font-display text-lg font-bold">
        <span>Items total</span>
        <span>{money(total)}</span>
      </div>
      <p className="text-xs text-muted">Tax and service charge are added on the bill.</p>
      <ErrorNote message={error} />
      <Button size="lg" className="w-full" busy={busy} onClick={place}>Send to kitchen</Button>
    </div>
  );
}

function OrdersView({ session, onBrowse }: { session: SessionView | null; onBrowse: () => void }) {
  if (!session || session.orders.length === 0) {
    return (
      <div className="p-8 text-center">
        <p className="font-display text-lg font-semibold">No orders yet</p>
        <Button variant="secondary" className="mt-3" onClick={onBrowse}>Browse the menu</Button>
      </div>
    );
  }
  return (
    <div className="space-y-3 p-4">
      {[...session.orders].reverse().map((o) => {
        const step = STEPS.indexOf(o.status);
        return (
          <article key={o.id} className="rounded-xl border border-line bg-white p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold">Order #{o.orderNo}</h3>
              <Pill tone={o.status === 'READY' ? 'leaf' : o.status === 'CANCELLED' ? 'chili' : o.status === 'PREPARING' ? 'accent' : 'neutral'}>
                {ORDER_STATUS_LABEL[o.status]}
              </Pill>
            </div>
            {o.status !== 'CANCELLED' && (
              <ol className="mt-3 grid grid-cols-4 gap-1" aria-label="Progress">
                {STEPS.map((s, i) => (
                  <li key={s} className="text-center text-[11px] text-muted">
                    <span className={cx('mb-1 block h-1.5 rounded-full', i <= step ? 'bg-brand' : 'bg-line')} />
                    {ORDER_STATUS_LABEL[s]}
                  </li>
                ))}
              </ol>
            )}
            <ul className="mt-3 space-y-1 text-sm">
              {o.items.map((i) => (
                <li key={i.id} className={cx('flex justify-between', i.status === 'CANCELLED' && 'text-muted line-through')}>
                  <span>{i.quantity} × {i.name}{i.options.length ? ` (${i.options.map((x) => x.name).join(', ')})` : ''}</span>
                  <span>{money(i.lineTotal)}</span>
                </li>
              ))}
            </ul>
            {o.items.some((i) => i.status === 'CANCELLED' && i.cancelReason) && (
              <p className="mt-2 text-xs text-chili">Some items were removed by the kitchen and are not on your bill.</p>
            )}
          </article>
        );
      })}
    </div>
  );
}

function BillView({ menu, session, token, onUpdate, onNewVisit }: {
  menu: PublicMenu; session: SessionView; token: string; onUpdate: (s: SessionView) => void; onNewVisit: () => Promise<void>;
}) {
  const b = session.bill;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const closed = session.status === 'CLOSED';
  const openRequest = (t: string) => session.requests.some((r) => r.type === t);
  const payable = payableNow(b.total, b.payments);

  async function act(key: string, fn: () => Promise<SessionView>) {
    setBusy(key);
    setError(null);
    try {
      onUpdate(await fn());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4 p-4">
      {closed && session.loyalty && <LoyaltyCard loyalty={session.loyalty} />}
      {closed && (
        <div className="rounded-xl bg-leaf/10 p-4 text-leaf">
          <p className="font-display text-lg font-bold">Paid in full. Thank you for dining with us.</p>
        </div>
      )}

      <section className="rounded-xl border border-line bg-white p-4">
        <h2 className="text-lg font-bold">Bill</h2>
        <dl className="mt-3 space-y-1.5 text-sm">
          <Row label="Items" value={money(b.subtotal)} />
          {b.discounts.map((d) => (
            <Row key={d.id} label={d.couponCode ? `Coupon ${d.couponCode}` : `Discount${d.reason ? `: ${d.reason}` : ''}`} value={`−${money(d.type === 'FIXED' ? d.value : Math.round((b.subtotal * d.value) / 10000))}`} />
          ))}
          {b.serviceCharge > 0 && <Row label={`Service charge (${pct(menu.restaurant.serviceChargeBp)})`} value={money(b.serviceCharge)} />}
          {b.tax > 0 && <Row label={`Tax (${pct(menu.restaurant.taxBp)})`} value={money(b.tax)} />}
          <div className="flex justify-between border-t border-line pt-2 font-display text-xl font-bold">
            <dt>Total</dt>
            <dd>{money(b.total)}</dd>
          </div>
          {b.paid > 0 && <Row label="Paid" value={money(b.paid)} />}
          {b.pending > 0 && <Row label="Waiting for confirmation" value={money(b.pending)} />}
          {!closed && b.paid > 0 && <Row label="Left to pay" value={money(b.balance)} strong />}
        </dl>
        {b.payments.filter((p) => p.status === 'PENDING').map((p) => (
          <p key={p.id} className="mt-3 rounded-lg bg-accent/20 p-3 text-sm">
            {p.method === 'CASH'
              ? `A waiter is coming to collect ${money(p.amount)} in cash.`
              : `${METHOD_LABEL[p.method]} payment of ${money(p.amount)} sent. Staff will confirm it in a moment.`}
          </p>
        ))}
        {b.payments.some((p) => p.status === 'REJECTED') && b.pending === 0 && !closed && (
          <p className="mt-3 rounded-lg bg-chili/10 p-3 text-sm text-chili">A payment could not be confirmed. Please check the transaction ID or ask a waiter.</p>
        )}
      </section>

      <ErrorNote message={error} />

      {!closed && (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" busy={busy === 'waiter'} disabled={openRequest('CALL_WAITER')}
            onClick={() => act('waiter', () => publicApi('/session/requests', 'POST', { type: 'CALL_WAITER' }, token))}>
            {openRequest('CALL_WAITER') ? 'Waiter called' : 'Call waiter'}
          </Button>
          <Button variant="secondary" busy={busy === 'bill'} disabled={openRequest('REQUEST_BILL') || b.total === 0}
            onClick={() => act('bill', () => publicApi('/session/requests', 'POST', { type: 'REQUEST_BILL' }, token))}>
            {openRequest('REQUEST_BILL') ? 'Bill requested' : 'Ask for the bill'}
          </Button>
          {payable > 0 && (
            <Button className="col-span-2" size="lg" onClick={() => setPaying(true)}>Pay {money(payable)}</Button>
          )}
        </div>
      )}

      {!closed && b.total > 0 && b.paid === 0 && b.pending === 0 && !b.discounts.some((d) => d.couponCode) && (
        <CouponForm token={token} onUpdate={onUpdate} />
      )}

      {session.orders.length > 0 && !session.reviewSubmitted && <ReviewForm token={token} onUpdate={onUpdate} />}
      {session.reviewSubmitted && <p className="text-center text-sm text-muted">Thanks for your feedback.</p>}

      {closed && (
        <Button variant="secondary" className="w-full" onClick={() => onNewVisit().catch(() => undefined)}>Start a new order at this table</Button>
      )}

      <Modal open={paying} onClose={() => setPaying(false)} title={`Pay ${money(payable)}`}>
        <PayForm
          payable={payable}
          token={token}
          instructions={menu.restaurant.paymentInstructions}
          loyalty={menu.restaurant.loyaltyEnabled}
          onDone={(s) => { onUpdate(s); setPaying(false); }}
        />
      </Modal>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cx('flex justify-between', strong && 'font-semibold')}>
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function PayForm({ payable, token, instructions, loyalty, onDone }: {
  payable: number; token: string; instructions: string | null; loyalty: boolean; onDone: (s: SessionView) => void;
}) {
  const [method, setMethod] = useState<PaymentMethod>('JAZZCASH');
  const [reference, setReference] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestId] = useState(newRequestId);
  const digital = isDigitalMethod(method);

  async function submit() {
    setError(null);
    if (phone && !normalizePkPhone(phone)) return setError('Enter a mobile number like 03001234567');
    setBusy(true);
    try {
      onDone(await publicApi<SessionView>('/session/payments', 'POST', {
        clientRequestId: requestId, method, reference: digital ? reference.trim() : undefined, phone: phone.trim() || undefined,
      }, token));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Payment method">
        {(['CASH', ...DIGITAL_PAYMENT_METHODS] as PaymentMethod[]).map((m) => (
          <button
            key={m}
            role="radio"
            aria-checked={method === m}
            onClick={() => setMethod(m)}
            className={cx('rounded-lg border px-3 py-3 text-left font-semibold', method === m ? 'border-brand bg-brand/8 ring-2 ring-brand/30' : 'border-line bg-white')}
          >
            {METHOD_LABEL[m]}
            {m !== 'CASH' && loyalty && <span className="block text-xs font-normal text-leaf">Earns points</span>}
          </button>
        ))}
      </div>

      {digital ? (
        <>
          <div className="rounded-lg bg-paper p-3 text-sm">
            <p className="font-semibold">Send {money(payable)}, then enter the transaction ID.</p>
            <p className="mt-1 whitespace-pre-line text-muted">{instructions || 'Ask a waiter for the restaurant’s account details.'}</p>
          </div>
          <Field label="Transaction ID">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. 0123456789" />
          </Field>
        </>
      ) : (
        <p className="rounded-lg bg-paper p-3 text-sm">A waiter will come to your table to collect {money(payable)}.</p>
      )}

      {loyalty && (
        <Field label="Mobile number for points (optional)" hint={digital ? 'Get points and a coupon for your next visit.' : 'Points are given for digital payments.'}>
          <Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="03001234567" />
        </Field>
      )}
      <ErrorNote message={error} />
      <Button size="lg" className="w-full" busy={busy} disabled={digital && reference.trim().length < 4} onClick={submit}>
        {digital ? 'I have paid' : 'Call waiter for cash'}
      </Button>
    </div>
  );
}

function CouponForm({ token, onUpdate }: { token: string; onUpdate: (s: SessionView) => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return <button className="w-full text-center text-sm font-semibold text-brand underline" onClick={() => setOpen(true)}>Have a coupon?</button>;
  }
  return (
    <section className="space-y-3 rounded-xl border border-line bg-white p-4">
      <h3 className="font-bold">Use a coupon</h3>
      <div className="grid grid-cols-2 gap-2">
        <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="DF-XXXX-XXXX" aria-label="Coupon code" />
        <Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Your mobile" aria-label="Mobile number" />
      </div>
      <ErrorNote message={error} />
      <Button
        className="w-full"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            onUpdate(await publicApi<SessionView>('/session/coupon', 'POST', { code, phone }, token));
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        Apply coupon
      </Button>
    </section>
  );
}

function Stars({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? 's' : ''}`}
          onClick={() => onChange(n)}
          className={cx('text-3xl leading-none', n <= value ? 'text-accent' : 'text-line')}
        >
          ★
        </button>
      ))}
    </div>
  );
}

function ReviewForm({ token, onUpdate }: { token: string; onUpdate: (s: SessionView) => void }) {
  const [food, setFood] = useState(0);
  const [service, setService] = useState(0);
  const [foodComment, setFoodComment] = useState('');
  const [serviceComment, setServiceComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="space-y-3 rounded-xl border border-line bg-white p-4">
      <h3 className="text-lg font-bold">How was it?</h3>
      <div>
        <p className="font-semibold">Food</p>
        <Stars value={food} onChange={setFood} label="Food rating" />
        {food > 0 && <Input className="mt-2" value={foodComment} onChange={(e) => setFoodComment(e.target.value)} placeholder="Tell the kitchen (optional)" maxLength={1000} />}
      </div>
      <div>
        <p className="font-semibold">Service</p>
        <Stars value={service} onChange={setService} label="Service rating" />
        {service > 0 && <Input className="mt-2" value={serviceComment} onChange={(e) => setServiceComment(e.target.value)} placeholder="Tell the team (optional)" maxLength={1000} />}
      </div>
      <ErrorNote message={error} />
      <Button
        className="w-full"
        busy={busy}
        disabled={!food || !service}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            onUpdate(await publicApi<SessionView>('/session/review', 'POST', {
              foodRating: food, serviceRating: service, foodComment: foodComment || undefined, serviceComment: serviceComment || undefined,
            }, token));
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        Send review
      </Button>
    </section>
  );
}

function LoyaltyCard({ loyalty }: { loyalty: NonNullable<SessionView['loyalty']> }) {
  return (
    <section className="arrive overflow-hidden rounded-2xl bg-brand text-white">
      <div className="p-5">
        <p className="text-white/80">You earned</p>
        <p className="font-display text-5xl font-bold">{loyalty.pointsEarned} points</p>
        <p className="mt-1 text-white/80">Balance {loyalty.balance} points on {loyalty.phone}</p>
      </div>
      {loyalty.coupon && (
        <div className="border-t-2 border-dashed border-white/30 bg-white/10 p-5">
          <p className="font-display text-xl font-bold">{loyalty.coupon.title}</p>
          {loyalty.coupon.description && <p className="text-white/80">{loyalty.coupon.description}</p>}
          <p className="mt-3 inline-block rounded-lg bg-white px-3 py-2 font-display text-2xl font-bold tracking-wider text-brand">{loyalty.coupon.code}</p>
          <p className="mt-2 text-sm text-white/80">
            Use it on your next visit before {new Date(loyalty.coupon.expiresAt).toLocaleDateString('en-PK', { day: 'numeric', month: 'long' })}. Screenshot this card to keep it.
          </p>
        </div>
      )}
    </section>
  );
}
