/** لوحة الشركة ولوحة الفرع: قراءة فقط، وكل رقم من الدفاتر نفسها التي تُقفل عند 21:00. */
import type {
  BranchCardDto,
  BranchDetailsDto,
  ClaimDto,
  CompanyDetailsDto,
  EmployeeDto,
} from '@sumu/contracts';
import {
  CITIES,
  districtOf,
  goodOf,
  isCityId,
  localMinor,
  managerWage,
  MAX_LEVEL,
  MAX_RESEARCH,
  maxStaff,
  productName,
  productOf,
  qualityAfterResearch,
  RECIPES,
  referencePriceMinor,
  SECTORS,
  SHARE_LOT,
  sharePpm,
  shareValueMinor,
  staffNeeded,
  type WagesPolicy,
  wasteAfterResearch,
} from '@sumu/economy';
import type { DbOrTrx, Deps } from '../deps.ts';
import { type BookRow, booksOf, dayKey, pnl, type Pnl, pnlDto, recentDays } from './books.ts';
import { capacityPpm, costEstimate, managementOf, workersOf } from './branches.ts';
import { forecast, upgradePrice } from './branch-ops.ts';
import { claimLeft, openClaims } from './claims.ts';
import {
  access,
  type BranchRow,
  companyCard,
  type CompanyRow,
  equityOf,
  LIVE,
  proposalDto,
  shareholders,
  SYSTEM_INVESTORS,
} from './companies.ts';
import { listedStock } from './company-listing.ts';
import { nextDues } from './company-pay.ts';
import { mandateOf } from './company-payments.ts';
import { completedCourses, experienceOf } from './experience.ts';
import { knowHow, licencesOf, researchPrice, runDto } from './manufacturing.ts';
import { cardColumns, playerCard, type PlayerActor } from './players.ts';
import { conditionsOf, productivityOf } from './productivity.ts';
import { setting } from './settings.ts';
import { freeUnits, type StockRow, unitCost } from './stock.ts';
import { branchById, needsOf, shipmentDtos } from './supply.ts';
import { wholesalePrice } from './wholesale.ts';
import { presenceNow } from './work-record.ts';

const riyals = (minor: bigint) => Math.round(Math.abs(Number(minor)) / 100).toLocaleString('en-US');

/* ---------- قائمة الفروع ---------- */

const branchesOf = (db: DbOrTrx, companyId: string): Promise<BranchRow[]> =>
  db
    .selectFrom('branches')
    .selectAll()
    .where('company_id', '=', companyId)
    .where('status', '<>', 'closed')
    .orderBy('created_at')
    .execute();

/** أهم ما يحتاج تصرفاً في الفرع الآن. */
function alertOf(
  company: Pick<CompanyRow, 'sector'>,
  branch: BranchRow,
  stock: readonly Pick<StockRow, 'good_id' | 'quantity' | 'reserved'>[],
  crew: number,
): string | null {
  if (branch.status === 'preparing') return null;
  if (branch.status === 'paused') return 'الفرع موقف مؤقتاً';
  const { model } = SECTORS[company.sector];
  if (crew === 0) return 'ما فيه فريق يشتغل';
  if (crew < staffNeeded(SECTORS[company.sector], branch.level) / 2) return 'الفريق أقل من الحاجة';
  if (model === 'service' && needsOf(company).length === 0) return null;
  if (!stock.some((row) => row.quantity > row.reserved)) {
    return model === 'store' ? 'الرفوف فاضية، اطلب بضاعة' : 'المستودع فاضي، اطلب مواد';
  }
  return null;
}

