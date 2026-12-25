/**
 * قرارات الفروع (القسم 18): الفتح بعد التوقع، والتشغيل، والتوسعة، والإقفال، والتوظيف.
 *
 * كل قرار يلحّق المبيعات ويصرف أجر الفريق إلى لحظته أولاً، فلا يسري أثره على ما فات.
 */
import type { CompanyJobDto, ForecastDto, PropertyDto } from '@sumu/contracts';
import {
  ABSENCES_FOR_DISMISSAL,
  CITIES,
  DISTRICTS,
  type EmploymentKind,
  fairRentMinor,
  forecastBranch,
  dismissalMinor,
  leastWageMinor,
  localMinor,
  MAX_LEVEL,
  maxStaff,
  premisesRentMinor,
  PROPERTY_TYPE_IDS,
  type PropertyType,
  referencePriceMinor,
  SECTORS,
  staffNeeded,
  suits,
  upgradeCost,
} from '@sumu/economy';
import { lockFor } from '../db/lock.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import {
  catchUp,
  gridCeil,
  gridFloor,
  managementOf,
  openingPrices,
  rivalsIn,
  runBranch,
} from './branches.ts';
import { endContract } from './careers.ts';
import {
  access,
  type BranchRow,
  type CompanyRow,
  placeOf,
  requireClean,
  requireLive,
  tellCompany,
} from './companies.ts';
import { dropBranch, repayClaims, settleCrew } from './company-pay.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { accountOf, company as firm, settle } from './party.ts';
import type { PlayerActor } from './players.ts';
import { lockProperty, openLease, propertyDtos } from './property.ts';
import { factsOf, type PropertyRow } from './property-value.ts';
import { setting } from './settings.ts';
import { freeUnits, lockStock } from './stock.ts';
import { branchById } from './supply.ts';
import { sellGoods, wholesalePrice } from './wholesale.ts';
import { absencesOf } from './work-record.ts';

/* ---------- المكان ---------- */

const suitableTypes = (company: Pick<CompanyRow, 'sector'>): PropertyType[] =>
  PROPERTY_TYPE_IDS.filter((type) => suits(SECTORS[company.sector].premises, type));

type Tenure = 'owned' | 'leased';

/** كيف يشغّل الفرع هذا العقار: ملك الشركة بلا إيجار، أو إيجار من مالكه. */
function tenureOf(
  row: PropertyRow,
  company: CompanyRow,
  actor: PlayerActor,
  now: Date,
): { tenure: Tenure; rentMinor: bigint } {
  if (row.world_id !== company.world_id) throw new AppError('NOT_FOUND');
  if (row.locked_by !== null || row.develops_until !== null || row.use !== 'idle') {
    throw new AppError('ASSET_BUSY');
  }
  if (!suitableTypes(company).includes(row.type) || row.currency !== company.currency) {
    throw new AppError('NOT_SUITABLE');
  }
  if (row.owner_kind === 'company' && row.owner_id === company.id) {
    return { tenure: 'owned', rentMinor: 0n };
  }
  if (row.rent_ask_minor !== null) return { tenure: 'leased', rentMinor: row.rent_ask_minor };
  // عقار المالك نفسه: الشركة تستأجره بإيجار السوق، فما يضيع حق الشركاء ولا حقه.
  if (row.owner_kind === 'character' && row.owner_id === actor.characterId) {
    return { tenure: 'leased', rentMinor: fairRentMinor(factsOf(row, now), now) };
  }
  throw new AppError('ASSET_BUSY');
}

