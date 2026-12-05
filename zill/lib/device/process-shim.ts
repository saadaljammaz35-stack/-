/**
 * Some shared modules read optional settings from `process.env`. A Web Worker has no `process`;
 * give it an empty environment so those reads return undefined (defaults apply).
 */
const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
if (typeof g.process === 'undefined') g.process = { env: {} };
else if (!g.process.env) g.process.env = {};

export {};
