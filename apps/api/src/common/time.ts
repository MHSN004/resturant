/** Pakistan Standard Time is UTC+5 with no daylight saving, so day boundaries are a fixed offset. */
export const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

export const addDays = (d: Date, days: number): Date => new Date(d.getTime() + days * 86_400_000);
export const addMinutes = (d: Date, mins: number): Date => new Date(d.getTime() + mins * 60_000);

/** "YYYY-MM-DD" of the given instant in Pakistan time. */
export function pktDateString(d: Date = new Date()): string {
  return new Date(d.getTime() + PKT_OFFSET_MS).toISOString().slice(0, 10);
}

/** [start, end) instants covering the PKT calendar day "YYYY-MM-DD". */
export function pktDayRange(date: string): { start: Date; end: Date } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError('date must be YYYY-MM-DD');
  const start = new Date(Date.parse(`${date}T00:00:00.000Z`) - PKT_OFFSET_MS);
  if (Number.isNaN(start.getTime())) throw new RangeError('invalid date');
  return { start, end: addDays(start, 1) };
}

/** All "YYYY-MM-DD" days from `from` to `to` inclusive (max 370). */
export function eachDay(from: string, to: string): string[] {
  const days: string[] = [];
  let cur = Date.parse(`${from}T00:00:00.000Z`);
  const last = Date.parse(`${to}T00:00:00.000Z`);
  while (cur <= last && days.length < 370) {
    days.push(new Date(cur).toISOString().slice(0, 10));
    cur += 86_400_000;
  }
  return days;
}
