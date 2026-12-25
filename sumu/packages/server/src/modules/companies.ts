/**
 * الشركات (القسم 19): التأسيس بالتوقيعات، والملكية بأجزاء دقيقة، والصلاحيات المفصولة، وقرارات الملاك.
 *
 * التأسيس يُفعَّل مرة واحدة بعد توقيع كل الشركاء، وفي معاملة واحدة: تُلتقط حجوزاتهم وتودع في خزينة
 * الشركة وتوزع الحصص. أي اعتذار يفك كل الحجوزات ولا يترك أثراً.
 */
import type {
  CompanyCardDto,
  CompanyInviteDto,
  CompanyPermission,
  MyCompanyDto,
  ProposalDto,
} from '@sumu/contracts';
import {
  allocateByWeights,
  cityCurrency,
  cityOfVehicle,
  convertMinor,
  districtOf,
  EXCHANGES,
  goodIndex,
  goodOf,
  isSectorId,
  lastDailyOccurrence,
  localMinor,
  offerShares,
  SECTORS,
  SHARE_SCALE,
  sharePpm,
  sharesForRaise,
  shareValueMinor,
  wholesaleMinor,
  toRiyals,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { CompanyRole, HolderKind, PartyKind, ProposalKind } from '../db/economy-tables.ts';
import { attempt, lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { json, transact, violatedConstraint } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, randomDigits } from '../util/ids.ts';
import { isReservedName, searchKey } from '../util/text.ts';
import { book, booksOf, dayKey, pnl } from './books.ts';
import { listedStock, listing, type OfferTerms } from './company-listing.ts';
import { closeCompany, mergeCompany, nextDues } from './company-pay.ts';
import { emit, notify } from './events.ts';
import { registerWealthSource, tally } from './finance.ts';
import { once } from './idempotency.ts';
import { closeHold, openLedgerAccount, placeHold } from './ledger.ts';
import { headline } from './news.ts';
import { accountOf, audienceOf, character, company as firm, settle } from './party.ts';
import { payClock } from './payroll.ts';
import { characterByPublicNo, type PlayerActor } from './players.ts';
import { buildingSpends, marketValueOf, type PropertyRow } from './property-value.ts';
import { setting } from './settings.ts';
import { vehicleValue } from './vehicle-value.ts';

export type CompanyRow = Selectable<DB['companies']>;
export type BranchRow = Selectable<DB['branches']>;

export const LIVE = ['active', 'restructuring'] as const;
export const isLive = (company: Pick<CompanyRow, 'status'>) =>
  company.status === 'active' || company.status === 'restructuring';

export const companyCard = (row: CompanyRow & { city_name: string }): CompanyCardDto => ({
  id: row.id,
  publicNo: row.public_no,
  name: row.name,
  form: row.form,
  sector: row.sector,
  sectorName: row.form === 'holding' ? 'قابضة' : SECTORS[row.sector].name,
  cityName: row.city_name,
  logo: row.logo,
  colour: row.colour,
  status: row.status,
  reputation: row.reputation,
  currency: row.currency,
});

export const companyRows = (db: DbOrTrx, worldId: string) =>
  db
    .selectFrom('companies as c')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .selectAll('c')
    .select('cities.name_ar as city_name')
    .where('c.world_id', '=', worldId);

export const companyById = async (db: DbOrTrx, worldId: string, id: string) =>
  found(await companyRows(db, worldId).where('c.id', '=', id).executeTakeFirst());

/* ---------- الصلاحيات ---------- */

const ALL: readonly CompanyPermission[] = ['view', 'manage', 'money', 'people', 'own'];
const OF_ROLE: Readonly<Record<CompanyRole, readonly CompanyPermission[]>> = {
  ceo: ['view', 'manage', 'money', 'people'],
  accountant: ['view', 'money'],
  branch_manager: ['view', 'manage'],
  auditor: ['view'],
};

export interface Access {
  readonly company: CompanyRow & { city_name: string };
  readonly role: MyCompanyDto['role'];
  readonly permissions: ReadonlySet<CompanyPermission>;
  /** حصة اللاعب المباشرة. */
  readonly shares: bigint;
  /** مدير فرع محصور في فرعه. */
  readonly branchId: string | null;
}

/** من يملك أكثر من النصف يسيطر، مباشرة أو عبر شركة يسيطر عليها. */
export async function controls(
  db: DbOrTrx,
  characterId: string,
  companyId: string,
  depth = 0,
): Promise<boolean> {
  const [target, holders] = await Promise.all([
    db
      .selectFrom('companies')
      .select('total_shares')
      .where('id', '=', companyId)
      .executeTakeFirst(),
    db.selectFrom('company_shares').selectAll().where('company_id', '=', companyId).execute(),
  ]);
  if (target === undefined) return false;
  let held = 0n;
  for (const holder of holders) {
    if (holder.holder_kind === 'character') {
      if (holder.holder_id === characterId) held += holder.shares;
    } else if (holder.holder_kind === 'system') {
      continue;
    } else if (depth < 4 && (await controls(db, characterId, holder.holder_id, depth + 1))) {
      held += holder.shares;
    }
  }
  return held * 2n > target.total_shares;
}

export async function access(
  db: DbOrTrx,
  actor: PlayerActor,
  companyId: string,
  need: CompanyPermission = 'view',
  branchId?: string,
): Promise<Access> {
  const company = await companyById(db, actor.worldId, companyId);
  const [own, role, controlling, partner, majority] = await Promise.all([
    db
      .selectFrom('company_shares')
      .select('shares')
      .where('company_id', '=', companyId)
      .where('holder_kind', '=', 'character')
      .where('holder_id', '=', actor.characterId)
      .executeTakeFirst(),
    db
      .selectFrom('company_roles')
      .selectAll()
      .where('company_id', '=', companyId)
      .where('character_id', '=', actor.characterId)
      .executeTakeFirst(),
    controls(db, actor.characterId, companyId),
    db
      .selectFrom('company_partners')
      .select('status')
      .where('company_id', '=', companyId)
      .where('character_id', '=', actor.characterId)
      .executeTakeFirst(),
    db
      .selectFrom('company_shares')
      .select('shares')
      .where('company_id', '=', companyId)
      .orderBy('shares', 'desc')
      .limit(1)
      .executeTakeFirst(),
  ]);
  const shares = own?.shares ?? 0n;
  const ceo = await db
    .selectFrom('company_roles')
    .select('character_id')
    .where('company_id', '=', companyId)
    .where('role', '=', 'ceo')
    .executeTakeFirst();
  const permissions = new Set<CompanyPermission>();
  let label: MyCompanyDto['role'] = 'partner';
  if (controlling || (company.status === 'draft' && company.founder_id === actor.characterId)) {
    for (const permission of ALL) permissions.add(permission);
    label = 'owner';
  } else {
    if (shares > 0n || partner !== undefined) permissions.add('view');
    if (role !== undefined) {
      for (const permission of OF_ROLE[role.role]) permissions.add(permission);
      label = role.role;
    } else if (
      // بلا مالك أغلبية ولا مدير تنفيذي، المؤسس يدير الأعمال اليومية.
      shares > 0n &&
      ceo === undefined &&
      company.founder_id === actor.characterId &&
      (majority?.shares ?? 0n) * 2n <= company.total_shares
    ) {
      for (const permission of OF_ROLE.ceo) permissions.add(permission);
      label = 'ceo';
    }
  }
  const limited = label === 'branch_manager' ? (role?.branch_id ?? null) : null;
  if (!permissions.has('view')) throw new AppError('NOT_FOUND');
  if (
    !permissions.has(need) ||
    (limited !== null && need !== 'view' && branchId !== undefined && branchId !== limited) ||
    (limited !== null && need !== 'view' && branchId === undefined)
  ) {
    throw new AppError('FORBIDDEN');
  }
  return { company, role: label, permissions, shares, branchId: limited };
}

export function requireLive(company: CompanyRow): void {
  if (!isLive(company)) throw new AppError('COMPANY_INACTIVE');
}

/** الذمم المفتوحة توقف التوسع والتوظيف وتوزيع الأرباح (القسم 15). */
export async function requireClean(db: DbOrTrx, companyId: string): Promise<void> {
  const open = await db
    .selectFrom('company_claims')
    .select('id')
    .where('company_id', '=', companyId)
    .where('status', '=', 'open')
    .limit(1)
    .executeTakeFirst();
  if (open !== undefined) throw new AppError('COMPANY_BLOCKED');
}

/* ---------- حقوق الملكية ---------- */

export interface Equity {
  readonly cash: bigint;
  readonly held: bigint;
  readonly stock: bigint;
  readonly property: bigint;
  readonly equipment: bigint;
  /** المركبات والطائرات المملوكة، وتأمين المستأجرة اللي يرجع. */
  readonly vehicles: bigint;
  readonly shares: bigint;
  readonly debt: bigint;
  readonly net: bigint;
}

/**
 * صافي قيمة الشركة. المخزون بأقل من التكلفة وسعر الجملة، والتجهيزات بقيمة بيعها، والعقار بقيمته،
 * وحصص الشركات التابعة بقيمتها الدفترية، وأسهم السوق بآخر سعر. الذمم المفتوحة تُطرح.
 */
export async function equitiesOf(
  db: DbOrTrx,
  companies: readonly CompanyRow[],
  now: Date,
  depth = 0,
): Promise<Map<string, Equity>> {
  if (companies.length === 0) return new Map();
  const ids = [...new Set(companies.map(({ id }) => id))];
  const currencies = new Map(companies.map(({ id, currency }) => [id, currency]));
  const currencyIn = (id: string) => found(currencies.get(id));
  const [
    ledgers,
    stock,
    branches,
    properties,
    building,
    vehicles,
    deposits,
    claims,
    loans,
    holdings,
    traded,
    policy,
  ] = await Promise.all([
    db
      .selectFrom('ledger_accounts')
      .select(['id', 'balance_minor', 'held_minor'])
      .where(
        'id',
        'in',
        companies.map((row) => row.ledger_account_id),
      )
      .execute(),
    db
      .selectFrom('stock_items as s')
      .innerJoin('branches as b', 'b.id', 's.branch_id')
      .select(['s.company_id', 's.good_id', 's.quantity', 's.cost_minor', 'b.city_id'])
      .where('s.company_id', 'in', ids)
      .where('s.quantity', '>', 0)
      .execute(),
    db
      .selectFrom('branches')
      .select(['company_id', 'equipment_minor'])
      .where('company_id', 'in', ids)
      .where('status', '<>', 'closed')
      .execute(),
    db
      .selectFrom('properties')
      .selectAll()
      .where('owner_kind', '=', 'company')
      .where('owner_id', 'in', ids)
      .execute(),
    buildingSpends(db, 'company', ids),
    db
      .selectFrom('vehicles')
      .selectAll()
      .where('owner_kind', '=', 'company')
      .where('owner_id', 'in', ids)
      .execute(),
    db
      .selectFrom('airline_planes as p')
      .innerJoin('airlines as a', 'a.id', 'p.airline_id')
      .select(['a.company_id', 'p.deposit_minor'])
      .where('a.company_id', 'in', ids)
      .where('p.status', '=', 'active')
      .where('p.deposit_minor', '>', 0n)
      .execute(),
    db
      .selectFrom('company_claims')
      .select(['company_id', 'amount_minor', 'paid_minor'])
      .where('company_id', 'in', ids)
      .where('status', '=', 'open')
      .execute(),
    db
      .selectFrom('loans')
      .select(['borrower_id', 'principal_minor', 'paid_principal'])
      .where('borrower_kind', '=', 'company')
      .where('borrower_id', 'in', ids)
      .where('status', 'not in', ['closed', 'written_off'])
      .execute(),
    depth < 4
      ? db
          .selectFrom('company_shares as s')
          .innerJoin('companies as c', 'c.id', 's.company_id')
          .selectAll('c')
          .select(['s.shares as own_shares', 's.holder_id as parent_id'])
          .where('s.holder_kind', '=', 'company')
          .where('s.holder_id', 'in', ids)
          .where('c.status', 'in', LIVE)
          .execute()
      : [],
    db
      .selectFrom('stock_positions as p')
      .innerJoin('stocks as s', 's.id', 'p.stock_id')
      .select(['p.holder_id', 'p.shares', 's.last_minor', 's.prev_close_minor', 's.exchange_id'])
      .where('p.holder_kind', '=', 'company')
      .where('p.holder_id', 'in', ids)
      .execute(),
    setting(db, 'company.policy', now),
  ]);
  const inner = await equitiesOf(db, holdings, now, depth + 1);
  const cash = new Map(ledgers.map((row) => [row.id, row]));
  const goods = tally(
    stock,
    (row) => row.company_id,
    (row) => {
      const item = goodOf(row.good_id);
      if (item === undefined) return 0n;
      const market = wholesaleMinor(item, row.city_id, now) * BigInt(row.quantity);
      return market < row.cost_minor ? market : row.cost_minor;
    },
  );
  const equipment = tally(
    branches,
    (row) => row.company_id,
    (row) => row.equipment_minor,
  );
  const property = tally(
    building,
    (row) => row.owner_id,
    (row) => convertMinor(row.paid_minor, row.currency, currencyIn(row.owner_id), now),
  );
  tally(
    properties,
    (row) => row.owner_id ?? '',
    (row) => marketValueOf(row as PropertyRow, now),
    property,
  );
  const fleet = tally(
    deposits,
    (row) => row.company_id ?? '',
    (row) => row.deposit_minor,
  );
  tally(
    vehicles,
    (row) => row.owner_id ?? '',
    (row) =>
      convertMinor(
        vehicleValue(row, now),
        cityCurrency(cityOfVehicle(row.city_id)),
        currencyIn(row.owner_id ?? ''),
        now,
      ),
    fleet,
  );
  const debt = tally(
    claims,
    (row) => row.company_id,
    (row) => row.amount_minor - row.paid_minor,
  );
  tally(
    loans,
    (row) => row.borrower_id,
    (row) => row.principal_minor - row.paid_principal,
    debt,
  );
  const shares = tally(
    traded,
    (row) => row.holder_id,
    (row) =>
      convertMinor(
        (row.last_minor ?? row.prev_close_minor) * row.shares,
        EXCHANGES[row.exchange_id].currency,
        currencyIn(row.holder_id),
        now,
      ),
  );
  tally(
    holdings,
    (row) => row.parent_id,
    (row) => shareValueMinor(found(inner.get(row.id)).net, row.own_shares, row.total_shares),
    shares,
  );
  return new Map(
    companies.map((company) => {
      const { id } = company;
      const ledger = found(cash.get(company.ledger_account_id));
      const parts = {
        cash: ledger.balance_minor,
        stock: goods.get(id) ?? 0n,
        property: property.get(id) ?? 0n,
        equipment: ((equipment.get(id) ?? 0n) * BigInt(policy.value.equipmentResaleBps)) / 10_000n,
        vehicles: fleet.get(id) ?? 0n,
        shares: shares.get(id) ?? 0n,
        debt: debt.get(id) ?? 0n,
      };
      const { cash: money, stock: held, debt: owed, ...rest } = parts;
      const net =
        money + held + rest.property + rest.equipment + rest.vehicles + rest.shares - owed;
      return [id, { ...parts, held: ledger.held_minor, net }];
    }),
  );
}

export const equityOf = async (db: DbOrTrx, company: CompanyRow, now: Date): Promise<Equity> =>
  found((await equitiesOf(db, [company], now)).get(company.id));

registerWealthSource(async (db, owners, now) => {
  const rows = await db
    .selectFrom('company_shares as s')
    .innerJoin('companies as c', 'c.id', 's.company_id')
    .selectAll('c')
    .select(['s.shares as own_shares', 's.holder_id as owner_id'])
    .where('s.holder_kind', '=', 'character')
    .where('s.holder_id', 'in', owners)
    .where('c.status', 'in', LIVE)
    .execute();
  const equities = await equitiesOf(db, rows, now);
  return {
    kind: 'companies',
    assets: tally(
      rows,
      (row) => row.owner_id,
      (row) =>
        toRiyals(
          shareValueMinor(found(equities.get(row.id)).net, row.own_shares, row.total_shares),
          row.currency,
          now,
        ),
    ),
  };
});

/* ---------- التأسيس ---------- */

export interface FoundInput {
  readonly name: string;
  readonly sector: string;
  readonly form: CompanyRow['form'];
  readonly logo: string;
  readonly colour: string;
  readonly bio: string;
  readonly contributionMinor: string;
  readonly sharePpm: number;
  readonly partners: readonly { publicNo: string; sharePpm: number; contributionMinor: string }[];
}

const MAX_COMPANIES = 12;

async function insertCompany(
  trx: Trx,
  deps: Deps,
  values: Omit<
    Parameters<ReturnType<typeof trx.insertInto<'companies'>>['values']>[0] & object,
    'public_no'
  >,
): Promise<void> {
  try {
    await trx
      .insertInto('companies')
      .values({ ...values, public_no: `10${randomDigits(deps.random, 8)}` } as never)
      .execute();
  } catch (error) {
    if (violatedConstraint(error) === 'companies_name') throw new AppError('NAME_TAKEN');
    throw error;
  }
}

export async function foundCompany(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: FoundInput,
): Promise<CompanyCardDto> {
  if (isReservedName(input.name)) throw new AppError('NAME_NOT_ALLOWED');
  if (!isSectorId(input.sector)) throw new AppError('VALIDATION', { field: 'sector' });
  const { sector } = input;
  const total = input.partners.reduce((sum, partner) => sum + partner.sharePpm, input.sharePpm);
  if (BigInt(total) !== SHARE_SCALE) throw new AppError('SHARES_MISMATCH', { total });
  if ((input.form === 'sole') !== (input.partners.length === 0) && input.form === 'sole') {
    throw new AppError('SHARES_MISMATCH', { total });
  }
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'company.found',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      const { value: policy } = await setting(trx, 'company.policy', now);
      const mine = await trx
        .selectFrom('companies')
        .select((eb) => eb.fn.countAll<bigint>().as('count'))
        .where('founder_id', '=', actor.characterId)
        .where('status', 'in', ['draft', ...LIVE])
        .executeTakeFirstOrThrow();
      if (Number(mine.count) >= MAX_COMPANIES) {
        throw new AppError('LIMIT_REACHED', { max: MAX_COMPANIES });
      }
      const founder = await trx
        .selectFrom('characters')
        .innerJoin('cities', 'cities.id', 'characters.city_id')
        .innerJoin('countries', 'countries.code', 'cities.country_code')
        .select(['characters.display_name', 'cities.id as city_id', 'countries.currency'])
        .where('characters.id', '=', actor.characterId)
        .executeTakeFirstOrThrow();
      const partners: { id: string; shares: bigint; contribution: bigint }[] = [];
      for (const partner of input.partners) {
        const target = found(await characterByPublicNo(trx, actor.worldId, partner.publicNo));
        if (target.id === actor.characterId || partners.some((item) => item.id === target.id)) {
          throw new AppError('VALIDATION', { field: 'partners' });
        }
        partners.push({
          id: target.id,
          shares: BigInt(partner.sharePpm),
          contribution: BigInt(partner.contributionMinor),
        });
      }
      const contribution = BigInt(input.contributionMinor);
      const capital = partners.reduce((sum, partner) => sum + partner.contribution, contribution);
      const licence =
        input.form === 'holding' ? 0n : localMinor(SECTORS[sector].licenceFee, founder.city_id);
      const minimum = BigInt(policy.minCapitalMinor) + licence;
      if (capital < minimum) {
        throw new AppError('AMOUNT_TOO_SMALL', { minMinor: minimum.toString() });
      }
      const companyId = newId(deps);
      const clock = await payClock(trx, now);
      await insertCompany(trx, deps, {
        id: companyId,
        world_id: actor.worldId,
        name: input.name,
        search_name: searchKey(input.name),
        bio: input.bio,
        form: input.form,
        sector,
        city_id: founder.city_id,
        currency: founder.currency,
        logo: input.logo,
        colour: input.colour.toUpperCase(),
        status: 'draft',
        ledger_account_id: await openLedgerAccount(
          trx,
          deps,
          actor.worldId,
          'company',
          founder.currency,
        ),
        founder_id: actor.characterId,
        capital_minor: capital,
        settled_through: lastDailyOccurrence(now, clock.at, clock.zone),
        draft_expires_at: new Date(now.getTime() + policy.draftHours * 3_600_000),
        created_at: now,
        updated_at: now,
      });
      const expiresAt = new Date(now.getTime() + policy.draftHours * 3_600_000);
      const own = await accountOf(
        trx,
        actor.worldId,
        character(actor.characterId),
        founder.currency,
      );
      const holdId = await placeHold(trx, deps, {
        worldId: actor.worldId,
        accountId: own.ledgerId,
        amountMinor: contribution,
        reason: 'company_capital',
        sourceKey: `capital:${companyId}:${actor.characterId}`,
        expiresAt,
      });
      await trx
        .insertInto('company_partners')
        .values([
          {
            id: newId(deps),
            world_id: actor.worldId,
            company_id: companyId,
            character_id: actor.characterId,
            shares: BigInt(input.sharePpm),
            contribution_minor: contribution,
            status: 'signed',
            hold_id: holdId,
            signed_at: now,
            created_at: now,
          },
          ...partners.map((partner) => ({
            id: newId(deps),
            world_id: actor.worldId,
            company_id: companyId,
            character_id: partner.id,
            shares: partner.shares,
            contribution_minor: partner.contribution,
            status: 'invited' as const,
            hold_id: null,
            signed_at: null,
            created_at: now,
          })),
        ])
        .execute();
      if (partners.length === 0) await activate(trx, deps, companyId);
      for (const partner of partners) {
        await notify(trx, deps, {
          worldId: actor.worldId,
          characterId: partner.id,
          eventKey: `partner:${companyId}`,
          kind: 'partner_invite',
          subject: `${founder.display_name} في ${input.name}`,
          amountMinor: partner.contribution,
          currency: founder.currency,
          link: { type: 'module', id: 'company_hub', ref: companyId },
        });
      }
      await emit(trx, deps, actor.worldId, [
        {
          characterId: actor.characterId,
          types: ['balance', 'company', 'notification'],
        },
        ...partners.map((partner) => ({
          characterId: partner.id,
          types: ['company', 'notification'] as const,
        })),
      ]);
      return { id: companyId };
    },
  );
  return companyCard(await companyById(deps.db, actor.worldId, id));
}

