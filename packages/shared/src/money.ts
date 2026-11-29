/**
 * Money is always an integer number of PAISA (1 PKR = 100 paisa). Percentages are BASIS POINTS (1% = 100 bp).
 * Never use floats for stored amounts.
 */

export const PAISA_PER_RUPEE = 100;
export const BP_PER_PERCENT = 100;
export const MAX_BP = 10_000;

export function assertPaisa(value: number, label = 'amount'): void {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${label} must be an integer number of paisa`);
}

/** Integer division rounded half-up (for non-negative numerator). */
export function divRoundHalfUp(numerator: number, denominator: number): number {
  if (denominator <= 0) throw new RangeError('denominator must be positive');
  if (numerator < 0) return -divRoundHalfUp(-numerator, denominator);
  return Math.floor((numerator * 2 + denominator) / (denominator * 2));
}

/** amount × bp / 10 000, rounded half-up to whole paisa. */
export function applyBasisPoints(amountPaisa: number, bp: number): number {
  assertPaisa(amountPaisa);
  if (!Number.isInteger(bp) || bp < 0 || bp > MAX_BP) throw new RangeError('basis points must be 0..10000');
  return divRoundHalfUp(amountPaisa * bp, MAX_BP);
}

export const rupeesToPaisa = (rupees: number): number => Math.round(rupees * PAISA_PER_RUPEE);
export const paisaToRupees = (paisa: number): number => paisa / PAISA_PER_RUPEE;
export const percentToBp = (percent: number): number => Math.round(percent * BP_PER_PERCENT);
export const bpToPercent = (bp: number): number => bp / BP_PER_PERCENT;

/** "Rs 1,250" or "Rs 1,250.50" (paisa shown only when non-zero). */
export function formatPKR(paisa: number): string {
  const negative = paisa < 0;
  const abs = Math.abs(paisa);
  const rupees = Math.floor(abs / PAISA_PER_RUPEE);
  const rest = abs % PAISA_PER_RUPEE;
  const whole = rupees.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const text = rest ? `${whole}.${rest.toString().padStart(2, '0')}` : whole;
  return `${negative ? '-' : ''}Rs ${text}`;
}
