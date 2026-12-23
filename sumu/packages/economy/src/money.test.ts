import { describe, expect, it } from 'vitest';
import {
  allocateByWeights,
  basisPoints,
  divideRounded,
  formatMinor,
  parseAmountInput,
} from './money.ts';

describe('parseAmountInput', () => {
  it.each([
    ['١٬٠٠٠٫٠٠', 100_000n],
    ['1,000.00', 100_000n],
    ['1000', 100_000n],
    ['١٠٠٠', 100_000n],
    ['۱٬۰۰۰', 100_000n],
    ['0.5', 50n],
    ['.05', 5n],
    ['12.', 1_200n],
    ['\u2066١٬٠٠٠٫٠٠\u2069', 100_000n],
    ['36,750.00', 3_675_000n],
    ['1,000,000.01', 100_000_001n],
  ])('يقرأ %s', (text, minor) => {
    expect(parseAmountInput(text)).toEqual({ ok: true, minor });
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['-5', 'negative'],
    ['−5', 'negative'],
    ['5-', 'negative'],
    ['(5)', 'negative'],
    ['0', 'zero'],
    ['0.00', 'zero'],
    ['٠', 'zero'],
    ['1.005', 'too_many_decimals'],
    ['١٫٠٠٠', 'too_many_decimals'],
    ['1,00', 'ambiguous'],
    ['1,0000', 'ambiguous'],
    ['1000,000', 'ambiguous'],
    ['١،٠٠٠', 'ambiguous'],
    ['1 000', 'ambiguous'],
    ['1٠0', 'ambiguous'],
    ['1.0.0', 'ambiguous'],
    ['abc', 'invalid'],
    ['1e5', 'invalid'],
    ['+5', 'invalid'],
    ['.', 'invalid'],
    ['99999999999999999999', 'too_large'],
  ])('يرفض %s بسبب %s', (text, reason) => {
    expect(parseAmountInput(text)).toEqual({ ok: false, reason });
  });
});

describe('formatMinor', () => {
  it('يعرض خانتين وفواصل آلاف', () => {
    expect(formatMinor(3_675_000n)).toBe('36,750.00');
    expect(formatMinor(0n)).toBe('0.00');
    expect(formatMinor(5n)).toBe('0.05');
    expect(formatMinor(123_456_789_012_345n)).toBe('1,234,567,890,123.45');
  });

  it('يحفظ الإشارة بعلامة ناقص حقيقية', () => {
    expect(formatMinor(-6_400_000n)).toBe('\u221264,000.00');
    expect(formatMinor(39_000n, 'SAR', { sign: 'always' })).toBe('+390.00');
    expect(formatMinor(0n, 'SAR', { sign: 'always' })).toBe('0.00');
    expect(formatMinor(-100n, 'SAR', { sign: 'never' })).toBe('1.00');
  });

  it('يخفي الهللات الصفرية عند الطلب فقط', () => {
    expect(formatMinor(39_000n, 'SAR', { decimals: 'auto' })).toBe('390');
    expect(formatMinor(39_050n, 'SAR', { decimals: 'auto' })).toBe('390.50');
  });

  it('ما يُعرض يُقرأ بالقيمة نفسها', () => {
    for (const minor of [1n, 99n, 100n, 100_000n, 987_654_321n]) {
      expect(parseAmountInput(formatMinor(minor))).toEqual({ ok: true, minor });
    }
  });
});

describe('التقريب والتوزيع', () => {
  it('يقرّب بقواعد صريحة وبتناظر حول الصفر', () => {
    expect(divideRounded(5n, 2n, 'DOWN')).toBe(2n);
    expect(divideRounded(5n, 2n, 'UP')).toBe(3n);
    expect(divideRounded(5n, 2n, 'HALF_UP')).toBe(3n);
    expect(divideRounded(5n, 2n, 'HALF_EVEN')).toBe(2n);
    expect(divideRounded(7n, 2n, 'HALF_EVEN')).toBe(4n);
    expect(divideRounded(-5n, 2n, 'HALF_UP')).toBe(-3n);
    expect(() => divideRounded(1n, 0n, 'DOWN')).toThrow(RangeError);
  });

  it('يحسب النقاط الأساسية', () => {
    expect(basisPoints(100_000n, 25n)).toBe(250n);
    expect(basisPoints(1n, 25n)).toBe(0n);
  });

  it('لا يضيع ولا يخلق هللة عند التوزيع', () => {
    expect(allocateByWeights(100n, [1n, 1n, 1n])).toEqual([34n, 33n, 33n]);
    expect(allocateByWeights(0n, [1n, 2n])).toEqual([0n, 0n]);
    const shares = allocateByWeights(1_000_003n, [7n, 11n, 13n, 17n]);
    expect(shares.reduce((sum, share) => sum + share, 0n)).toBe(1_000_003n);
    expect(() => allocateByWeights(1n, [0n, 0n])).toThrow(RangeError);
  });
});