export async function premises(deps: Deps, actor: PlayerActor, companyId: string) {
  const { db } = deps;
  const { company } = await access(db, actor, companyId);
  const sector = SECTORS[company.sector];
  const rows = await db
    .selectFrom('properties')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where('currency', '=', company.currency)
    .where('type', 'in', suitableTypes(company))
    .where('use', '=', 'idle')
    .where('locked_by', 'is', null)
    .where('develops_until', 'is', null)
    .where((eb) =>
      eb.or([
        eb.and([eb('owner_kind', '=', 'company'), eb('owner_id', '=', companyId)]),
        eb.and([eb('owner_kind', '=', 'character'), eb('owner_id', '=', actor.characterId)]),
        eb.and([eb('owner_kind', '<>', 'system'), eb('rent_ask_minor', 'is not', null)]),
      ]),
    )
    .limit(80)
    .execute();
  const items = await propertyDtos(db, deps, actor, rows);
  const own = (item: PropertyDto) => item.companyId === companyId || item.mine;
  return {
    owned: items.filter(own),
    offered: items.filter((item) => !own(item)),
    districts: DISTRICTS.filter(
      (place) =>
        CITIES[place.cityId].currency === company.currency &&
        (['warehouse', 'factory', 'farm'].includes(sector.premises)
          ? place.industrial === true
          : place.industrial !== true),
    ).map((place) => ({
      id: place.id,
      name: place.name,
      cityName: CITIES[place.cityId].name,
      score: place.score,
      rentMinor: premisesRentMinor(sector, place.id, 1).toString(),
    })),
  };
}

/* ---------- التوقع ---------- */

export interface ForecastInput {
  readonly districtId: string;
  readonly level: number;
  /** إيجار العقار المختار، أو صفر إذا ملك الشركة، أو null لمكان بإيجار السوق. */
  readonly rentMinor: bigint | null;
  readonly extraBranches: number;
  readonly except?: string;
}

/** توقع صادق بظروف اليوم: منافسو اللاعب وفروعه نفسها يقتسمون الزبائن. */
export async function forecast(
  db: DbOrTrx,
  company: CompanyRow,
  now: Date,
  input: ForecastInput,
): Promise<ForecastDto> {
  const place = placeOf(input.districtId);
  const sector = SECTORS[company.sector];
  const [rivals, management, neighbours] = await Promise.all([
    rivalsIn(db, company.world_id, place.cityId, input.except),
    managementOf(db, company.id, input.extraBranches),
    db
      .selectFrom('branches')
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('company_id', '=', company.id)
      .where('city_id', '=', place.cityId)
      .where('status', '<>', 'closed')
      .$if(input.except !== undefined, (query) => query.where('id', '<>', input.except ?? ''))
      .executeTakeFirstOrThrow(),
  ]);
  const base = forecastBranch({
    sector,
    districtId: input.districtId,
    level: input.level,
    owned: input.rentMinor !== null,
    at: now,
    efficiency: management.factor,
    rivals: (id) => rivals.get(id) ?? { appeal: 0, sellers: 0 },
  });
  const rent = input.rentMinor ?? 0n;
  const profit = base.profitMinor - rent;
  const margin = base.revenueMinor - base.costOfSalesMinor;
  const fixed = base.wagesMinor + base.rentMinor + base.utilitiesMinor + rent;
  return {
    revenueMinor: base.revenueMinor.toString(),
    costOfSalesMinor: base.costOfSalesMinor.toString(),
    wagesMinor: base.wagesMinor.toString(),
    rentMinor: (base.rentMinor + rent).toString(),
    utilitiesMinor: base.utilitiesMinor.toString(),
    profitMinor: profit.toString(),
    breakEvenMinor: (margin <= 0n ? 0n : (fixed * base.revenueMinor) / margin).toString(),
    weakMinor: (base.weakMinor - rent).toString(),
    setupMinor: base.setupMinor.toString(),
    staff: staffNeeded(sector, input.level),
    paybackDays:
      profit <= 0n ? null : Math.round((Number(base.setupMinor) / Number(profit)) * 10) / 10,
    neighbours: Number(neighbours.count),
    managementPpm: Math.round(management.factor * 1_000_000),
  };
}

export async function branchForecast(
  deps: Deps,
  actor: PlayerActor,
  companyId: string,
  input: { districtId: string; propertyId?: string | undefined },
): Promise<ForecastDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const { company } = await access(db, actor, companyId);
  if (company.form === 'holding') throw new AppError('NOT_SUITABLE');
  let rentMinor: bigint | null = null;
  let districtId = input.districtId;
  if (input.propertyId !== undefined) {
    const row = found(
      await db
        .selectFrom('properties')
        .selectAll()
        .where('id', '=', input.propertyId)
        .executeTakeFirst(),
    );
    rentMinor = tenureOf(row, company, actor, now).rentMinor;
    districtId = row.district_id;
  }
  return forecast(db, company, now, { districtId, level: 1, rentMinor, extraBranches: 1 });
}