/** تفعيل العقد بعد آخر توقيع: مال وحصص ورخصة في معاملة واحدة. */
async function activate(trx: Trx, deps: Deps, companyId: string): Promise<void> {
  const now = deps.clock.now();
  const company = await trx
    .selectFrom('companies')
    .selectAll()
    .where('id', '=', companyId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  invariant(company.status === 'draft', 'company is already active');
  const partners = await trx
    .selectFrom('company_partners')
    .selectAll()
    .where('company_id', '=', companyId)
    .orderBy('character_id')
    .execute();
  for (const partner of partners) {
    invariant(partner.status === 'signed' && partner.hold_id !== null, 'partner has not signed');
    await closeHold(trx, deps, partner.hold_id, 'captured');
    await settle(trx, deps, {
      worldId: company.world_id,
      kind: 'company_capital',
      dedupeKey: `capital:${companyId}:${partner.character_id}`,
      currency: company.currency,
      from: character(partner.character_id),
      to: firm(companyId),
      amountMinor: partner.contribution_minor,
      fromKind: 'company_capital',
      toKind: 'company_capital',
      subject: company.name,
    });
    await trx
      .insertInto('company_shares')
      .values({
        world_id: company.world_id,
        company_id: companyId,
        holder_kind: 'character',
        holder_id: partner.character_id,
        shares: partner.shares,
        cost_minor: partner.contribution_minor,
        updated_at: now,
      })
      .execute();
  }
  await trx
    .updateTable('companies')
    .set({ status: 'active', activated_at: now, draft_expires_at: null, updated_at: now })
    .where('id', '=', companyId)
    .execute();
  const sector = SECTORS[company.sector];
  const licence = company.form === 'holding' ? 0n : localMinor(sector.licenceFee, company.city_id);
  if (licence > 0n) {
    await settle(trx, deps, {
      worldId: company.world_id,
      kind: 'licence_fee',
      dedupeKey: `licence:${companyId}`,
      currency: company.currency,
      from: firm(companyId),
      to: { system: 'treasury' },
      amountMinor: licence,
      fromKind: 'government_fee',
      toKind: 'government_fee',
      subject: sector.licence,
    });
    await book(
      trx,
      { worldId: company.world_id, companyId, branchId: null },
      now,
      'fees',
      -licence,
    );
  }
  for (const partner of partners) {
    await notify(trx, deps, {
      worldId: company.world_id,
      characterId: partner.character_id,
      eventKey: `company-active:${companyId}`,
      kind: 'company_active',
      subject: company.name,
      link: { type: 'module', id: 'company_hub', ref: companyId },
    });
  }
  await headline(trx, deps, {
    worldId: company.world_id,
    topic: 'company',
    cityId: company.city_id,
    title: `انطلقت شركة ${company.name}`,
    body:
      company.form === 'holding'
        ? 'شركة قابضة جديدة دخلت السوق.'
        : `شركة جديدة في قطاع ${sector.name} فتحت أبوابها.`,
    link: { type: 'module', id: 'community', ref: `company:${companyId}` },
    sourceKey: `company:${companyId}:active`,
    at: now,
  });
}

/** يلغي تأسيساً لم يكتمل ويفك كل حجوزاته. */
async function dropDraft(trx: Trx, deps: Deps, company: CompanyRow, reason: string): Promise<void> {
  const now = deps.clock.now();
  const partners = await trx
    .selectFrom('company_partners')
    .selectAll()
    .where('company_id', '=', company.id)
    .forUpdate()
    .execute();
  for (const partner of partners) {
    if (partner.hold_id !== null) await closeHold(trx, deps, partner.hold_id, 'released');
  }
  await trx
    .updateTable('company_partners')
    .set({ status: 'cancelled' })
    .where('company_id', '=', company.id)
    .where('status', 'in', ['invited', 'signed'])
    .execute();
  await trx
    .updateTable('companies')
    .set({ status: 'closed', closed_at: now, updated_at: now })
    .where('id', '=', company.id)
    .execute();
  for (const partner of partners.filter((row) => row.status === 'signed')) {
    await notify(trx, deps, {
      worldId: company.world_id,
      characterId: partner.character_id,
      eventKey: `company-dropped:${company.id}`,
      kind: 'offer_rejected',
      subject: `تأسيس ${company.name}: ${reason}`,
    });
  }
  await emit(
    trx,
    deps,
    company.world_id,
    partners.map((partner) => ({
      characterId: partner.character_id,
      types: ['balance', 'company', 'notification'] as const,
    })),
  );
}

export async function answerInvite(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  companyId: string,
  accept: boolean,
): Promise<CompanyCardDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'company.sign',
      key,
      request: { companyId, accept },
    },
    async (trx) => {
      await lockFor(trx, 'company', companyId);
      const company = await companyById(trx, actor.worldId, companyId);
      const partner = found(
        await trx
          .selectFrom('company_partners')
          .selectAll()
          .where('company_id', '=', companyId)
          .where('character_id', '=', actor.characterId)
          .forUpdate()
          .executeTakeFirst(),
      );
      if (company.status !== 'draft' || partner.status !== 'invited') {
        throw new AppError('STAGE_PASSED');
      }
      const now = deps.clock.now();
      if (company.draft_expires_at !== null && company.draft_expires_at <= now) {
        throw new AppError('OFFER_EXPIRED');
      }
      if (!accept) {
        await trx
          .updateTable('company_partners')
          .set({ status: 'declined' })
          .where('id', '=', partner.id)
          .execute();
        await dropDraft(trx, deps, company, 'اعتذر أحد الشركاء');
        return {};
      }
      const own = await accountOf(
        trx,
        actor.worldId,
        character(actor.characterId),
        company.currency,
      );
      const holdId = await placeHold(trx, deps, {
        worldId: actor.worldId,
        accountId: own.ledgerId,
        amountMinor: partner.contribution_minor,
        reason: 'company_capital',
        sourceKey: `capital:${companyId}:${actor.characterId}`,
        expiresAt: company.draft_expires_at ?? now,
      });
      await trx
        .updateTable('company_partners')
        .set({ status: 'signed', signed_at: now, hold_id: holdId })
        .where('id', '=', partner.id)
        .execute();
      const waiting = await trx
        .selectFrom('company_partners')
        .select('id')
        .where('company_id', '=', companyId)
        .where('status', '<>', 'signed')
        .limit(1)
        .executeTakeFirst();
      if (waiting === undefined) await activate(trx, deps, companyId);
      const everyone = await trx
        .selectFrom('company_partners')
        .select('character_id')
        .where('company_id', '=', companyId)
        .execute();
      await emit(
        trx,
        deps,
        actor.worldId,
        everyone.map((row) => ({
          characterId: row.character_id,
          types: ['balance', 'company', 'notification'] as const,
        })),
      );
      return {};
    },
  );
  return companyCard(await companyById(deps.db, actor.worldId, companyId));
}

