/**
 * التوريد والشحن (القسم 20). الشحنة سجل واحد يظهر نفسه عند الفرع والشركة وشاشة الشحنات.
 *
 * الطلب يحجز ثمنه، والمورد يستلم فلوسه لحظة الاستلام. بضاعة الطريق ما تنباع. التالف يُعوّض
 * إن كانت الشحنة مؤمّنة، وإلا تتوزع تكلفته على السليم.
 */
import type { ShipmentDto, SupplyQuoteDto } from '@sumu/contracts';
import {
  goodOf,
  localMinor,
  productOf,
  recipeOf,
  SECTORS,
  shipmentFate,
  supplyQuote,
  type SupplySource,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { book } from './books.ts';
import { addBelongings } from './belongings.ts';
import { access, type BranchRow, type CompanyRow, requireLive, tellCompany } from './companies.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { closeHold, placeHold } from './ledger.ts';
import { accountOf, audienceOf, company as firm, settle } from './party.ts';
import type { PlayerActor } from './players.ts';
import { addStock, lockStock, takeStock, unitCost } from './stock.ts';

export type ShipmentRow = Selectable<DB['shipments']>;

const RETURN_MS = 24 * 3_600_000;
const RETURN_PCT = 90n;
const MOVE_MINUTES = 20;

const nameOf = (goodId: string) => goodOf(goodId)?.name ?? goodId;
const amountText = (goodId: string, units: number) =>
  `${nameOf(goodId)} × ${units.toLocaleString('en-US')}`;

export async function branchById(db: DbOrTrx, worldId: string, id: string): Promise<BranchRow> {
  return found(
    await db
      .selectFrom('branches')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', '=', id)
      .executeTakeFirst(),
  );
}

export const productUses = (id: string): Readonly<Record<string, number>> =>
  productOf(id)?.uses ?? {};

/** السلع التي يطلبها فرع من المورد: بضاعة المتجر، ومستهلكات الخدمة، ومدخلات الوصفات. */
export function needsOf(company: Pick<CompanyRow, 'sector'>): string[] {
  const sector = SECTORS[company.sector];
  if (sector.model === 'store') return sector.products.filter((id) => goodOf(id) !== undefined);
  const inputs = sector.products.flatMap((id) =>
    Object.keys(sector.model === 'service' ? productUses(id) : (recipeOf(id)?.inputs ?? {})),
  );
  return [...new Set(inputs)];
}

/* ---------- العرض ---------- */

export interface ShipmentViewer {
  readonly characterId: string;
  /** شركات يقدر اللاعب يستلم لها. */
  readonly companies: ReadonlySet<string>;
}

export function shipmentDto(
  row: ShipmentRow,
  viewer: ShipmentViewer,
  buyer: string,
  now: Date,
): ShipmentDto {
  const handles =
    row.buyer_character === viewer.characterId ||
    (row.buyer_company !== null && viewer.companies.has(row.buyer_company));
  return {
    id: row.id,
    reference: row.reference,
    kind: row.kind,
    source: row.source,
    seller: row.seller_name,
    buyer,
    companyId: row.buyer_company,
    branchId: row.buyer_branch,
    goodId: row.good_id,
    goodName: nameOf(row.good_id),
    unit: goodOf(row.good_id)?.unit ?? '',
    quantity: row.quantity,
    quality: row.quality,
    currency: row.currency,
    unitMinor: row.unit_minor.toString(),
    goodsMinor: row.goods_minor.toString(),
    shippingMinor: row.shipping_minor.toString(),
    dutiesMinor: row.duties_minor.toString(),
    insuranceMinor: row.insurance_minor.toString(),
    totalMinor: row.total_minor.toString(),
    insured: row.insured,
    status: row.status,
    delayMinutes: row.delay_minutes,
    damaged: row.status === 'transit' ? 0 : row.damaged,
    createdAt: row.created_at.toISOString(),
    dueAt: row.due_at.toISOString(),
    receivedAt: row.received_at?.toISOString() ?? null,
    canReceive: handles && row.status === 'arrived',
    canReturn:
      handles &&
      row.status === 'received' &&
      row.kind === 'supply' &&
      row.source === 'local' &&
      row.returned_units === 0 &&
      row.received_at !== null &&
      now.getTime() - row.received_at.getTime() < RETURN_MS,
  };
}

/** أسماء المشترين دفعة واحدة: فرع الشركة، أو «أنت». */
export async function shipmentDtos(
  db: DbOrTrx,
  rows: readonly ShipmentRow[],
  viewer: ShipmentViewer,
  now: Date,
): Promise<ShipmentDto[]> {
  const branchIds = [
    ...new Set(rows.flatMap((row) => (row.buyer_branch === null ? [] : [row.buyer_branch]))),
  ];
  const branches =
    branchIds.length === 0
      ? []
      : await db
          .selectFrom('branches')
          .select(['id', 'name'])
          .where('id', 'in', branchIds)
          .execute();
  const names = new Map(branches.map((row) => [row.id, row.name]));
  return rows.map((row) =>
    shipmentDto(
      row,
      viewer,
      row.buyer_branch === null ? 'توصيل لك' : (names.get(row.buyer_branch) ?? 'فرع'),
      now,
    ),
  );
}

export async function shipmentById(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<ShipmentDto> {
  const row = found(
    await deps.db.selectFrom('shipments').selectAll().where('id', '=', id).executeTakeFirst(),
  );
  const [dto] = await shipmentDtos(
    deps.db,
    [row],
    {
      characterId: actor.characterId,
      companies: new Set(row.buyer_company === null ? [] : [row.buyer_company]),
    },
    deps.clock.now(),
  );
  return found(dto);
}

export async function shipments(
  deps: Deps,
  actor: PlayerActor,
  companyIds: readonly string[],
): Promise<ShipmentDto[]> {
  const rows = await deps.db
    .selectFrom('shipments')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where((eb) =>
      eb.or([
        eb('buyer_character', '=', actor.characterId),
        // الشحنة سجل واحد: المشتري والبائع يشوفون نفس الرقم ونفس الحالة.
        ...(companyIds.length === 0
          ? []
          : [eb('buyer_company', 'in', companyIds), eb('seller_company', 'in', companyIds)]),
      ]),
    )
    .orderBy((eb) => eb.case().when('status', 'in', ['transit', 'arrived']).then(0).else(1).end())
    .orderBy('created_at', 'desc')
    .limit(80)
    .execute();
  return shipmentDtos(
    deps.db,
    rows,
    { characterId: actor.characterId, companies: new Set(companyIds) },
    deps.clock.now(),
  );
}

/* ---------- الطلب من المورد ---------- */

const quoteDto = (quote: ReturnType<typeof supplyQuote>): SupplyQuoteDto => ({
  source: quote.source,
  unitMinor: quote.unitMinor.toString(),
  goodsMinor: quote.goodsMinor.toString(),
  shippingMinor: quote.shippingMinor.toString(),
  dutiesMinor: quote.dutiesMinor.toString(),
  insuranceMinor: quote.insuranceMinor.toString(),
  totalMinor: quote.totalMinor.toString(),
  landedMinor: quote.landedMinor.toString(),
  minutes: quote.minutes,
});

export async function supplyQuotes(
  deps: Deps,
  actor: PlayerActor,
  branchId: string,
  input: { goodId: string; quantity: number; insured: boolean },
) {
  const branch = await branchById(deps.db, actor.worldId, branchId);
  const { company } = await access(deps.db, actor, branch.company_id);
  if (!needsOf(company).includes(input.goodId)) throw new AppError('NOT_SUITABLE');
  const at = deps.clock.now();
  const quote = (source: SupplySource) =>
    quoteDto(supplyQuote({ ...input, source, cityId: branch.city_id, at }));
  return { quotes: [quote('local'), quote('international')], currency: company.currency };
}

async function placeSupply(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  branch: BranchRow,
  input: { goodId: string; quantity: number; source: SupplySource; insured: boolean },
  expectedMinor?: bigint,
): Promise<string> {
  const now = deps.clock.now();
  const quote = supplyQuote({ ...input, cityId: branch.city_id, at: now });
  if (expectedMinor !== undefined && quote.totalMinor !== expectedMinor) {
    throw new AppError('PRICE_CHANGED', { totalMinor: quote.totalMinor.toString() });
  }
  const id = newId(deps);
  const account = await accountOf(trx, company.world_id, firm(company.id));
  const holdId = await placeHold(trx, deps, {
    worldId: company.world_id,
    accountId: account.ledgerId,
    amountMinor: quote.totalMinor,
    reason: 'supply',
    sourceKey: `supply:${id}`,
    expiresAt: new Date(now.getTime() + 7 * 86_400_000),
  });
  await trx
    .insertInto('shipments')
    .values({
      id,
      world_id: company.world_id,
      reference: newReference(deps.random),
      kind: 'supply',
      source: input.source,
      seller_name: input.source === 'local' ? 'مورد محلي' : 'مورد دولي',
      buyer_company: company.id,
      buyer_branch: branch.id,
      good_id: input.goodId,
      quantity: input.quantity,
      quality: input.source === 'local' ? 62 : 58,
      currency: company.currency,
      unit_minor: quote.unitMinor,
      goods_minor: quote.goodsMinor,
      shipping_minor: quote.shippingMinor,
      duties_minor: quote.dutiesMinor,
      insurance_minor: quote.insuranceMinor,
      total_minor: quote.totalMinor,
      insured: input.insured,
      hold_id: holdId,
      status: 'transit',
      created_at: now,
      due_at: new Date(now.getTime() + quote.minutes * 60_000),
    })
    .execute();
  return id;
}

export async function orderSupply(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  branchId: string,
  input: {
    goodId: string;
    quantity: number;
    source: SupplySource;
    insured: boolean;
    totalMinor: string;
  },
): Promise<ShipmentDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'supply.order',
      key,
      request: { branchId, input },
    },
    async (trx) => {
      const branch = await branchById(trx, actor.worldId, branchId);
      const { company } = await access(trx, actor, branch.company_id, 'manage', branchId);
      requireLive(company);
      if (branch.status === 'closed') throw new AppError('STAGE_PASSED');
      if (!needsOf(company).includes(input.goodId)) throw new AppError('NOT_SUITABLE');
      const shipmentId = await placeSupply(
        trx,
        deps,
        company,
        branch,
        input,
        BigInt(input.totalMinor),
      );
      await tellCompany(trx, deps, actor.worldId, company.id);
      return { id: shipmentId };
    },
  );
  return shipmentById(deps, actor, id);
}