/* ---------- الفتح ---------- */

export async function openBranch(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  companyId: string,
  input: { name: string; districtId: string; propertyId?: string | undefined; setupMinor: string },
): Promise<string> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'branch.open',
      key,
      request: { companyId, input },
    },
    async (trx) => {
      await lockFor(trx, 'company', companyId);
      const { company } = await access(trx, actor, companyId, 'people');
      requireLive(company);
      await requireClean(trx, companyId);
      if (company.form === 'holding') throw new AppError('NOT_SUITABLE');
      const now = deps.clock.now();
      const sector = SECTORS[company.sector];
      const property =
        input.propertyId === undefined ? null : await lockProperty(trx, input.propertyId);
      const place = placeOf(property?.district_id ?? input.districtId);
      if (CITIES[place.cityId].currency !== company.currency) throw new AppError('NOT_SUITABLE');
      const setup = localMinor(sector.equipment, place.cityId);
      if (setup.toString() !== input.setupMinor) {
        throw new AppError('PRICE_CHANGED', { setupMinor: setup.toString() });
      }
      const { value: policy } = await setting(trx, 'company.policy', now);
      const branchId = newId(deps);
      const opensAt = new Date(now.getTime() + policy.prepareMinutes * 60_000);

      let leaseId: string | null = null;
      let rentMinor = premisesRentMinor(sector, place.id, 1);
      let owned: string | null = null;
      if (property !== null) {
        const terms = tenureOf(property, company, actor, now);
        rentMinor = terms.rentMinor;
        if (terms.tenure === 'owned') {
          owned = property.id;
          await trx
            .updateTable('properties')
            .set({ use: 'branch', rent_ask_minor: null, tenant_due_at: null, updated_at: now })
            .where('id', '=', property.id)
            .execute();
        } else {
          const { value: rules } = await setting(trx, 'property.policy', now);
          leaseId = await openLease(
            trx,
            deps,
            property,
            { kind: 'company', id: companyId, name: company.name },
            rentMinor,
            rules.leaseDays,
          );
          await trx
            .updateTable('properties')
            .set({ rent_ask_minor: rentMinor })
            .where('id', '=', property.id)
            .execute();
          if (property.owner_kind === 'character' && property.owner_id !== null) {
            if (property.owner_id !== actor.characterId) {
              await notify(trx, deps, {
                worldId: actor.worldId,
                characterId: property.owner_id,
                eventKey: `leased:${leaseId}`,
                kind: 'system',
                subject: `${company.name} استأجرت ${property.title}`,
                amountMinor: rentMinor,
                currency: property.currency,
                link: { type: 'module', id: 'real_estate', ref: property.id },
              });
            }
            await emit(trx, deps, actor.worldId, [
              { characterId: property.owner_id, types: ['property', 'notification'] },
            ]);
          }
        }
      }
      await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'branch_setup',
        dedupeKey: `branch:${branchId}`,
        currency: company.currency,
        from: firm(companyId),
        to: { system: 'market' },
        amountMinor: setup,
        fromKind: 'operating_cost',
        toKind: 'operating_cost',
        subject: `تجهيز ${input.name}`,
      });
      await trx
        .insertInto('branches')
        .values({
          id: branchId,
          world_id: actor.worldId,
          company_id: companyId,
          name: input.name,
          city_id: place.cityId,
          district_id: place.id,
          property_id: owned,
          lease_id: leaseId,
          rent_minor: rentMinor,
          equipment_minor: setup,
          status: 'preparing',
          opens_at: opensAt,
          open_hour: sector.hours[0],
          close_hour: sector.hours[1],
          staff: staffNeeded(sector, 1),
          crew_since: opensAt,
          ticked_through: gridFloor(opensAt),
          created_at: now,
          updated_at: now,
        })
        .execute();
      const products = openingPrices(company, place.cityId, now);
      if (products.length > 0) {
        await trx
          .insertInto('branch_products')
          .values(
            products.map((item) => ({
              world_id: actor.worldId,
              branch_id: branchId,
              product_id: item.productId,
              price_minor: item.priceMinor,
              updated_at: now,
            })),
          )
          .execute();
      }
      await tellCompany(trx, deps, actor.worldId, companyId, [
        { characterId: actor.characterId, types: ['balance'] },
      ]);
      return { id: branchId };
    },
  );
  return id;
}

