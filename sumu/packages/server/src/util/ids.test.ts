import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { newId, type IdSource } from './ids.ts';

const source = (at: () => number): IdSource => ({
  clock: { now: () => new Date(at()) },
  random: { bytes: (length) => webcrypto.getRandomValues(new Uint8Array(length)) },
});

describe('المعرّفات', () => {
  it('عشرة آلاف معرّف في اللحظة نفسها تبقى فريدة ومرتبة بترتيب إنشائها', () => {
    const frozen = source(() => Date.UTC(2030, 0, 1));
    const ids = Array.from({ length: 10_000 }, () => newId(frozen));
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
    expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('رجوع الساعة إلى الوراء لا يكسر الترتيب', () => {
    let now = Date.UTC(2031, 0, 1);
    const drifting = source(() => now);
    const first = newId(drifting);
    now -= 60_000;
    expect(newId(drifting) > first).toBe(true);
  });
});
