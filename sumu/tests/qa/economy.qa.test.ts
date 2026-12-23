/**
 * حالات الحزمة المعتمدة التي منطقها حسابي خالص: دورات العمل الحر وتوزيع الجوائز والقواعد.
 * المصدر docs/spec/qa كما وصل، بلا نسخ للأرقام داخل الاختبار.
 */
import {
  capacitySeconds,
  cyclePayMinor,
  cycleSeconds,
  distributePrizes,
  FACTOR_ONE,
  FREELANCE,
  SETTINGS,
  settleFreelance,
  startFreelance,
} from '@sumu/economy';
import { describe, expect, it } from 'vitest';
import freelance from '../../docs/spec/qa/freelance-cases.json' with { type: 'json' };
import prizes from '../../docs/spec/qa/prize-samples.json' with { type: 'json' };
import rules from '../../docs/spec/qa/rules.json' with { type: 'json' };

describe('qa/freelance-cases.json', () => {
  it.each(freelance.cases.map((testCase, index) => [index + 1, testCase] as const))(
    'الحالة %i',
    (_index, { input, expected }) => {
      const cycleMs = cycleSeconds(input.speed_steps) * 1000;
      const capacityMs = capacitySeconds(input.storage_steps) * 1000;
      const terms = {
        cycleMs,
        payMinor: cyclePayMinor({
          skill: BigInt(input.skill_factor) * FACTOR_ONE,
          equipment: BigInt(input.equipment_factor) * FACTOR_ONE,
          hq: BigInt(input.hq_factor) * FACTOR_ONE,
        }),
      };
      const result = settleFreelance(startFreelance(0, terms), {
        untilMs: input.elapsed_minutes * 60_000,
        next: terms,
        capacityMs,
        autoCollect: input.active_vip_auto,
      });
      expect({
        cycle_sec: cycleMs / 1000,
        capacity_sec: capacityMs / 1000,
        full_cycles: result.state.readyCycles + result.autoCycles,
        cycle_remainder_sec: result.state.progressMs / 1000,
        claimable_riyals: Number(result.state.readyMinor) / 100,
        auto_deposited_riyals: Number(result.autoMinor) / 100,
      }).toEqual(expected);
    },
  );
});

describe('qa/prize-samples.json', () => {
  it.each(Object.entries(prizes.samples))('فعالية %s', (name, sample) => {
    const rule = rules.events[name as keyof typeof rules.events];
    const shares = distributePrizes({
      poolMinor: BigInt(rule.pool) * 100n,
      slots: rule.slots,
      firstMinor: BigInt(rule.first) * 100n,
    });
    expect(shares).toHaveLength(sample.count);
    expect(shares.reduce((sum, share) => sum + share, 0n)).toBe(BigInt(sample.sum));
    for (const [rank, minor] of Object.entries(sample.by_rank)) {
      expect(shares[Number(rank) - 1], `المركز ${rank}`).toBe(BigInt(minor));
    }
  });
});

describe('qa/rules.json يطابق ثوابت الكود', () => {
  it('الزمن والرواتب واللاعب والبنك', () => {
    expect(SETTINGS['world.time_scale'].value).toBe(rules.world.time_scale);
    expect(SETTINGS['payroll.time_zone'].value).toBe(rules.world.payroll_zone);
    expect(SETTINGS['payroll.at'].value).toBe(rules.world.payroll_at);
    expect(SETTINGS['player.story_age'].value).toBe(rules.player.story_age);
    expect(SETTINGS['player.initial_balance_minor'].value).toBe(String(rules.player.cash));
    expect(SETTINGS['bank.founding_capital_minor'].value).toBe(String(rules.bank.capital * 100));
    expect(SETTINGS['bank.founding_credit'].value).toBe(rules.bank.credit_required);
    expect(SETTINGS['bank.deposit_coverage_minor'].value).toBe(
      String(rules.bank.deposit_coverage_per_customer_per_bank * 100),
    );
  });

  it('العمل الحر', () => {
    const { speed, storage, skill, equipment, hq, base_pay } = rules.freelance;
    expect(FREELANCE.basePayMinor).toBe(BigInt(base_pay) * 100n);
    expect(FREELANCE.speed).toEqual({
      initialSec: speed.initial_sec,
      stepSec: -speed.per_step_sec,
      steps: speed.steps,
    });
    expect(cycleSeconds(speed.steps)).toBe(speed.min_sec);
    expect(FREELANCE.storage).toEqual({
      initialSec: storage.initial_sec,
      stepSec: storage.per_step_sec,
      steps: storage.steps,
    });
    expect(capacitySeconds(storage.steps)).toBe(storage.max_sec);
    expect(FREELANCE.skill).toEqual({ maxLevel: skill.max_level, maxFactor: skill.max_factor });
    expect(FREELANCE.equipment).toEqual({
      maxLevel: equipment.max_level,
      maxFactor: equipment.max_factor,
    });
    expect(FREELANCE.hq).toEqual({ minFactor: hq.min_factor, maxFactor: hq.max_factor });
  });
});
