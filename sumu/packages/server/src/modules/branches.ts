/**
 * تشغيل الفروع (القسمان 18 و20): جولة بيع كل ربع ساعة من طلب المدينة الحقيقي.
 *
 * زبائن المدينة محدودون لكل منتج ويتقاسمهم المتنافسون بجاذبية عروضهم: السعر والموقع والحجم
 * والجودة والسمعة. ما ينباع محكوم بثلاثة: الطلب، وطاقة الفريق، والمخزون. الكسور تُحفظ بين
 * الجولات، والقيد واحد لكل فرع وجولة ومفتاحه مدى الجولة نفسها، فلا يتكرر مع عاملين.
 */
import {
  appealOf,
  cityDemand,
  directCostMinor,
  goodOf,
  managementFactor,
  productOf,
  type ProductView,
  recipeOf,
  referencePriceMinor,
  SECTORS,
  shareOf,
  staffNeeded,
  SYSTEM_STAFF_PPM,
  wholesaleMinor,
} from '@sumu/economy';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { json } from '../db/tx.ts';
import { book, dayKey } from './books.ts';
import type { BranchRow, CompanyRow } from './companies.ts';
import { tellCompany } from './companies.ts';
import { completedCourses, experienceOf } from './experience.ts';
import { company as firm, settle } from './party.ts';
import { comfortOf, productivityOf, withComfort, withRecord, workplaceOf } from './productivity.ts';
import { type StockRow, unitCost } from './stock.ts';
import { restock } from './supply.ts';
import { sellGoods } from './wholesale.ts';
import { overtimeOn, presenceNow } from './work-record.ts';

/** زبائن المدينة يتوزعون بالساعة، والجولة ربعها حتى تتحرك المبيعات قدام اللاعب. */
export const TICK_MS = 15 * 60_000;
const HOUR_MS = 3_600_000;
const RIYADH_MS = 3 * HOUR_MS;
/** يوم واحد بالكثير في الجولة. الفرع المتأخر أكثر يكمل في جولات بعدها. */
const MAX_SLOTS = 96;

export const gridFloor = (at: Date): Date => new Date(Math.floor(at.getTime() / TICK_MS) * TICK_MS);
export const gridCeil = (at: Date): Date => new Date(Math.ceil(at.getTime() / TICK_MS) * TICK_MS);
const hourInRiyadh = (at: number) => Math.floor((at + RIYADH_MS) / HOUR_MS) % 24;

/* ---------- الفريق والإدارة ---------- */

export interface Worker {
  readonly contractId: string;
  readonly from: number;
  readonly to: number;
  readonly ppm: number;
}

/** موظفو اللاعبين في فرع وإنتاجية كل منهم وهو غير متواجد. */
export async function workersOf(db: DbOrTrx, branchId: string, at: Date): Promise<Worker[]> {
  const contracts = await db
    .selectFrom('employment_contracts')
    .selectAll()
    .where('branch_id', '=', branchId)
    .where('status', '=', 'active')
    .orderBy('created_at')
    .execute();
  const [first] = contracts;
  if (first === undefined) return [];
  const [workplace, presence, overtime] = await Promise.all([
    workplaceOf(db, first),
    presenceNow(db, contracts, at),
    overtimeOn(db, contracts, dayKey(at)),
  ]);
  const workers: Worker[] = [];
  for (const contract of contracts) {
    // الغايب عن مدينة دوامه والمجاز ما يضيفون لقدرة الفرع، وراتبهم على عقدهم.
    if (presence.get(contract.id) !== 'present') continue;
    const [points, done, comfort] = await Promise.all([
      experienceOf(db, contract.character_id),
      completedCourses(db, contract.character_id),
      comfortOf(db, contract.character_id, at),
    ]);
    const conditions = await withRecord(db, withComfort(workplace, comfort), contract.id, at);
    workers.push({
      contractId: contract.id,
      from: contract.shift_start,
      to: Math.min(24, contract.shift_end + (overtime.get(contract.id) ?? 0)),
      ppm: productivityOf(contract, points, done, 0, conditions).awayPpm,
    });
  }
  return workers;
}

export interface Management {
  readonly branches: number;
  readonly capacity: number;
  readonly factor: number;
}