/** قاعدة المدير: إذا صار الموجود والقادم أقل من يوم بيع، يطلب ثلاثة أيام من المورد المحلي. */
export async function restock(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  branch: BranchRow,
): Promise<void> {
  if (company.trouble_since !== null) return;
  const since = new Date(deps.clock.now().getTime() - 3 * 86_400_000);
  const [stock, sales, coming] = await Promise.all([
    trx.selectFrom('stock_items').selectAll().where('branch_id', '=', branch.id).execute(),
    trx
      .selectFrom('branch_sales')
      .select((eb) => [
        'product_id',
        eb.fn.sum<bigint>(eb('units', '+', eb.ref('missed'))).as('wanted'),
        eb.fn.countAll<bigint>().as('days'),
      ])
      .where('branch_id', '=', branch.id)
      .where('day_key', '>=', since.toISOString().slice(0, 10))
      .groupBy('product_id')
      .execute(),
    trx
      .selectFrom('shipments')
      .select('good_id')
      .where('buyer_branch', '=', branch.id)
      .where('status', 'in', ['transit', 'arrived'])
      .execute(),
  ]);
  const onWay = new Set(coming.map((row) => row.good_id));
  const needs = new Set(needsOf(company));
  const daily = new Map<string, number>();
  for (const row of sales) {
    const perDay = Number(row.wanted) / Math.max(1, Number(row.days));
    if (goodOf(row.product_id) !== undefined) {
      daily.set(row.product_id, (daily.get(row.product_id) ?? 0) + perDay);
    }
    for (const [good, need] of Object.entries(productUses(row.product_id))) {
      daily.set(good, (daily.get(good) ?? 0) + perDay * need);
    }
  }
  for (const [goodId, perDay] of daily) {
    if (onWay.has(goodId) || !needs.has(goodId)) continue;
    const have = stock.find((row) => row.good_id === goodId)?.quantity ?? 0;
    if (have >= perDay || perDay < 0.2) continue;
    const quantity = Math.min(5_000, Math.max(4, Math.ceil(perDay * 3)));
    const quote = supplyQuote({
      goodId,
      quantity,
      source: 'local',
      insured: false,
      cityId: branch.city_id,
      at: deps.clock.now(),
    });
    const { availableMinor } = await accountOf(trx, company.world_id, firm(company.id));
    // يخلي نصف السيولة للرواتب والمصاريف.
    if (quote.totalMinor * 2n > availableMinor) continue;
    await placeSupply(trx, deps, company, branch, {
      goodId,
      quantity,
      source: 'local',
      insured: false,
    });
  }
}

