import { bpToPercent, formatPKR, type PaymentMethod, type ServiceRequestType } from '@dineflow/shared';

export const money = formatPKR;
export const pct = (bp: number) => `${bpToPercent(bp)}%`;

/** Rupees typed in a form -> paisa. Empty/invalid -> null. */
export function rupeesInput(v: string): number | null {
  const n = Number(v.replace(/,/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

export const toRupeesField = (paisa: number | null | undefined) => (paisa == null ? '' : String(paisa / 100));

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  JAZZCASH: 'JazzCash',
  EASYPAISA: 'Easypaisa',
  RAAST: 'Raast',
  CARD: 'Card',
  BANK_TRANSFER: 'Bank transfer',
};

export const REQUEST_LABEL: Record<ServiceRequestType, string> = {
  CALL_WAITER: 'Needs a waiter',
  REQUEST_BILL: 'Wants the bill',
  PAY_CASH: 'Paying cash',
};

export function time(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-PK', { hour: 'numeric', minute: '2-digit' });
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export function todayPkt(): string {
  return new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);
}