async function branchCards(
  db: DbOrTrx,
  company: CompanyRow,
  branches: readonly BranchRow[],
  today: readonly BookRow[],
): Promise<BranchCardDto[]> {
  if (branches.length === 0) return [];
  const ids = branches.map((branch) => branch.id);
  const [stock, workers] = await Promise.all([
    db
      .selectFrom('stock_items')
      .select(['branch_id', 'good_id', 'quantity', 'reserved'])
      .where('branch_id', 'in', ids)
      .execute(),
    db
      .selectFrom('employment_contracts')
      .select((eb) => ['branch_id', eb.fn.countAll<bigint>().as('count')])
      .where('branch_id', 'in', ids)
      .where('status', '=', 'active')
      .groupBy('branch_id')
      .execute(),
  ]);
  return branches.map((branch) => {
    const place = districtOf(branch.district_id);
    const totals = pnl(today.filter((row) => row.unit_id === branch.id));
    const own = stock.filter((row) => row.branch_id === branch.id);
    const crew =
      branch.staff + Number(workers.find((row) => row.branch_id === branch.id)?.count ?? 0n);
    return {
      id: branch.id,
      name: branch.name,
      cityId: branch.city_id,
      cityName: cityName(branch.city_id),
      districtName: place?.name ?? '',
      level: branch.level,
      status: branch.status,
      opensAt: branch.opens_at.toISOString(),
      todaySalesMinor: totals.sales.toString(),
      todayProfitMinor: totals.net.toString(),
      stockUnits: own.reduce((sum, row) => sum + row.quantity, 0),
      alert: alertOf(company, branch, own, crew),
    };
  });
}

const cityName = (id: string) => (isCityId(id) ? CITIES[id].name : id);

/* ---------- تفسير تغيّر الربح ---------- */

const LINES: readonly { key: keyof Pnl; up: string; down: string }[] = [
  { key: 'sales', up: 'المبيعات زادت', down: 'المبيعات نزلت' },
  { key: 'cogs', up: 'تكلفة البضاعة نزلت', down: 'تكلفة البضاعة زادت' },
  { key: 'wages', up: 'الرواتب نزلت', down: 'الرواتب زادت' },
  { key: 'rent', up: 'الإيجار نزل', down: 'الإيجار زاد' },
  { key: 'utilities', up: 'المرافق نزلت', down: 'المرافق زادت' },
  { key: 'other', up: 'المصاريف الثانية نزلت', down: 'المصاريف الثانية زادت' },
];

/** يقارن آخر يومين مقفلين، ويسمي أكبر بند حرّك الربح. */
export function explain(before: Pnl, after: Pnl): string | null {
  if (before.units === 0n && before.net === 0n) return null;
  if (after.units === 0n && after.net === 0n) return null;
  const change = after.net - before.net;
  if (change === 0n) return 'ربح أمس مثل اللي قبله.';
  const reasons = LINES.map((line) => ({ line, by: after[line.key] - before[line.key] }))
    .filter(({ by }) => by !== 0n && by > 0n === change > 0n)
    .sort((a, b) => Number((b.by < 0n ? -b.by : b.by) - (a.by < 0n ? -a.by : a.by)));
  const head = `ربح أمس ${change > 0n ? 'زاد' : 'نزل'} ${riyals(change)} عن اللي قبله`;
  const [first] = reasons;
  if (first === undefined) return `${head}.`;
  return `${head}: ${first.by > 0n ? first.line.up : first.line.down} ${riyals(first.by)}.`;
}

/* ---------- لوحة الشركة ---------- */

export const claimDto = (row: Awaited<ReturnType<typeof openClaims>>[number]): ClaimDto => ({
  id: row.id,
  reference: row.reference,
  kind: row.kind,
  subject: row.subject,
  amountMinor: row.amount_minor.toString(),
  leftMinor: claimLeft(row).toString(),
  dueAt: row.due_at.toISOString(),
  createdAt: row.created_at.toISOString(),
});

function troubleOf(
  company: CompanyRow,
  claims: readonly Awaited<ReturnType<typeof openClaims>>[number][],
  policy: WagesPolicy,
): CompanyDetailsDto['trouble'] {
  if (company.trouble_since === null) return null;
  const wages = claims.filter((claim) => claim.kind === 'wages');
  const grace = wages.map((claim) => claim.due_at.getTime()).sort((a, b) => a - b)[0];
  return {
    since: company.trouble_since.toISOString(),
    stage:
      company.status === 'restructuring'
        ? 'restructuring'
        : grace === undefined
          ? 'covered'
          : 'grace',
    graceUntil: grace === undefined ? null : new Date(grace).toISOString(),
    bankruptcyAt: new Date(
      company.trouble_since.getTime() + policy.bankruptcyDays * 86_400_000,
    ).toISOString(),
  };
}

