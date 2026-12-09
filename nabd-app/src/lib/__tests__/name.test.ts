import { formatAccountNumber } from '../account-number';
import { firstName, normalizeFullName } from '../name';

describe('names', () => {
  it('greets by first name, keeping compound names together', () => {
    expect(firstName('سارة محمد العتيبي')).toBe('سارة');
    expect(firstName('عبد الله فهد الشمري')).toBe('عبد الله');
    expect(firstName('Abdul Rahman Alharbi')).toBe('Abdul Rahman');
    expect(firstName(null)).toBe('');
  });

  it('accepts full names in any script and rejects the rest, like the server', () => {
    expect(normalizeFullName('  سارة   العتيبي ')).toBe('سارة العتيبي');
    expect(normalizeFullName("Sara O'Neil-Smith")).toBe("Sara O'Neil-Smith");
    expect(normalizeFullName('سارة')).toBeNull();
    expect(normalizeFullName('سارة 123')).toBeNull();
    expect(normalizeFullName('<b> x')).toBeNull();
  });

  it('groups account numbers in fours', () => {
    expect(formatAccountNumber('116590471771')).toBe('1165 9047 1771');
  });
});
