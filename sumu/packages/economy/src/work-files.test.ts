import { describe, expect, it } from 'vitest';
import {
  attendanceMoment,
  careOf,
  commissionMinor,
  deductionLimitMinor,
  dismissalMinor,
  leastWageMinor,
  leaveBalance,
  managerWithStars,
  measuredStars,
  overtimeHoursLeft,
  overtimeMinor,
  payslipDeductionCap,
  shiftInstant,
} from './work-files.ts';

describe('ملف الموظف (القسمان 13 و14)', () => {
  it('الأجر الأدنى يختلف بالمهنة وبالمدينة', () => {
    expect(leastWageMinor('retail', 'riyadh')).toBe(18_000n);
    expect(leastWageMinor('health', 'riyadh')).toBeGreaterThan(leastWageMinor('retail', 'riyadh'));
    expect(leastWageMinor('retail', 'dubai')).not.toBe(leastWageMinor('retail', 'riyadh'));
  });

  it('ساعة الإضافي بساعة ونصف، وما يتعدى اليوم 14 ساعة', () => {
    // 800 في 8 ساعات = 100 للساعة، والإضافي 150.
    expect(overtimeMinor(80_000n, [8, 16], 1)).toBe(15_000n);
    expect(overtimeMinor(80_000n, [8, 16], 4)).toBe(60_000n);
    expect(overtimeHoursLeft([8, 16])).toBe(4);
    expect(overtimeHoursLeft([8, 20])).toBe(2);
    expect(overtimeHoursLeft([6, 21])).toBe(0);
  });

  it('العمولة نسبة من المبيعات، وسقفها ضعف الأجر', () => {
    expect(commissionMinor(1_000_000n, 200, 40_000n)).toBe(20_000n);
    expect(commissionMinor(90_000_000n, 500, 40_000n)).toBe(80_000n);
    expect(commissionMinor(0n, 500, 40_000n)).toBe(0n);
  });

  it('يوم إجازة لكل سبعة أيام، وما يتجمع فوق خمسة', () => {
    expect(leaveBalance(6, 0)).toBe(0);
    expect(leaveBalance(7, 0)).toBe(1);
    expect(leaveBalance(21, 2)).toBe(1);
    expect(leaveBalance(21, 9)).toBe(0);
    expect(leaveBalance(700, 0)).toBe(5);
  });

  it('حدود الخصم: الغياب نصف يوم، والباقي أقل، وكل كشف له سقف', () => {
    expect(deductionLimitMinor('absence', 60_000n)).toBe(30_000n);
    expect(deductionLimitMinor('mistakes', 60_000n)).toBe(6_000n);
    expect(deductionLimitMinor('other', 60_000n)).toBe(3_000n);
    expect(payslipDeductionCap(70_000n)).toBe(35_000n);
  });

  it('النجوم المقاسة من الحضور والمهام، وأثر المدير محدود', () => {
    expect(measuredStars({ days: 7, away: 0, correct: 10, wrong: 0 })).toBe(5);
    expect(measuredStars({ days: 7, away: 0, correct: 0, wrong: 0 })).toBe(4);
    expect(measuredStars({ days: 7, away: 7, correct: 0, wrong: 6 })).toBe(1);
    expect(managerWithStars(0.6, null)).toBe(0.6);
    expect(managerWithStars(0.6, 5)).toBeCloseTo(0.7);
    expect(managerWithStars(0.6, 1)).toBeCloseTo(0.5);
    expect(careOf(3)).toBeCloseTo(0.06);
    expect(careOf(40)).toBeCloseTo(0.14);
  });

  it('تعويض الفصل من يوم إلى سبعة', () => {
    expect(dismissalMinor(50_000n, 0)).toBe(50_000n);
    expect(dismissalMinor(50_000n, 16)).toBe(150_000n);
    expect(dismissalMinor(50_000n, 400)).toBe(350_000n);
  });

  it('حضور اليوم ينقاس بنصف الوردية، والوردية المسائية قبل الصرف بدقيقة', () => {
    // 9 إلى 18 بالرياض: منتصفها 13:30 = 10:30 بتوقيت UTC.
    expect(shiftInstant('2026-07-02', 24).toISOString()).toBe('2026-07-02T21:00:00.000Z');
    const cutoff = new Date('2026-07-02T18:00:00Z');
    expect(attendanceMoment('2026-07-02', [9, 18], cutoff).toISOString()).toBe(
      '2026-07-02T10:30:00.000Z',
    );
    expect(attendanceMoment('2026-07-02', [20, 24], cutoff).toISOString()).toBe(
      '2026-07-02T17:59:00.000Z',
    );
  });
});
