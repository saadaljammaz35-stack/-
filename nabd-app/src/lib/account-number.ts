/** NABD account numbers are 12 digits; shown in groups of four for reading aloud and copying. */
export function formatAccountNumber(number: string): string {
  return number.replace(/(\d{4})(?=\d)/g, '$1 ');
}
