import { describe, expect, it } from 'vitest';
import {
  buyoutMinor,
  CLUB_POLICY,
  defaultFormation,
  type Discipline,
  DISCIPLINE_IDS,
  DISCIPLINES,
  effectiveSkill,
  fansAfter,
  formationSlots,
  matchCrowd,
  newPerson,
  nextTier,
  personValueMinor,
  playMatch,
  pointsFor,
  ratingChange,
  ratingOfStrength,
  roundRobin,
  sponsorOffers,
  standings,
  teamPower,
  trainingDay,
  wageDemandMinor,
  wageForMinor,
} from './clubs.ts';

const team = (
  discipline: Discipline,
  name: string,
  skill: number,
  home: boolean,
  formation = defaultFormation(discipline),
) => {
  const slots = formationSlots(discipline, formation);
  return {
    name,
    power: teamPower({
      discipline,
      formation,
      ratings: slots.map(() => skill),
      style: 'balanced',
      coach: 40,
      home,
    }),
    members: slots.map((position, index) => ({
      id: `${name}${index}`,
      name: `${name} ${index}`,
      position,
    })),
  };
};

describe('المباريات', () => {
  it('كل تشكيلة بعدد لاعبي لعبتها ومراكزها الخاصة', () => {
    for (const id of DISCIPLINE_IDS) {
      const def = DISCIPLINES[id];
      for (const [key, formation] of Object.entries(def.formations)) {
        const slots = formationSlots(id, key);
        expect(slots, `${id} ${key}`).toHaveLength(def.starters);
        expect(slots.every((slot) => slot in def.positions)).toBe(true);
        expect(formation.name.length).toBeGreaterThan(0);
      }
    }
    const sets = DISCIPLINE_IDS.map((id) => Object.keys(DISCIPLINES[id].positions).join());
    expect(new Set(sets).size).toBe(DISCIPLINE_IDS.length);
  });

  it('نفس البذرة تعطي نفس المباراة، والنتيجة تطابق أحداثها', () => {
    for (const id of DISCIPLINE_IDS) {
      for (let game = 0; game < 40; game += 1) {
        const [home, away] = [team(id, 'أ', 50, true), team(id, 'ب', 46, false)];
        const result = playMatch(id, `s${game}`, home, away);
        expect(playMatch(id, `s${game}`, home, away)).toEqual(result);
        expect(result.events.at(-1)?.score).toEqual([result.home, result.away]);
        expect(
          result.events.every((event, i) => i === 0 || event.at >= result.events[i - 1]!.at),
        ).toBe(true);
        expect(result.events.at(-1)!.at).toBeLessThanOrEqual(540);
        const scored = result.events.filter(
          (event) => event.kind === 'goal' || event.kind === 'map',
        );
        expect(scored).toHaveLength(result.home + result.away);
        if (DISCIPLINES[id].esport) expect(Math.max(result.home, result.away)).toBe(2);
      }
    }
  });

  it('الأقوى يفوز أكثر بدون ضمان، والتشكيلات فيها مقايضة', () => {
    for (const id of DISCIPLINE_IDS) {
      const rate = (own: number, other: number) => {
        let wins = 0;
        for (let game = 0; game < 600; game += 1) {
          const result = playMatch(
            id,
            `r${game}`,
            team(id, 'أ', own, false),
            team(id, 'ب', other, false),
          );
          if (result.home > result.away) wins += 1;
        }
        return wins / 600;
      };
      const [even, strong] = [rate(50, 50), rate(60, 50)];
      expect(even, id).toBeGreaterThan(0.3);
      expect(even, id).toBeLessThan(0.58);
      expect(strong, id).toBeGreaterThan(even + 0.12);
      expect(strong, id).toBeLessThan(0.92);
    }
    const power = (formation: string) => team('football', 'أ', 50, false, formation).power;
    expect(power('4-3-3').attack).toBeGreaterThan(power('4-4-2').attack);
    expect(power('4-3-3').defence).toBeLessThan(power('4-4-2').defence);
    expect(power('5-3-2').defence).toBeGreaterThan(power('4-4-2').defence);
    const tired = { position: 'fw', skill: 60, fitness: 40, morale: 50 };
    expect(effectiveSkill(tired, 'fw')).toBeLessThan(60 * 0.9);
    expect(effectiveSkill({ ...tired, fitness: 100 }, 'fw')).toBeCloseTo(60, 5);
    expect(effectiveSkill({ ...tired, fitness: 100 }, 'gk')).toBeCloseTo(49.2, 5);
  });
});

