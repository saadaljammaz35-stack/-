/**
 * الاشتراك كما يصل من المتجر (القسم 28). الاستحقاق ينفتح من إشعار المتجر في الخادم وبس،
 * وكل إشعار ينطبق مرة وحدة مهما تكرر أو تأخر.
 *
 * الشراء الفعلي مقفل: ما فيه مسار عام يستقبل إشعارات App Store أو Google Play. المتجر الوحيد الشغّال
 * هو sandbox خارج الإنتاج، ويمشي على نفس applyStoreEvent اللي بيمشي عليه المتجر الحقيقي.
 */
import type { MembershipDto, TierDto } from '@sumu/contracts';
import type { Selectable } from 'kysely';
import { lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import type { StoreEventKind, StoreName } from '../db/store-tables.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { emit } from './events.ts';
import { once } from './idempotency.ts';
import { undress } from './looks.ts';
import { membership } from './membership.ts';
import type { PlayerActor } from './players.ts';

const DAY = 86_400_000;
const PERIOD_DAYS = { month: 30, year: 365 } as const;
/** المتاجر تجدد قبل النهاية، فما ينقطع الجمع لو تأخر العامل شوي. */
const RENEW_EARLY_MS = 3_600_000;

type Subscription = Selectable<DB['subscriptions']>;

export interface StoreEvent {
  readonly store: StoreName;
  readonly eventId: string;
  readonly kind: StoreEventKind;
  readonly originalId: string;
  readonly occurredAt: Date;
  readonly worldId: string;
  readonly characterId: string;
  /** للشراء والتجديد والاستعادة: المدة المدفوعة. وللرد: العملية المردودة. */
  readonly transactionId?: string;
  readonly tier?: TierDto;
  readonly period?: 'month' | 'year';
  readonly periodEndsAt?: Date;
}

export type StoreOutcome = 'applied' | 'ignored' | 'duplicate';

const activeOf = (db: DbOrTrx, characterId: string) =>
  db
    .selectFrom('subscriptions')
    .selectAll()
    .where('character_id', '=', characterId)
    .where('status', '=', 'active')
    .executeTakeFirst();

/** يقفل المدد المفتوحة الحين. ما انجمع قبلها يبقى مثل ما هو. */
async function endOpen(trx: Trx, characterId: string, now: Date): Promise<void> {
  const open = await trx
    .selectFrom('memberships')
    .select(['id', 'starts_at'])
    .where('character_id', '=', characterId)
    .where('ends_at', '>', now)
    .execute();
  for (const row of open) {
    await trx
      .updateTable('memberships')
      .set({ ends_at: new Date(Math.max(now.getTime(), row.starts_at.getTime() + 1)) })
      .where('id', '=', row.id)
      .execute();
  }
}

/** ينفذ إشعاراً واحداً. يرجع duplicate إذا انسجل من قبل. */
export async function applyStoreEvent(
  trx: Trx,
  deps: Deps,
  event: StoreEvent,
): Promise<{ outcome: StoreOutcome; note: string | null }> {
  await lockFor(trx, 'membership', event.characterId);
  await lockFor(trx, 'store-event', `${event.store}:${event.originalId}`);
  const seen = await trx
    .selectFrom('store_events')
    .select('id')
    .where('store', '=', event.store)
    .where('event_id', '=', event.eventId)
    .executeTakeFirst();
  if (seen !== undefined) return { outcome: 'duplicate', note: null };
  const note = await decide(trx, deps, event);
  const outcome = note === null ? 'applied' : 'ignored';
  await trx
    .insertInto('store_events')
    .values({
      id: newId(deps),
      world_id: event.worldId,
      store: event.store,
      event_id: event.eventId,
      kind: event.kind,
      original_id: event.originalId,
      transaction_id: event.transactionId ?? null,
      outcome,
      note,
      occurred_at: event.occurredAt,
      received_at: deps.clock.now(),
    })
    .execute();
  if (outcome === 'applied') {
    await undress(trx, deps, event.characterId);
    await emit(trx, deps, event.worldId, [
      { characterId: event.characterId, types: ['membership', 'freelance', 'store', 'phone'] },
    ]);
  }
  return { outcome, note };
}

/** null = انطبق، وغيره سبب التجاهل. */
async function decide(trx: Trx, deps: Deps, event: StoreEvent): Promise<string | null> {
  const now = deps.clock.now();
  const sub = await trx
    .selectFrom('subscriptions')
    .selectAll()
    .where('store', '=', event.store)
    .where('original_id', '=', event.originalId)
    .forUpdate()
    .executeTakeFirst();
  if (sub !== undefined && sub.character_id !== event.characterId) return 'مربوط بلاعب ثاني';
  const change = (patch: Partial<Pick<Subscription, 'status' | 'auto_renew' | 'period_ends_at'>>) =>
    trx
      .updateTable('subscriptions')
      .set({
        ...patch,
        changed_at: event.occurredAt,
        updated_at: now,
      })
      .where('id', '=', sub!.id)
      .execute();

  switch (event.kind) {
    case 'purchase':
      if (sub !== undefined) return 'الاشتراك مسجل من قبل';
      await start(trx, deps, event);
      return null;
    case 'restore':
      if (sub === undefined) {
        if (event.periodEndsAt! <= now) return 'ما فيه مدة سارية';
        await start(trx, deps, event);
        return null;
      }
      return extend(trx, deps, sub, event);
    case 'renewal':
      if (sub === undefined) return 'اشتراك غير معروف';
      if (sub.status === 'refunded') return 'اشتراك مردود';
      return extend(trx, deps, sub, event);
    case 'cancel':
    case 'resume': {
      if (sub === undefined || sub.status !== 'active') return 'ما فيه اشتراك شغّال';
      if (event.occurredAt < sub.changed_at) return 'أقدم من آخر حالة';
      await change({ auto_renew: event.kind === 'resume' });
      return null;
    }
    case 'expire':
      if (sub === undefined || sub.status !== 'active') return 'ما فيه اشتراك شغّال';
      if (event.occurredAt < sub.period_ends_at) return 'المدة ما خلصت';
      await change({ status: 'ended', auto_renew: false });
      return null;
    case 'refund': {
      if (sub === undefined) return 'اشتراك غير معروف';
      const paid = await trx
        .selectFrom('memberships')
        .select(['id', 'starts_at', 'ends_at', 'refunded_at'])
        .where('subscription_id', '=', sub.id)
        .where('transaction_id', '=', event.transactionId ?? '')
        .executeTakeFirst();
      if (paid === undefined) return 'عملية غير معروفة';
      if (paid.refunded_at !== null) return 'مردودة من قبل';
      const last = paid.ends_at >= sub.period_ends_at;
      await trx
        .updateTable('memberships')
        .set({
          refunded_at: now,
          ends_at: new Date(
            Math.max(paid.starts_at.getTime() + 1, Math.min(paid.ends_at.getTime(), now.getTime())),
          ),
        })
        .where('id', '=', paid.id)
        .execute();
      // رد مدة قديمة ما يقفل المدة الجارية.
      if (last) await change({ status: 'refunded', auto_renew: false });
      return null;
    }
  }
}

/** اشتراك جديد: يبدأ الحين وينهي أي باقة أو تجربة شغّالة، فما تتداخل باقتان. */
async function start(trx: Trx, deps: Deps, event: StoreEvent): Promise<void> {
  const now = deps.clock.now();
  const { tier, period, periodEndsAt, transactionId } = event;
  invariant(
    tier !== undefined && period !== undefined && periodEndsAt !== undefined,
    'a purchase needs its paid period',
  );
  await replaceActive(trx, event.characterId, now);
  await endOpen(trx, event.characterId, now);
  const id = newId(deps);
  await trx
    .insertInto('subscriptions')
    .values({
      id,
      world_id: event.worldId,
      character_id: event.characterId,
      store: event.store,
      original_id: event.originalId,
      tier,
      period,
      period_ends_at: periodEndsAt,
      changed_at: event.occurredAt,
      created_at: now,
      updated_at: now,
    })
    .execute();
  await openPeriod(trx, deps, {
    worldId: event.worldId,
    characterId: event.characterId,
    subscriptionId: id,
    store: event.store,
    tier,
    startsAt: now,
    endsAt: periodEndsAt,
    transactionId: transactionId ?? null,
  });
}

const replaceActive = (trx: Trx, characterId: string, now: Date) =>
  trx
    .updateTable('subscriptions')
    .set({ status: 'ended', auto_renew: false, updated_at: now })
    .where('character_id', '=', characterId)
    .where('status', '=', 'active')
    .execute();

async function openPeriod(
  trx: Trx,
  deps: Deps,
  input: {
    worldId: string;
    characterId: string;
    subscriptionId: string;
    store: StoreName;
    tier: TierDto;
    startsAt: Date;
    endsAt: Date;
    transactionId: string | null;
  },
): Promise<void> {
  await trx
    .insertInto('memberships')
    .values({
      id: newId(deps),
      world_id: input.worldId,
      character_id: input.characterId,
      subscription_id: input.subscriptionId,
      transaction_id: input.transactionId,
      tier: input.tier,
      source: input.store === 'sandbox' ? 'simulated' : 'store',
      starts_at: input.startsAt,
      ends_at: input.endsAt,
      created_at: deps.clock.now(),
    })
    .execute();
}

/** تجديد أو استعادة: مدة جديدة تكمل من نهاية السابقة، أو من وقت الدفع إذا انقطعت بينهم. */
async function extend(
  trx: Trx,
  deps: Deps,
  sub: Subscription,
  event: StoreEvent,
): Promise<string | null> {
  const now = deps.clock.now();
  const endsAt = event.periodEndsAt;
  invariant(endsAt !== undefined, 'a renewal needs its paid period');
  if (endsAt <= sub.period_ends_at) return 'هذي المدة مسجلة';
  if (event.transactionId !== undefined) {
    const used = await trx
      .selectFrom('memberships')
      .select('id')
      .where('transaction_id', '=', event.transactionId)
      .executeTakeFirst();
    if (used !== undefined) return 'هذي العملية مسجلة';
  }
  if (sub.status !== 'active') {
    if (endsAt <= now) return 'ما فيه مدة سارية';
    // رجع بعد انتهائه: ما يصير له اشتراكين بنفس الوقت.
    await replaceActive(trx, sub.character_id, now);
    await endOpen(trx, sub.character_id, now);
  }
  const tier = event.tier ?? sub.tier;
  await trx
    .updateTable('subscriptions')
    .set({
      status: 'active',
      auto_renew: true,
      tier,
      period: event.period ?? sub.period,
      period_ends_at: endsAt,
      changed_at: event.occurredAt,
      updated_at: now,
    })
    .where('id', '=', sub.id)
    .execute();
  await openPeriod(trx, deps, {
    worldId: sub.world_id,
    characterId: sub.character_id,
    subscriptionId: sub.id,
    store: sub.store,
    tier,
    startsAt: event.occurredAt > sub.period_ends_at ? event.occurredAt : sub.period_ends_at,
    endsAt,
    transactionId: event.transactionId ?? null,
  });
  return null;
}

/* ---------- ما يطلبه اللاعب ---------- */

async function toggleRenewal(
  deps: Deps,
  actor: PlayerActor,
  kind: 'cancel' | 'resume',
): Promise<MembershipDto> {
  await transact(deps, async (trx) => {
    const sub = await activeOf(trx, actor.characterId);
    if (sub === undefined) {
      if (kind === 'resume') throw new AppError('NOT_FOUND');
      return;
    }
    // المتجر الحقيقي يوقف التجديد من عنده، ويوصلنا إشعاره. هنا المحاكاة ترسله بنفسها.
    if (sub.store !== 'sandbox' || sub.auto_renew === (kind === 'resume')) return;
    const id = newId(deps);
    await applyStoreEvent(trx, deps, {
      store: 'sandbox',
      eventId: id,
      kind,
      originalId: sub.original_id,
      occurredAt: deps.clock.now(),
      worldId: actor.worldId,
      characterId: actor.characterId,
    });
  });
  return membership(deps, actor);
}

export const cancelMembership = (deps: Deps, actor: PlayerActor) =>
  toggleRenewal(deps, actor, 'cancel');
export const resumeMembership = (deps: Deps, actor: PlayerActor) =>
  toggleRenewal(deps, actor, 'resume');

/* ---------- المتجر التجريبي خارج الإنتاج ---------- */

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
      const now = deps.clock.now();
      const id = newId(deps);
      await applyStoreEvent(trx, deps, {
        store: 'sandbox',
        eventId: `purchase:${id}`,
        kind: 'purchase',
        originalId: id,
        transactionId: `sandbox:${id}:0`,
        occurredAt: now,
        worldId: actor.worldId,
        characterId: actor.characterId,
        ...input,
        periodEndsAt: new Date(now.getTime() + PERIOD_DAYS[input.period] * DAY),
      });
      return {};
    },
  );
  return membership(deps, actor);
}

