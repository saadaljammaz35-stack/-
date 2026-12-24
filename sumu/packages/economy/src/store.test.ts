import { describe, expect, it } from 'vitest';
import {
  ACHIEVEMENTS,
  COSMETIC_PRICES,
  cosmeticOf,
  COSMETICS,
  DAILY_GOALS,
  tierCovers,
} from './store.ts';

describe('المتجر (القسم 28)', () => {
  it('كل مقتنى له باب واحد: جواهر أو باقة، ومعرّفه ما يتكرر', () => {
    expect(new Set(COSMETICS.map(({ id }) => id)).size).toBe(COSMETICS.length);
    for (const { id, gems, tier, colours } of COSMETICS) {
      expect((gems === null) !== (tier === null), id).toBe(true);
      expect(
        colours.every((colour) => /^#[0-9A-F]{6}$/.test(colour)),
        id,
      ).toBe(true);
      expect(COSMETIC_PRICES[id] ?? null).toBe(gems);
    }
    expect(cosmeticOf('frame_palm')?.kind).toBe('frame');
    expect(cosmeticOf('شي ثاني')).toBeUndefined();
  });

  it('الباقة الأعلى تشمل اللي تحتها، وبدون باقة ما فيه شي', () => {
    expect(tierCovers('diamond', 'silver')).toBe(true);
    expect(tierCovers('gold', 'gold')).toBe(true);
    expect(tierCovers('silver', 'gold')).toBe(false);
    expect(tierCovers(null, 'silver')).toBe(false);
  });

  it('أول أسبوع عادي يكفي لأول مقتنى بدون شراء', () => {
    const daily = DAILY_GOALS.reduce((sum, { gems }) => sum + gems, 0) * 7;
    const start = ACHIEVEMENTS.filter(({ id }) =>
      ['first_collect', 'first_job', 'first_salary'].includes(id),
    ).reduce((sum, { gems }) => sum + gems, 0);
    const cheapest = Math.min(...Object.values(COSMETIC_PRICES));
    expect(start + daily).toBeGreaterThan(cheapest);
    // ومجموع الإنجازات ما يكفي لكل شي، فيبقى فيه هدف.
    const all = Object.values(COSMETIC_PRICES).reduce((sum, gems) => sum + gems, 0);
    expect(ACHIEVEMENTS.reduce((sum, { gems }) => sum + gems, 0)).toBeLessThan(all);
  });
});
