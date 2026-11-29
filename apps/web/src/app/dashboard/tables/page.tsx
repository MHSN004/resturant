'use client';

import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import type { TableView } from '@dineflow/shared';
import { useShell } from '../../../components/StaffShell';
import { Button, Empty, ErrorNote, Field, Input, Modal, Panel, Pill } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';

const tableUrl = (t: TableView) => `${window.location.origin}/t/${t.qrToken}`;

export default function TablesPage() {
  const { restaurant } = useShell();
  const [tables, setTables] = useState<TableView[] | null>(null);
  const [qrs, setQrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<TableView | null>(null);

  const load = useCallback(() => {
    api<TableView[]>('/tables').then(setTables).catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    if (!tables) return;
    let cancelled = false;
    Promise.all(
      tables.map(async (t) => [t.id, await QRCode.toDataURL(tableUrl(t), { margin: 1, width: 360, errorCorrectionLevel: 'M' })] as const),
    ).then((pairs) => !cancelled && setQrs(Object.fromEntries(pairs)));
    return () => { cancelled = true; };
  }, [tables]);

  async function regenerate(t: TableView) {
    if (!window.confirm(`Make a new QR code for ${t.label}? The printed code on that table will stop working.`)) return;
    try {
      await api(`/tables/${t.id}/regenerate-qr`, 'POST');
      load();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (!tables) return <p className="text-muted">Loading tables…</p>;
  const active = tables.filter((t) => t.isActive);

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Tables and QR codes</h1>
          <p className="text-muted">Print the cards and place one on each table.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => window.print()} disabled={active.length === 0}>Print QR cards</Button>
          <Button onClick={() => setAdding(true)}>Add tables</Button>
        </div>
      </div>
      <ErrorNote message={error} />
      {tables.length === 0 && <Empty title="No tables yet">Add your tables to get a QR code for each one.</Empty>}

      <Panel className="no-print" title="All tables">
        <ul className="divide-y divide-line">
          {tables.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="w-16 font-display text-xl font-bold">{t.label}</span>
              <span className="flex-1 text-sm text-muted">{t.area ?? 'No area'}, {t.seats} seats {!t.isActive && <Pill>Hidden</Pill>}</span>
              <a className="text-sm text-brand underline" href={`/t/${t.qrToken}`} target="_blank" rel="noreferrer">Open guest menu</a>
              <Button size="sm" variant="ghost" onClick={() => regenerate(t)}>New QR code</Button>
              <Button size="sm" variant="secondary" onClick={() => setEditing(t)}>Edit</Button>
            </li>
          ))}
        </ul>
      </Panel>

      {/* Print sheet: one card per active table. */}
      <section aria-label="QR cards" className="grid grid-cols-2 gap-4 sm:grid-cols-3 print:grid-cols-3">
        {active.map((t) => (
          <figure key={t.id} className="break-inside-avoid rounded-2xl border-2 border-ink bg-white p-4 text-center">
            <p className="font-display text-lg font-bold">{restaurant?.name}</p>
            {qrs[t.id] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qrs[t.id]} alt={`QR code for table ${t.label}`} className="mx-auto my-2 aspect-square w-full max-w-48" />
            ) : (
              <div className="mx-auto my-2 aspect-square w-full max-w-48 bg-paper" />
            )}
            <figcaption>
              <p className="font-display text-4xl font-extrabold">{t.label}</p>
              <p className="text-sm">Scan to see the menu and order</p>
            </figcaption>
          </figure>
        ))}
      </section>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add tables">
        <BulkForm onDone={() => { setAdding(false); load(); }} />
      </Modal>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Edit ${editing?.label ?? ''}`}>
        {editing && <EditForm table={editing} onDone={() => { setEditing(null); load(); }} />}
      </Modal>
    </div>
  );
}

function BulkForm({ onDone }: { onDone: () => void }) {
  const [prefix, setPrefix] = useState('T');
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState('10');
  const [area, setArea] = useState('');
  const [seats, setSeats] = useState('4');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Creates {prefix}{from} to {prefix}{to}. Existing names are skipped.</p>
      <div className="grid grid-cols-3 gap-2">
        <Field label="Name starts with"><Input value={prefix} onChange={(e) => setPrefix(e.target.value)} /></Field>
        <Field label="From"><Input type="number" min={1} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><Input type="number" min={1} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Area (optional)"><Input value={area} onChange={(e) => setArea(e.target.value)} placeholder="Hall, Terrace…" /></Field>
        <Field label="Seats"><Input type="number" min={1} value={seats} onChange={(e) => setSeats(e.target.value)} /></Field>
      </div>
      <ErrorNote message={error} />
      <Button
        className="w-full"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await api('/tables/bulk', 'POST', { prefix, from: Number(from), to: Number(to), area: area || null, seats: Number(seats) || 4 });
            onDone();
          } catch (e) {
            setError(errorMessage(e));
            setBusy(false);
          }
        }}
      >
        Create tables
      </Button>
    </div>
  );
}

function EditForm({ table, onDone }: { table: TableView; onDone: () => void }) {
  const [label, setLabel] = useState(table.label);
  const [area, setArea] = useState(table.area ?? '');
  const [seats, setSeats] = useState(String(table.seats));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(extra: Record<string, unknown> = {}) {
    setBusy(true);
    setError(null);
    try {
      await api(`/tables/${table.id}`, 'PATCH', { label, area: area || null, seats: Number(seats) || 4, ...extra });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      <Field label="Name"><Input value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Area"><Input value={area} onChange={(e) => setArea(e.target.value)} /></Field>
        <Field label="Seats"><Input type="number" value={seats} onChange={(e) => setSeats(e.target.value)} /></Field>
      </div>
      <ErrorNote message={error} />
      <div className="flex justify-between">
        <Button variant="ghost" onClick={() => save({ isActive: !table.isActive })}>{table.isActive ? 'Hide table' : 'Show table'}</Button>
        <Button busy={busy} onClick={() => save()}>Save table</Button>
      </div>
    </div>
  );
}
