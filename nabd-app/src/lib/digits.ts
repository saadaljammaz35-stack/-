/**
 * Users in Saudi Arabia type with Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹)
 * digits as often as Latin ones. Every numeric input is normalised through here first.
 */
const ARABIC_INDIC_ZERO = 0x0660;
const EASTERN_ARABIC_INDIC_ZERO = 0x06f0;

export function toLatinDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= ARABIC_INDIC_ZERO && code <= ARABIC_INDIC_ZERO + 9) {
      out += String(code - ARABIC_INDIC_ZERO);
    } else if (code >= EASTERN_ARABIC_INDIC_ZERO && code <= EASTERN_ARABIC_INDIC_ZERO + 9) {
      out += String(code - EASTERN_ARABIC_INDIC_ZERO);
    } else if (ch === '٫') {
      out += '.'; // Arabic decimal separator
    } else if (ch === '٬' || ch === '،') {
      out += ','; // Arabic thousands separator / comma
    } else {
      out += ch;
    }
  }
  return out;
}

export function onlyDigits(input: string): string {
  return toLatinDigits(input).replace(/\D/g, '');
}