/** عبء الإدارة على الشركة كلها: كل مدير يشيل ثلاثة فروع فوق فرعين للمؤسس. */
export async function managementOf(
  db: DbOrTrx,
  companyId: string,
  extraBranches = 0,
): Promise<Management> {
  const [branches, roles] = await Promise.all([
    db
      .selectFrom('branches')
      .select(['has_manager'])
      .where('company_id', '=', companyId)
      .where('status', '<>', 'closed')
      .execute(),
    db
      .selectFrom('company_roles')
      .select('role')
      .where('company_id', '=', companyId)
      .where('role', 'in', ['ceo', 'branch_manager'])
      .execute(),
  ]);
  const managers = branches.filter((row) => row.has_manager).length + roles.length;
  const count = branches.length + extraBranches;
  return {
    branches: count,
    capacity: 2 + managers * 3,
    factor: managementFactor(count, managers),
  };
}

/** عدد العاملين المكافئ في ساعة محددة. */
export const workforceAt = (branch: BranchRow, workers: readonly Worker[], hour: number): number =>
  branch.staff * (SYSTEM_STAFF_PPM / 1_000_000) +
  workers
    .filter((worker) => hour >= worker.from && hour < worker.to)
    .reduce((sum, worker) => sum + worker.ppm / 1_000_000, 0);

/** طاقة الفرع من المطلوب لمستواه، بفريق نظام كامل = 100%. */
export function capacityPpm(
  company: Pick<CompanyRow, 'sector'>,
  branch: BranchRow,
  workers: readonly Worker[],
  management: Management,
): number {
  const needed =
    staffNeeded(SECTORS[company.sector], branch.level) * (SYSTEM_STAFF_PPM / 1_000_000);
  const span = branch.close_hour - branch.open_hour;
  let sum = 0;
  for (let hour = branch.open_hour; hour < branch.close_hour; hour += 1) {
    sum += workforceAt(branch, workers, hour);
  }
  return Math.round(((sum / span) * management.factor * 1_000_000) / needed);
}

/* ---------- المنافسة ---------- */

export interface Offer {
  readonly product: ProductView;
  readonly priceMinor: bigint;
  readonly appeal: number;
}

export const appealFor = (
  branch: Pick<BranchRow, 'district_id' | 'city_id' | 'level' | 'reputation' | 'quality'>,
  product: ProductView,
  priceMinor: bigint,
  quality: number,
  at: Date,
): number =>
  appealOf({
    priceMinor,
    referenceMinor: referencePriceMinor(product.id, branch.city_id, at),
    elasticity: product.elasticity,
    districtId: branch.district_id,
    level: branch.level,
    reputation: branch.reputation,
    quality,
  });

/** مجموع جاذبية كل عارض للمنتج في المدينة، وعددهم. */
export async function rivalsIn(
  db: DbOrTrx,
  worldId: string,
  cityId: string,
  except?: string,
): Promise<Map<string, { appeal: number; sellers: number }>> {
  let query = db
    .selectFrom('branch_products as p')
    .innerJoin('branches as b', 'b.id', 'p.branch_id')
    .select((eb) => [
      'p.product_id',
      eb.fn.sum<number>('p.appeal').as('appeal'),
      eb.fn.countAll<bigint>().as('sellers'),
    ])
    .where('b.world_id', '=', worldId)
    .where('b.city_id', '=', cityId)
    .where('b.status', '=', 'open')
    .where('p.active', '=', true)
    .where('p.appeal', '>', 0)
    .groupBy('p.product_id');
  if (except !== undefined) query = query.where('b.id', '<>', except);
  const rows = await query.execute();
  return new Map(
    rows.map((row) => [
      row.product_id,
      { appeal: Number(row.appeal), sellers: Number(row.sellers) },
    ]),
  );
}

/* ---------- جولة البيع ---------- */

interface Shelf {
  units: number;
  cost: bigint;
  readonly row: StockRow;
}

interface Line {
  units: number;
  revenue: bigint;
  cost: bigint;
  missed: number;
}

const wholeOf = (value: number) => Math.floor(value + 1e-9);

function takeFrom(shelf: Shelf, units: number): bigint {
  const cost =
    units >= shelf.units
      ? shelf.cost
      : (shelf.cost * BigInt(units) + BigInt(shelf.units) / 2n) / BigInt(shelf.units);
  shelf.units -= units;
  shelf.cost -= cost;
  return cost;
}

/**
 * يبيع من `ticked_through` إلى `until`. الصف مقفل من المستدعي.
 * يعيد true إذا تحرك مال أو مخزون.
 */