describe('البطولات', () => {
  it('كل فريقين يتقابلون مرة، ولكل فريق مباراة بالجولة، والأرض موزعة', () => {
    for (const size of [4, 8]) {
      const matches = roundRobin(size);
      expect(matches).toHaveLength((size * (size - 1)) / 2);
      const pairs = new Set(matches.map(({ home, away }) => [home, away].sort().join('-')));
      expect(pairs.size).toBe(matches.length);
      for (let round = 0; round < size - 1; round += 1) {
        const busy = matches.filter((m) => m.round === round).flatMap((m) => [m.home, m.away]);
        expect(new Set(busy).size).toBe(size);
      }
      for (let index = 0; index < size; index += 1) {
        const home = matches.filter((match) => match.home === index).length;
        expect(Math.abs(home - (size - 1) / 2), `${size}:${index}`).toBeLessThanOrEqual(1.5);
      }
    }
  });

  it('الترتيب من النتائج، والتكرار بالحساب يعطي نفس الأرقام', () => {
    const results = [
      { home: 'a', away: 'b', homeScore: 2, awayScore: 0 },
      { home: 'c', away: 'a', homeScore: 1, awayScore: 1 },
      { home: 'b', away: 'c', homeScore: 3, awayScore: 1 },
    ];
    const table = standings('football', ['a', 'b', 'c'], results);
    expect(table.map((row) => [row.team, row.points, row.scored, row.against])).toEqual([
      ['a', 4, 3, 1],
      ['b', 3, 3, 3],
      ['c', 1, 2, 4],
    ]);
    expect(standings('football', ['a', 'b', 'c'], results)).toEqual(table);
    expect([
      pointsFor('strike', 2, 0),
      pointsFor('strike', 2, 1),
      pointsFor('strike', 1, 2),
    ]).toEqual([3, 2, 1]);
    expect(ratingChange(1000, 1000, 1, 0)).toBe(12);
    expect(ratingChange(1000, 1400, 0, 1)).toBe(-2);
    expect(nextTier('local', 2, 8)).toBe('regional');
    expect(nextTier('world', 7, 8)).toBe('regional');
    expect(nextTier('regional', 5, 8)).toBe('regional');
  });
});

