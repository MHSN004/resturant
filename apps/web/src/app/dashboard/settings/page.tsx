'use client';

import { useEffect, useState } from 'react';
import { HEX_COLOR_RE, type RestaurantSettings } from '@dineflow/shared';
import { brandStyle, useShell } from '../../../components/StaffShell';
import { Button, ErrorNote, Field, Input, Panel, Select, Textarea, Toggle } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';
import { money, rupeesInput, toRupeesField } from '../../../lib/format';

export default function SettingsPage() {
  const { user, restaurant, reloadRestaurant } = useShell();
  const [form, setForm] = useState<RestaurantSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (restaurant) setForm(restaurant); }, [restaurant]);
  if (user.role !== 'OWNER') return <p className="text-muted">Only the owner can change restaurant settings.</p>;
  if (!form) return <p className="text-muted">Loading settings…</p>;
  const set = <K extends keyof RestaurantSettings>(k: K, v: RestaurantSettings[K]) => { setSaved(false); setForm({ ...form, [k]: v }); };
  const colorsOk = HEX_COLOR_RE.test(form.primaryColor) && HEX_COLOR_RE.test(form.accentColor);

  async function save() {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      await api('/restaurant', 'PATCH', {
        name: form.name, phone: form.phone, email: form.email, address: form.address, city: form.city, logoUrl: form.logoUrl,
        primaryColor: form.primaryColor, accentColor: form.accentColor, taxBp: form.taxBp, serviceChargeBp: form.serviceChargeBp,
        paymentTiming: form.paymentTiming, requireWaiterToOpen: form.requireWaiterToOpen, loyaltyEnabled: form.loyaltyEnabled,
        pointsPer100: form.pointsPer100, pointValuePaisa: form.pointValuePaisa, paymentInstructions: form.paymentInstructions,
      });
      reloadRestaurant();
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Settings</h1>
          <p className="text-muted">
            Plan: {form.planName ?? 'none'}{form.subscriptionEndsAt ? `, renews or ends ${new Date(form.subscriptionEndsAt).toLocaleDateString('en-PK', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}
          </p>
        </div>
        <Button busy={busy} disabled={!colorsOk || !form.name.trim()} onClick={save}>{saved ? 'Saved' : 'Save settings'}</Button>
      </div>
      <ErrorNote message={error} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Brand">
          <div className="space-y-3">
            <Field label="Restaurant name"><Input value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
            <Field label="Logo link" hint="https:// link to a square image"><Input value={form.logoUrl ?? ''} onChange={(e) => set('logoUrl', e.target.value || null)} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Main colour">
                <div className="flex gap-2">
                  <input type="color" value={HEX_COLOR_RE.test(form.primaryColor) ? form.primaryColor : '#0f766e'} onChange={(e) => set('primaryColor', e.target.value)} className="h-10 w-12 rounded border border-line" aria-label="Pick main colour" />
                  <Input value={form.primaryColor} onChange={(e) => set('primaryColor', e.target.value)} />
                </div>
              </Field>
              <Field label="Highlight colour">
                <div className="flex gap-2">
                  <input type="color" value={HEX_COLOR_RE.test(form.accentColor) ? form.accentColor : '#f59e0b'} onChange={(e) => set('accentColor', e.target.value)} className="h-10 w-12 rounded border border-line" aria-label="Pick highlight colour" />
                  <Input value={form.accentColor} onChange={(e) => set('accentColor', e.target.value)} />
                </div>
              </Field>
            </div>
            {colorsOk && (
              <div style={brandStyle(form)} className="overflow-hidden rounded-xl border border-line">
                <div className="bg-brand px-4 py-3 font-display text-lg font-bold text-white">{form.name}</div>
                <div className="flex items-center justify-between p-4">
                  <span>Preview of the guest menu header</span>
                  <span className="rounded-lg bg-accent px-3 py-1 font-semibold">Add</span>
                </div>
              </div>
            )}
          </div>
        </Panel>

        <Panel title="Contact">
          <div className="space-y-3">
            <Field label="Phone"><Input value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value || null)} /></Field>
            <Field label="Email"><Input type="email" value={form.email ?? ''} onChange={(e) => set('email', e.target.value || null)} /></Field>
            <Field label="Address"><Input value={form.address ?? ''} onChange={(e) => set('address', e.target.value || null)} /></Field>
            <Field label="City"><Input value={form.city ?? ''} onChange={(e) => set('city', e.target.value || null)} /></Field>
          </div>
        </Panel>

        <Panel title="Bill">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Sales tax (%)"><Input inputMode="decimal" value={form.taxBp / 100} onChange={(e) => set('taxBp', Math.round(Number(e.target.value) * 100) || 0)} /></Field>
              <Field label="Service charge (%)"><Input inputMode="decimal" value={form.serviceChargeBp / 100} onChange={(e) => set('serviceChargeBp', Math.round(Number(e.target.value) * 100) || 0)} /></Field>
            </div>
            <Field label="When guests pay">
              <Select value={form.paymentTiming} onChange={(e) => set('paymentTiming', e.target.value as RestaurantSettings['paymentTiming'])}>
                <option value="PAY_AFTER">After eating</option>
                <option value="PAY_FIRST">Before food is prepared (coming soon)</option>
              </Select>
            </Field>
            <Field label="Payment details for guests" hint="Shown when a guest pays by JazzCash, Easypaisa, Raast or bank">
              <Textarea value={form.paymentInstructions ?? ''} onChange={(e) => set('paymentInstructions', e.target.value || null)} rows={3} placeholder="JazzCash: 0300-1234567 (Account title)" />
            </Field>
            <Toggle label="A waiter must open the table before guests can order" checked={form.requireWaiterToOpen} onChange={(v) => set('requireWaiterToOpen', v)} />
          </div>
        </Panel>

        <Panel title="Loyalty">
          <div className="space-y-3">
            <Toggle label="Give points for digital payments" checked={form.loyaltyEnabled} onChange={(v) => set('loyaltyEnabled', v)} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Points per Rs 100"><Input type="number" min={0} value={form.pointsPer100} onChange={(e) => set('pointsPer100', Number(e.target.value) || 0)} /></Field>
              <Field label="Value of 1 point (Rs)"><Input inputMode="decimal" value={toRupeesField(form.pointValuePaisa)} onChange={(e) => set('pointValuePaisa', rupeesInput(e.target.value) ?? 0)} /></Field>
            </div>
            <p className="text-sm text-muted">
              A Rs 2,500 digital bill earns {Math.floor(2500 / 100) * form.pointsPer100} points, worth {money(Math.floor(2500 / 100) * form.pointsPer100 * form.pointValuePaisa)}. Balances are tracked now; spending points on a bill is the next feature.
            </p>
          </div>
        </Panel>
      </div>
    </div>
  );
}