/* ---------- الوصول والاستلام ---------- */

/** يسدد المورد ويدخل البضاعة في المخزون. الشحنة مقفلة من المستدعي ووصلت. */
async function receive(trx: Trx, deps: Deps, row: ShipmentRow): Promise<void> {
  const now = deps.clock.now();
  if (row.buyer_character !== null) {
    await addBelongings(trx, deps, {
      worldId: row.world_id,
      characterId: row.buyer_character,
      goodId: row.good_id,
      units: row.quantity,
      costMinor: row.goods_minor,
    });
  } else {
    const branchId = found(row.buyer_branch);
    const companyId = found(row.buyer_company);
    let cost = row.cost_minor;
    if (row.kind === 'supply') {
      invariant(row.hold_id !== null, 'supply shipment has no hold');
      await closeHold(trx, deps, row.hold_id, 'captured');
      await settle(trx, deps, {
        worldId: row.world_id,
        kind: 'supply',
        dedupeKey: `supply:${row.id}`,
        currency: row.currency,
        from: firm(companyId),
        to: { system: 'market' },
        amountMinor: row.goods_minor,
        fromKind: 'inventory_order',
        toKind: 'inventory_order',
        subject: amountText(row.good_id, row.quantity),
        fees: [
          { amountMinor: row.shipping_minor, payer: 'from', to: 'market', entryKind: 'shipping' },
          {
            amountMinor: row.duties_minor,
            payer: 'from',
            to: 'treasury',
            entryKind: 'government_fee',
            subject: 'رسوم جمركية',
          },
          {
            amountMinor: row.insurance_minor,
            payer: 'from',
            to: 'insurance',
            entryKind: 'operating_cost',
            subject: 'تأمين الشحنة',
          },
        ],
      });
      cost = row.total_minor;
      if (row.damaged > 0 && row.insured) {
        const compensation = (row.goods_minor * BigInt(row.damaged)) / BigInt(row.quantity);
        if (compensation > 0n) {
          await settle(trx, deps, {
            worldId: row.world_id,
            kind: 'shipment_compensation',
            dedupeKey: `supply:${row.id}:damage`,
            currency: row.currency,
            from: { system: 'insurance' },
            to: firm(companyId),
            amountMinor: compensation,
            fromKind: 'insurance_payout',
            toKind: 'insurance_payout',
            subject: `تلف ${amountText(row.good_id, row.damaged)}`,
          });
          cost -= compensation;
        }
      }
    }
    await addStock(trx, deps, {
      worldId: row.world_id,
      companyId,
      branchId,
      goodId: row.good_id,
      units: row.quantity - row.damaged,
      costMinor: cost,
      quality: row.quality,
    });
  }
  await trx
    .updateTable('shipments')
    .set({ status: 'received', received_at: now })
    .where('id', '=', row.id)
    .execute();
}

