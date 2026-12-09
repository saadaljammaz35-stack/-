import { __dictionaries, translate } from '../index';

function keysOf(node: unknown, prefix = ''): string[] {
  if (typeof node !== 'object' || node === null) return [prefix];
  return Object.entries(node).flatMap(([key, value]) => keysOf(value, prefix ? `${prefix}.${key}` : key));
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] ?? '').sort();
}

describe('i18n', () => {
  const ar = __dictionaries.ar;
  const en = __dictionaries.en;

  it('has the same keys in every language', () => {
    expect(keysOf(en).sort()).toEqual(keysOf(ar).sort());
  });

  it('uses the same placeholders in every language', () => {
    for (const key of keysOf(ar)) {
      const arText = key.split('.').reduce<any>((n, k) => n[k], ar) as string;
      const enText = key.split('.').reduce<any>((n, k) => n[k], en) as string;
      expect({ key, vars: placeholders(enText) }).toEqual({ key, vars: placeholders(arText) });
    }
  });

  it('has no empty strings', () => {
    for (const key of keysOf(ar)) {
      expect(translate('ar', key as never).trim()).not.toBe('');
      expect(translate('en', key as never).trim()).not.toBe('');
    }
  });

  it('interpolates parameters', () => {
    expect(translate('en', 'pin.wrong', { remaining: 3 })).toBe('Wrong PIN. 3 attempts left.');
    expect(translate('ar', 'lock.greeting', { name: 'سارة' })).toBe('أهلاً سارة');
  });
});
