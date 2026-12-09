export const PIN_LENGTH = 6;
export const MAX_PIN_ATTEMPTS = 5;

/**
 * Rejects PINs that are guessed first: one repeated digit, straight runs, and
 * patterns built from a repeated pair or triple.
 */
export function isWeakPin(pin: string): boolean {
  if (!/^\d+$/.test(pin)) return true;
  if (/^(\d)\1+$/.test(pin)) return true;
  const ascending = '01234567890123456789';
  const descending = '98765432109876543210';
  if (ascending.includes(pin) || descending.includes(pin)) return true;
  if (/^(\d\d)\1+$/.test(pin) || /^(\d\d\d)\1+$/.test(pin)) return true;
  return false;
}