/* ---------- التشغيل ---------- */

/** يقفل الشركة ثم الفرع، ويتأكد من الصلاحية والحالة. */
async function hold(
  trx: Trx,
  actor: PlayerActor,
  branchId: string,
  need: 'manage' | 'money' | 'people',
): Promise<{ company: CompanyRow; branch: BranchRow }> {
  const { company_id: companyId } = await branchById(trx, actor.worldId, branchId);
  await lockFor(trx, 'company', companyId);
  const { company } = await access(trx, actor, companyId, need, branchId);
  requireLive(company);
  const branch = found(
    await trx
      .selectFrom('branches')
      .selectAll()
      .where('id', '=', branchId)
      .forUpdate()
      .executeTakeFirst(),
  );
  if (branch.status === 'closed') throw new AppError('STAGE_PASSED');
  return { company, branch };
}

const freshBranch = (trx: Trx, id: string) =>
  trx.selectFrom('branches').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

/** يبيع كل ما فات إلى الآن بشروطه القديمة قبل تغييرها. */
async function sellUntilNow(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  branch: BranchRow,
): Promise<BranchRow> {
  if (branch.status !== 'open') return branch;
  const until = gridFloor(deps.clock.now());
  let current = branch;
  while (current.ticked_through < until) {
    await runBranch(trx, deps, company, current, until);
    current = await freshBranch(trx, branch.id);
  }
  return current;
}

export interface BranchPatch {
  readonly name?: string | undefined;
  readonly hours?: readonly [number, number] | undefined;
  readonly staff?: number | undefined;
  readonly hasManager?: boolean | undefined;
  readonly paused?: boolean | undefined;
  readonly autoWholesale?: boolean | undefined;
  readonly autoRestock?: boolean | undefined;
}

export async function updateBranch(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  patch: BranchPatch,
): Promise<void> {
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    const { company, branch } = await hold(trx, actor, id, 'manage');
    const sector = SECTORS[company.sector];
    if (patch.staff !== undefined && patch.staff > maxStaff(sector, branch.level)) {
      throw new AppError('LIMIT_REACHED', { max: maxStaff(sector, branch.level) });
    }
    if (patch.hours !== undefined && patch.hours[1] - patch.hours[0] < 4) {
      throw new AppError('VALIDATION', { field: 'hours' });
    }
    // التوظيف والتوسع يتوقفان مع الذمم المفتوحة، والتقليص يبقى متاح.
    if (
      (patch.staff ?? branch.staff) > branch.staff ||
      (patch.hasManager === true && !branch.has_manager)
    ) {
      await requireClean(trx, company.id);
    }
    if (patch.paused !== undefined && branch.status === 'preparing') {
      throw new AppError('STAGE_PASSED');
    }
    const current = await sellUntilNow(trx, deps, company, branch);
    const crew =
      patch.staff !== undefined || patch.hasManager !== undefined || patch.paused !== undefined;
    if (crew && branch.status !== 'preparing') await settleCrew(trx, deps, company, current);
    const resumes = patch.paused === false && branch.status === 'paused';
    const hasManager = patch.hasManager ?? branch.has_manager;
    await trx
      .updateTable('branches')
      .set({
        ...(patch.name === undefined ? {} : { name: patch.name }),
        ...(patch.hours === undefined
          ? {}
          : { open_hour: patch.hours[0], close_hour: patch.hours[1] }),
        ...(patch.staff === undefined ? {} : { staff: patch.staff }),
        has_manager: hasManager,
        ...(patch.paused === undefined ? {} : { status: patch.paused ? 'paused' : 'open' }),
        ...(resumes ? { ticked_through: gridCeil(now), crew_since: now } : {}),
        ...(patch.autoWholesale === undefined ? {} : { auto_wholesale: patch.autoWholesale }),
        // إعادة الطلب التلقائي شغل المدير، وتوقف إذا راح.
        auto_restock: hasManager && (patch.autoRestock ?? branch.auto_restock),
        updated_at: now,
      })
      .where('id', '=', id)
      .execute();
    await tellCompany(trx, deps, actor.worldId, company.id);
  });
}