export async function cancelDraft(
  deps: Deps,
  actor: PlayerActor,
  companyId: string,
): Promise<void> {
  await transact(deps, async (trx) => {
    await lockFor(trx, 'company', companyId);
    const company = await companyById(trx, actor.worldId, companyId);
    if (company.founder_id !== actor.characterId) throw new AppError('NOT_FOUND');
    if (company.status !== 'draft') throw new AppError('STAGE_PASSED');
    await dropDraft(trx, deps, company, 'ألغاه المؤسس');
  });
}

export async function expireDrafts(trx: Trx, deps: Deps): Promise<boolean> {
  const rows = await trx
    .selectFrom('companies')
    .selectAll()
    .where('status', '=', 'draft')
    .where('draft_expires_at', '<=', deps.clock.now())
    .limit(20)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) await dropDraft(trx, deps, row, 'انتهت مهلة التوقيع');
  return rows.length === 20;
}

/* ---------- القوائم ---------- */

export async function companies(
  deps: Deps,
  actor: PlayerActor,
): Promise<{ companies: MyCompanyDto[]; invites: CompanyInviteDto[] }> {
  const { db } = deps;
  const now = deps.clock.now();
  const [held, roles, invited, drafts] = await Promise.all([
    db
      .selectFrom('company_shares')
      .select('company_id')
      .where('holder_kind', '=', 'character')
      .where('holder_id', '=', actor.characterId)
      .execute(),
    db
      .selectFrom('company_roles')
      .select('company_id')
      .where('character_id', '=', actor.characterId)
      .execute(),
    db
      .selectFrom('company_partners as p')
      .innerJoin('companies as c', 'c.id', 'p.company_id')
      .innerJoin('characters as f', 'f.id', 'c.founder_id')
      .select(['p.company_id', 'p.shares', 'p.contribution_minor', 'f.display_name'])
      .where('p.character_id', '=', actor.characterId)
      .where('p.status', '=', 'invited')
      .where('c.status', '=', 'draft')
      .execute(),
    db
      .selectFrom('company_partners as p')
      .innerJoin('companies as c', 'c.id', 'p.company_id')
      .select('p.company_id')
      .where('p.character_id', '=', actor.characterId)
      .where('p.status', '=', 'signed')
      .where('c.status', '=', 'draft')
      .execute(),
  ]);
  const ids = new Set([...held, ...roles, ...drafts].map((row) => row.company_id));
  // الشركات التابعة تحت سيطرة شركة أملكها تظهر معها.
  let frontier = [...ids];
  for (let depth = 0; depth < 4 && frontier.length > 0; depth += 1) {
    const below = await db
      .selectFrom('company_shares')
      .select('company_id')
      .where('holder_kind', '=', 'company')
      .where('holder_id', 'in', frontier)
      .execute();
    frontier = [];
    for (const { company_id: id } of below) {
      if (!ids.has(id) && (await controls(db, actor.characterId, id))) {
        ids.add(id);
        frontier.push(id);
      }
    }
  }
  const list: MyCompanyDto[] = [];
  const today = dayKey(now);
  for (const id of ids) {
    const view = await access(db, actor, id);
    const { status, closed_at: closedAt } = view.company;
    if (status === 'closed' || status === 'merged') continue;
    // المفلسة تبقى ظاهرة أسبوع عشان يعرف مالكها وش صار.
    if (closedAt !== null && now.getTime() - closedAt.getTime() > 7 * 86_400_000) continue;
    const [ledger, books, branches, claim] = await Promise.all([
      db
        .selectFrom('ledger_accounts')
        .select('balance_minor')
        .where('id', '=', view.company.ledger_account_id)
        .executeTakeFirstOrThrow(),
      booksOf(db, id, [today]),
      db
        .selectFrom('branches')
        .select((eb) => eb.fn.countAll<bigint>().as('count'))
        .where('company_id', '=', id)
        .where('status', '<>', 'closed')
        .executeTakeFirstOrThrow(),
      db
        .selectFrom('company_claims')
        .select('kind')
        .where('company_id', '=', id)
        .where('status', '=', 'open')
        .orderBy('priority')
        .limit(1)
        .executeTakeFirst(),
    ]);
    const totals = pnl(books);
    list.push({
      ...companyCard(view.company),
      sharePpm: sharePpm(view.shares, view.company.total_shares),
      role: view.role,
      cashMinor: ledger.balance_minor.toString(),
      todaySalesMinor: totals.sales.toString(),
      todayProfitMinor: totals.net.toString(),
      branches: Number(branches.count),
      alert:
        status === 'draft'
          ? 'بانتظار توقيع الشركاء'
          : status === 'bankrupt'
            ? 'أُعلن إفلاسها وتصفّت أصولها'
            : claim !== undefined
              ? 'عليها ذمم ما انسددت'
              : Number(branches.count) === 0 && view.company.form !== 'holding'
                ? 'افتح أول فرع عشان تبدأ تبيع'
                : null,
    });
  }
  list.sort((a, b) => (BigInt(a.cashMinor) < BigInt(b.cashMinor) ? 1 : -1));
  const invites = [];
  for (const row of invited) {
    const company = await companyById(db, actor.worldId, row.company_id);
    invites.push({
      company: companyCard(company),
      founder: row.display_name,
      sharePpm: Number(row.shares),
      contributionMinor: row.contribution_minor.toString(),
      capitalMinor: company.capital_minor.toString(),
      expiresAt: company.draft_expires_at?.toISOString() ?? null,
    });
  }
  return { companies: list, invites };
}

