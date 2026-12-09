import { applyAmountKey, formatMoney, formatTypedAmount, MAX_INPUT_MINOR, parseAmount, toMajorString } from '../money';

describe('parseAmount', () => {
  it.each([
    ['0', 0],
    ['1', 100],
    ['1.5', 150],
    ['1.05', 105],
    ['.5', 50],
    ['1,234.56', 123456],
    ['١٢٣٫٤٥', 12345],
    ['۲۵۰', 25000],
    [' 10 ', 1000],
  ])('parses %p as %p halalas', (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });

  it.each(['', '.', 'abc', '1.234', '1.2.3', '-5', '1e3'])('rejects %p', (input) => {
    expect(parseAmount(input)).toBeNull();
  });

  it('never goes through floating point', () => {
    // 0.1 + 0.2 style errors: 4.35 * 100 = 434.99999999999994 in floats.
    expect(parseAmount('4.35')).toBe(435);
    expect(parseAmount('1.15')).toBe(115);
  });

  it('caps user input', () => {
    expect(parseAmount('10000000')).toBe(MAX_INPUT_MINOR);
    expect(parseAmount('10000000.01')).toBeNull();
  });
});

describe('toMajorString', () => {
  it('formats exactly', () => {
    expect(toMajorString(0)).toBe('0.00');
    expect(toMajorString(5)).toBe('0.05');
    expect(toMajorString(123456)).toBe('1234.56');
    expect(toMajorString(-250)).toBe('-2.50');
  });

  it('rejects non-integers', () => {
    expect(() => toMajorString(1.5)).toThrow(RangeError);
  });
});

describe('formatMoney', () => {
  it('formats English with symbol first and grouping', () => {
    expect(formatMoney(1248075, { lang: 'en' })).toBe('SAR 12,480.75');
  });

  it('formats Arabic with Latin digits and an isolated number', () => {
    expect(formatMoney(1248075, { lang: 'ar' })).toBe('⁦12,480.75⁩ ر.س');
  });

  it('signs credits and debits', () => {
    expect(formatMoney(500, { lang: 'en', signed: true })).toBe('SAR +5.00');
    expect(formatMoney(-500, { lang: 'en', signed: true })).toBe('SAR -5.00');
    expect(formatMoney(0, { lang: 'en', signed: true })).toBe('SAR 0.00');
  });

  it('can trim a zero fraction', () => {
    expect(formatMoney(20000, { lang: 'en', bare: true, trimZeroFraction: true })).toBe('200');
    expect(formatMoney(20050, { lang: 'en', bare: true, trimZeroFraction: true })).toBe('200.50');
  });
});

describe('applyAmountKey', () => {
  const type = (keys: string[]) => keys.reduce((acc, key) => applyAmountKey(acc, key), '');

  it('builds an amount from key presses', () => {
    expect(type(['1', '2', '.', '5'])).toBe('12.5');
  });

  it('replaces a leading zero', () => {
    expect(type(['0', '7'])).toBe('7');
  });

  it('starts decimals with a zero', () => {
    expect(type(['.', '5'])).toBe('0.5');
  });

  it('refuses a third decimal and a second point', () => {
    expect(type(['1', '.', '2', '3', '4'])).toBe('1.23');
    expect(type(['1', '.', '.', '2'])).toBe('1.2');
  });

  it('deletes', () => {
    expect(type(['1', '2', 'backspace'])).toBe('1');
  });

  it('refuses amounts above the cap', () => {
    expect(type(['9', '9', '9', '9', '9', '9', '9', '9', '9'])).toBe('9999999');
  });
});

describe('formatTypedAmount', () => {
  it.each([
    ['', '0'],
    ['7', '7'],
    ['1234', '1,234'],
    ['1234.', '1,234.'],
    ['1234.5', '1,234.5'],
    ['0.05', '0.05'],
  ])('shows %p as %p', (input, expected) => {
    expect(formatTypedAmount(input)).toBe(expected);
  });
});
