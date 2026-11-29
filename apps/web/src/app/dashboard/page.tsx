'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { PAYMENT_METHODS, type DailyReport, type PaymentMethod, type PaymentView } from '@dineflow/shared';
import { PendingPaymentActions } from '../../components/Floor';
import { useShell } from '../../components/StaffShell';
import { Empty, ErrorNote, Panel, Stat } from '../../components/ui';
import { api, errorMessage, readAuth } from '../../lib/api';
import { METHOD_LABEL, money, time } from '../../lib/format';
import { useRealtime } from '../../lib/hooks';

type Pending = PaymentView & { sessionId: string; tableLabel: string; customerPhone: string | null };

export default function TodayPage() {
  const { user, restaurant } = useShell();
  const [report, setReport] = useState<DailyReport | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [error, setError] = useState<string | null>(null);
  const token = readAuth()?.accessToken ?? null;

  const load = useCallback(async () => {
    try {
      const [r, p] = await Promise.all([api<DailyReport>('/reports/daily'), api<Pending[]>('/payments/pending')]);
      setReport(r);
      setPending(p);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useRealtime(token ? { accessToken: token } : null, { 'payment.updated': () => void load(), 'order.created': () => void load() }, load, 60_000);

  const digitalPending = pending.filter((p) => p.method !== 'CASH');
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Good to see you, {user.fullName.split(' ')[0]}</h1>
        <p className="text-muted">Here is how {restaurant?.name ?? 'the restaurant'} is doing today.</p>
      </div>
      <ErrorNote message={error} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Money received" value={report ? money(report.revenue) : '…'} />
        <Stat label="Orders" value={report?.orders ?? '…'} />
        <Stat label="Tables in use" value={report?.openTables ?? '…'} sub={<Link className="text-brand underline" href="/dashboard/floor">Open floor view</Link>} />
        <Stat label="Payments to verify" value={digitalPending.length} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Digital payments to verify">
          {digitalPending.length === 0 ? (
            <Empty title="All caught up">New JazzCash, Easypaisa, Raast and bank payments appear here.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {digitalPending.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <p className="font-semibold">{p.tableLabel}: {METHOD_LABEL[p.method]} {money(p.amount)}</p>
                    <p className="text-sm text-muted">Ref {p.reference ?? 'none'} at {time(p.createdAt)}{p.customerPhone ? `, ${p.customerPhone}` : ''}</p>
                  </div>
                  <PendingPaymentActions paymentId={p.id} method={p.method} amount={p.amount} onDone={() => void load()} />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Payments by method">
          {report && (
            <dl className="space-y-1.5">
              {PAYMENT_METHODS.filter((m) => report.byMethod[m] > 0).map((m: PaymentMethod) => (
                <div key={m} className="flex justify-between">
                  <dt>{METHOD_LABEL[m]}</dt>
                  <dd className="font-semibold">{money(report.byMethod[m])}</dd>
                </div>
              ))}
              {report.revenue === 0 && <p className="text-muted">No payments yet today.</p>}
            </dl>
          )}
        </Panel>

        <Panel title="Cash collected by staff">
          {report && report.cashByWaiter.length > 0 ? (
            <dl className="space-y-1.5">
              {report.cashByWaiter.map((c) => (
                <div key={c.userId} className="flex justify-between">
                  <dt>{c.name}</dt>
                  <dd className="font-semibold">{money(c.amount)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-muted">No cash collected yet today.</p>
          )}
        </Panel>

        <Panel title="Best sellers today">
          {report && report.topItems.length > 0 ? (
            <ol className="space-y-1.5">
              {report.topItems.map((t) => (
                <li key={t.name} className="flex justify-between">
                  <span>{t.quantity} × {t.name}</span>
                  <span className="text-muted">{money(t.amount)}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-muted">No orders yet today.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
