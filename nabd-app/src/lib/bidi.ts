/**
 * Wraps left-to-right content (phone numbers, IBANs, card numbers) in a Unicode
 * isolate so groups separated by spaces keep their order inside Arabic text.
 * Without it "+966 51 234 5678" renders as "5678 234 51 966+" in an RTL paragraph.
 */
export function ltr(text: string): string {
  return `⁦${text}⁩`;
}
