import { eachDay, pktDateString, pktDayRange } from './time';

describe('Pakistan time helpers', () => {
  it('maps a PKT day to UTC instants', () => {
    const { start, end } = pktDayRange('2026-11-29');
    expect(start.toISOString()).toBe('2026-11-28T19:00:00.000Z');
    expect(end.toISOString()).toBe('2026-11-29T19:00:00.000Z');
  });
  it('formats instants as PKT dates', () => {
    expect(pktDateString(new Date('2026-11-28T19:30:00Z'))).toBe('2026-11-29');
    expect(pktDateString(new Date('2026-11-28T18:59:00Z'))).toBe('2026-11-28');
  });
  it('lists days inclusively', () => {
    expect(eachDay('2026-02-27', '2026-03-02')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
  });
  it('rejects bad input', () => {
    expect(() => pktDayRange('29-11-2026')).toThrow();
  });
});