export async function runBranch(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  branch: BranchRow,
  until: Date,
): Promise<boolean> {
  const start = branch.ticked_through.getTime();
  const slots = Math.min(MAX_SLOTS, Math.floor((until.getTime() - start) / TICK_MS));
  if (slots <= 0) return false;
  const end = new Date(start + slots * TICK_MS);
  const sector = SECTORS[company.sector];
  const [products, stock, workers, management, rivals] = await Promise.all([
    trx
      .selectFrom('branch_products')
      .selectAll()
      .where('branch_id', '=', branch.id)
      .where('active', '=', true)
      .execute(),
    trx
      .selectFrom('stock_items')
      .selectAll()
      .where('branch_id', '=', branch.id)
      .orderBy('id')
      .forUpdate()
      .execute(),
    workersOf(trx, branch.id, deps.clock.now()),
    managementOf(trx, company.id),
    rivalsIn(trx, branch.world_id, branch.city_id, branch.id),
  ]);
  const shelves = new Map<string, Shelf>(
    stock.map((row) => [
      row.good_id,
      {
        // المحجوز لصفقات اللاعبين ما ينباع على الرف.
        units: row.quantity - row.reserved,
        cost: row.cost_minor - unitCost(row) * BigInt(row.reserved),
        row,
      },
    ]),
  );
  const carry: Record<string, number> = { ...branch.carry };
  const at = (key: string) => carry[key] ?? 0;
  const offers = products.flatMap((row) => {
    const product = productOf(row.product_id);
    if (product === undefined || product.pool === 0) return [];
    const quality = shelves.get(row.product_id)?.row.quality ?? branch.quality;
    const price = row.price_minor;
    const cost =
      product.kind === 'good'
        ? (() => {
            const shelf = shelves.get(product.id);
            return shelf === undefined || shelf.units === 0 ? 0n : shelf.cost / BigInt(shelf.units);
          })()
        : directCostMinor(product.id, branch.city_id, end);
    return [
      {
        product,
        priceMinor: price,
        appeal: appealFor(branch, product, price, quality, end),
        stored: row.appeal,
        rank: Number(price - cost) / product.labour,
      },
    ];
  });
  offers.sort((a, b) => b.rank - a.rank);
  const longest = Math.max(0, ...offers.map((offer) => offer.product.labour));
  const byDay = new Map<string, Map<string, Line>>();
  let direct = 0n;
  let revenue = 0n;
  let changed = false;

  for (let slot = 0; slot < slots; slot += 1) {
    const from = start + slot * TICK_MS;
    const hour = hourInRiyadh(from);
    if (hour < branch.open_hour || hour >= branch.close_hour) continue;
    const slotAt = new Date(from);
    const hourStart = new Date(Math.floor(from / HOUR_MS) * HOUR_MS);
    const fresh = workforceAt(branch, workers, hour) * management.factor * (TICK_MS / HOUR_MS);
    // المشاريع الطويلة تتراكم ساعاتها، والطاقة الفاضية ما تُخزّن أكثر من ساعة.
    let labour = Math.min(at('work') + fresh, Math.max(fresh * 4, longest + fresh));
    const day = dayKey(slotAt);
    const lines = byDay.get(day) ?? new Map<string, Line>();
    byDay.set(day, lines);
    for (const { product, priceMinor, appeal } of offers) {
      const others = rivals.get(product.id) ?? { appeal: 0, sellers: 0 };
      const share = shareOf(appeal, others.appeal, others.sellers + 1);
      const demand =
        (cityDemand({ productId: product.id, sector, cityId: branch.city_id, hourStart }) *
          share *
          TICK_MS) /
        HOUR_MS;
      const want = at(product.id) + demand;
      let can = wholeOf(labour / product.labour);
      if (product.kind === 'good') can = Math.min(can, shelves.get(product.id)?.units ?? 0);
      for (const [good, need] of Object.entries(product.uses)) {
        const have = (shelves.get(good)?.units ?? 0) - at(`use:${good}`);
        can = Math.min(can, wholeOf(Math.max(0, have) / need));
      }
      const units = Math.max(0, Math.min(wholeOf(want), can));
      // عميل الخدمة ينتظر دوره، وزبون المحل يمشي إذا ما لقى طلبه.
      const waiting = want - units;
      const patience = product.kind === 'service' ? 2 : 1;
      const missed = waiting >= patience ? wholeOf(waiting - patience) + 1 : 0;
      carry[product.id] = waiting - missed;
      if (units === 0 && missed === 0) continue;
      const line = lines.get(product.id) ?? { units: 0, revenue: 0n, cost: 0n, missed: 0 };
      lines.set(product.id, line);
      line.missed += missed;
      if (units === 0) continue;
      changed = true;
      labour -= units * product.labour;
      const amount = priceMinor * BigInt(units);
      line.units += units;
      line.revenue += amount;
      revenue += amount;
      if (product.kind === 'good') {
        const shelf = shelves.get(product.id);
        if (shelf !== undefined) line.cost += takeFrom(shelf, units);
      } else {
        const spent = directCostMinor(product.id, branch.city_id, slotAt) * BigInt(units);
        direct += spent;
        line.cost += spent;
        for (const [good, need] of Object.entries(product.uses)) {
          const used = at(`use:${good}`) + need * units;
          const whole = wholeOf(used);
          carry[`use:${good}`] = used - whole;
          const shelf = shelves.get(good);
          if (whole > 0 && shelf !== undefined) line.cost += takeFrom(shelf, whole);
        }
      }
    }
    carry['work'] = Math.max(0, labour);
  }

  for (const shelf of shelves.values()) {
    const quantity = shelf.units + shelf.row.reserved;
    if (quantity === shelf.row.quantity) continue;
    const sold = shelf.row.cost_minor - unitCost(shelf.row) * BigInt(shelf.row.reserved);
    await trx
      .updateTable('stock_items')
      .set({
        quantity,
        cost_minor: shelf.row.cost_minor - (sold - shelf.cost),
        updated_at: deps.clock.now(),
      })
      .where('id', '=', shelf.row.id)
      .execute();
  }
  for (const offer of offers) {
    if (Math.abs(offer.appeal - offer.stored) < 0.001) continue;
    await trx
      .updateTable('branch_products')
      .set({ appeal: offer.appeal })
      .where('branch_id', '=', branch.id)
      .where('product_id', '=', offer.product.id)
      .execute();
  }
  const unit = { worldId: branch.world_id, companyId: company.id, branchId: branch.id };
  if (revenue > 0n) {
    await settle(trx, deps, {
      worldId: branch.world_id,
      kind: 'store_sales',
      dedupeKey: `sales:${branch.id}:${branch.ticked_through.toISOString()}`,
      currency: company.currency,
      from: { system: 'market' },
      to: firm(company.id),
      amountMinor: revenue,
      fromKind: 'store_sales',
      toKind: 'store_sales',
      subject: branch.name,
      occurredAt: end,
      metadata: { from: branch.ticked_through.toISOString(), to: end.toISOString() },
      fees: [{ amountMinor: direct, payer: 'to', to: 'market', entryKind: 'operating_cost' }],
    });
  }
  for (const [day, lines] of byDay) {
    let [sales, cogs, sold] = [0n, 0n, 0];
    for (const [productId, line] of lines) {
      sales += line.revenue;
      cogs += line.cost;
      sold += line.units;
      await trx
        .insertInto('branch_sales')
        .values({
          world_id: branch.world_id,
          branch_id: branch.id,
          product_id: productId,
          day_key: day,
          units: BigInt(line.units),
          revenue_minor: line.revenue,
          crowd_minor: line.revenue,
          cost_minor: line.cost,
          missed: BigInt(line.missed),
        })
        .onConflict((oc) =>
          oc.columns(['branch_id', 'product_id', 'day_key']).doUpdateSet((eb) => ({
            units: eb('branch_sales.units', '+', BigInt(line.units)),
            revenue_minor: eb('branch_sales.revenue_minor', '+', line.revenue),
            crowd_minor: eb('branch_sales.crowd_minor', '+', line.revenue),
            cost_minor: eb('branch_sales.cost_minor', '+', line.cost),
            missed: eb('branch_sales.missed', '+', BigInt(line.missed)),
          })),
        )
        .execute();
    }
    const noon = new Date(`${day}T12:00:00+03:00`);
    await book(trx, unit, noon, 'sales', sales, sold);
    await book(trx, unit, noon, 'cogs', -cogs);
  }
  await trx
    .updateTable('branches')
    .set({ ticked_through: end, carry: json(carry), updated_at: deps.clock.now() })
    .where('id', '=', branch.id)
    .execute();
  return changed;
}

