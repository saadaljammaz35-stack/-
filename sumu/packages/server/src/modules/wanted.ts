/**
 * طلب شراء بين اللاعبين (القسم 20): المشتري يعلن وش يبي وبكم، وثمنه محجوز من لحظتها.
 * أي لاعب عنده البضاعة، من مقتنياته أو من مخزون فرعه، يبيع له كلها أو بعضها.
 *
 * التنفيذ يمر من نفس طريق عروض السوق: عرض بسعر الطلب ينفتح وينباع في معاملة واحدة، فنقل الملكية
 * والرسوم والقيود لها مكان واحد.
 */
import type { WantedDto, WantedSourceDto } from '@sumu/contracts';
import {
  cityCurrency,
  convertMinor,
  type CurrencyCode,
  goodOf,
  shopPriceMinor,
  wholesaleMinor,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { access, LIVE } from './companies.ts';
import { registerCompanyEnd } from './company-end.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { closeHold, placeHold } from './ledger.ts';
import { adapterOf, completeTrade, partyFor, personalOnly } from './listings.ts';
import {
  accountOf,
  character,
  company as firm,
  eventsFor,
  partyName,
  type PartyRef,
} from './party.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { requirePublicText } from './social.ts';
import { branchById } from './supply.ts';

type Row = Selectable<DB['buy_requests']>;

const MAX_OPEN = 20;
const BATCH = 50;
const LINK = { type: 'module', id: 'city_market', ref: 'wanted' } as const;

const buyerOf = (row: Row): PartyRef => ({ kind: row.buyer_kind, id: row.buyer_id });

const rows = (db: DbOrTrx, worldId: string) =>
  db
    .selectFrom('buy_requests as r')
    .innerJoin('cities', 'cities.id', 'r.city_id')
    .selectAll('r')
    .select('cities.name_ar as city_name')
    .where('r.world_id', '=', worldId);

/** سعر المقارنة: اللاعب يقارن بمتاجر المدينة، والشركة تقارن بسعر الجملة. */
function marketPrice(row: Row, now: Date): bigint {
  const item = found(goodOf(row.good_id));
  const price =
    row.buyer_kind === 'company'
      ? wholesaleMinor(item, row.city_id, now)
      : shopPriceMinor(item, row.city_id, now);
  return convertMinor(price, cityCurrency(row.city_id), row.currency, now);
}

function dto(row: Row & { city_name: string }, actor: PlayerActor, now: Date): WantedDto {
  const item = found(goodOf(row.good_id));
  return {
    id: row.id,
    reference: row.reference,
    goodId: row.good_id,
    title: item.name,
    unit: item.unit,
    category: item.category,
    buyer: row.buyer_name,
    buyerKind: row.buyer_kind,
    quantity: Number(row.quantity),
    left: Number(row.left_units),
    unitMinor: row.unit_minor.toString(),
    currency: row.currency,
    cityName: row.city_name,
    marketMinor: marketPrice(row, now).toString(),
    note: row.note,
    status: row.status,
    mine: row.actor_id === actor.characterId,
    expiresAt: row.expires_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  };
}

export async function wantedList(
  deps: Deps,
  actor: PlayerActor,
  filter: { goodId?: string | undefined },
) {
  const now = deps.clock.now();
  let open = rows(deps.db, actor.worldId)
    .where('r.status', '=', 'open')
    .where('r.expires_at', '>', now)
    .where('r.actor_id', '!=', actor.characterId);
  if (filter.goodId !== undefined) open = open.where('r.good_id', '=', filter.goodId);
  const [others, mine, { value: policy }] = await Promise.all([
    open.orderBy('r.created_at', 'desc').limit(100).execute(),
    rows(deps.db, actor.worldId)
      .where('r.actor_id', '=', actor.characterId)
      .orderBy((eb) => eb.case().when('r.status', '=', 'open').then(0).else(1).end())
      .orderBy('r.created_at', 'desc')
      .limit(30)
      .execute(),
    setting(deps.db, 'market.policy', now),
  ]);
  return {
    items: others.map((row) => dto(row, actor, now)),
    mine: mine.map((row) => dto(row, actor, now)),
    feeBps: policy.feeBps,
  };
}

export async function oneWanted(deps: Deps, actor: PlayerActor, id: string) {
  const now = deps.clock.now();
  const row = found(await rows(deps.db, actor.worldId).where('r.id', '=', id).executeTakeFirst());
  const [sources, { value: policy }] = await Promise.all([
    row.status === 'open' ? sourcesFor(deps.db, actor, row.good_id) : [],
    setting(deps.db, 'market.policy', now),
  ]);
  return { item: dto(row, actor, now), sources, feeBps: policy.feeBps };
}

/** البضاعة المتاحة بيد اللاعب: مقتنياته، ومخزون الفروع اللي له صلاحية إدارتها. */
async function sourcesFor(
  db: DbOrTrx,
  actor: PlayerActor,
  goodId: string,
): Promise<WantedSourceDto[]> {
  const [owned, stocked] = await Promise.all([
    db
      .selectFrom('belongings')
      .select(['id', 'quantity', 'reserved'])
      .where('character_id', '=', actor.characterId)
      .where('good_id', '=', goodId)
      .execute(),
    db
      .selectFrom('stock_items as s')
      .innerJoin('branches as b', 'b.id', 's.branch_id')
      .innerJoin('companies as c', 'c.id', 's.company_id')
      .select(['s.id', 's.company_id', 's.branch_id', 's.quantity', 's.reserved'])
      .select(['b.name as branch', 'c.name as company'])
      .where('s.world_id', '=', actor.worldId)
      .where('s.good_id', '=', goodId)
      .whereRef('s.quantity', '>', 's.reserved')
      .where('b.status', '!=', 'closed')
      .where('c.status', 'in', LIVE)
      .where((eb) =>
        eb.or([
          eb(
            's.company_id',
            'in',
            eb
              .selectFrom('company_shares')
              .select('company_id')
              .where('holder_kind', '=', 'character')
              .where('holder_id', '=', actor.characterId),
          ),
          eb(
            's.company_id',
            'in',
            eb
              .selectFrom('company_roles')
              .select('company_id')
              .where('character_id', '=', actor.characterId),
          ),
        ]),
      )
      .limit(40)
      .execute(),
  ]);
  const list: WantedSourceDto[] = owned
    .filter((row) => row.quantity > row.reserved)
    .map((row) => ({
      kind: 'belonging',
      assetId: row.id,
      companyId: null,
      label: 'من مقتنياتك',
      free: row.quantity - row.reserved,
    }));
  for (const row of stocked) {
    const allowed = await access(db, actor, row.company_id, 'manage', row.branch_id).then(
      () => true,
      () => false,
    );
    if (!allowed) continue;
    list.push({
      kind: 'stock',
      assetId: row.id,
      companyId: row.company_id,
      label: `${row.company}، ${row.branch}`,
      free: row.quantity - row.reserved,
    });
  }
  return list;
}

export async function addWanted(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: {
    goodId: string;
    quantity: number;
    unitMinor: string;
    days: number;
    note: string;
    companyId?: string | undefined;
    branchId?: string | undefined;
  },
): Promise<WantedDto> {
  const item = goodOf(input.goodId);
  if (item === undefined) throw new AppError('NOT_FOUND');
  requirePublicText(input.note);
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'wanted.create',
      key,
      request: input,
    },
    async (trx) => {
      const buyer = await partyFor(trx, actor, input.companyId);
      personalOnly(buyer, input.goodId);
      const place = await placeFor(trx, actor, buyer, input.branchId);
      const { count } = await trx
        .selectFrom('buy_requests')
        .select((eb) => eb.fn.countAll<bigint>().as('count'))
        .where('buyer_kind', '=', buyer.kind)
        .where('buyer_id', '=', buyer.id)
        .where('status', '=', 'open')
        .executeTakeFirstOrThrow();
      if (Number(count) >= MAX_OPEN) throw new AppError('LIMIT_REACHED', { max: MAX_OPEN });
      const now = deps.clock.now();
      const requestId = newId(deps);
      const [quantity, unit] = [BigInt(input.quantity), BigInt(input.unitMinor)];
      const expiresAt = new Date(now.getTime() + input.days * 86_400_000);
      const row: Row = {
        id: requestId,
        world_id: actor.worldId,
        reference: newReference(deps.random),
        buyer_kind: buyer.kind,
        buyer_id: buyer.id,
        buyer_name: await partyName(trx, buyer),
        actor_id: actor.characterId,
        branch_id: place.branchId,
        good_id: input.goodId,
        city_id: place.cityId,
        quantity,
        left_units: quantity,
        unit_minor: unit,
        currency: place.currency,
        note: input.note,
        hold_id: null,
        status: 'open',
        expires_at: expiresAt,
        created_at: now,
        closed_at: null,
      };
      row.hold_id = await hold(trx, deps, row, quantity);
      await trx.insertInto('buy_requests').values(row).execute();
      await tell(trx, deps, row);
      return { id: requestId };
    },
  );
  return (await oneWanted(deps, actor, id)).item;
}

