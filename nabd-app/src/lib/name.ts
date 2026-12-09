// Compound first names whose first word alone would read wrongly: عبد الله, أبو بكر, ...
const COMPOUND_PREFIXES = new Set(['عبد', 'أبو', 'ابو', 'Abdul', 'Abd', 'Abu']);

/** The name to greet someone by: their first name, keeping compounds like «عبد الله» together. */
export function firstName(fullName: string | null | undefined): string {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  const [first, second] = parts;
  if (!first) return '';
  return second && COMPOUND_PREFIXES.has(first) ? `${first} ${second}` : first;
}

/**
 * The same rule as the server: at least two words, letters (any script), spaces, apostrophes,
 * dots and hyphens, 3–80 characters. Returns the cleaned name, or null.
 */
export function normalizeFullName(input: string): string | null {
  const name = input.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (name.length < 3 || name.length > 80) return null;
  if (!/^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u.test(name)) return null;
  return name.split(' ').length >= 2 ? name : null;
}