export async function companyDetails(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<CompanyDetailsDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const { company, permissions, shares } = await access(db, actor, id);
  const days = recentDays(now, 9);
  const [equity, books, branches, dues, claims, management, wagesPolicy, stock] = await Promise.all(
    [
      equityOf(db, company, now),
      booksOf(db, id, days),
      branchesOf(db, id),
      nextDues(db, deps, company),
      openClaims(db, id),
      managementOf(db, id),
      setting(db, 'wages.policy', now),
      listedStock(db, id),
    ],
  );
  const today = dayKey(now);
  const of = (day: string) => books.filter((row) => row.day_key === day);
  const todays = of(today);
  const week = days.slice(-7);
  const cards = await branchCards(db, company, branches, todays);
  const names = new Map(branches.map((branch) => [branch.id, branch.name]));
  const [holders, holdings, partners, roles, employees, jobs, proposals, research, licences] =
    await Promise.all([
      holderDtos(db, company, equity.net),
      holdingDtos(db, company, now),
      partnerDtos(db, id),
      roleDtos(db, id, names, now),
      employeeDtos(db, company, names, now),
      db
        .selectFrom('job_openings')
        .selectAll()
        .where('company_id', '=', id)
        .where('status', '=', 'open')
        .orderBy('created_at', 'desc')
        .execute(),
      db
        .selectFrom('company_proposals')
        .selectAll()
        .where('company_id', '=', id)
        .orderBy('created_at', 'desc')
        .limit(12)
        .execute(),
      researchDtos(db, company),
      licencesOf(db, id),
    ]);
  const own = await db
    .selectFrom('company_shares')
    .select(['shares', 'reserved'])
    .where('company_id', '=', id)
    .where('holder_kind', '=', 'character')
    .where('holder_id', '=', actor.characterId)
    .executeTakeFirst();
  const [before, after] = [pnl(of(days.at(-3) ?? '')), pnl(of(days.at(-2) ?? ''))];
  return {
    company: companyCard(company),
    bio: company.bio,
    serverTime: now.toISOString(),
    permissions: [...permissions],
    sharePpm: sharePpm(shares, company.total_shares),
    lots: {
      free: Number(((own?.shares ?? 0n) - (own?.reserved ?? 0n)) / SHARE_LOT),
      total: Number(company.total_shares / SHARE_LOT),
    },
    cashMinor: equity.cash.toString(),
    heldMinor: equity.held.toString(),
    equityMinor: equity.net.toString(),
    stock:
      stock === undefined || stock.status === 'delisted' || stock.status === 'cancelled'
        ? null
        : { id: stock.id, code: stock.code, status: stock.status },
    assets: {
      stockMinor: equity.stock.toString(),
      propertyMinor: equity.property.toString(),
      equipmentMinor: equity.equipment.toString(),
      vehiclesMinor: equity.vehicles.toString(),
      sharesMinor: equity.shares.toString(),
    },
    debtMinor: equity.debt.toString(),
    today: pnlDto(pnl(todays)),
    week: pnlDto(pnl(books.filter((row) => week.includes(row.day_key)))),
    days: week.map((day) => {
      const totals = pnl(of(day));
      return {
        day,
        salesMinor: totals.sales.toString(),
        costMinor: (totals.sales - totals.net).toString(),
        netMinor: totals.net.toString(),
      };
    }),
    explain: explain(before, after),
    nextDuesMinor: dues.totalMinor.toString(),
    nextDuesAt: dues.at.toISOString(),
    branches: cards,
    management: {
      branches: management.branches,
      capacity: management.capacity,
      factorPpm: Math.round(management.factor * 1_000_000),
    },
    holders,
    holdings,
    partners,
    roles,
    employees,
    jobs: jobs.map((row) => ({
      id: row.id,
      title: row.title,
      branch: row.branch_id === null ? null : (names.get(row.branch_id) ?? null),
      dailyWageMinor: row.daily_wage_minor.toString(),
      seats: row.seats,
      filled: row.filled,
      shift: [row.shift_start, row.shift_end],
    })),
    claims: claims.map(claimDto),
    trouble: troubleOf(company, claims, wagesPolicy.value),
    proposals: await Promise.all(
      proposals.map((row) => proposalDto(db, deps, actor, company, row)),
    ),
    research,
    licences,
  };
}

