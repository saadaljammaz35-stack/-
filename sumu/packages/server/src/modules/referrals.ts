/**
 * دعوة الأصدقاء. الرمز هو رقم اللاعب، والمكافأة ما تنصرف إلا بعد ما المدعو يكسب من شغل فعلي،
 * وبسقف لصاحب الدعوة، فحساب فاضي ما يجيب شي.
 */
import type { ReferralDto } from '@sumu/contracts';
import { sql } from 'kysely';
import { lockFor } from '../db/lock.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { emit, notify } from './events.ts';
import { cardsById, characterByPublicNo, isBlockedEitherWay, type PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { receive } from './wallet.ts';

const DAY = 86_400_000;
const WORK = ['salary', 'work_bonus', 'freelance_income'] as const;

/** ما كسبه كل واحد من شغله بالريال. التحويلات والهدايا ما تنحسب. */
async function earnedBy(db: DbOrTrx, ids: readonly string[]): Promise<Map<string, bigint>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('ledger_postings as p')
    .innerJoin('bank_accounts as a', 'a.ledger_account_id', 'p.account_id')
    .select('a.character_id')
    .select((eb) => eb.fn.sum<bigint>('p.amount_minor').as('total'))
    .where('a.character_id', 'in', ids)
    .where('p.currency', '=', 'SAR')
    .where('p.entry_kind', 'in', WORK)
    .where('p.amount_minor', '>', 0n)
    .groupBy('a.character_id')
    .execute();
  return new Map(rows.map((row) => [row.character_id, row.total]));
}

export async function referral(deps: Deps, actor: PlayerActor): Promise<ReferralDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const [{ value: policy }, me, invited, mine] = await Promise.all([
    setting(db, 'referral.policy', now),
    db
      .selectFrom('characters')
      .select(['public_no', 'created_at'])
      .where('id', '=', actor.characterId)
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('referrals')
      .selectAll()
      .where('inviter_id', '=', actor.characterId)
      .where('closed_at', 'is', null)
      .orderBy('created_at', 'desc')
      .limit(50)
      .execute(),
    db
      .selectFrom('referrals')
      .select('inviter_id')
      .where('invitee_id', '=', actor.characterId)
      .executeTakeFirst(),
  ]);
  const waiting = invited.filter((row) => row.rewarded_at === null).map((row) => row.invitee_id);
  const [cards, earned] = await Promise.all([
    cardsById(db, [
      ...invited.map((row) => row.invitee_id),
      ...(mine === undefined ? [] : [mine.inviter_id]),
    ]),
    earnedBy(db, waiting),
  ]);
  const need = BigInt(policy.needMinor);
  const until = new Date(me.created_at.getTime() + policy.days * DAY);
  return {
    code: me.public_no,
    rewardMinor: policy.rewardMinor,
    needMinor: policy.needMinor,
    currency: 'SAR',
    max: policy.max,
    rewarded: invited.filter((row) => row.rewarded_at !== null && !row.capped).length,
    invited: invited.flatMap((row) => {
      const player = cards.get(row.invitee_id);
      if (player === undefined) return [];
      const have = earned.get(row.invitee_id) ?? 0n;
      return [
        {
          player,
          progressPpm:
            row.rewarded_at !== null || have >= need
              ? 1_000_000
              : Number((have * 1_000_000n) / need),
          state: row.capped ? 'capped' : row.rewarded_at === null ? 'waiting' : 'rewarded',
        } as const,
      ];
    }),
    inviter: mine === undefined ? null : (cards.get(mine.inviter_id) ?? null),
    enterUntil: mine === undefined && until > now ? until.toISOString() : null,
  };
}