function renewalOf(sub: Subscription, occurredAt: Date): StoreEvent {
  const from = occurredAt > sub.period_ends_at ? occurredAt : sub.period_ends_at;
  const stamp = sub.period_ends_at.toISOString();
  return {
    store: 'sandbox',
    eventId: `renewal:${sub.original_id}:${stamp}`,
    kind: 'renewal',
    originalId: sub.original_id,
    transactionId: `sandbox:${sub.original_id}:${stamp}`,
    occurredAt,
    worldId: sub.world_id,
    characterId: sub.character_id,
    periodEndsAt: new Date(from.getTime() + PERIOD_DAYS[sub.period] * DAY),
  };
}

const expiryOf = (sub: Subscription, occurredAt: Date): StoreEvent => ({
  store: 'sandbox',
  eventId: `expire:${sub.original_id}:${sub.period_ends_at.toISOString()}`,
  kind: 'expire',
  originalId: sub.original_id,
  occurredAt,
  worldId: sub.world_id,
  characterId: sub.character_id,
});

/** يخلي المختبِر يجرّب التجديد والانتهاء ورد العملية بدون ما ينتظر شهر. */
export async function sandboxMembership(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  action: 'renew' | 'expire' | 'refund',
): Promise<MembershipDto> {
  if (deps.config.env === 'production') throw new AppError('STORE_CLOSED');
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'membership.sandbox',
      key,
      request: { action },
    },
    async (trx) => {
      const now = deps.clock.now();
      const sub = found(await activeOf(trx, actor.characterId));
      if (sub.store !== 'sandbox') throw new AppError('NOT_FOUND');
      if (action === 'renew') {
        await applyStoreEvent(trx, deps, renewalOf(sub, now));
      } else if (action === 'expire') {
        // المدة تنتهي الحين، ثم يوصل إشعار الانتهاء مثل أي اشتراك.
        await endOpen(trx, actor.characterId, now);
        const ended = await trx
          .updateTable('subscriptions')
          .set({ period_ends_at: now, updated_at: now })
          .where('id', '=', sub.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await applyStoreEvent(trx, deps, expiryOf(ended, now));
      } else {
        const last = await trx
          .selectFrom('memberships')
          .select('transaction_id')
          .where('subscription_id', '=', sub.id)
          .orderBy('ends_at', 'desc')
          .limit(1)
          .executeTakeFirstOrThrow();
        await applyStoreEvent(trx, deps, {
          store: 'sandbox',
          eventId: `refund:${last.transaction_id}`,
          kind: 'refund',
          originalId: sub.original_id,
          transactionId: found(last.transaction_id),
          occurredAt: now,
          worldId: sub.world_id,
          characterId: sub.character_id,
        });
      }
      return {};
    },
  );
  return membership(deps, actor);
}