async function placeFor(
  trx: Trx,
  actor: PlayerActor,
  buyer: PartyRef,
  branchId: string | undefined,
): Promise<{ cityId: string; currency: CurrencyCode; branchId: string | null }> {
  if (buyer.kind === 'character') {
    const { city_id: cityId } = await trx
      .selectFrom('characters')
      .select('city_id')
      .where('id', '=', buyer.id)
      .executeTakeFirstOrThrow();
    return { cityId, currency: cityCurrency(cityId), branchId: null };
  }
  if (branchId === undefined) throw new AppError('VALIDATION', { field: 'branchId' });
  const branch = await branchById(trx, actor.worldId, branchId);
  if (branch.company_id !== buyer.id || branch.status === 'closed') {
    throw new AppError('NOT_SUITABLE');
  }
  const { currency } = await trx
    .selectFrom('companies')
    .select('currency')
    .where('id', '=', buyer.id)
    .executeTakeFirstOrThrow();
  return { cityId: branch.city_id, currency, branchId };
}

/** يحجز ثمن الباقي. المفتاح بعدد الوحدات، فكل تنفيذ جزئي له حجز جديد واحد. */
async function hold(trx: Trx, deps: Deps, row: Row, units: bigint): Promise<string> {
  const account = await accountOf(trx, row.world_id, buyerOf(row), row.currency);
  return placeHold(trx, deps, {
    worldId: row.world_id,
    accountId: account.ledgerId,
    amountMinor: row.unit_minor * units,
    reason: 'wanted',
    sourceKey: `wanted:${row.id}:${units}`,
    expiresAt: row.expires_at,
  });
}

