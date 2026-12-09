/** Input rules shared by the routes. The app applies the same rules before it sends anything. */

const ARABIC_INDIC = /[٠-٩۰-۹]/g;

export function toLatinDigits(input: string): string {
  return input.replace(ARABIC_INDIC, (d) => {
    const code = d.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/** Saudi mobile numbers in any common spelling → +9665XXXXXXXX, or null. */
export function normalizeSaudiMobile(input: string): string | null {
  let digits = toLatinDigits(input).replace(/[\s\-().]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('966')) digits = digits.slice(3);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return /^5[0-9]{8}$/.test(digits) ? `+966${digits}` : null;
}

function mod97(iban: string): number {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const value = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of value) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder;
}

/** Saudi IBANs: SA + 2 check digits + 2-digit bank code + 18-character account, MOD-97 valid. */
export function normalizeSaudiIban(input: string): string | null {
  const iban = toLatinDigits(input).replace(/[\s-]/g, '').toUpperCase();
  if (!/^SA[0-9]{22}$/.test(iban)) return null;
  return mod97(iban) === 1 ? iban : null;
}

/** Collapses whitespace; letters (any script), marks, spaces, apostrophes, dots and hyphens only. */
export function normalizePersonName(input: string, { min, max }: { min: number; max: number }): string | null {
  const name = input.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (name.length < min || name.length > max) return null;
  return /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u.test(name) ? name : null;
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
