import { describe, expect, it } from 'vitest';
import {
  awayProductivityPpm,
  COURSES,
  courseOf,
  effectiveExperience,
  endOfServiceMinor,
  FIELD_IDS,
  JOBS,
  negotiatedWageMinor,
  periodProductivityPpm,
  PRODUCTIVITY_WEIGHTS,
  proratedMinor,
  shiftsClash,
  splitPayroll,
} from './careers.ts';
import { makeDecision } from './decisions.ts';

const HOUR = 3_600_000;
const flat = (value: number) => ({
  skill: value,
  commitment: value,
  manager: value,
  training: value,
  equipment: value,
  satisfaction: value,
});

describe('الإنتاجية (القسم 14)', () => {
  it('الأوزان مئة، ومدى الغياب من 30% إلى 90%', () => {
    expect(Object.values(PRODUCTIVITY_WEIGHTS).reduce((sum, weight) => sum + weight, 0)).toBe(100);
    expect(awayProductivityPpm(flat(0))).toBe(300_000);
    expect(awayProductivityPpm(flat(1))).toBe(900_000);
    expect(awayProductivityPpm(flat(7))).toBe(900_000);
    expect(awayProductivityPpm(flat(-3))).toBe(300_000);
  });

  it('كل عامل يؤثر بوزنه بالضبط', () => {
    for (const [name, weight] of Object.entries(PRODUCTIVITY_WEIGHTS)) {
      expect(awayProductivityPpm({ ...flat(0), [name]: 1 })).toBe(300_000 + weight * 6_000);
    }
  });

  it('التفاعل الفعلي يوصل 100% ولا يتعداها', () => {
    expect(periodProductivityPpm(300_000, 480, 0)).toBe(300_000);
    expect(periodProductivityPpm(300_000, 480, 240)).toBe(650_000);
    expect(periodProductivityPpm(300_000, 480, 9_999)).toBe(1_000_000);
  });
});

describe('الراتب اليومي (القسمان 14 و15)', () => {
  it('أول يوم وآخر يوم بجزء الوقت داخل الفترة', () => {
    expect(proratedMinor(39_000n, 24 * HOUR, 24 * HOUR)).toBe(39_000n);
    expect(proratedMinor(39_000n, 6 * HOUR, 24 * HOUR)).toBe(9_750n);
    expect(proratedMinor(39_000n, 0, 24 * HOUR)).toBe(0n);
    expect(proratedMinor(39_000n, 30 * HOUR, 24 * HOUR)).toBe(39_000n);
  });

  it('سيولة 6,000 من 10,000: كل موظف 60% من حقه والعجز 4,000', () => {
    const dues = [500_000n, 300_000n, 200_000n];
    const { paid, shortfall } = splitPayroll(600_000n, dues);
    expect(paid).toEqual([300_000n, 180_000n, 120_000n]);
    expect(shortfall.reduce((sum, value) => sum + value, 0n)).toBe(400_000n);
  });

  it('الهللات ما تضيع ولا تزيد مهما كان الباقي، وما أحد يأخذ فوق حقه', () => {
    const dues = [33_333n, 33_333n, 33_334n, 1n];
    for (const available of [0n, 1n, 2n, 50_000n, 99_999n, 100_001n, 5_000_000n]) {
      const { paid, shortfall } = splitPayroll(available, dues);
      const total = paid.reduce((sum, value) => sum + value, 0n);
      expect(total).toBe(available > 100_001n ? 100_001n : available);
      paid.forEach((value, index) => {
        expect(value).toBeLessThanOrEqual(dues[index]!);
        expect(value + shortfall[index]!).toBe(dues[index]);
      });
    }
    expect(splitPayroll(-5n, [10n]).paid).toEqual([0n]);
    expect(splitPayroll(100n, [0n, 0n]).paid).toEqual([0n, 0n]);
  });

  it('نهاية الخدمة أجر يوم عن كل عشرة أيام، والتفاوض بسقف 12%', () => {
    expect(endOfServiceMinor(39_000n, 9)).toBe(0n);
    expect(endOfServiceMinor(39_000n, 25)).toBe(78_000n);
    expect(negotiatedWageMinor(100_000n, 0, 0)).toBe(103_000n);
    expect(negotiatedWageMinor(100_000n, 500, 0)).toBe(112_000n);
  });
});

describe('الخبرة والورديات (القسم 13)', () => {
  it('الخبرة كاملة في مجالها، وربع أقوى مجال ينفع في غيره', () => {
    expect(effectiveExperience({ retail: 20, tech: 8 }, 'retail')).toBe(22);
    expect(effectiveExperience({ retail: 20, tech: 8 }, 'finance')).toBe(5);
    expect(effectiveExperience({}, 'finance')).toBe(0);
  });

  it('تعارض الورديات: التلامس مسموح، والتقاطع ممنوع، والمرن ينجمع مع وردية ثابتة', () => {
    const day = { kind: 'full', shift: [8, 16] } as const;
    const evening = { kind: 'part', shift: [16, 22] } as const;
    const late = { kind: 'part', shift: [15, 20] } as const;
    const remote = { kind: 'remote', shift: [8, 16] } as const;
    expect(shiftsClash(day, evening)).toBe(false);
    expect(shiftsClash(day, late)).toBe(true);
    expect(shiftsClash(day, remote)).toBe(false);
    expect(shiftsClash(remote, { kind: 'flexible', shift: [0, 1] })).toBe(true);
  });
});

describe('سلم المهن كامل بلا طريق مسدود', () => {
  it('كل متطلب موجود، وكل مجال له بداية بلا خبرة', () => {
    for (const course of COURSES) {
      if (course.requires !== undefined) expect(courseOf(course.requires)).toBeDefined();
    }
    for (const job of JOBS) {
      expect(FIELD_IDS).toContain(job.field);
      if (job.course !== undefined) expect(courseOf(job.course)).toBeDefined();
      expect(job.shift[0]).toBeLessThan(job.shift[1]);
    }
    for (const field of FIELD_IDS) {
      expect(JOBS.some((job) => job.field === field && job.experience === 0)).toBe(true);
    }
    expect(new Set(JOBS.map((job) => job.code)).size).toBe(JOBS.length);
    expect(COURSES.filter((course) => course.priceMinor === 0n).length).toBeGreaterThanOrEqual(4);
  });

  it('الأجر يرتفع مع الخبرة داخل المجال الواحد في المدينة نفسها', () => {
    for (const field of FIELD_IDS) {
      const ladder = JOBS.filter(
        (job) => job.field === field && job.cityId === 'riyadh' && job.kind === 'full',
      ).sort((a, b) => a.experience - b.experience);
      for (const [index, job] of ladder.entries()) {
        const next = ladder[index + 1];
        if (next !== undefined && next.experience > job.experience) {
          expect(next.wageMinor).toBeGreaterThan(job.wageMinor);
        }
      }
    }
  });
});

describe('أسئلة القرار', () => {
  it('كل مجال يعطي سؤالاً سليماً بجواب داخل خياراته ومن غير تكرار خيارات', () => {
    for (const field of FIELD_IDS) {
      for (let seed = 0; seed < 60; seed += 1) {
        let state = seed * 7_919 + 13;
        const decision = makeDecision(field, (max) => {
          state = (state * 48_271) % 2_147_483_647;
          return state % max;
        });
        expect(decision.prompt.length).toBeGreaterThan(8);
        expect(decision.options.length).toBeGreaterThanOrEqual(2);
        expect(new Set(decision.options).size).toBe(decision.options.length);
        expect(decision.options[decision.answer]).toBeDefined();
      }
    }
  });
});
