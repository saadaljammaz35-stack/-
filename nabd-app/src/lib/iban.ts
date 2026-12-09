import { toLatinDigits } from './digits';

/**
 * Saudi IBAN: SA + 2 check digits + 2-digit bank code + 18-character account number = 24.
 * Check digits are verified with ISO 13616 / ISO 7064 MOD 97-10.
 */
export const SA_IBAN_LENGTH = 24;

export function normalizeIban(input: string): string {
  return toLatinDigits(input).replace(/[\s-]/g, '').toUpperCase();
}

/** Remainder of a long numeric string mod 97, computed in chunks to stay within safe integers. */
function mod97(numeric: string): number {
  let remainder = 0;
  for (let i = 0; i < numeric.length; i += 7) {
    remainder = Number(String(remainder) + numeric.slice(i, i + 7)) % 97;
  }
  return remainder;
}

function toNumeric(rearranged: string): string {
  let out = '';
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    out += code >= 65 && code <= 90 ? String(code - 55) : ch;
  }
  return out;
}

export function isValidIbanChecksum(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban)) return false;
  return mod97(toNumeric(iban.slice(4) + iban.slice(0, 4))) === 1;
}

export type IbanError = 'empty' | 'country' | 'length' | 'format' | 'checksum';

export function validateSaudiIban(input: string): { ok: true; iban: string } | { ok: false; error: IbanError } {
  const iban = normalizeIban(input);
  if (iban === '') return { ok: false, error: 'empty' };
  if (!iban.startsWith('SA')) return { ok: false, error: 'country' };
  if (iban.length !== SA_IBAN_LENGTH) return { ok: false, error: 'length' };
  if (!/^SA\d{4}[A-Z0-9]{18}$/.test(iban)) return { ok: false, error: 'format' };
  if (!isValidIbanChecksum(iban)) return { ok: false, error: 'checksum' };
  return { ok: true, iban };
}

/** Builds a valid IBAN from country, bank code and account (used for fixtures and tests). */
export function buildIban(country: string, bban: string): string {
  const remainder = mod97(toNumeric(`${bban}${country}00`));
  const check = String(98 - remainder).padStart(2, '0');
  return `${country}${check}${bban}`;
}

export function formatIban(iban: string): string {
  return normalizeIban(iban).replace(/(.{4})/g, '$1 ').trim();
}

/** "SA03 **** **** **** **** 1234": enough to recognise, not enough to copy. */
export function maskIban(iban: string): string {
  const clean = normalizeIban(iban);
  if (clean.length < 8) return clean;
  return `${clean.slice(0, 4)} •••• ${clean.slice(-4)}`;
}

export function ibanBankCode(iban: string): string {
  return normalizeIban(iban).slice(4, 6);
}

export interface BankInfo {
  code: string;
  nameAr: string;
  nameEn: string;
}

/**
 * Bank identifiers inside Saudi IBANs. Verify against the central bank's current
 * published list before relying on this in production: codes change after mergers.
 */
const SAUDI_BANKS: BankInfo[] = [
  { code: '05', nameAr: 'مصرف الإنماء', nameEn: 'Alinma Bank' },
  { code: '10', nameAr: 'البنك الأهلي السعودي', nameEn: 'Saudi National Bank' },
  { code: '15', nameAr: 'بنك البلاد', nameEn: 'Bank Albilad' },
  { code: '20', nameAr: 'بنك الرياض', nameEn: 'Riyad Bank' },
  { code: '30', nameAr: 'البنك العربي الوطني', nameEn: 'Arab National Bank' },
  { code: '45', nameAr: 'البنك السعودي الأول', nameEn: 'Saudi Awwal Bank' },
  { code: '55', nameAr: 'البنك السعودي الفرنسي', nameEn: 'Banque Saudi Fransi' },
  { code: '60', nameAr: 'بنك الجزيرة', nameEn: 'Bank AlJazira' },
  { code: '65', nameAr: 'البنك السعودي للاستثمار', nameEn: 'Saudi Investment Bank' },
  { code: '80', nameAr: 'مصرف الراجحي', nameEn: 'Al Rajhi Bank' },
];

export function bankForIban(iban: string): BankInfo | undefined {
  const code = ibanBankCode(iban);
  return SAUDI_BANKS.find((bank) => bank.code === code);
}