export async function setProduct(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: { productId: string; priceMinor: string; active: boolean },
): Promise<void> {
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    const { company, branch } = await hold(trx, actor, id, 'manage');
    const offered = openingPrices(company, branch.city_id, now);
    if (!offered.some((item) => item.productId === input.productId)) {
      throw new AppError('NOT_SUITABLE');
    }
    const reference = referencePriceMinor(input.productId, branch.city_id, now);
    const price = BigInt(input.priceMinor);
    if (price > reference * 5n || price * 10n < reference) {
      throw new AppError('VALIDATION', { field: 'priceMinor' });
    }
    await sellUntilNow(trx, deps, company, branch);
    await trx
      .insertInto('branch_products')
      .values({
        world_id: actor.worldId,
        branch_id: id,
        product_id: input.productId,
        price_minor: price,
        active: input.active,
        updated_at: now,
      })
      .onConflict((oc) =>
        oc
          .columns(['branch_id', 'product_id'])
          .doUpdateSet({ price_minor: price, active: input.active, updated_at: now }),
      )
      .execute();
    await tellCompany(trx, deps, actor.worldId, company.id);
  });
}

/* ---------- التوسعة ---------- */

export const upgradePrice = (company: CompanyRow, branch: BranchRow): bigint | null =>
  branch.level >= MAX_LEVEL
    ? null
    : localMinor(upgradeCost(SECTORS[company.sector], branch.level), branch.city_id);

/** أسطر الإنتاج تتبع المستوى، والمكان المستأجر من السوق يكبر بإيجاره. */
export async function upgradeBranch(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  priceMinor: string,
): Promise<void> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'branch.upgrade',
      key,
      request: { id, priceMinor },
    },
    async (trx) => {
      const { company, branch } = await hold(trx, actor, id, 'people');
      await requireClean(trx, company.id);
      if (branch.status === 'preparing') throw new AppError('STAGE_PASSED');
      const price = upgradePrice(company, branch);
      if (price === null) throw new AppError('LIMIT_REACHED', { max: MAX_LEVEL });
      if (price.toString() !== priceMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: price.toString() });
      }
      const now = deps.clock.now();
      await sellUntilNow(trx, deps, company, branch);
      const level = branch.level + 1;
      await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'branch_upgrade',
        dedupeKey: `branch:${id}:level:${level}`,
        currency: company.currency,
        from: firm(company.id),
        to: { system: 'market' },
        amountMinor: price,
        fromKind: 'operating_cost',
        toKind: 'operating_cost',
        subject: `توسعة ${branch.name} للمستوى ${level}`,
      });
      await trx
        .updateTable('branches')
        .set({
          level,
          equipment_minor: branch.equipment_minor + price,
          ...(branch.property_id === null && branch.lease_id === null
            ? {
                rent_minor: premisesRentMinor(SECTORS[company.sector], branch.district_id, level),
              }
            : {}),
          updated_at: now,
        })
        .where('id', '=', id)
        .execute();
      await tellCompany(trx, deps, actor.worldId, company.id);
      return {};
    },
  );
}

/* ---------- الإقفال ---------- */

