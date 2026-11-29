'use client';

import { useEffect, useState } from 'react';
import type { ReviewSummary } from '@dineflow/shared';
import { Empty, ErrorNote, Select, Stat, cx } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';
import { dateTime } from '../../../lib/format';

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

export default function ReviewsPage() {
  const [days, setDays] = useState('30');
  const [data, setData] = useState<ReviewSummary | null>(null);
  const [lowOnly, setLowOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<ReviewSummary>(`/reviews?days=${days}`).then(setData).catch((e) => setError(errorMessage(e)));
  }, [days]);
  const list = data?.reviews.filter((r) => !lowOnly || r.foodRating <= 2 || r.serviceRating <= 2) ?? [];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Reviews</h1>
        <Select value={days} onChange={(e) => setDays(e.target.value)} className="w-44" aria-label="Period">
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </Select>
      </div>
      <ErrorNote message={error} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Reviews" value={data?.count ?? '…'} />
        <Stat label="Food" value={data?.foodAverage != null ? `${data.foodAverage} / 5` : '–'} />
        <Stat label="Service" value={data?.serviceAverage != null ? `${data.serviceAverage} / 5` : '–'} />
        <button onClick={() => setLowOnly((v) => !v)} className={cx('rounded-xl border px-4 py-3 text-left', lowOnly ? 'border-chili bg-chili/10' : 'border-line bg-white')}>
          <p className="text-sm text-muted">Low ratings (2 or less)</p>
          <p className="font-display text-2xl font-bold text-chili">{data?.lowRatings ?? '…'}</p>
          <p className="text-xs text-muted">{lowOnly ? 'Showing only these' : 'Tap to show only these'}</p>
        </button>
      </div>
      {data && list.length === 0 && <Empty title="No reviews in this period">Guests can review food and service after they order.</Empty>}
      <ul className="space-y-3">
        {list.map((r) => (
          <li key={r.id} className={cx('rounded-xl border bg-white p-4', r.foodRating <= 2 || r.serviceRating <= 2 ? 'border-chili/50' : 'border-line')}>
            <div className="flex flex-wrap justify-between gap-2 text-sm text-muted">
              <span>Table {r.tableLabel}{r.customerPhone ? `, ${r.customerPhone}` : ''}</span>
              <span>{dateTime(r.createdAt)}</span>
            </div>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <div>
                <p className="font-semibold">Food <span className="text-accent">{stars(r.foodRating)}</span></p>
                {r.foodComment && <p className="mt-1">{r.foodComment}</p>}
              </div>
              <div>
                <p className="font-semibold">Service <span className="text-accent">{stars(r.serviceRating)}</span></p>
                {r.serviceComment && <p className="mt-1">{r.serviceComment}</p>}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