/** بعد البيع: المدير يعيد الطلب، والمصنع يبيع إنتاجه بالجملة إن كان مفعّلاً. */
async function follow(trx: Trx, deps: Deps, company: CompanyRow, branch: BranchRow): Promise<void> {
  if (branch.auto_wholesale) {
    const items = await trx
      .selectFrom('stock_items')
      .selectAll()
      .where('branch_id', '=', branch.id)
      .where('quantity', '>', 0)
      .orderBy('id')
      .forUpdate()
      .execute();
    for (const item of items) {
      const units = item.quantity - item.reserved;
      if (units > 0 && recipeOf(item.good_id) !== undefined) {
        await sellGoods(
          trx,
          deps,
          company,
          branch,
          item,
          units,
          `auto:${branch.ticked_through.toISOString()}`,
        );
      }
    }
  }
  if (branch.auto_restock && branch.has_manager) await restock(trx, deps, company, branch);
}

const BATCH = 25;

export async function tickBranches(trx: Trx, deps: Deps): Promise<boolean> {
  const until = gridFloor(deps.clock.now());
  const rows = await trx
    .selectFrom('branches as b')
    .innerJoin('companies as c', 'c.id', 'b.company_id')
    .selectAll('b')
    .where('b.status', '=', 'open')
    .where('b.ticked_through', '<', until)
    .where('c.status', 'in', ['active', 'restructuring'])
    .orderBy('b.ticked_through')
    .orderBy('b.id')
    .limit(BATCH)
    .forUpdate('b')
    .skipLocked()
    .execute();
  for (const branch of rows) {
    const company = await trx
      .selectFrom('companies')
      .selectAll()
      .where('id', '=', branch.company_id)
      .executeTakeFirstOrThrow();
    const changed = await runBranch(trx, deps, company, branch, until);
    await follow(trx, deps, company, branch);
    if (changed) await tellCompany(trx, deps, branch.world_id, company.id);
  }
  return rows.length === BATCH;
}