export async function findCompanies(
  deps: Deps,
  actor: PlayerActor,
  q: string,
): Promise<CompanyCardDto[]> {
  const text = searchKey(q);
  if (text.length < 2) return [];
  const rows = await companyRows(deps.db, actor.worldId)
    .where('c.status', 'in', LIVE)
    .where((eb) =>
      eb.or([
        eb('c.public_no', '=', text),
        eb('c.search_name', 'like', `%${text.replace(/[%_\\]/g, '')}%`),
      ]),
    )
    .orderBy('c.name')
    .limit(20)
    .execute();
  return rows.map(companyCard);
}

export async function updateCompany(
  deps: Deps,
  actor: PlayerActor,
  companyId: string,
  input: {
    bio?: string | undefined;
    logo?: string | undefined;
    colour?: string | undefined;
  },
): Promise<CompanyCardDto> {
  await transact(deps, async (trx) => {
    await access(trx, actor, companyId, 'people');
    await trx
      .updateTable('companies')
      .set({
        ...(input.bio === undefined ? {} : { bio: input.bio }),
        ...(input.logo === undefined ? {} : { logo: input.logo }),
        ...(input.colour === undefined ? {} : { colour: input.colour.toUpperCase() }),
        updated_at: deps.clock.now(),
      })
      .where('id', '=', companyId)
      .execute();
    await tellCompany(trx, deps, actor.worldId, companyId);
  });
  return companyCard(await companyById(deps.db, actor.worldId, companyId));
}

