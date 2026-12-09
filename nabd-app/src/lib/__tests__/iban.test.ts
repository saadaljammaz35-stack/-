import { bankForIban, buildIban, formatIban, isValidIbanChecksum, maskIban, validateSaudiIban } from '../iban';

describe('IBAN', () => {
  it('accepts well-known valid IBANs', () => {
    // The ISO 13616 example IBAN for Saudi Arabia.
    expect(isValidIbanChecksum('SA0380000000608010167519')).toBe(true);
    expect(isValidIbanChecksum('GB82WEST12345698765432')).toBe(true);
  });

  it('detects a single changed digit', () => {
    expect(isValidIbanChecksum('SA0380000000608010167518')).toBe(false);
  });

  it('validates Saudi IBANs from messy input', () => {
    expect(validateSaudiIban(' sa03 8000 0000 6080 1016 7519 ')).toEqual({
      ok: true,
      iban: 'SA0380000000608010167519',
    });
    expect(validateSaudiIban('SA٠٣80000000608010167519')).toEqual({
      ok: true,
      iban: 'SA0380000000608010167519',
    });
  });

  it.each([
    ['', 'empty'],
    ['GB82WEST12345698765432', 'country'],
    ['SA038000000060801016751', 'length'],
    ['SA0380000000608010167518', 'checksum'],
  ])('rejects %p with %p', (input, error) => {
    expect(validateSaudiIban(input)).toEqual({ ok: false, error });
  });

  it('builds IBANs that validate', () => {
    const iban = buildIban('SA', '80000000608010167519');
    expect(iban).toBe('SA0380000000608010167519');
    expect(validateSaudiIban(buildIban('SA', '10000012345678901234')).ok).toBe(true);
  });

  it('formats and masks', () => {
    expect(formatIban('SA0380000000608010167519')).toBe('SA03 8000 0000 6080 1016 7519');
    expect(maskIban('SA0380000000608010167519')).toBe('SA03 •••• 7519');
  });

  it('looks up the bank', () => {
    expect(bankForIban('SA0380000000608010167519')?.nameEn).toBe('Al Rajhi Bank');
    expect(bankForIban(buildIban('SA', '99000000000000000000'))).toBeUndefined();
  });
});
