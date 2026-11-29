'use client';

import { useCallback, useEffect, useState } from 'react';
import { EXPENSE_CATEGORIES, PAYMENT_METHODS, type FinanceReport } from '@dineflow/shared';
import { useShell } from '../../../components/StaffShell';
import { Button, ErrorNote, Field, Input, Modal, Panel, Select, Stat, cx } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';
import { METHOD_LABEL, money, rupeesInput, todayPkt } from '../../../lib/format';

interface Expense {
  id: string;
  category: string;
  amount: number;
  spentOn: string;
  note: string | null;
}

export default function FinancePage() {
  const { user } = useShell();
  const [from, setFrom] = useState(`${todayPkt().slice(0, 8)}01`);
  const [to, setTo] = useState(todayPkt());
  const [report, setReport] = useState<FinanceReport | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, e] = await Promise.all([
        api<FinanceReport>(`/reports/finance?from=${from}&to=${to}`),
        api<Expense[]>(`/expenses?from=${from}&to=${to}`),
      ]);
      setReport(r);
      setExpenses(e);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [from, to]);
  useEffect(() => { if (user.role === 'OWNER') void load(); }, [load, user.role]);

  if (user.role !== 'OWNER') return <p className="text-muted">Only the owner can see income and expenses.</p>;
  const maxDay = Math.max(1, ...(report?.byDay.map((d) => Math.max(d.revenue, d.expenses)) ?? [1]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-3xl font-bold">Money</h1>
        <div className="flex items-end gap-2">
          <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
      </div>
      <ErrorNote message={error} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label="Income" value={report ? money(report.revenue) : '…'} />
        <Stat label="Expenses" value={report ? money(report.expenses) : '…'} />
        <Stat label="Profit" value={report ? <span className={report.profit < 0 ? 'text-chili' : 'text-leaf'}>{money(report.profit)}</span> : '…'} />
      </div>

      {report && (
        <Panel title="Day by day">
          <div className="flex h-44 items-end gap-1 overflow-x-auto" role="img" aria-label="Income and expenses per day">
            {report.byDay.map((d) => (
              <div key={d.date} className="flex min-w-3 flex-1 flex-col items-center justify-end gap-0.5" title={`${d.date}: income ${money(d.revenue)}, expenses ${money(d.expenses)}`}>
                <div className="flex h-36 w-full items-end gap-px">
                  <div className="flex-1 rounded-t bg-brand" style={{ height: `${(d.revenue / maxDay) * 100}%` }} />
                  <div className="flex-1 rounded-t bg-chili/70" style={{ height: `${(d.expenses / maxDay) * 100}%` }} />
                </div>
                <span className="text-[10px] text-muted">{d.date.slice(8)}</span>
              </div>
            ))}
          </div>
          <div className="mt-2 flex gap-4 text-sm">
            <span className="flex items-center gap-1.5"><span className="size-3 rounded-sm bg-brand" /> Income</span>
            <span className="flex items-center gap-1.5"><span className="size-3 rounded-sm bg-chili/70" /> Expenses</span>
          </div>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Income by payment method">
          {report && (
            <dl className="space-y-1.5">
              {PAYMENT_METHODS.map((m) => (
                <div key={m} className={cx('flex justify-between', report.byMethod[m] === 0 && 'text-muted')}>
                  <dt>{METHOD_LABEL[m]}</dt>
                  <dd className="font-semibold">{money(report.byMethod[m])}</dd>
                </div>
              ))}
            </dl>
          )}
        </Panel>
        <Panel title="Expenses" actions={<Button size="sm" onClick={() => setAdding(true)}>Add expense</Button>}>
          {expenses.length === 0 ? (
            <p className="text-muted">No expenses recorded for these dates.</p>
          ) : (
            <ul className="divide-y divide-line">
              {expenses.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <p className="font-semibold">{e.category} <span className="font-normal text-muted">{e.spentOn.slice(0, 10)}</span></p>
                    {e.note && <p className="text-sm text-muted">{e.note}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{money(e.amount)}</span>
                    <button
                      className="text-sm text-chili"
                      onClick={async () => {
                        if (!window.confirm('Delete this expense?')) return;
                        try { await api(`/expenses/${e.id}`, 'DELETE'); await load(); } catch (err) { setError(errorMessage(err)); }
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add expense">
        <ExpenseForm onDone={() => { setAdding(false); void load(); }} />
      </Modal>
    </div>
  );
}

function ExpenseForm({ onDone }: { onDone: () => void }) {
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState('');
  const [spentOn, setSpentOn] = useState(todayPkt());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paisa = rupeesInput(amount);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Field label="Category">
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </Select>
        </Field>
        <Field label="Amount (Rs)"><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      </div>
      <Field label="Date"><Input type="date" value={spentOn} onChange={(e) => setSpentOn(e.target.value)} /></Field>
      <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <ErrorNote message={error} />
      <Button
        className="w-full"
        busy={busy}
        disabled={!paisa}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await api('/expenses', 'POST', { category, amount: paisa, spentOn, note: note || null });
            onDone();
          } catch (e) {
            setError(errorMessage(e));
            setBusy(false);
          }
        }}
      >
        Save expense
      </Button>
    </div>
  );
}
