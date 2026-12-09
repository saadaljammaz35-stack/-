import { formatSaudiMobile, maskSaudiMobile, normalizeSaudiMobile } from '../phone';
import { isWeakPin } from '../pin';

describe('normalizeSaudiMobile', () => {
  it.each(['0512345678', '512345678', '+966512345678', '00966512345678', '966 51 234 5678', '٠٥١٢٣٤٥٦٧٨'])(
    'normalises %p',
    (input) => {
      expect(normalizeSaudiMobile(input)).toBe('+966512345678');
    },
  );

  it.each(['', '0412345678', '05123', '051234567890', '+971512345678'])('rejects %p', (input) => {
    expect(normalizeSaudiMobile(input)).toBeNull();
  });

  it('formats and masks', () => {
    expect(formatSaudiMobile('+966512345678')).toBe('+966 51 234 5678');
    expect(maskSaudiMobile('+966512345678')).toBe('+966 5• ••• 5678');
  });
});

describe('isWeakPin', () => {
  it.each(['000000', '111111', '123456', '654321', '345678', '121212', '123123', '12a456'])(
    'rejects %p',
    (pin) => {
      expect(isWeakPin(pin)).toBe(true);
    },
  );

  it.each(['482915', '730184', '159357'])('accepts %p', (pin) => {
    expect(isWeakPin(pin)).toBe(false);
  });
});