/** حدث تحديث لكل ملاك الشركة وأصحاب الأدوار فيها. */
export async function tellCompany(
  trx: Trx,
  deps: Deps,
  worldId: string,
  companyId: string,
  also: readonly {
    characterId: string;
    types: readonly ('balance' | 'notification' | 'career')[];
  }[] = [],
): Promise<void> {
  const merged = new Map<string, Set<'company' | 'balance' | 'notification' | 'career'>>();
  for (const id of await audienceOf(trx, companyId)) merged.set(id, new Set(['company']));
  for (const { characterId, types } of also) {
    const known = merged.get(characterId) ?? new Set(['company'] as const);
    for (const type of types) (known as Set<string>).add(type);
    merged.set(characterId, known as Set<'company'>);
  }
  await emit(
    trx,
    deps,
    worldId,
    [...merged].map(([characterId, types]) => ({ characterId, types: [...types] })),
  );
}

/* ---------- الأدوار ---------- */

export async function setRole(
  deps: Deps,
  actor: PlayerActor,
  companyId: string,
  input: { publicNo: string; role: CompanyRole | null; branchId?: string | undefined },
): Promise<void> {
  await transact(deps, async (trx) => {
    await lockFor(trx, 'company', companyId);
    const { company, permissions } = await access(trx, actor, companyId, 'people');
    requireLive(company);
    // تعيين المدير التنفيذي قرار ملاك، ومن يملك الأغلبية يقدر يقرره وحده.
    if (input.role === 'ceo' && !permissions.has('own')) throw new AppError('FORBIDDEN');
    const target = found(await characterByPublicNo(trx, actor.worldId, input.publicNo));
    await assignRole(trx, deps, company, target.id, input.role, input.branchId ?? null);
    await tellCompany(trx, deps, actor.worldId, companyId, [
      { characterId: target.id, types: ['notification'] },
    ]);
  });
}

async function assignRole(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  characterId: string,
  role: CompanyRole | null,
  branchId: string | null,
): Promise<void> {
  if (role === 'branch_manager') {
    found(
      await trx
        .selectFrom('branches')
        .select('id')
        .where('id', '=', branchId ?? '')
        .where('company_id', '=', company.id)
        .where('status', '<>', 'closed')
        .executeTakeFirst(),
    );
  }
  await trx
    .deleteFrom('company_roles')
    .where('company_id', '=', company.id)
    .where((eb) =>
      eb.or([
        eb('character_id', '=', characterId),
        // مدير تنفيذي واحد.
        ...(role === 'ceo' ? [eb('role', '=', 'ceo')] : []),
      ]),
    )
    .execute();
  if (role === null) return;
  await trx
    .insertInto('company_roles')
    .values({
      world_id: company.world_id,
      company_id: company.id,
      character_id: characterId,
      role,
      branch_id: role === 'branch_manager' ? branchId : null,
      created_at: deps.clock.now(),
    })
    .execute();
  await notify(trx, deps, {
    worldId: company.world_id,
    characterId,
    eventKey: `role:${company.id}:${characterId}:${role}:${deps.clock.now().getTime()}`,
    kind: 'employee_joined',
    subject: `دورك في ${company.name}`,
    link: { type: 'module', id: 'company_hub', ref: company.id },
  });
}

/* ---------- رأس المال والقرارات ---------- */

export async function injectCapital(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  companyId: string,
  amountMinor: bigint,
): Promise<{ entryId: string; balanceMinor: string }> {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'company.inject',
      key,
      request: { companyId, amount: amountMinor.toString() },
    },
    async (trx) => {
      await lockFor(trx, 'company', companyId);
      const { company, shares } = await access(trx, actor, companyId, 'own');
      requireLive(company);
      // مع وجود شركاء، الضخ يكون بزيادة رأس مال معلنة حتى لا تتغير حصة أحد بلا علمه.
      if (shares !== company.total_shares) throw new AppError('FORBIDDEN');
      const moved = await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'company_capital',
        dedupeKey: `inject:${companyId}:${key}`,
        currency: company.currency,
        from: character(actor.characterId),
        to: firm(companyId),
        amountMinor,
        fromKind: 'company_capital',
        toKind: 'company_capital',
        subject: company.name,
      });
      await trx
        .updateTable('companies')
        .set((eb) => ({ capital_minor: eb('capital_minor', '+', amountMinor) }))
        .where('id', '=', companyId)
        .execute();
      await trx
        .updateTable('company_shares')
        .set((eb) => ({ cost_minor: eb('cost_minor', '+', amountMinor) }))
        .where('company_id', '=', companyId)
        .where('holder_id', '=', actor.characterId)
        .execute();
      await tellCompany(trx, deps, actor.worldId, companyId, [
        { characterId: actor.characterId, types: ['balance'] },
      ]);
      return {
        entryId: moved.fromEntry.id,
        balanceMinor: moved.fromEntry.balanceMinor.toString(),
      };
    },
  );
}

