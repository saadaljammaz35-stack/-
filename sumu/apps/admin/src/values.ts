import { count, money } from './format.ts';
import { FIELD } from './labels.ts';

/** حقل واحد من القيمة. المبالغ تُعرض وتُكتب بالريال وتُحفظ بالهللة. */
export interface Part {
  readonly name: string;
  readonly label: string;
  readonly kind: 'money' | 'number' | 'text';
}

const isMoney = (name: string, value: unknown) =>
  /minor$/i.test(name) && typeof value === 'string' && /^\d+$/.test(value);

export function partsOf(key: string, value: unknown): readonly Part[] {
  const part = (name: string, title: string, item: unknown): Part => ({
    name,
    label: title,
    kind: isMoney(name, item) ? 'money' : typeof item === 'number' ? 'number' : 'text',
  });
  if (value !== null && typeof value === 'object') {
    const order = Object.keys(FIELD);
    return Object.entries(value)
      .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
      .map(([name, item]) => part(name, FIELD[name] ?? name, item));
  }
  return [part(key, 'القيمة', value)];
}

export const isPlain = (value: unknown) => value === null || typeof value !== 'object';
export const read = (value: unknown, name: string): unknown =>
  isPlain(value) ? value : (value as Record<string, unknown>)[name];

export function show(part: Part, value: unknown): string {
  if (part.kind === 'money') return money(String(value));
  return typeof value === 'number' ? count(value) : String(value);
}

export const describe = (key: string, value: unknown) =>
  partsOf(key, value)
    .map((part) => {
      const text = show(part, read(value, part.name));
      return isPlain(value) ? text : `${part.label}: ${text}`;
    })
    .join('، ');