async function holdingDtos(
  db: DbOrTrx,
  parent: CompanyRow,
  now: Date,
): Promise<CompanyDetailsDto['holdings']> {
  const rows = await db
    .selectFrom('company_shares as s')
    .innerJoin('companies as c', 'c.id', 's.company_id')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .selectAll('c')
    .select(['cities.name_ar as city_name', 's.shares as own_shares', 's.reserved as own_reserved'])
    .where('s.holder_kind', '=', 'company')
    .where('s.holder_id', '=', parent.id)
    .where('s.shares', '>', 0n)
    .where('c.status', 'in', LIVE)
    .orderBy('c.created_at')
    .execute();
  return Promise.all(
    rows.map(async (row) => {
      const { net } = await equityOf(db, row, now);
      return {
        company: companyCard(row),
        sharePpm: sharePpm(row.own_shares, row.total_shares),
        valueMinor: shareValueMinor(net, row.own_shares, row.total_shares).toString(),
        lots: {
          free: Number((row.own_shares - row.own_reserved) / SHARE_LOT),
          total: Number(row.total_shares / SHARE_LOT),
        },
      };
    }),
  );
}

async function holderDtos(
  db: DbOrTrx,
  company: CompanyRow,
  net: bigint,
): Promise<CompanyDetailsDto['holders']> {
  const rows = await shareholders(db, company.id);
  const system = { name: SYSTEM_INVESTORS, public_no: '' };
  const ids = (kind: string) =>
    rows.filter((row) => row.holder_kind === kind).map((row) => row.holder_id);
  const [people, firms] = await Promise.all([
    ids('character').length === 0
      ? []
      : db
          .selectFrom('characters')
          .select(['id', 'display_name as name', 'public_no'])
          .where('id', 'in', ids('character'))
          .execute(),
    ids('company').length === 0
      ? []
      : db
          .selectFrom('companies')
          .select(['id', 'name', 'public_no'])
          .where('id', 'in', ids('company'))
          .execute(),
  ]);
  const known = new Map([...people, ...firms].map((row) => [row.id, row]));
  return rows
    .toSorted((a, b) => (a.shares > b.shares ? -1 : 1))
    .map((row) => {
      const holder = row.holder_kind === 'system' ? system : known.get(row.holder_id);
      return {
        name: holder?.name ?? '',
        kind: row.holder_kind,
        companyId: row.holder_kind === 'company' ? row.holder_id : null,
        publicNo: holder?.public_no ?? '',
        sharePpm: sharePpm(row.shares, company.total_shares),
        valueMinor: shareValueMinor(net, row.shares, company.total_shares).toString(),
      };
    });
}

async function partnerDtos(db: DbOrTrx, id: string): Promise<CompanyDetailsDto['partners']> {
  const rows = await db
    .selectFrom('company_partners as p')
    .innerJoin('characters as c', 'c.id', 'p.character_id')
    .select(['c.display_name', 'p.status', 'p.shares', 'p.contribution_minor'])
    .where('p.company_id', '=', id)
    .orderBy('p.created_at')
    .execute();
  return rows.map((row) => ({
    name: row.display_name,
    status: row.status,
    sharePpm: Number(row.shares),
    contributionMinor: row.contribution_minor.toString(),
  }));
}