export async function closeBranch(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<{ entryId: string | null; balanceMinor: string }> {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'branch.close',
      key,
      request: { id },
    },
    async (trx) => {
      const { company, branch } = await hold(trx, actor, id, 'people');
      await catchUp(trx, deps, company, deps.clock.now());
      const contracts = await trx
        .selectFrom('employment_contracts')
        .selectAll()
        .where('branch_id', '=', id)
        .where('status', '=', 'active')
        .orderBy('id')
        .forUpdate()
        .execute();
      for (const contract of contracts) {
        await endContract(trx, deps, contract, `إقفال ${branch.name}`);
      }
      const { entryId } = await dropBranch(trx, deps, company, await freshBranch(trx, id));
      await tellCompany(
        trx,
        deps,
        actor.worldId,
        company.id,
        contracts.map((contract) => ({
          characterId: contract.character_id,
          types: ['balance', 'notification', 'career'] as const,
        })),
      );
      const { availableMinor } = await accountOf(trx, actor.worldId, firm(company.id));
      return { entryId, balanceMinor: availableMinor.toString() };
    },
  );
}

/* ---------- الجملة ---------- */

export async function sellWholesale(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { goodId: string; quantity: number; unitMinor: string },
) {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'branch.wholesale',
      key,
      request: { id, input },
    },
    async (trx) => {
      const now = deps.clock.now();
      const { company, branch } = await hold(trx, actor, id, 'manage');
      const current = await sellUntilNow(trx, deps, company, branch);
      const row = await lockStock(trx, id, input.goodId);
      if (row === undefined || freeUnits(row) < input.quantity) {
        throw new AppError('NO_STOCK', { have: row === undefined ? 0 : freeUnits(row) });
      }
      const price = await wholesalePrice(trx, actor.worldId, branch.city_id, input.goodId, now);
      if (price.toString() !== input.unitMinor) {
        throw new AppError('PRICE_CHANGED', { unitMinor: price.toString() });
      }
      const { moved, totalMinor } = await sellGoods(
        trx,
        deps,
        company,
        current,
        row,
        input.quantity,
        key,
      );
      await tellCompany(trx, deps, actor.worldId, company.id);
      return {
        entryId: moved.toEntry.id,
        balanceMinor: moved.toEntry.balanceMinor.toString(),
        totalMinor: totalMinor.toString(),
      };
    },
  );
}

/* ---------- التوظيف ---------- */

export async function postJob(
  deps: Deps,
  actor: PlayerActor,
  companyId: string,
  input: {
    title: string;
    branchId: string;
    dailyWageMinor: string;
    seats: number;
    shift: readonly [number, number];
    kind?: EmploymentKind | undefined;
    housingMinor: string;
    transportMinor: string;
    commissionBps: number;
  },
): Promise<CompanyJobDto> {
  const id = newId(deps);
  const name = await transact(deps, async (trx) => {
    const { company, branch } = await hold(trx, actor, input.branchId, 'manage');
    if (company.id !== companyId) throw new AppError('NOT_FOUND');
    if (company.status !== 'active') throw new AppError('COMPANY_BLOCKED');
    await requireClean(trx, companyId);
    const sector = SECTORS[company.sector];
    const wage = BigInt(input.dailyWageMinor);
    const least = leastWageMinor(sector.field, branch.city_id);
    if (wage < least) throw new AppError('WAGE_TOO_LOW', { minMinor: least.toString() });
    const transport = BigInt(input.transportMinor);
    const allowance = BigInt(input.housingMinor) + transport;
    if (allowance > wage) throw new AppError('VALIDATION', { field: 'housingMinor' });
    const hours = input.shift[1] - input.shift[0];
    if (hours < 4 || hours > 12) throw new AppError('VALIDATION', { field: 'shift' });
    const taken = await trx
      .selectFrom('job_openings')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<bigint>('seats'), eb.lit(0)).as('seats'))
      .where('branch_id', '=', branch.id)
      .where('status', '=', 'open')
      .executeTakeFirstOrThrow();
    const room = maxStaff(sector, branch.level) - branch.staff - Number(taken.seats);
    if (input.seats > room) throw new AppError('LIMIT_REACHED', { max: Math.max(0, room) });
    const now = deps.clock.now();
    await trx
      .insertInto('job_openings')
      .values({
        id,
        world_id: actor.worldId,
        code: `player:${id}`,
        company_id: companyId,
        branch_id: branch.id,
        employer_name: company.name,
        title: input.title,
        city_id: branch.city_id,
        field: sector.field,
        kind: input.kind ?? (hours >= 8 ? 'full' : 'part'),
        shift_start: input.shift[0],
        shift_end: input.shift[1],
        daily_wage_minor: wage,
        allowance_minor: allowance,
        transport_minor: transport,
        commission_bps: input.commissionBps,
        currency: company.currency,
        seats: input.seats,
        sort: -1,
        created_at: now,
        updated_at: now,
      })
      .execute();
    await tellCompany(trx, deps, actor.worldId, companyId);
    return branch.name;
  });
  return {
    id,
    title: input.title,
    branch: name,
    dailyWageMinor: input.dailyWageMinor,
    seats: input.seats,
    filled: 0,
    shift: [input.shift[0], input.shift[1]],
  };
}