const BATCH = 40;

/** الشحنة تصل مرة واحدة. تأخرها أو تلفها محسوب من معرّفها، فإعادة العمل ما تغيّر النتيجة. */
export async function arriveShipments(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('shipments')
    .selectAll()
    .where('status', '=', 'transit')
    .where('due_at', '<=', now)
    .orderBy('due_at')
    .orderBy('id')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    const fate =
      row.source === 'local' || row.source === 'international'
        ? shipmentFate(row.id, row.source, row.quantity)
        : { delayMinutes: 0, damaged: 0 };
    const people =
      row.buyer_character !== null
        ? [row.buyer_character]
        : await audienceOf(trx, found(row.buyer_company));
    const link = {
      type: 'module' as const,
      id: row.buyer_character === null ? ('shipments' as const) : ('delivery' as const),
      ref: row.id,
    };
    if (fate.delayMinutes > 0 && row.delay_minutes === 0) {
      await trx
        .updateTable('shipments')
        .set({
          delay_minutes: fate.delayMinutes,
          due_at: new Date(row.due_at.getTime() + fate.delayMinutes * 60_000),
        })
        .where('id', '=', row.id)
        .execute();
      for (const characterId of people) {
        await notify(trx, deps, {
          worldId: row.world_id,
          characterId,
          eventKey: `late:${row.id}`,
          kind: 'system',
          subject: `تأخرت شحنة ${amountText(row.good_id, row.quantity)}`,
          link,
        });
      }
    } else {
      const arrived = { ...row, damaged: fate.damaged };
      await trx
        .updateTable('shipments')
        .set({ status: 'arrived', arrived_at: now, damaged: fate.damaged })
        .where('id', '=', row.id)
        .execute();
      // الفرع اللي عليه مدير يستلم لحاله، والمدفوع مقدماً ما يحتاج فحص.
      const manager =
        row.buyer_branch === null
          ? true
          : ((
              await trx
                .selectFrom('branches')
                .select('has_manager')
                .where('id', '=', row.buyer_branch)
                .executeTakeFirst()
            )?.has_manager ?? false);
      if (row.kind !== 'supply' || manager) await receive(trx, deps, arrived);
      for (const characterId of people) {
        await notify(trx, deps, {
          worldId: row.world_id,
          characterId,
          eventKey: `arrived:${row.id}`,
          kind: 'order_arrived',
          subject: amountText(row.good_id, row.quantity),
          link,
        });
      }
    }
    await emit(
      trx,
      deps,
      row.world_id,
      people.map((characterId) => ({
        characterId,
        types: ['company', 'market', 'notification'] as const,
      })),
    );
  }
  return rows.length === BATCH;
}