async function roleDtos(
  db: DbOrTrx,
  id: string,
  names: ReadonlyMap<string, string>,
  now: Date,
): Promise<CompanyDetailsDto['roles']> {
  const { value: limits } = await setting(db, 'company.transfer_limits', now);
  const rows = await db
    .selectFrom('company_roles as r')
    .innerJoin('characters as c', 'c.id', 'r.character_id')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .select(['r.role', 'r.branch_id', 'r.daily_limit_minor', ...cardColumns])
    .where('r.company_id', '=', id)
    .orderBy('r.created_at')
    .execute();
  return rows.map((row) => ({
    player: playerCard(row),
    role: row.role,
    branch: row.branch_id === null ? null : (names.get(row.branch_id) ?? null),
    mandateMinor: mandateOf(row, limits)?.toString() ?? null,
  }));
}

async function employeeDtos(
  db: DbOrTrx,
  company: CompanyRow,
  names: ReadonlyMap<string, string>,
  now: Date,
): Promise<EmployeeDto[]> {
  const contracts = await db
    .selectFrom('employment_contracts')
    .selectAll()
    .where('company_id', '=', company.id)
    .where('status', '=', 'active')
    .orderBy('created_at')
    .execute();
  const presence = await presenceNow(db, contracts, now);
  const list: EmployeeDto[] = [];
  for (const contract of contracts) {
    const [player, points, done, conditions] = await Promise.all([
      db
        .selectFrom('characters as c')
        .innerJoin('cities', 'cities.id', 'c.city_id')
        .select(cardColumns)
        .where('c.id', '=', contract.character_id)
        .executeTakeFirstOrThrow(),
      experienceOf(db, contract.character_id),
      completedCourses(db, contract.character_id),
      conditionsOf(db, contract, now),
    ]);
    list.push({
      contractId: contract.id,
      player: playerCard(player),
      title: contract.job_title,
      branch: contract.branch_id === null ? null : (names.get(contract.branch_id) ?? null),
      dailyWageMinor: contract.daily_wage_minor.toString(),
      paidDays: contract.paid_days,
      productivityPpm: productivityOf(contract, points, done, 0, conditions).awayPpm,
      today: presence.get(contract.id) ?? 'present',
      startsAt: contract.starts_at.toISOString(),
    });
  }
  return list;
}

/** وصفات النشاط ومستوى تطوير كل وحدة. المتجر والخدمة بلا وصفات. */
async function researchDtos(
  db: DbOrTrx,
  company: CompanyRow,
): Promise<CompanyDetailsDto['research']> {
  const sector = SECTORS[company.sector];
  if (company.form === 'holding' || (sector.model !== 'factory' && sector.model !== 'farm')) {
    return [];
  }
  const own = await db
    .selectFrom('company_research')
    .select(['recipe', 'level'])
    .where('company_id', '=', company.id)
    .execute();
  return RECIPES.filter((recipe) => recipe.model === sector.model).map((recipe) => {
    const level = own.find((row) => row.recipe === recipe.output)?.level ?? 0;
    return {
      recipe: recipe.output,
      name: productName(recipe.output),
      level,
      max: MAX_RESEARCH,
      priceMinor:
        level >= MAX_RESEARCH ? null : researchPrice(recipe, level + 1, company.city_id).toString(),
      wastePct: wasteAfterResearch(recipe, level),
      quality: qualityAfterResearch(level),
    };
  });
}

/* ---------- لوحة الفرع ---------- */