export async function useReferral(
  deps: Deps,
  actor: PlayerActor,
  code: string,
): Promise<ReferralDto> {
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    await lockFor(trx, 'referral', actor.characterId);
    const [{ value: policy }, me, inviter] = await Promise.all([
      setting(trx, 'referral.policy', now),
      trx
        .selectFrom('characters')
        .select(['id', 'created_at'])
        .where('id', '=', actor.characterId)
        .executeTakeFirstOrThrow(),
      characterByPublicNo(trx, actor.worldId, code),
    ]);
    const { id } = found(inviter);
    if (id === me.id) throw new AppError('VALIDATION', { field: 'code' });
    if (now.getTime() >= me.created_at.getTime() + policy.days * DAY) {
      throw new AppError('STAGE_PASSED');
    }
    const other = await trx
      .selectFrom('characters')
      .select(['status', 'created_at'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    // الداعي أقدم من المدعو، فما يقدر اثنين يدعون بعض ولا تصير حلقة.
    if (
      other.status !== 'active' ||
      other.created_at >= me.created_at ||
      (await isBlockedEitherWay(trx, me.id, id))
    ) {
      throw new AppError('NOT_FOUND');
    }
    const added = await trx
      .insertInto('referrals')
      .values({ invitee_id: me.id, inviter_id: id, world_id: actor.worldId, created_at: now })
      .onConflict((oc) => oc.column('invitee_id').doNothing())
      .returning('invitee_id')
      .executeTakeFirst();
    if (added === undefined) throw new AppError('STAGE_PASSED');
    await emit(
      trx,
      deps,
      actor.worldId,
      [me.id, id].map((characterId) => ({ characterId, types: ['store'] as const })),
    );
  });
  return referral(deps, actor);
}

/** كل من وصل الشرط تنصرف مكافأته ومكافأة من دعاه مرة وحدة. */
export async function rewardReferrals(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const { value: policy } = await setting(trx, 'referral.policy', now);
  const { rows } = await sql<{ invitee_id: string }>`
    select r.invitee_id from referrals r
    where r.rewarded_at is null and r.closed_at is null
      and (select coalesce(sum(p.amount_minor), 0) from ledger_postings p
             join bank_accounts a on a.ledger_account_id = p.account_id
            where a.character_id = r.invitee_id and p.currency = 'SAR' and p.amount_minor > 0
              and p.entry_kind in ('salary', 'work_bonus', 'freelance_income')) >= ${BigInt(policy.needMinor)}
    order by r.created_at limit 20
    for update of r skip locked
  `.execute(trx);
  for (const { invitee_id: inviteeId } of rows) {
    const row = await trx
      .selectFrom('referrals')
      .selectAll()
      .where('invitee_id', '=', inviteeId)
      .executeTakeFirstOrThrow();
    // نفس صاحب الدعوة ما ينحسب له مكافأتين فوق سقفه من عاملين بنفس اللحظة.
    await lockFor(trx, 'referral', row.inviter_id);
    const { count } = await trx
      .selectFrom('referrals')
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('inviter_id', '=', row.inviter_id)
      .where('rewarded_at', 'is not', null)
      .where('capped', '=', false)
      .executeTakeFirstOrThrow();
    const capped = Number(count) >= policy.max;
    const cards = await cardsById(trx, [row.inviter_id, inviteeId]);
    const sides = [
      { id: inviteeId, other: row.inviter_id, role: 'invitee' },
      ...(capped ? [] : [{ id: row.inviter_id, other: inviteeId, role: 'inviter' }]),
    ].sort((a, b) => a.id.localeCompare(b.id));
    for (const side of sides) {
      const moved = await receive(trx, deps, {
        owner: { worldId: row.world_id, characterId: side.id },
        amountMinor: BigInt(policy.rewardMinor),
        kind: 'referral_reward',
        entryKind: 'referral_reward',
        subject: cards.get(side.other)?.displayName ?? null,
        dedupeKey: `referral:${inviteeId}:${side.role}`,
        from: { system: 'treasury' },
      });
      await notify(trx, deps, {
        worldId: row.world_id,
        characterId: side.id,
        eventKey: `referral:${inviteeId}`,
        kind: 'referral',
        subject: side.role === 'inviter' ? (cards.get(inviteeId)?.displayName ?? null) : null,
        amountMinor: moved.ownMinor,
        currency: moved.currency,
        link: { type: 'module', id: 'store', ref: 'referral' },
      });
    }
    await trx
      .updateTable('referrals')
      .set({ rewarded_at: now, capped })
      .where('invitee_id', '=', inviteeId)
      .execute();
    await emit(
      trx,
      deps,
      row.world_id,
      [...new Set([row.inviter_id, inviteeId])].map((characterId) => ({
        characterId,
        types: ['balance', 'notification', 'store'] as const,
      })),
    );
  }
  return rows.length === 20;
}

/** حذف الحساب يقفل دعواته المفتوحة بالاتجاهين. */
export async function closeReferrals(trx: Trx, deps: Deps, id: string): Promise<void> {
  await trx
    .updateTable('referrals')
    .set({ closed_at: deps.clock.now() })
    .where((eb) => eb.or([eb('invitee_id', '=', id), eb('inviter_id', '=', id)]))
    .where('rewarded_at', 'is', null)
    .where('closed_at', 'is', null)
    .execute();
}