export async function closeJob(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const row = found(
      await trx
        .selectFrom('job_openings')
        .selectAll()
        .where('id', '=', id)
        .where('world_id', '=', actor.worldId)
        .where('company_id', 'is not', null)
        .forUpdate()
        .executeTakeFirst(),
    );
    const companyId = found(row.company_id);
    await access(trx, actor, companyId, 'manage', row.branch_id ?? undefined);
    await trx
      .updateTable('job_openings')
      .set({ status: 'closed', updated_at: deps.clock.now() })
      .where('id', '=', id)
      .execute();
    await tellCompany(trx, deps, actor.worldId, companyId);
  });
}

/**
 * الفصل: بدون سبب مثبت له تعويض، وبسبب الغياب يلزمه ثلاثة أيام غياب مسجلة خلال أسبوعين. الحقوق
 * الباقية (جزء اليوم والإجازات ونهاية الخدمة) تنصرف في الحالتين.
 */
export async function endEmployment(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { cause: 'none' | 'absence'; note: string },
): Promise<void> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'company.end_employment',
      key,
      request: { id, input },
    },
    async (trx) => {
      const seen = found(
        await trx
          .selectFrom('employment_contracts')
          .select(['company_id', 'branch_id'])
          .where('id', '=', id)
          .where('world_id', '=', actor.worldId)
          .executeTakeFirst(),
      );
      const companyId = found(seen.company_id);
      await lockFor(trx, 'company', companyId);
      const { company } = await access(
        trx,
        actor,
        companyId,
        'manage',
        seen.branch_id ?? undefined,
      );
      const contract = await trx
        .selectFrom('employment_contracts')
        .selectAll()
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (contract.status !== 'active') throw new AppError('STAGE_PASSED');
      const absent = input.cause === 'absence';
      if (absent) {
        const days = await absencesOf(trx, id, deps.clock.now());
        if (days.length < ABSENCES_FOR_DISMISSAL) {
          throw new AppError('NO_PROOF', { have: days.length, need: ABSENCES_FOR_DISMISSAL });
        }
      }
      const why = absent ? 'غياب متكرر بدون إجازة' : `إنهاء العقد من ${company.name}`;
      await endContract(
        trx,
        deps,
        contract,
        input.note === '' ? why : `${why}: ${input.note}`,
        absent ? 0n : dismissalMinor(contract.daily_wage_minor, contract.paid_days),
      );
      await notify(trx, deps, {
        worldId: actor.worldId,
        characterId: contract.character_id,
        eventKey: `contract-ended:${id}`,
        kind: 'system',
        subject: `انتهى عقدك مع ${company.name}، ومستحقاتك انصرفت لك`,
        link: { type: 'module', id: 'jobs' },
      });
      await tellCompany(trx, deps, actor.worldId, companyId, [
        { characterId: contract.character_id, types: ['balance', 'notification', 'career'] },
      ]);
      return {};
    },
  );
}

/* ---------- الذمم ---------- */

export async function payCompanyClaims(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  companyId: string,
): Promise<{ paidMinor: string; leftMinor: string }> {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'company.claims',
      key,
      request: { companyId },
    },
    async (trx) => {
      await lockFor(trx, 'company', companyId);
      const { company } = await access(trx, actor, companyId, 'money');
      const { paidMinor, leftMinor } = await repayClaims(trx, deps, company);
      return { paidMinor: paidMinor.toString(), leftMinor: leftMinor.toString() };
    },
  );
}