export async function branchDetails(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<BranchDetailsDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const branch = await branchById(db, actor.worldId, id);
  const { company, permissions } = await access(db, actor, branch.company_id);
  const sector = SECTORS[company.sector];
  const days = recentDays(now, 7);
  const today = dayKey(now);
  const [
    books,
    products,
    stock,
    sales,
    workers,
    management,
    runs,
    incoming,
    siblings,
    premises,
    policy,
  ] = await Promise.all([
    booksOf(db, company.id, days),
    db.selectFrom('branch_products').selectAll().where('branch_id', '=', id).execute(),
    db.selectFrom('stock_items').selectAll().where('branch_id', '=', id).execute(),
    db
      .selectFrom('branch_sales')
      .selectAll()
      .where('branch_id', '=', id)
      .where('day_key', '=', today)
      .execute(),
    workersOf(db, id, now),
    managementOf(db, company.id),
    db
      .selectFrom('production_runs')
      .selectAll()
      .where('branch_id', '=', id)
      .orderBy('created_at', 'desc')
      .limit(12)
      .execute(),
    db
      .selectFrom('shipments')
      .selectAll()
      .where('buyer_branch', '=', id)
      .orderBy((eb) => eb.case().when('status', 'in', ['transit', 'arrived']).then(0).else(1).end())
      .orderBy('created_at', 'desc')
      .limit(12)
      .execute(),
    db
      .selectFrom('branches')
      .select(['id', 'name'])
      .where('company_id', '=', company.id)
      .where('id', '<>', id)
      .where('status', 'in', ['open', 'paused'])
      .orderBy('created_at')
      .execute(),
    premisesOf(db, branch),
    setting(db, 'company.policy', now),
  ]);
  const own = books.filter((row) => row.unit_id === id);
  const shelves = new Map(stock.map((row) => [row.good_id, row]));
  const place = districtOf(branch.district_id);
  const price = branch.status === 'closed' ? null : upgradePrice(company, branch);
  const rent = premises.kind === 'market' ? null : premises.rentMinor;
  const look = (level: number) =>
    forecast(db, company, now, {
      districtId: branch.district_id,
      level,
      rentMinor: rent,
      extraBranches: 0,
      except: id,
    });
  const items = await Promise.all(
    stock
      .filter((row) => row.quantity > 0)
      .map(async (row) => ({
        id: row.id,
        goodId: row.good_id,
        name: productName(row.good_id),
        unit: goodOf(row.good_id)?.unit ?? '',
        quantity: row.quantity,
        reserved: row.reserved,
        unitCostMinor: unitCost(row).toString(),
        valueMinor: row.cost_minor.toString(),
        quality: row.quality,
        wholesaleMinor: (
          await wholesalePrice(db, branch.world_id, branch.city_id, row.good_id, now)
        ).toString(),
      })),
  );
  const scrap = (branch.equipment_minor * BigInt(policy.value.equipmentResaleBps)) / 10_000n;
  return {
    id,
    company: companyCard(company),
    serverTime: now.toISOString(),
    permissions: [...permissions],
    name: branch.name,
    cityName: cityName(branch.city_id),
    districtId: branch.district_id,
    districtName: place?.name ?? '',
    model: sector.model,
    level: branch.level,
    maxLevel: MAX_LEVEL,
    status: branch.status,
    opensAt: branch.opens_at.toISOString(),
    hours: [branch.open_hour, branch.close_hour],
    staff: branch.staff,
    staffNeeded: staffNeeded(sector, branch.level),
    staffMax: maxStaff(sector, branch.level),
    staffWageMinor: localMinor(sector.wage, branch.city_id).toString(),
    hasManager: branch.has_manager,
    managerWageMinor: localMinor(managerWage(sector), branch.city_id).toString(),
    capacityPpm: capacityPpm(company, branch, workers, management),
    quality: branch.quality,
    reputation: branch.reputation,
    autoWholesale: branch.auto_wholesale,
    autoRestock: branch.auto_restock,
    premises: { ...premises, rentMinor: premises.rentMinor.toString() },
    today: pnlDto(pnl(own.filter((row) => row.day_key === today))),
    week: pnlDto(pnl(own)),
    products: products
      .flatMap((row): BranchDetailsDto['products'] => {
        const product = productOf(row.product_id);
        if (product === undefined) return [];
        const sold = sales.find((line) => line.product_id === row.product_id);
        const shelf = shelves.get(row.product_id);
        return [
          {
            productId: row.product_id,
            name: product.name,
            unit: product.unit,
            kind: product.kind,
            active: row.active,
            priceMinor: row.price_minor.toString(),
            referenceMinor: referencePriceMinor(row.product_id, branch.city_id, now).toString(),
            unitCostMinor: costEstimate(product, shelves, branch.city_id, now).toString(),
            stock: product.kind === 'good' ? (shelf === undefined ? 0 : freeUnits(shelf)) : null,
            soldToday: Number(sold?.units ?? 0n),
            revenueTodayMinor: (sold?.revenue_minor ?? 0n).toString(),
            missedToday: Number(sold?.missed ?? 0n),
          },
        ];
      })
      .sort(
        (a, b) =>
          Number(BigInt(b.revenueTodayMinor) - BigInt(a.revenueTodayMinor)) ||
          sector.products.indexOf(a.productId) - sector.products.indexOf(b.productId),
      ),
    stock: items.sort((a, b) => Number(BigInt(b.valueMinor) - BigInt(a.valueMinor))),
    needs: needsOf(company).flatMap((goodId) => {
      const item = goodOf(goodId);
      return item === undefined ? [] : [{ goodId, name: item.name, unit: item.unit }];
    }),
    shipments: await shipmentDtos(
      db,
      incoming,
      {
        characterId: actor.characterId,
        companies: new Set(permissions.has('manage') ? [company.id] : []),
      },
      now,
    ),
    runs: runs.map(runDto),
    recipes: await recipeDtos(db, company, branch, shelves),
    lines: branch.level,
    upgrade:
      price === null
        ? null
        : {
            priceMinor: price.toString(),
            now: await look(branch.level),
            next: await look(branch.level + 1),
          },
    closeValueMinor: items
      .reduce((sum, item) => sum + BigInt(item.wholesaleMinor) * BigInt(item.quantity), scrap)
      .toString(),
    siblings: siblings.map((row) => ({ id: row.id, name: row.name })),
    alert: alertOf(company, branch, stock, branch.staff + workers.length),
  };
}