type ProposalRow = Selectable<DB['company_proposals']>;

export type ProposalInput =
  | { readonly kind: 'dividend' | 'raise'; readonly amountMinor: string }
  | { readonly kind: 'close' }
  | { readonly kind: 'ipo'; readonly offerBps: number; readonly priceMinor: string }
  | { readonly kind: 'merge'; readonly intoId: string }
  | { readonly kind: 'ceo'; readonly publicNo: string | null };

const holdersOf = (db: DbOrTrx, companyId: string) =>
  db
    .selectFrom('company_shares as s')
    .leftJoin('characters as p', (join) =>
      join.onRef('p.id', '=', 's.holder_id').on('s.holder_kind', '=', 'character'),
    )
    .leftJoin('companies as c', (join) =>
      join.onRef('c.id', '=', 's.holder_id').on('s.holder_kind', '=', 'company'),
    )
    .select(['s.holder_kind', 's.holder_id', 's.shares', 's.cost_minor'])
    .select((eb) => [
      eb.fn.coalesce('p.display_name', 'c.name').as('name'),
      eb.fn.coalesce('p.public_no', 'c.public_no').as('public_no'),
    ])
    .where('s.company_id', '=', companyId)
    .orderBy('s.shares', 'desc')
    .orderBy('s.holder_id')
    .execute();

export const shareholders = holdersOf;

/** مستثمرو السوق ملاك بلا صوت، فأسهمهم خارج نصاب القرارات العادية. */
export const SYSTEM_INVESTORS = 'مستثمرو السوق';
const holderName = (holder: Awaited<ReturnType<typeof holdersOf>>[number]) =>
  holder.name ?? (holder.holder_kind === 'system' ? SYSTEM_INVESTORS : 'مساهم');

/** ما يساويه القرار من الأصوات. الإقفال والاندماج والطرح تحتاج أغلبية كل الأسهم المصدرة. */
function quorumOf(
  company: Pick<CompanyRow, 'total_shares'>,
  kind: ProposalKind,
  holders: readonly { holder_kind: HolderKind; shares: bigint }[],
): bigint {
  if (kind === 'close' || kind === 'merge' || kind === 'ipo') return company.total_shares;
  const silent = holders.reduce(
    (sum, holder) => sum + (holder.holder_kind === 'system' ? holder.shares : 0n),
    0n,
  );
  return company.total_shares - silent;
}

/** الأسهم الجديدة مقابل زيادة رأس المال: المدرجة بسعر السوق، وغيرها بصافي قيمتها. */
async function freshShares(
  db: DbOrTrx,
  company: CompanyRow,
  amountMinor: bigint,
  now: Date,
): Promise<bigint> {
  const stock = await listedStock(db, company.id);
  if (stock !== undefined) return amountMinor / (stock.last_minor ?? stock.prev_close_minor);
  const equity = await equityOf(db, company, now);
  return sharesForRaise(amountMinor, equity.net, company.total_shares);
}

async function titleOf(db: DbOrTrx, row: ProposalRow): Promise<string> {
  switch (row.kind) {
    case 'dividend':
      return 'توزيع أرباح';
    case 'raise':
      return 'زيادة رأس المال';
    case 'close':
      return 'إقفال الشركة وتصفيتها';
    case 'merge': {
      const into = await db
        .selectFrom('companies')
        .select('name')
        .where('id', '=', row.payload['intoId'] ?? '')
        .executeTakeFirst();
      return `اندماج في ${into?.name ?? 'شركة ثانية'}`;
    }
    case 'ceo':
      return row.payload['name'] === undefined
        ? 'إعفاء المدير التنفيذي'
        : `تعيين ${row.payload['name']} مديراً تنفيذياً`;
    case 'ipo':
      return 'طرح أسهم الشركة للاكتتاب';
  }
}

const riyals = (minor: bigint) => (Number(minor) / 100).toLocaleString('en-US');

/** أثر القرار على كل حامل حصة، يُحسب من الوضع الحالي. */
async function effectsOf(
  db: DbOrTrx,
  company: CompanyRow,
  row: ProposalRow,
  now: Date,
): Promise<ProposalDto['effects']> {
  const holders = await holdersOf(db, company.id);
  if (holders.length === 0) return [];
  const name = holderName;
  if (row.kind === 'dividend') {
    const parts = allocateByWeights(
      BigInt(row.payload['amountMinor'] ?? '0'),
      holders.map((holder) => holder.shares),
    );
    return holders.map((holder, index) => ({
      name: name(holder),
      text: `ياخذ ${riyals(parts[index] ?? 0n)}`,
    }));
  }
  if (row.kind === 'raise') {
    const fresh = await freshShares(db, company, BigInt(row.payload['amountMinor'] ?? '0'), now);
    const total = company.total_shares + fresh;
    return holders.map((holder) => {
      const own = holder.shares + (holder.holder_id === row.proposer_id ? fresh : 0n);
      const pct = (value: number) => (value / 10_000).toFixed(2);
      return {
        name: name(holder),
        text: `من ${pct(sharePpm(holder.shares, company.total_shares))}% إلى ${pct(sharePpm(own, total))}%`,
      };
    });
  }
  if (row.kind === 'ipo') {
    const total =
      company.total_shares +
      offerShares(company.total_shares, Number(row.payload['offerBps'] ?? '0'));
    const pct = (value: number) => (value / 10_000).toFixed(2);
    return holders.map((holder) => ({
      name: name(holder),
      text: `من ${pct(sharePpm(holder.shares, company.total_shares))}% إلى ${pct(sharePpm(holder.shares, total))}% إذا انباع كل الطرح`,
    }));
  }
  if (row.kind === 'close') {
    const equity = await equityOf(db, company, now);
    return holders.map((holder) => ({
      name: name(holder),
      text: `ياخذ تقريباً ${riyals(shareValueMinor(equity.net, holder.shares, company.total_shares))}`,
    }));
  }
  return [];
}

export async function proposalDto(
  db: DbOrTrx,
  deps: Deps,
  actor: PlayerActor,
  company: CompanyRow,
  row: ProposalRow,
): Promise<ProposalDto> {
  const [votes, holders] = await Promise.all([
    db.selectFrom('company_votes').selectAll().where('proposal_id', '=', row.id).execute(),
    holdersOf(db, company.id),
  ]);
  const quorum = quorumOf(company, row.kind, holders);
  const total = (approve: boolean) =>
    votes.filter((vote) => vote.approve === approve).reduce((sum, vote) => sum + vote.shares, 0n);
  return {
    id: row.id,
    kind: row.kind,
    title: await titleOf(db, row),
    effects: row.status === 'open' ? await effectsOf(db, company, row, deps.clock.now()) : [],
    status: row.status,
    approvePpm: sharePpm(total(true), quorum),
    rejectPpm: sharePpm(total(false), quorum),
    myVote: votes.find((vote) => vote.holder_id === actor.characterId)?.approve ?? null,
    result: row.result,
    closesAt: row.closes_at.toISOString(),
  };
}