const tell = async (trx: Trx, deps: Deps, row: Row, notified = false): Promise<void> =>
  emit(
    trx,
    deps,
    row.world_id,
    await eventsFor(trx, [
      { party: buyerOf(row), types: ['balance', 'market', 'company'] },
      {
        party: character(row.actor_id),
        types: notified ? ['balance', 'market', 'notification'] : ['balance', 'market'],
      },
    ]),
  );

const lockRow = async (trx: Trx, worldId: string, id: string): Promise<Row> =>
  found(
    await trx
      .selectFrom('buy_requests')
      .selectAll()
      .where('id', '=', id)
      .where('world_id', '=', worldId)
      .forUpdate()
      .executeTakeFirst(),
  );

export async function fillWanted(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: {
    kind: 'belonging' | 'stock';
    assetId: string;
    quantity: number;
    unitMinor: string;
    companyId?: string | undefined;
  },
) {
  const { receivedMinor } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'wanted.fill',
      key,
      request: { id, input },
    },
    async (trx) => {
      const row = await lockRow(trx, actor.worldId, id);
      const now = deps.clock.now();
      const quantity = BigInt(input.quantity);
      if (row.status !== 'open' || row.expires_at <= now || row.left_units < quantity) {
        throw new AppError('SOLD_OUT', { left: row.left_units.toString() });
      }
      if (row.unit_minor.toString() !== input.unitMinor) {
        throw new AppError('PRICE_CHANGED', { unitMinor: row.unit_minor.toString() });
      }
      const buyer = buyerOf(row);
      const seller = await partyFor(trx, actor, input.companyId, 'view');
      if (seller.kind !== (input.kind === 'stock' ? 'company' : 'character')) {
        throw new AppError('NOT_SUITABLE');
      }
      if (seller.kind === buyer.kind && seller.id === buyer.id) throw new AppError('OWN_LISTING');
      if (row.branch_id !== null) {
        const branch = await branchById(trx, row.world_id, row.branch_id);
        if (branch.status === 'closed') throw new AppError('SOLD_OUT', { left: '0' });
      }
      const listingId = newId(deps);
      const claimed = await adapterOf(input.kind).claim(
        trx,
        deps,
        actor,
        seller,
        input.assetId,
        quantity,
        `listing:${listingId}`,
      );
      if (claimed.goodId !== row.good_id) throw new AppError('NOT_SUITABLE');
      const listing = await trx
        .insertInto('listings')
        .values({
          id: listingId,
          world_id: row.world_id,
          reference: newReference(deps.random),
          seller_kind: seller.kind,
          seller_id: seller.id,
          seller_name: await partyName(trx, seller),
          asset_kind: input.kind,
          asset_id: input.assetId,
          good_id: row.good_id,
          title: claimed.title,
          detail: `لطلب الشراء ${row.reference}`,
          quantity,
          left_units: quantity,
          unit_minor: row.unit_minor,
          currency: row.currency,
          city_id: claimed.cityId,
          negotiable: false,
          created_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      if (row.hold_id !== null) await closeHold(trx, deps, row.hold_id, 'captured');
      const { receivedMinor: received } = await completeTrade(trx, deps, listing, {
        buyer,
        branchId: row.branch_id,
        quantity,
        unitMinor: row.unit_minor,
        offerId: null,
      });
      const left = row.left_units - quantity;
      await trx
        .updateTable('buy_requests')
        .set({
          left_units: left,
          hold_id: left === 0n ? null : await hold(trx, deps, row, left),
          ...(left === 0n ? { status: 'filled' as const, closed_at: now } : {}),
        })
        .where('id', '=', id)
        .execute();
      await notify(trx, deps, {
        worldId: row.world_id,
        characterId: row.actor_id,
        eventKey: `wanted:${id}:${left}`,
        kind: 'wanted_filled',
        subject: `${claimed.title} × ${quantity.toLocaleString('en-US')}`,
        amountMinor: row.unit_minor * quantity,
        currency: row.currency,
        link: LINK,
      });
      await tell(trx, deps, row, true);
      return { receivedMinor: received.toString() };
    },
  );
  const { item } = await oneWanted(deps, actor, id);
  return { item, receivedMinor, currency: item.currency };
}

