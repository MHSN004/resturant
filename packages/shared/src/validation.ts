/** Small validators used by both API and web so the rules cannot drift. */

/** Pakistani mobile, normalised to 03XXXXXXXXX. Accepts +923…, 923…, 03…, with spaces/dashes. */
export function normalizePkPhone(input: string): string | null {
  const digits = input.replace(/[\s-]/g, '').replace(/^\+/, '');
  let local: string;
  if (/^92\d{10}$/.test(digits)) local = `0${digits.slice(2)}`;
  else if (/^0\d{10}$/.test(digits)) local = digits;
  else if (/^3\d{9}$/.test(digits)) local = `0${digits}`;
  else return null;
  return /^03\d{9}$/.test(local) ? local : null;
}

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
export const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'restaurant'
  );
}

/** 8–128 chars with a lowercase letter, an uppercase letter and a digit. */
export function isStrongPassword(pw: string): boolean {
  return pw.length >= 8 && pw.length <= 128 && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw);
}