export async function propose(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  companyId: string,
  input: ProposalInput,
): Promise<ProposalDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'company.propose',
      key,
      request: { companyId, input },
    },
    async (trx) => {
      await lockFor(trx, 'company', companyId);
      const view = await access(trx, actor, companyId);
      const { company } = view;
      requireLive(company);
      if (view.shares === 0n && !view.permissions.has('own')) throw new AppError('FORBIDDEN');
      const now = deps.clock.now();
      const { value: policy } = await setting(trx, 'company.policy', now);
      const closesAt = new Date(now.getTime() + policy.proposalHours * 3_600_000);
      const payload: Record<string, string> = {};
      let holdId: string | null = null;
      const proposalId = newId(deps);
      const kind: ProposalKind = input.kind;
      // أثناء الاكتتاب ثابتة شروط الشركة اللي اكتتب الناس عليها، إلا تعيين المدير.
      if (input.kind !== 'ceo' && (await listedStock(trx, companyId))?.status === 'offering') {
        throw new AppError('OFFER_OPEN');
      }
      if (input.kind === 'ipo') {
        payload['offerBps'] = String(input.offerBps);
        payload['priceMinor'] = input.priceMinor;
        await listing().check(trx, deps, company, offerTerms(payload));
      } else if (input.kind === 'dividend') {
        payload['amountMinor'] = input.amountMinor;
        await requireClean(trx, companyId);
        await checkDividend(trx, deps, company, BigInt(input.amountMinor));
      } else if (input.kind === 'raise') {
        payload['amountMinor'] = input.amountMinor;
        const own = await accountOf(
          trx,
          actor.worldId,
          character(actor.characterId),
          company.currency,
        );
        holdId = await placeHold(trx, deps, {
          worldId: actor.worldId,
          accountId: own.ledgerId,
          amountMinor: BigInt(input.amountMinor),
          reason: 'company_capital',
          sourceKey: `raise:${proposalId}`,
          expiresAt: closesAt,
        });
      } else if (input.kind === 'merge') {
        payload['intoId'] = input.intoId;
      } else if (input.kind === 'ceo' && input.publicNo !== null) {
        const target = found(await characterByPublicNo(trx, actor.worldId, input.publicNo));
        payload['characterId'] = target.id;
        payload['name'] = target.display_name;
      }
      await trx
        .insertInto('company_proposals')
        .values({
          id: proposalId,
          world_id: actor.worldId,
          company_id: companyId,
          kind,
          payload: json(payload),
          proposer_id: actor.characterId,
          hold_id: holdId,
          closes_at: closesAt,
          created_at: now,
        })
        .execute();
      await castVote(trx, deps, actor, company, proposalId, true);
      for (const holder of await holdersOf(trx, companyId)) {
        if (holder.holder_kind !== 'character' || holder.holder_id === actor.characterId) continue;
        await notify(trx, deps, {
          worldId: actor.worldId,
          characterId: holder.holder_id,
          eventKey: `proposal:${proposalId}`,
          kind: 'partner_invite',
          subject: `تصويت في ${company.name}`,
          link: { type: 'module', id: 'company_hub', ref: companyId },
        });
      }
      await tellCompany(trx, deps, actor.worldId, companyId, [
        { characterId: actor.characterId, types: ['balance', 'notification'] },
      ]);
      return { id: proposalId };
    },
  );
  return ownProposal(deps, actor, id);
}

async function ownProposal(deps: Deps, actor: PlayerActor, id: string): Promise<ProposalDto> {
  const row = found(
    await deps.db
      .selectFrom('company_proposals')
      .selectAll()
      .where('id', '=', id)
      .where('world_id', '=', actor.worldId)
      .executeTakeFirst(),
  );
  const company = await companyById(deps.db, actor.worldId, row.company_id);
  return proposalDto(deps.db, deps, actor, company, row);
}

/** لا توزيع يمس مستحقات اليوم القادم. */
async function checkDividend(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  amountMinor: bigint,
): Promise<void> {
  const [account, dues] = await Promise.all([
    accountOf(trx, company.world_id, firm(company.id)),
    nextDues(trx, deps, company),
  ]);
  const free = account.availableMinor - dues.totalMinor;
  if (free < amountMinor) {
    throw new AppError('INSUFFICIENT_FUNDS', {
      availableMinor: (free > 0n ? free : 0n).toString(),
      reservedMinor: dues.totalMinor.toString(),
    });
  }
}

