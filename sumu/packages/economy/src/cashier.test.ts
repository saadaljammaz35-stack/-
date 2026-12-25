import { describe, expect, it } from 'vitest';
import { CASHIER_NOTES, cashierPoints, nextCustomer } from './index.ts';

/** سلسلة ثابتة حتى يتكرر الاختبار بنفس الزبائن. */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

describe('لعبة الكاشير', () => {
  it('كل زبون يدفع أكثر من حسابه، وباقيه يتكوّن من الفئات الموجودة بعدد معقول', () => {
    const random = sequence(77);
    for (let served = 0; served < 3_000; served += 1) {
      const { due, paid } = nextCustomer(served % 30, random);
      expect(due).toBeGreaterThan(0);
      expect(paid).toBeGreaterThan(due);
      let left = paid - due;
      let notes = 0;
      for (const note of CASHIER_NOTES) {
        notes += Math.floor(left / note);
        left %= note;
      }
      expect(left).toBe(0);
      expect(notes).toBeLessThanOrEqual(12);
    }
  });

  it('النقاط تزيد كل ثلاثة ورا بعض', () => {
    expect([0, 1, 2, 3, 6].map(cashierPoints)).toEqual([1, 1, 1, 2, 3]);
  });
});