async function close(
  trx: Trx,
  deps: Deps,
  row: Row,
  status: 'cancelled' | 'expired',
): Promise<void> {
  if (row.hold_id !== null) await closeHold(trx, deps, row.hold_id, 'released');
  await trx
    .updateTable('buy_requests')
    .set({ status, hold_id: null, closed_at: deps.clock.now() })
    .where('id', '=', row.id)
    .execute();
  if (status === 'expired') {
    await notify(trx, deps, {
      worldId: row.world_id,
      characterId: row.actor_id,
      eventKey: `wanted:${row.id}:expired`,
      kind: 'wanted_ended',
      subject: goodOf(row.good_id)?.name ?? '',
      amountMinor: row.unit_minor * row.left_units,
      currency: row.currency,
      link: LINK,
    });
  }
  await tell(trx, deps, row, status === 'expired');
}

export async function cancelWanted(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const row = await lockRow(trx, actor.worldId, id);
    if (row.actor_id !== actor.characterId) {
      if (row.buyer_kind !== 'company') throw new AppError('NOT_FOUND');
      await access(trx, actor, row.buyer_id, 'money');
    }
    if (row.status !== 'open') throw new AppError('STAGE_PASSED');
    await close(trx, deps, row, 'cancelled');
  });
}

/** المدة خلصت، أو فرع الاستلام انقفل: الباقي من الثمن يرجع. */
export async function expireWanted(trx: Trx, deps: Deps): Promise<boolean> {
  const due = await trx
    .selectFrom('buy_requests')
    .selectAll()
    .where('status', '=', 'open')
    .where((eb) =>
      eb.or([
        eb('expires_at', '<=', deps.clock.now()),
        eb(
          'branch_id',
          'in',
          eb.selectFrom('branches').select('id').where('status', '=', 'closed'),
        ),
      ]),
    )
    .orderBy('expires_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of due) await close(trx, deps, row, 'expired');
  return due.length === BATCH;
}

async function closeAll(trx: Trx, deps: Deps, party: PartyRef): Promise<void> {
  const open = await trx
    .selectFrom('buy_requests')
    .selectAll()
    .where('status', '=', 'open')
    .where((eb) =>
      eb.or([
        eb.and([eb('buyer_kind', '=', party.kind), eb('buyer_id', '=', party.id)]),
        // حساب انحذف: ما يبقى طلب باسمه حتى لو كان لشركة.
        ...(party.kind === 'character' ? [eb('actor_id', '=', party.id)] : []),
      ]),
    )
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const row of open) await close(trx, deps, row, 'cancelled');
}

export const withdrawWanted = (trx: Trx, deps: Deps, characterId: string): Promise<void> =>
  closeAll(trx, deps, character(characterId));

registerCompanyEnd({
  stop: (trx, deps, company) => closeAll(trx, deps, firm(company.id)),
  merge: (trx, deps, company) => closeAll(trx, deps, firm(company.id)),
});
