import { describe, expect, it } from 'vitest';
import {
  civilAt,
  civilDateKey,
  dayNumber,
  instantOf,
  lastDailyOccurrence,
  nextDailyOccurrence,
  periodEndingAt,
  repeatAfter,
  RIYADH,
} from './time.ts';

const at = (iso: string) => new Date(iso);

describe('ساعة الرياض', () => {
  it('التاسعة مساءً بالرياض = 18:00 UTC', () => {
    expect(nextDailyOccurrence(at('2026-03-10T10:00:00Z'), '21:00', RIYADH)).toEqual(
      at('2026-03-10T18:00:00Z'),
    );
  });

  it('عند التاسعة تماماً يكون الموعد التالي غداً والأخير الآن', () => {
    const nine = at('2026-03-10T18:00:00Z');
    expect(nextDailyOccurrence(nine, '21:00', RIYADH)).toEqual(at('2026-03-11T18:00:00Z'));
    expect(lastDailyOccurrence(nine, '21:00', RIYADH)).toEqual(nine);
    expect(lastDailyOccurrence(at('2026-03-10T17:59:59Z'), '21:00', RIYADH)).toEqual(
      at('2026-03-09T18:00:00Z'),
    );
  });

  it.each([
    ['نهاية الشهر', '2026-04-30T19:00:00Z', '2026-05-01T18:00:00Z'],
    ['فبراير العادي', '2027-02-28T19:00:00Z', '2027-03-01T18:00:00Z'],
    ['السنة الكبيسة', '2028-02-28T19:00:00Z', '2028-02-29T18:00:00Z'],
    ['نهاية السنة', '2026-12-31T19:00:00Z', '2027-01-01T18:00:00Z'],
  ])('%s', (_name, now, next) => {
    expect(nextDailyOccurrence(at(now), '21:00', RIYADH)).toEqual(at(next));
  });

  it('فترة الاستحقاق نصف مفتوحة ومفتاحها تاريخ الصرف', () => {
    const period = periodEndingAt(at('2026-03-10T18:00:00Z'), '21:00', RIYADH);
    expect(period).toEqual({
      key: '2026-03-10',
      startsAt: at('2026-03-09T18:00:00Z'),
      endsAt: at('2026-03-10T18:00:00Z'),
    });
  });
});

describe('الموعد المتكرر', () => {
  const first = at('2026-01-31T06:00:00Z');

  it('اليومي والأسبوعي بنفس الساعة', () => {
    expect(repeatAfter(first, 'daily', first, RIYADH)).toEqual(at('2026-02-01T06:00:00Z'));
    expect(repeatAfter(first, 'weekly', first, RIYADH)).toEqual(at('2026-02-07T06:00:00Z'));
  });

  it('شهري بدأ يوم 31: آخر الشهر القصير، ويرجع لـ 31 بعده', () => {
    const february = repeatAfter(first, 'monthly', first, RIYADH);
    expect(february).toEqual(at('2026-02-28T06:00:00Z'));
    expect(repeatAfter(february, 'monthly', first, RIYADH)).toEqual(at('2026-03-31T06:00:00Z'));
  });

  it('شهري يعدّي السنة', () => {
    const december = at('2026-12-15T06:00:00Z');
    expect(repeatAfter(december, 'monthly', december, RIYADH)).toEqual(at('2027-01-15T06:00:00Z'));
  });

  it('ثبات الساعة المدنية في مدينة يتغير توقيتها', () => {
    // لندن تقدم ساعتها فجر 29 مارس 2026.
    const saturday = at('2026-03-28T09:00:00Z');
    expect(repeatAfter(saturday, 'daily', saturday, 'Europe/London')).toEqual(
      at('2026-03-29T08:00:00Z'),
    );
  });
});

describe('مدينة سفر بتوقيت صيفي', () => {
  const London = 'Europe/London';

  it('تحويل ذهاب وعودة يحفظ اللحظة قبل التغيير وبعده', () => {
    for (const iso of ['2026-01-15T12:00:00Z', '2026-07-15T12:00:00Z', '2026-10-25T03:00:00Z']) {
      expect(instantOf(civilAt(at(iso), London), London)).toEqual(at(iso));
    }
  });

  it('الساعة المحذوفة تتقدم لما بعد القفزة والمكررة تأخذ الأولى', () => {
    const skipped = { year: 2026, month: 3, day: 29, hour: 1, minute: 30, second: 0 };
    expect(instantOf(skipped, London)).toEqual(at('2026-03-29T01:30:00Z'));
    const repeated = { year: 2026, month: 10, day: 25, hour: 1, minute: 30, second: 0 };
    expect(instantOf(repeated, London)).toEqual(at('2026-10-25T00:30:00Z'));
  });

  it('التاسعة بالرياض تُعرض سادسة مساءً في لندن شتاءً وسابعة صيفاً', () => {
    expect(civilAt(at('2026-01-10T18:00:00Z'), London).hour).toBe(18);
    expect(civilAt(at('2026-07-10T18:00:00Z'), London).hour).toBe(19);
  });
});

describe('رقم اليوم', () => {
  it('يزيد عند منتصف الليل بتوقيت الرياض لا UTC', () => {
    const start = at('2026-03-10T20:30:00Z'); // 23:30 بالرياض
    expect(dayNumber(start, start, RIYADH)).toBe(1);
    expect(dayNumber(start, at('2026-03-10T20:59:59Z'), RIYADH)).toBe(1);
    expect(dayNumber(start, at('2026-03-10T21:00:00Z'), RIYADH)).toBe(2);
    expect(civilDateKey(at('2026-03-10T21:00:00Z'), RIYADH)).toBe('2026-03-11');
  });
});