/** يسجل صوت اللاعب وأصوات الشركات التي يسيطر عليها، وينفذ القرار لحظة حسمه. */
async function castVote(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  company: CompanyRow,
  proposalId: string,
  approve: boolean,
): Promise<void> {
  const row = await trx
    .selectFrom('company_proposals')
    .selectAll()
    .where('id', '=', proposalId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (row.status !== 'open') throw new AppError('STAGE_PASSED');
  const holders = await holdersOf(trx, company.id);
  const mine: { kind: PartyKind; id: string; shares: bigint }[] = [];
  for (const holder of holders) {
    if (holder.holder_kind === 'system') continue;
    const own =
      holder.holder_kind === 'character'
        ? holder.holder_id === actor.characterId
        : await controls(trx, actor.characterId, holder.holder_id);
    if (own) mine.push({ kind: holder.holder_kind, id: holder.holder_id, shares: holder.shares });
  }
  if (mine.length === 0) throw new AppError('FORBIDDEN');
  const now = deps.clock.now();
  await trx
    .insertInto('company_votes')
    .values(
      mine.map((holder) => ({
        world_id: company.world_id,
        proposal_id: proposalId,
        holder_kind: holder.kind,
        holder_id: holder.id,
        shares: holder.shares,
        approve,
        created_at: now,
      })),
    )
    .onConflict((oc) =>
      oc
        .columns(['proposal_id', 'holder_kind', 'holder_id'])
        .doUpdateSet((eb) => ({ approve, shares: eb.ref('excluded.shares') })),
    )
    .execute();
  const votes = await trx
    .selectFrom('company_votes')
    .selectAll()
    .where('proposal_id', '=', proposalId)
    .execute();
  const sum = (value: boolean) =>
    votes.filter((vote) => vote.approve === value).reduce((acc, vote) => acc + vote.shares, 0n);
  const quorum = quorumOf(company, row.kind, holders);
  if (sum(true) * 2n > quorum) await execute(trx, deps, company, row);
  else if (sum(false) * 2n >= quorum) {
    await finish(trx, deps, row, 'rejected', 'رفضه أغلب الملاك');
  }
}

async function finish(
  trx: Trx,
  deps: Deps,
  row: ProposalRow,
  status: 'done' | 'rejected' | 'failed' | 'cancelled',
  result: string,
): Promise<void> {
  if (row.hold_id !== null) {
    await closeHold(trx, deps, row.hold_id, status === 'done' ? 'captured' : 'released');
  }
  await trx
    .updateTable('company_proposals')
    .set({ status, result, decided_at: deps.clock.now() })
    .where('id', '=', row.id)
    .execute();
}

const offerTerms = (payload: Readonly<Record<string, string>>): OfferTerms => ({
  offerBps: Number(payload['offerBps'] ?? '0'),
  priceMinor: BigInt(payload['priceMinor'] ?? '0'),
});

async function execute(trx: Trx, deps: Deps, company: CompanyRow, row: ProposalRow): Promise<void> {
  const now = deps.clock.now();
  const stock = await listedStock(trx, company.id);
  if (row.kind !== 'ceo' && stock?.status === 'offering') throw new AppError('OFFER_OPEN');
  switch (row.kind) {
    case 'dividend': {
      const amount = BigInt(row.payload['amountMinor'] ?? '0');
      await requireClean(trx, company.id);
      await checkDividend(trx, deps, company, amount);
      if (stock !== undefined) {
        await finish(trx, deps, row, 'done', 'انعلن التوزيع، ويُدفع لمن يملك السهم وقت الاستحقاق');
        await listing().dividend(trx, deps, company, amount, `proposal:${row.id}`);
        return;
      }
      await finish(trx, deps, row, 'done', 'توزعت الأرباح');
      await distribute(trx, deps, company, amount, 'dividend', `dividend:${row.id}`);
      return;
    }
    case 'raise': {
      const amount = BigInt(row.payload['amountMinor'] ?? '0');
      const fresh = await freshShares(trx, company, amount, now);
      if (fresh <= 0n) throw new AppError('AMOUNT_TOO_SMALL');
      await finish(trx, deps, row, 'done', 'انضاف رأس المال وتعدلت الحصص');
      await settle(trx, deps, {
        worldId: company.world_id,
        kind: 'company_capital',
        dedupeKey: `raise:${row.id}`,
        currency: company.currency,
        from: character(row.proposer_id),
        to: firm(company.id),
        amountMinor: amount,
        fromKind: 'company_capital',
        toKind: 'company_capital',
        subject: company.name,
      });
      await trx
        .updateTable('companies')
        .set((eb) => ({
          total_shares: eb('total_shares', '+', fresh),
          capital_minor: eb('capital_minor', '+', amount),
          updated_at: now,
        }))
        .where('id', '=', company.id)
        .execute();
      await addShares(trx, deps, company, 'character', row.proposer_id, fresh, amount);
      await listing().resized(trx, deps, company.id, company.total_shares + fresh);
      return;
    }
    case 'ceo': {
      const target = row.payload['characterId'];
      if (target === undefined) {
        await trx
          .deleteFrom('company_roles')
          .where('company_id', '=', company.id)
          .where('role', '=', 'ceo')
          .execute();
      } else await assignRole(trx, deps, company, target, 'ceo', null);
      await finish(trx, deps, row, 'done', 'تم التعيين');
      await listing().notice(
        trx,
        deps,
        company.id,
        'management',
        `تغيير في إدارة ${company.name}`,
        target === undefined
          ? 'أُعفي المدير التنفيذي بقرار الملاك.'
          : `تعيّن ${row.payload['name'] ?? 'مدير جديد'} مديراً تنفيذياً بقرار الملاك.`,
      );
      return;
    }
    case 'close': {
      await finish(trx, deps, row, 'done', 'تصفّت الشركة وتوزع الباقي على الملاك');
      await closeCompany(trx, deps, company);
      return;
    }
    case 'merge': {
      const into = await companyById(trx, company.world_id, row.payload['intoId'] ?? '');
      await mergeCompany(trx, deps, company, into);
      await finish(trx, deps, row, 'done', `اندمجت في ${into.name}`);
      return;
    }
    case 'ipo': {
      await finish(trx, deps, row, 'done', 'انفتح الاكتتاب للجمهور');
      await listing().open(trx, deps, company, row.id, offerTerms(row.payload));
      return;
    }
  }
}

export async function vote(
  deps: Deps,
  actor: PlayerActor,
  proposalId: string,
  approve: boolean,
): Promise<ProposalDto> {
  await transact(deps, async (trx) => {
    const row = found(
      await trx
        .selectFrom('company_proposals')
        .select('company_id')
        .where('id', '=', proposalId)
        .where('world_id', '=', actor.worldId)
        .executeTakeFirst(),
    );
    await lockFor(trx, 'company', row.company_id);
    const { company } = await access(trx, actor, row.company_id);
    await castVote(trx, deps, actor, company, proposalId, approve);
    await tellCompany(trx, deps, actor.worldId, row.company_id, [
      { characterId: actor.characterId, types: ['balance'] },
    ]);
  });
  return ownProposal(deps, actor, proposalId);
}

/** عند نهاية المدة يمر القرار إن غلب المؤيدون بربع الحصص على الأقل. */
export async function closeProposals(trx: Trx, deps: Deps): Promise<boolean> {
  const rows = await trx
    .selectFrom('company_proposals')
    .selectAll()
    .where('status', '=', 'open')
    .where('closes_at', '<=', deps.clock.now())
    .limit(20)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    const company = await companyById(trx, row.world_id, row.company_id);
    const votes = await trx
      .selectFrom('company_votes')
      .selectAll()
      .where('proposal_id', '=', row.id)
      .execute();
    const sum = (value: boolean) =>
      votes.filter((item) => item.approve === value).reduce((acc, item) => acc + item.shares, 0n);
    // الإقفال والاندماج والطرح ما تمر بالسكوت: لازم أغلبية كل الحصص، وهي تنحسم لحظة التصويت.
    const needsAll = row.kind === 'close' || row.kind === 'merge' || row.kind === 'ipo';
    const quorum = quorumOf(company, row.kind, await holdersOf(trx, company.id));
    const passed =
      isLive(company) && !needsAll && sum(true) > sum(false) && sum(true) * 4n >= quorum;
    if (!passed) await finish(trx, deps, row, 'rejected', 'انتهت المدة بلا أغلبية');
    else {
      let problem: unknown;
      await attempt(
        trx,
        () => execute(trx, deps, company, row),
        (error) => {
          problem = error;
        },
      );
      if (problem !== undefined) {
        if (!(problem instanceof AppError)) throw problem;
        await finish(trx, deps, row, 'failed', 'تعذر التنفيذ لأن الشروط تغيرت');
      }
    }
    await tellCompany(trx, deps, row.world_id, row.company_id, [
      { characterId: row.proposer_id, types: ['balance'] },
    ]);
  }
  return rows.length === 20;
}

/** يضيف حصصاً لحامل ويحفظ تكلفتها. */
export async function addShares(
  trx: Trx,
  deps: Deps,
  company: Pick<CompanyRow, 'id' | 'world_id'>,
  kind: PartyKind,
  holderId: string,
  shares: bigint,
  costMinor: bigint,
): Promise<void> {
  const now = deps.clock.now();
  await trx
    .insertInto('company_shares')
    .values({
      world_id: company.world_id,
      company_id: company.id,
      holder_kind: kind,
      holder_id: holderId,
      shares,
      cost_minor: costMinor,
      updated_at: now,
    })
    .onConflict((oc) =>
      oc.columns(['company_id', 'holder_kind', 'holder_id']).doUpdateSet((eb) => ({
        shares: eb('company_shares.shares', '+', shares),
        cost_minor: eb('company_shares.cost_minor', '+', costMinor),
        updated_at: now,
      })),
    )
    .execute();
}

/** يوزع مبلغاً على الملاك بنسبة حصصهم، والكسور لأكبر باقٍ. */
export async function distribute(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  amountMinor: bigint,
  kind: 'dividend' | 'company_payout',
  dedupe: string,
): Promise<void> {
  if (amountMinor <= 0n) return;
  const holders = await holdersOf(trx, company.id);
  const parts = allocateByWeights(
    amountMinor,
    holders.map((holder) => holder.shares),
  );
  for (const [index, holder] of holders.entries()) {
    const part = parts[index] ?? 0n;
    if (part === 0n) continue;
    const moved = await settle(trx, deps, {
      worldId: company.world_id,
      kind,
      dedupeKey: `${dedupe}:${holder.holder_id}`,
      currency: company.currency,
      from: firm(company.id),
      // نصيب مستثمري السوق يرجع لحساب السوق اللي دفع ثمن أسهمهم.
      to:
        holder.holder_kind === 'system'
          ? { system: 'market' }
          : { kind: holder.holder_kind, id: holder.holder_id },
      amountMinor: part,
      fromKind: kind,
      toKind: kind,
      subject: company.name,
    });
    if (holder.holder_kind === 'character') {
      await notify(trx, deps, {
        worldId: company.world_id,
        characterId: holder.holder_id,
        eventKey: `${dedupe}:${holder.holder_id}`,
        kind: 'dividend',
        subject: company.name,
        amountMinor: part,
        currency: company.currency,
        link: { type: 'entry', id: moved.toEntry.id },
      });
    }
  }
  await emit(
    trx,
    deps,
    company.world_id,
    holders
      .filter((holder) => holder.holder_kind === 'character')
      .map((holder) => ({
        characterId: holder.holder_id,
        types: ['balance', 'notification', 'company'] as const,
      })),
  );
}

/** المدينة والعملة لأي حي معروف. */
export function placeOf(districtId: string) {
  const place = districtOf(districtId);
  if (place === undefined) throw new AppError('VALIDATION', { field: 'districtId' });
  return place;
}

/** تغير سعر السلعة عن أمس بنقاط الأساس. */
export function changeBps(goodId: string, cityId: string, now: Date): number {
  const item = goodOf(goodId);
  if (item === undefined) return 0;
  const today = goodIndex(item, cityId, now);
  const before = goodIndex(item, cityId, new Date(now.getTime() - 86_400_000));
  return Math.round((today / before - 1) * 10_000);
}