/** المتجر التجريبي يجدد المستحق قبل نهايته، وينهي اللي وقف صاحبه تجديده. */
export async function sandboxRounds(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const due = await trx
    .selectFrom('subscriptions')
    .select(['id', 'character_id'])
    .where('store', '=', 'sandbox')
    .where('status', '=', 'active')
    .where((eb) =>
      eb.or([
        eb('period_ends_at', '<=', now),
        eb.and([
          eb('auto_renew', '=', true),
          eb('period_ends_at', '<=', new Date(now.getTime() + RENEW_EARLY_MS)),
        ]),
      ]),
    )
    .orderBy('period_ends_at')
    .limit(50)
    .execute();
  for (const { id, character_id: characterId } of due) {
    // نفس ترتيب أقفال الشراء، فما يعلق معه.
    await lockFor(trx, 'membership', characterId);
    const sub = await trx
      .selectFrom('subscriptions')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    if (sub.status !== 'active' || sub.period_ends_at.getTime() > now.getTime() + RENEW_EARLY_MS) {
      continue;
    }
    // المتجر يجدد بوقته حتى لو خادمنا كان متوقف، فالمدة تكمل بدون فجوة.
    if (sub.auto_renew) {
      await applyStoreEvent(
        trx,
        deps,
        renewalOf(sub, sub.period_ends_at < now ? sub.period_ends_at : now),
      );
    } else if (sub.period_ends_at <= now) {
      await applyStoreEvent(trx, deps, expiryOf(sub, now));
    }
  }
  return due.length === 50;
}

/** حذف الحساب يوقف التجديد، والمدد السابقة تبقى في السجل. */
export async function endSubscriptions(trx: Trx, deps: Deps, characterId: string): Promise<void> {
  await replaceActive(trx, characterId, deps.clock.now());
}