export async function receiveShipment(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<ShipmentDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'supply.receive',
      key,
      request: { id },
    },
    async (trx) => {
      const row = await lockShipment(trx, actor, id);
      if (row.status !== 'arrived') throw new AppError('STAGE_PASSED');
      await receive(trx, deps, row);
      await tellCompany(trx, deps, actor.worldId, found(row.buyer_company));
      return {};
    },
  );
  return shipmentById(deps, actor, id);
}

async function lockShipment(trx: Trx, actor: PlayerActor, id: string): Promise<ShipmentRow> {
  const row = found(
    await trx
      .selectFrom('shipments')
      .selectAll()
      .where('id', '=', id)
      .where('world_id', '=', actor.worldId)
      .where('buyer_company', 'is not', null)
      .forUpdate()
      .executeTakeFirst(),
  );
  await access(trx, actor, found(row.buyer_company), 'manage', found(row.buyer_branch));
  return row;
}

/** إرجاع للمورد المحلي خلال يوم: 90% من ثمن الوحدة، والفرق خسارة على الفرع. */
export async function returnShipment(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  quantity: number,
): Promise<ShipmentDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'supply.return',
      key,
      request: { id, quantity },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = await lockShipment(trx, actor, id);
      if (
        row.status !== 'received' ||
        row.kind !== 'supply' ||
        row.source !== 'local' ||
        row.returned_units > 0 ||
        row.received_at === null ||
        now.getTime() - row.received_at.getTime() >= RETURN_MS
      ) {
        throw new AppError('STAGE_PASSED');
      }
      if (quantity > row.quantity) throw new AppError('NO_STOCK', { have: row.quantity });
      const branchId = found(row.buyer_branch);
      const companyId = found(row.buyer_company);
      const stock = await lockStock(trx, branchId, row.good_id);
      if (stock === undefined) throw new AppError('NO_STOCK', { have: 0 });
      const cost = await takeStock(trx, deps, stock, quantity);
      const back = (row.unit_minor * BigInt(quantity) * RETURN_PCT) / 100n;
      await settle(trx, deps, {
        worldId: row.world_id,
        kind: 'supply_return',
        dedupeKey: `supply:${row.id}:return`,
        currency: row.currency,
        from: { system: 'market' },
        to: firm(companyId),
        amountMinor: back,
        fromKind: 'refund',
        toKind: 'refund',
        subject: `إرجاع ${amountText(row.good_id, quantity)}`,
      });
      await book(trx, { worldId: row.world_id, companyId, branchId }, now, 'other', back - cost);
      await trx
        .updateTable('shipments')
        .set({
          returned_units: quantity,
          ...(quantity === row.quantity ? { status: 'returned' as const } : {}),
        })
        .where('id', '=', id)
        .execute();
      await tellCompany(trx, deps, actor.worldId, companyId);
      return {};
    },
  );
  return shipmentById(deps, actor, id);
}

