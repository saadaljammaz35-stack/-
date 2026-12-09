import { onlyDigits } from './digits';

/**
 * Saudi mobile numbers: 9 national digits starting with 5.
 * Accepts 05XXXXXXXX, 5XXXXXXXX, +9665XXXXXXXX, 009665XXXXXXXX and Arabic-Indic digits.
 */
export function normalizeSaudiMobile(input: string): string | null {
  let digits = onlyDigits(input);
  if (digits.startsWith('00966')) digits = digits.slice(5);
  else if (digits.startsWith('966')) digits = digits.slice(3);
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (!/^5\d{8}$/.test(digits)) return null;
  return `+966${digits}`;
}

/** "+966512345678" -> "+966 51 234 5678" */
export function formatSaudiMobile(e164: string): string {
  const national = e164.replace(/^\+966/, '');
  if (!/^5\d{8}$/.test(national)) return e164;
  return `+966 ${national.slice(0, 2)} ${national.slice(2, 5)} ${national.slice(5)}`;
}

/** "+966512345678" -> "+966 5• ••• 5678" */
export function maskSaudiMobile(e164: string): string {
  const national = e164.replace(/^\+966/, '');
  if (national.length !== 9) return e164;
  return `+966 ${national[0]}• ••• ${national.slice(5)}`;
}