describe('اقتصاد النادي', () => {
  it('تجربة موسم: نادي متوسط يغطي مصاريفه وما يصير طابعة فلوس', () => {
    const policy = CLUB_POLICY;
    const weekly: number[] = [];
    const invested: number[] = [];
    for (let run = 0; run < 60; run += 1) {
      const squad = Array.from({ length: 14 }, (_, index) =>
        newPerson(`sim${run}:${index}`, 'player', 'football'),
      ).filter((person) => person.skill < 52);
      const wages =
        squad.reduce((sum, person) => sum + wageDemandMinor('player', person.skill), 0n) +
        wageDemandMinor('coach', 40);
      let fans = policy.startFans;
      let income = 0n;
      for (let round = 0; round < 7; round += 1) {
        const rivalSkill = 36 + ((run * 7 + round * 5) % 15);
        const own = team('football', 'أ', 43, round % 2 === 0);
        const other = team('football', 'ب', rivalSkill, round % 2 !== 0);
        const result = playMatch('football', `eco${run}:${round}`, own, other);
        if (round % 2 === 0) {
          income +=
            BigInt(
              matchCrowd({
                fans,
                interest: 1,
                capacity: 500,
                ticketMinor: BigInt(policy.startTicketMinor),
                level: 1,
                noise: 0.5,
              }),
            ) * BigInt(policy.startTicketMinor);
        }
        fans = fansAfter(
          fans,
          result.home > result.away ? 'win' : result.home === result.away ? 'draw' : 'loss',
          policy.fansCap.local,
        );
      }
      const [offer] = sponsorOffers(`club${run}`, 'w1', policy.startFans);
      income += offer!.dailyMinor * 7n + 500_000n;
      const upkeep =
        (BigInt(policy.venue[0]!.upkeepMinor) + BigInt(policy.ground[0]!.upkeepMinor)) * 7n;
      weekly.push(Number(income - upkeep - wages * 7n) / 100);
      const signings = squad.reduce((sum, person) => sum + personValueMinor(person), 0n);
      invested.push(
        Number(BigInt(policy.licenceMinor) + (signings * BigInt(policy.signingBps)) / 10_000n) /
          100,
      );
    }
    const average = (list: readonly number[]) =>
      list.reduce((sum, value) => sum + value, 0) / list.length;
    // نفس مقياس الشركات: رأس المال يرجع بين أسبوعين وشهرين، ونادي ينزل لآخر الجدول يخسر.
    const days = average(invested) / (average(weekly) / 7);
    expect(days).toBeGreaterThan(14);
    expect(days).toBeLessThan(60);
  });

  it('الأجر على قد المهارة والمدة، والفسخ يدفع نصف الباقي بحد معروف', () => {
    expect(wageDemandMinor('player', 30)).toBe(3_500n);
    expect(wageDemandMinor('player', 70)).toBeGreaterThan(wageDemandMinor('player', 50) * 2n);
    const [start, end] = [new Date('2026-07-01T00:00:00Z'), new Date('2026-07-11T00:00:00Z')];
    expect(wageForMinor(10_000n, start, new Date('2026-07-01T12:00:00Z'))).toBe(5_000n);
    expect(wageForMinor(10_000n, end, start)).toBe(0n);
    expect(buyoutMinor(10_000n, start, end, CLUB_POLICY)).toBe(50_000n);
    expect(buyoutMinor(10_000n, new Date('2026-07-10T18:00:00Z'), end, CLUB_POLICY)).toBe(10_000n);
    expect(buyoutMinor(10_000n, start, new Date('2026-12-01T00:00:00Z'), CLUB_POLICY)).toBe(
      150_000n,
    );
    expect(buyoutMinor(10_000n, end, end, CLUB_POLICY)).toBe(0n);
  });

  it('توقيع حر وبيعه للخارج بنفس اليوم خسارة، والتدريب ما يوصل فوق السقف', () => {
    for (let index = 0; index < 300; index += 1) {
      const person = newPerson(`p${index}`, 'player', 'football');
      const value = personValueMinor(person);
      const sign = (value * BigInt(CLUB_POLICY.signingBps)) / 10_000n;
      const sell = (value * BigInt(CLUB_POLICY.abroadBps)) / 10_000n;
      expect(sell).toBeLessThan(sign);
      expect(person.potential).toBeGreaterThanOrEqual(person.skill);
      expect(person.position).not.toBeNull();
    }
    const day = (skill: number, plan: 'light' | 'balanced' | 'hard') =>
      trainingDay({
        plan,
        skill,
        potential: 60,
        age: 20,
        fitness: 90,
        coach: 60,
        physio: 50,
        growth: 1,
      });
    expect(day(60, 'hard').skill).toBe(0);
    expect(day(45, 'hard').skill).toBeGreaterThan(day(45, 'balanced').skill);
    expect(day(45, 'hard').fitness).toBeLessThan(day(45, 'light').fitness);
    expect(ratingOfStrength(43)).toBe(1_000);
  });

  it('الحضور ما يتعدى السعة، والتذكرة الغالية تنقصه', () => {
    const crowd = (ticketMinor: bigint, fans = 400) =>
      matchCrowd({ fans, interest: 1, capacity: 500, ticketMinor, level: 1, noise: 0.5 });
    expect(crowd(1_500n)).toBe(360);
    expect(crowd(1_500n, 90_000)).toBe(500);
    expect(crowd(6_000n)).toBeLessThan(crowd(3_000n));
    // رفع السعر عن العادل ما يزيد الدخل، فما فيه سعر سحري.
    const income = (price: bigint) => BigInt(crowd(price)) * price;
    expect(income(3_000n)).toBeLessThan(income(1_500n));
    expect(fansAfter(2_990, 'win', 3_000)).toBe(3_000);
    expect(fansAfter(5_000, 'win', 3_000)).toBe(5_000);
    expect(fansAfter(50, 'loss', 3_000)).toBe(50);
  });
});
