/**
 * العضوية (القسم 28). تفتح الجمع التلقائي فقط، ولا تزيد دخلاً ولا تنقص انتظاراً في الاقتصاد.
 * لا يوجد أي شراء حقيقي هنا: تجربة مجانية مرة واحدة، ومحاكاة استحقاق خارج الإنتاج.
 */
import type { MembershipDto, TierDto } from '@sumu/contracts';
import { sql } from 'kysely';
import { lockFor } from '../db/lock.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';

const DAY = 86_400_000;

export function membershipAt(db: DbOrTrx, characterId: string, at: Date) {
  return db
    .selectFrom('memberships')
    .selectAll()
    .where('character_id', '=', characterId)
    .where('starts_at', '<=', at)
    .where('ends_at', '>', at)
    .orderBy('ends_at', 'desc')
    .limit(1)
    .executeTakeFirst();
}

export async function membership(deps: Deps, actor: PlayerActor): Promise<MembershipDto> {
  const now = deps.clock.now();
  const [current, trial, days, prices] = await Promise.all([
    membershipAt(deps.db, actor.characterId, now),
    deps.db
      .selectFrom('memberships')
      .select('id')
      .where('character_id', '=', actor.characterId)
      .where('source', '=', 'trial')
      .executeTakeFirst(),
    setting(deps.db, 'membership.trial_days', now),
    setting(deps.db, 'membership.prices', now),
  ]);
  return {
    tier: current?.tier ?? null,
    source: current?.source ?? null,
    endsAt: current?.ends_at.toISOString() ?? null,
    renews: current?.source === 'simulated' && current.cancelled_at === null,
    trialAvailable: trial === undefined,
    trialDays: days.value,
    simulated: deps.config.env !== 'production',
    packages: (Object.entries(prices.value) as [TierDto, readonly [string, string]][]).map(
      ([tier, [monthlyMinor, yearlyMinor]]) => ({
        tier,
        monthlyMinor,
        yearlyMinor,
        currency: 'SAR',
      }),
    ),
  };
}

async function open(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  tier: TierDto,
  source: 'trial' | 'simulated',
  days: number,
): Promise<void> {
  const now = deps.clock.now();
  await trx
    .insertInto('memberships')
    .values({
      id: newId(deps),
      world_id: actor.worldId,
      character_id: actor.characterId,
      tier,
      source,
      starts_at: now,
      ends_at: new Date(now.getTime() + days * DAY),
      created_at: now,
    })
    .execute();
  await emit(trx, deps, actor.worldId, [
    { characterId: actor.characterId, types: ['membership', 'freelance'] },
  ]);
}

export async function startTrial(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  tier: TierDto,
): Promise<MembershipDto> {
  const now = deps.clock.now();
  const { value: days } = await setting(deps.db, 'membership.trial_days', now);
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'membership.trial',
      key,
      request: { tier },
    },
    async (trx) => {
      await lockFor(trx, 'membership', actor.characterId);
      const used = await trx
        .selectFrom('memberships')
        .select('id')
        .where('character_id', '=', actor.characterId)
        .where('source', '=', 'trial')
        .executeTakeFirst();
      if (used !== undefined) throw new AppError('TRIAL_USED');
      if ((await membershipAt(trx, actor.characterId, now)) !== undefined) {
        throw new AppError('MEMBERSHIP_ACTIVE');
      }
      await open(trx, deps, actor, tier, 'trial', days);
      return {};
    },
  );
  return membership(deps, actor);
}

export async function simulateMembership(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { tier: TierDto; period: 'month' | 'year' },
): Promise<MembershipDto> {
  if (deps.config.env === 'production') throw new AppError('STORE_CLOSED');
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'membership.simulate',
      key,
      request: input,
    },
    async (trx) => {
      await lockFor(trx, 'membership', actor.characterId);
      const now = deps.clock.now();
      const current = await membershipAt(trx, actor.characterId, now);
      if (current !== undefined) {
        // الباقة الجديدة تبدأ الآن وتنهي الحالية، فلا تتداخل باقتان.
        await trx
          .updateTable('memberships')
          .set({ ends_at: now > current.starts_at ? now : new Date(now.getTime() + 1) })
          .where('id', '=', current.id)
          .execute();
      }
      await open(trx, deps, actor, input.tier, 'simulated', input.period === 'month' ? 30 : 365);
      return {};
    },
  );
  return membership(deps, actor);
}

export async function cancelMembership(deps: Deps, actor: PlayerActor): Promise<MembershipDto> {
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    await trx
      .updateTable('memberships')
      .set({ cancelled_at: now })
      .where('character_id', '=', actor.characterId)
      .where('ends_at', '>', now)
      .where('cancelled_at', 'is', null)
      .execute();
  });
  return membership(deps, actor);
}

/** تنبيه واحد عند انتهاء العضوية، والجمع يرجع يدوياً من لحظة انتهائها بالضبط. */
export async function notifyEnded(trx: Trx, deps: Deps): Promise<void> {
  const now = deps.clock.now();
  const ended = await trx
    .selectFrom('memberships as m')
    .select(['m.id', 'm.world_id', 'm.character_id', 'm.tier'])
    .where('m.ends_at', '<=', now)
    .where('m.ends_at', '>', new Date(now.getTime() - 2 * DAY))
    .where(({ not, exists, selectFrom, ref }) =>
      not(
        exists(
          selectFrom('notifications as n')
            .select('n.id')
            .whereRef('n.character_id', '=', 'm.character_id')
            .where('n.event_key', '=', sql<string>`'membership-ended:' || ${ref('m.id')}::text`),
        ),
      ),
    )
    .limit(200)
    .execute();
  for (const row of ended) {
    if ((await membershipAt(trx, row.character_id, now)) !== undefined) continue;
    await notify(trx, deps, {
      worldId: row.world_id,
      characterId: row.character_id,
      eventKey: `membership-ended:${row.id}`,
      kind: 'membership_ended',
      link: { type: 'module', id: 'freelance' },
    });
    await emit(trx, deps, row.world_id, [
      { characterId: row.character_id, types: ['notification', 'membership', 'freelance'] },
    ]);
  }
}