/* ---------- النقل بين الفروع ---------- */

export async function moveStock(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  fromBranchId: string,
  input: { toBranchId: string; goodId: string; quantity: number },
): Promise<ShipmentDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'supply.move',
      key,
      request: { fromBranchId, input },
    },
    async (trx) => {
      const [from, to] = [
        await branchById(trx, actor.worldId, fromBranchId),
        await branchById(trx, actor.worldId, input.toBranchId),
      ];
      const { company } = await access(trx, actor, from.company_id, 'manage', fromBranchId);
      requireLive(company);
      if (to.company_id !== company.id || to.id === from.id || to.status === 'closed') {
        throw new AppError('NOT_SUITABLE');
      }
      const row = await lockStock(trx, from.id, input.goodId);
      if (row === undefined) throw new AppError('NO_STOCK', { have: 0 });
      const cost = await takeStock(trx, deps, row, input.quantity);
      const item = found(goodOf(input.goodId));
      const shipping =
        localMinor(20, from.city_id) +
        localMinor(item.freight * 0.3, from.city_id) * BigInt(input.quantity);
      const now = deps.clock.now();
      const shipmentId = newId(deps);
      await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'stock_move',
        dedupeKey: `move:${shipmentId}`,
        currency: company.currency,
        from: firm(company.id),
        to: { system: 'market' },
        amountMinor: shipping,
        fromKind: 'shipping',
        toKind: 'shipping',
        subject: `نقل إلى ${to.name}`,
      });
      await trx
        .insertInto('shipments')
        .values({
          id: shipmentId,
          world_id: actor.worldId,
          reference: newReference(deps.random),
          kind: 'transfer',
          source: 'player',
          seller_name: from.name,
          seller_company: company.id,
          buyer_company: company.id,
          buyer_branch: to.id,
          from_branch: from.id,
          good_id: input.goodId,
          quantity: input.quantity,
          quality: row.quality,
          currency: company.currency,
          unit_minor: unitCost(row),
          goods_minor: cost,
          shipping_minor: shipping,
          total_minor: cost + shipping,
          cost_minor: cost + shipping,
          status: 'transit',
          created_at: now,
          due_at: new Date(now.getTime() + MOVE_MINUTES * 60_000),
        })
        .execute();
      await tellCompany(trx, deps, actor.worldId, company.id);
      return { id: shipmentId };
    },
  );
  return shipmentById(deps, actor, id);
}

/** يلغي شحنات المورد القادمة لشركة تُقفل، ويفك حجوزاتها. */
export async function cancelIncoming(trx: Trx, deps: Deps, companyId: string, branchId?: string) {
  let query = trx
    .selectFrom('shipments')
    .selectAll()
    .where('buyer_company', '=', companyId)
    .where('kind', '=', 'supply')
    .where('status', 'in', ['transit', 'arrived']);
  if (branchId !== undefined) query = query.where('buyer_branch', '=', branchId);
  for (const row of await query.forUpdate().execute()) {
    if (row.hold_id !== null) await closeHold(trx, deps, row.hold_id, 'released');
    await trx
      .updateTable('shipments')
      .set({ status: 'cancelled' })
      .where('id', '=', row.id)
      .execute();
  }
}
