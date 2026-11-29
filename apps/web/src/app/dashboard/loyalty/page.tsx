'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Empty, ErrorNote, Field, Input, Modal, Panel, Pill, Select, Textarea, Toggle } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';
import { dateTime, money, rupeesInput, toRupeesField } from '../../../lib/format';

interface Offer {
  id: string;
  title: string;
  description: string | null;
  discountType: 'PERCENT' | 'FIXED';
  discountValue: number;
  minBillAmount: number;
  maxDiscount: number | null;
  validDays: number;
  isActive: boolean;
  issued: number;
  redeemed: number;
}

interface Customer {
  id: string;
  phone: string;
  name: string | null;
  pointsBalance: number;
  visits: number;
  totalSpent: number;
  lastVisitAt: string | null;
}

const describe = (o: Offer) =>
  `${o.discountType === 'PERCENT' ? `${o.discountValue / 100}% off` : `${money(o.discountValue)} off`}` +
  `${o.minBillAmount ? ` bills over ${money(o.minBillAmount)}` : ''}${o.maxDiscount ? `, up to ${money(o.maxDiscount)}` : ''}, valid ${o.validDays} days`;

export default function LoyaltyPage() {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Offer | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Offer[]>('/offers').then(setOffers).catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    const t = window.setTimeout(() => {
      api<Customer[]>(`/customers${search ? `?search=${encodeURIComponent(search)}` : ''}`).then(setCustomers).catch((e) => setError(errorMessage(e)));
    }, 250);
    return () => window.clearTimeout(t);
  }, [search]);

  const activeOffer = offers.find((o) => o.isActive);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Loyalty</h1>
        <p className="text-muted">Guests who pay digitally earn points and get a coupon from your newest active offer for their next visit.</p>
      </div>
      <ErrorNote message={error} />
      <Panel title="Offers" actions={<Button size="sm" onClick={() => setEditing('new')}>New offer</Button>}>
        {offers.length === 0 ? (
          <Empty title="No offers yet">Create one, for example 10% off the next visit, valid 30 days.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {offers.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {o.title} {o.id === activeOffer?.id ? <Pill tone="leaf">Given to guests now</Pill> : !o.isActive && <Pill>Off</Pill>}
                  </p>
                  <p className="text-sm text-muted">{describe(o)}</p>
                </div>
                <span className="text-sm text-muted">{o.issued} issued, {o.redeemed} used</span>
                <Button size="sm" variant="secondary" onClick={() => setEditing(o)}>Edit</Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Customers" actions={<Input className="w-56" placeholder="Search by mobile" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search customers" />}>
        {customers.length === 0 ? (
          <p className="text-muted">Customers appear after their first digital payment with a mobile number.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted">
                <tr><th className="py-2 font-medium">Mobile</th><th className="font-medium">Points</th><th className="font-medium">Visits</th><th className="font-medium">Spent</th><th className="font-medium">Last visit</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2 font-semibold">{c.phone}</td>
                    <td>{c.pointsBalance}</td>
                    <td>{c.visits}</td>
                    <td>{money(c.totalSpent)}</td>
                    <td className="text-muted">{c.lastVisitAt ? dateTime(c.lastVisitAt) : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'New offer' : 'Edit offer'}>
        {editing && <OfferForm offer={editing === 'new' ? null : editing} onDone={() => { setEditing(null); load(); }} />}
      </Modal>
    </div>
  );
}

function OfferForm({ offer, onDone }: { offer: Offer | null; onDone: () => void }) {
  const [title, setTitle] = useState(offer?.title ?? '');
  const [description, setDescription] = useState(offer?.description ?? '');
  const [type, setType] = useState<'PERCENT' | 'FIXED'>(offer?.discountType ?? 'PERCENT');
  const [value, setValue] = useState(offer ? (offer.discountType === 'PERCENT' ? String(offer.discountValue / 100) : toRupeesField(offer.discountValue)) : '10');
  const [minBill, setMinBill] = useState(toRupeesField(offer?.minBillAmount ?? 0));
  const [maxDiscount, setMaxDiscount] = useState(toRupeesField(offer?.maxDiscount));
  const [validDays, setValidDays] = useState(String(offer?.validDays ?? 30));
  const [isActive, setIsActive] = useState(offer?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const discountValue = type === 'PERCENT' ? Math.round(Number(value) * 100) : rupeesInput(value);
  return (
    <div className="space-y-3">
      <Field label="Title guests see"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="10% off your next visit" /></Field>
      <Field label="Details (optional)"><Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Discount type">
          <Select value={type} onChange={(e) => setType(e.target.value as 'PERCENT' | 'FIXED')}>
            <option value="PERCENT">Percent</option>
            <option value="FIXED">Fixed amount</option>
          </Select>
        </Field>
        <Field label={type === 'PERCENT' ? 'Percent' : 'Amount (Rs)'}><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
        <Field label="Minimum bill (Rs)"><Input inputMode="decimal" value={minBill} onChange={(e) => setMinBill(e.target.value)} /></Field>
        <Field label="Maximum discount (Rs, optional)"><Input inputMode="decimal" value={maxDiscount} onChange={(e) => setMaxDiscount(e.target.value)} /></Field>
        <Field label="Valid for (days)"><Input type="number" value={validDays} onChange={(e) => setValidDays(e.target.value)} /></Field>
      </div>
      <Toggle label="Give this offer to guests" checked={isActive} onChange={setIsActive} />
      <ErrorNote message={error} />
      <Button
        className="w-full"
        busy={busy}
        disabled={!title.trim() || !discountValue}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const body = {
            title, description: description || null, discountType: type, discountValue,
            minBillAmount: rupeesInput(minBill) ?? 0, maxDiscount: maxDiscount ? rupeesInput(maxDiscount) : null,
            validDays: Number(validDays) || 30, isActive,
          };
          try {
            if (offer) await api(`/offers/${offer.id}`, 'PATCH', body);
            else await api('/offers', 'POST', body);
            onDone();
          } catch (e) {
            setError(errorMessage(e));
            setBusy(false);
          }
        }}
      >
        Save offer
      </Button>
    </div>
  );
}