async function premisesOf(db: DbOrTrx, branch: BranchRow) {
  if (branch.property_id !== null) {
    const row = await db
      .selectFrom('properties')
      .select('title')
      .where('id', '=', branch.property_id)
      .executeTakeFirst();
    return { kind: 'owned' as const, label: row?.title ?? 'ملك الشركة', rentMinor: 0n };
  }
  if (branch.lease_id !== null) {
    const row = await db
      .selectFrom('leases as l')
      .innerJoin('properties as p', 'p.id', 'l.property_id')
      .select(['p.title', 'l.rent_minor'])
      .where('l.id', '=', branch.lease_id)
      .where('l.status', '=', 'active')
      .executeTakeFirst();
    if (row !== undefined) {
      return { kind: 'leased' as const, label: row.title, rentMinor: row.rent_minor };
    }
  }
  return { kind: 'market' as const, label: 'إيجار من السوق', rentMinor: branch.rent_minor };
}

async function recipeDtos(
  db: DbOrTrx,
  company: CompanyRow,
  branch: BranchRow,
  shelves: ReadonlyMap<string, StockRow>,
): Promise<BranchDetailsDto['recipes']> {
  const { model } = SECTORS[company.sector];
  if (model !== 'factory' && model !== 'farm') return [];
  return Promise.all(
    RECIPES.filter((recipe) => recipe.model === model).map(async (recipe) => {
      const { output } = recipe;
      const skill = await knowHow(db, company.id, output);
      return {
        id: output,
        name: productName(output),
        units: recipe.units,
        minutes: recipe.minutes,
        runningMinor: localMinor(recipe.running, branch.city_id).toString(),
        wastePct: wasteAfterResearch(recipe, skill.level),
        research: skill.level,
        licenceId: skill.licence?.id ?? null,
        inputs: Object.entries(recipe.inputs).map(([goodId, need]) => {
          const row = shelves.get(goodId);
          return {
            goodId,
            name: productName(goodId),
            unit: goodOf(goodId)?.unit ?? '',
            need,
            stock: row === undefined ? 0 : freeUnits(row),
          };
        }),
      };
    }),
  );
}
