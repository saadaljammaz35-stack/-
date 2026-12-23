import { describe, expect, it } from 'vitest';
import {
  capacitySeconds,
  collectFreelance,
  cyclePayMinor,
  cycleSeconds,
  equipmentFactor,
  FACTOR_ONE,
  hqFactor,
  potentialDailyPayMinor,
  settleFreelance,
  skillFactor,
  startFreelance,
  storageFullAtMs,
} from './freelance.ts';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const base = { cycleMs: HOUR, payMinor: 5_000n };
const manual = { next: base, capacityMs: 4 * HOUR, autoCollect: false };

describe('المعادلات المعتمدة', () => {
  it('السرعة والسعة عند الحدين', () => {
    expect([cycleSeconds(0), cycleSeconds(1), cycleSeconds(50)]).toEqual([3600, 3552, 1200]);
    expect([capacitySeconds(0), capacitySeconds(1), capacitySeconds(50)]).toEqual([
      14_400, 15_840, 86_400,
    ]);
    expect(() => cycleSeconds(51)).toThrow(RangeError);
    expect(() => capacitySeconds(-1)).toThrow(RangeError);
  });

  it('المعاملات تبدأ من ×1 وتنتهي عند المعتمد', () => {
    expect([skillFactor(0), skillFactor(100)]).toEqual([FACTOR_ONE, 100n * FACTOR_ONE]);
    expect([equipmentFactor(0), equipmentFactor(75)]).toEqual([FACTOR_ONE, 2n * FACTOR_ONE]);
    expect([hqFactor(null), hqFactor(FACTOR_ONE)]).toEqual([FACTOR_ONE, 5n * FACTOR_ONE]);
  });

  it('أقصى دخل يومي 3,600,000 ريال', () => {
    const pay = cyclePayMinor({
      skill: skillFactor(100),
      equipment: equipmentFactor(75),
      hq: hqFactor(FACTOR_ONE),
    });
    expect(pay).toBe(5_000_000n);
    expect(potentialDailyPayMinor(pay, cycleSeconds(50))).toBe(360_000_000n);
  });
});

describe('التسوية', () => {
  it('الجمع يحتفظ بجزء الدورة ولا يعوّض التوقف', () => {
    const settled = settleFreelance(startFreelance(0, base), { ...manual, untilMs: 150 * MINUTE });
    expect(settled.state.readyCycles).toBe(2);
    expect(settled.state.progressMs).toBe(30 * MINUTE);
    const collected = collectFreelance(settled.state);
    expect(collected.collectedMinor).toBe(10_000n);
    const later = settleFreelance(collected.state, { ...manual, untilMs: 180 * MINUTE });
    expect(later.state.readyCycles).toBe(1);
    expect(later.state.progressMs).toBe(0);
  });

  it('السعة التي لا تقبل القسمة على الدورة تتوقف داخل دورة جزئية', () => {
    const fast = { cycleMs: cycleSeconds(1) * 1000, payMinor: 5_000n };
    const first = settleFreelance(startFreelance(0, fast), {
      ...manual,
      next: fast,
      untilMs: 10 * HOUR,
    });
    expect(first.state.readyCycles).toBe(4);
    expect(first.state.progressMs).toBe(192_000);
    expect(first.idleMs).toBe(6 * HOUR);
    expect(storageFullAtMs(first.state, manual.capacityMs)).toBeNull();
    // بعد الجمع يكمل من 192 ثانية لا من الصفر.
    const collected = collectFreelance(first.state).state;
    const next = settleFreelance(collected, {
      ...manual,
      next: fast,
      untilMs: 10 * HOUR + (3_552 - 192) * 1000,
    });
    expect(next.state.readyCycles).toBe(1);
  });

  it('الدورة الجارية تكمل بشروط بدايتها والتالية بالجديد', () => {
    const upgraded = { cycleMs: 30 * MINUTE, payMinor: 7_000n };
    const half = settleFreelance(startFreelance(0, base), { ...manual, untilMs: 30 * MINUTE });
    const after = settleFreelance(half.state, {
      ...manual,
      next: upgraded,
      untilMs: 120 * MINUTE,
    });
    // دورة قديمة تنتهي عند 60، ثم اثنتان جديدتان عند 90 و120.
    expect(after.state.readyCycles).toBe(3);
    expect(after.state.readyMinor).toBe(5_000n + 14_000n);
  });

  it('ترقية لحظة اكتمال الدورة: المكتملة بالقديم وما بعدها بالجديد', () => {
    const upgraded = { cycleMs: 30 * MINUTE, payMinor: 7_000n };
    const exact = settleFreelance(startFreelance(0, base), { ...manual, untilMs: 60 * MINUTE });
    expect(exact.state.readyMinor).toBe(5_000n);
    const after = settleFreelance(exact.state, { ...manual, next: upgraded, untilMs: 90 * MINUTE });
    expect(after.state.readyMinor).toBe(12_000n);
  });

  it('ساعة ترجع للخلف لا تغيّر شيئاً', () => {
    const state = startFreelance(HOUR, base);
    expect(settleFreelance(state, { ...manual, untilMs: 0 }).state).toBe(state);
  });

  it('VIP-01: انتهاء العضوية بعد ساعتين وغياب سبع ساعات', () => {
    const active = settleFreelance(startFreelance(0, base), {
      ...manual,
      autoCollect: true,
      untilMs: 2 * HOUR,
    });
    expect(active.autoMinor).toBe(10_000n);
    const expired = settleFreelance(active.state, { ...manual, untilMs: 7 * HOUR });
    expect(expired.state.readyMinor).toBe(20_000n);
    expect(expired.idleMs).toBe(HOUR);
  });

  it('تقسيم الزمن لا يغيّر النتيجة', () => {
    const whole = settleFreelance(startFreelance(0, base), { ...manual, untilMs: 233 * MINUTE });
    let state = startFreelance(0, base);
    for (let minute = 7; minute <= 233; minute += 1) {
      state = settleFreelance(state, { ...manual, untilMs: minute * MINUTE }).state;
    }
    expect(state).toEqual(whole.state);
  });
});
