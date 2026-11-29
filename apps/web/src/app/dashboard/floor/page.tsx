'use client';

import { useCallback, useState } from 'react';
import type { TableView } from '@dineflow/shared';
import { SessionPanel, TableGrid } from '../../../components/Floor';
import { useShell } from '../../../components/StaffShell';
import { Empty, ErrorNote, Panel } from '../../../components/ui';
import { api, errorMessage, readAuth } from '../../../lib/api';
import { useRealtime } from '../../../lib/hooks';

export default function FloorPage() {
  const { user } = useShell();
  const [tables, setTables] = useState<TableView[]>([]);
  const [selected, setSelected] = useState<TableView | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const token = readAuth()?.accessToken ?? null;

  const load = useCallback(async () => {
    try {
      const t = await api<TableView[]>('/tables');
      setTables(t);
      setSelected((s) => (s ? t.find((x) => x.id === s.id) ?? null : s));
      setVersion((v) => v + 1);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useRealtime(token ? { accessToken: token } : null, {
    'session.updated': () => void load(), 'payment.updated': () => void load(), 'order.created': () => void load(), 'order.updated': () => void load(),
  }, load);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
      <div>
        <h1 className="mb-4 text-3xl font-bold">Tables & bills</h1>
        <ErrorNote message={error} />
        {tables.length === 0 ? <Empty title="No tables yet">Add tables on the QR codes page.</Empty> : <TableGrid tables={tables} onOpen={setSelected} />}
      </div>
      <Panel title={selected ? `Table ${selected.label}` : 'Select a table'} className="h-fit lg:sticky lg:top-20">
        {selected ? (
          <SessionPanel key={`${selected.id}-${selected.sessionId}`} refreshKey={version} table={selected} role={user.role} onChanged={() => void load()} />
        ) : (
          <p className="text-muted">Tap a table to see its orders, bill and payments.</p>
        )}
      </Panel>
    </div>
  );
}