/** يلحّق مبيعات كل فروع الشركة إلى لحظة محددة قبل إقفال يومها. */
export async function catchUp(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  until: Date,
): Promise<void> {
  const limit = gridFloor(until);
  for (;;) {
    const rows = await trx
      .selectFrom('branches')
      .selectAll()
      .where('company_id', '=', company.id)
      .where('status', '=', 'open')
      .where('ticked_through', '<', limit)
      .orderBy('id')
      .forUpdate()
      .execute();
    if (rows.length === 0) return;
    for (const branch of rows) await runBranch(trx, deps, company, branch, limit);
  }
}

/** فرع انتهى تجهيزه يفتح، ويبدأ عدّ مبيعاته من لحظة فتحه. */
export async function openPrepared(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('branches')
    .selectAll()
    .where('status', '=', 'preparing')
    .where('opens_at', '<=', now)
    .orderBy('opens_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const branch of rows) {
    await trx
      .updateTable('branches')
      .set({ status: 'open', ticked_through: gridFloor(branch.opens_at), updated_at: now })
      .where('id', '=', branch.id)
      .execute();
    await tellCompany(trx, deps, branch.world_id, branch.company_id);
  }
  return rows.length === BATCH;
}

/** أسعار البداية: المرجعي في المدينة اليوم. المصنع والمزرعة بيعهما جملة بلا رف. */
export function openingPrices(company: Pick<CompanyRow, 'sector'>, cityId: string, at: Date) {
  const { model, products } = SECTORS[company.sector];
  if (model === 'factory' || model === 'farm') return [];
  return products.flatMap((id) => {
    const product = productOf(id);
    if (product === undefined || product.pool === 0) return [];
    return [{ productId: id, priceMinor: referencePriceMinor(id, cityId, at) }];
  });
}

/** تكلفة وحدة تقريبية للعرض: من المخزون إن وجد، وإلا سعر المورد اليوم. */
export function costEstimate(
  product: ProductView,
  stock: ReadonlyMap<string, StockRow>,
  cityId: string,
  at: Date,
): bigint {
  const of = (goodId: string) => {
    const row = stock.get(goodId);
    if (row !== undefined && row.quantity > 0) return unitCost(row);
    const item = goodOf(goodId);
    return item === undefined ? 0n : wholesaleMinor(item, cityId, at);
  };
  if (product.kind === 'good') return of(product.id);
  return Object.entries(product.uses).reduce(
    (sum, [good, need]) => sum + BigInt(Math.round(Number(of(good)) * need)),
    directCostMinor(product.id, cityId, at),
  );
}
