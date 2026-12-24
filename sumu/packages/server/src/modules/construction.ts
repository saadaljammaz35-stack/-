/**
 * مشاريع البناء (القسم 22): أرض، ثم تصريح ومخطط وعروض مقاولين وعقد ومواد وخمس مراحل وفحص وتسليم.
 *
 * كل مرحلة لها موعد ودفعة، والدفعة تنطلب بعد توثيق المرحلة. التأخير له سبب مكتوب وطرف مسؤول عنه من
 * سجل الموقع، والاعتراض عليه جوابه مسبب من بنود العقد. الأرض مقفلة عن البيع والرهن حتى التسليم.
 */
import type { BuildOptionDto, BuildStageDto, ProjectDetailsDto, ProjectDto } from '@sumu/contracts';
import {
  type BuildAnchors,
  buildCostMinor,
  buildHours,
  type BuildKind,
  BUILD_KINDS,
  BUILD_PLAN_IDS,
  BUILD_PLANS,
  type BuildPlanId,
  buildOffers,
  buildProblem,
  BUILD_STAGES,
  buildTerms,
  builtFacts,
  BUILDINGS,
  CITIES,
  type ConstructionPolicy,
  contractorOf,
  delayDeductionMinor,
  districtOf,
  permitFeeMinor,
  permitMinutes,
  planFeeMinor,
  PROPERTY_TYPES,
  type PropertyFacts,
  propertyValueMinor,
  stageDelay,
  SUPPLIES,
  SUPPLY_IDS,
  type SupplyId,
  terminationMinor,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import { attempt } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { json } from '../db/tx.ts';
import type { StoredContract, StoredOffer } from '../db/ventures-tables.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { access, LIVE } from './companies.ts';
import { registerCompanyEnd } from './company-end.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { headline } from './news.ts';
import { company as firm, eventsFor, type PartyRef, settle } from './party.ts';
import type { PlayerActor } from './players.ts';
import { factsOf, marketValueOf, type PropertyRow } from './property-value.ts';
import { lockProperty, log, mayManage } from './property.ts';
import { setting } from './settings.ts';

type ProjectRow = Selectable<DB['construction_projects']>;
type StageRow = Selectable<DB['construction_stages']>;

const MINUTE = 60_000;
const LAST = BUILD_STAGES.length - 1;
const OPEN = ['permit', 'plan', 'bids', 'contract', 'building', 'payment'] as const;
const lockKey = (id: string) => `build:${id}`;

async function rules(
  db: DbOrTrx,
  now: Date,
): Promise<{ policy: ConstructionPolicy; anchors: BuildAnchors }> {
  const [policy, anchors] = await Promise.all([
    setting(db, 'construction.policy', now),
    setting(db, 'construction.anchors', now),
  ]);
  return { policy: policy.value, anchors: anchors.value };
}

const ownerRef = (row: ProjectRow): PartyRef => ({ kind: row.owner_kind, id: row.owner_id });
const kindName = (kind: BuildKind) => PROPERTY_TYPES[kind].name;
const landFacts = (row: ProjectRow, districtId: string): PropertyFacts => ({
  type: 'land',
  districtId,
  area: row.land_area,
  development: 0,
  conditionPpm: 1_000_000,
});

/* ---------- الأراضي والخيارات ---------- */

const PROBLEMS = {
  zone: (kind: BuildKind) =>
    PROPERTY_TYPES[kind].zone === 'industrial'
      ? 'ينبنى في الأحياء الصناعية فقط'
      : 'ما ينبنى في حي صناعي',
  small: (kind: BuildKind) => `يحتاج أرض ${BUILDINGS[kind].land[0]} متر أو أكبر`,
  big: (kind: BuildKind) => `مناسب لأرض ${BUILDINGS[kind].land[1]} متر أو أصغر`,
} as const;

export async function buildOptions(
  deps: Deps,
  actor: PlayerActor,
  propertyId: string,
): Promise<{
  items: BuildOptionDto[];
  currency: PropertyRow['currency'];
  area: number;
  cityId: string;
}> {
  const { db } = deps;
  const now = deps.clock.now();
  const row = found(
    await db.selectFrom('properties').selectAll().where('id', '=', propertyId).executeTakeFirst(),
  );
  await mayManage(db, actor, row);
  if (row.type !== 'land') throw new AppError('NOT_SUITABLE');
  const { policy, anchors } = await rules(db, now);
  const land = factsOf(row, now);
  return {
    currency: row.currency,
    area: row.area,
    cityId: found(districtOf(row.district_id)).cityId,
    items: BUILD_KINDS.map((kind) => {
      const problem = buildProblem(kind, land);
      const after = builtFacts(kind, 'standard', land);
      const cost = buildCostMinor(kind, 'standard', land, now);
      const hours = buildHours(kind, policy, anchors);
      return {
        kind,
        name: kindName(kind),
        hours,
        problem: problem === null ? null : PROBLEMS[problem](kind),
        area: after.area,
        costMinor: cost.toString(),
        valueMinor: propertyValueMinor(after, now).toString(),
        permitMinor: permitFeeMinor(cost, policy).toString(),
        permitMinutes: permitMinutes(hours),
      };
    }),
  };
}

const companiesOf = (db: DbOrTrx, characterId: string) =>
  db
    .selectFrom('companies as c')
    .select(['c.id', 'c.name'])
    .where('c.status', 'in', LIVE)
    .where((eb) =>
      eb.or([
        eb.exists(
          eb
            .selectFrom('company_shares as s')
            .select('s.shares')
            .whereRef('s.company_id', '=', 'c.id')
            .where('s.holder_kind', '=', 'character')
            .where('s.holder_id', '=', characterId),
        ),
        eb.exists(
          eb
            .selectFrom('company_roles as r')
            .select('r.role')
            .whereRef('r.company_id', '=', 'c.id')
            .where('r.character_id', '=', characterId),
        ),
      ]),
    )
    .execute();

function progressPpm(row: ProjectRow, stages: readonly StageRow[], now: Date): number {
  if (row.status === 'done') return 1_000_000;
  const total = stages.reduce((sum, stage) => sum + stage.minutes, 0);
  if (total === 0) return 0;
  const passed = stages.reduce((sum, stage) => {
    if (stage.status === 'delivered' || stage.status === 'paid') return sum + stage.minutes;
    if (stage.status !== 'running' || stage.starts_at === null || stage.ends_at === null) {
      return sum;
    }
    const span = stage.ends_at.getTime() - stage.starts_at.getTime();
    const part = Math.min(1, Math.max(0, (now.getTime() - stage.starts_at.getTime()) / span));
    return sum + stage.minutes * part;
  }, 0);
  return Math.min(999_999, Math.round((passed / total) * 1_000_000));
}

interface Shown {
  readonly row: ProjectRow;
  readonly property: PropertyRow;
  readonly stages: readonly StageRow[];
  readonly companyName: string | null;
}

async function load(db: DbOrTrx, rows: readonly ProjectRow[]): Promise<Shown[]> {
  if (rows.length === 0) return [];
  const [properties, stages, companies] = await Promise.all([
    db
      .selectFrom('properties')
      .selectAll()
      .where(
        'id',
        'in',
        rows.map((row) => row.property_id),
      )
      .execute(),
    db
      .selectFrom('construction_stages')
      .selectAll()
      .where(
        'project_id',
        'in',
        rows.map((row) => row.id),
      )
      .orderBy('stage')
      .execute(),
    db
      .selectFrom('companies')
      .select(['id', 'name'])
      .where(
        'id',
        'in',
        rows.map((row) => row.owner_id),
      )
      .execute(),
  ]);
  return rows.map((row) => ({
    row,
    property: found(properties.find((item) => item.id === row.property_id)),
    stages: stages.filter((stage) => stage.project_id === row.id),
    companyName: companies.find((item) => item.id === row.owner_id)?.name ?? null,
  }));
}

function projectDto({ row, property, stages, companyName }: Shown, now: Date): ProjectDto {
  const place = found(districtOf(property.district_id));
  return {
    id: row.id,
    reference: row.reference,
    kind: row.kind,
    kindName: kindName(row.kind),
    title: `${kindName(row.kind)} في ${place.name}`,
    propertyId: row.property_id,
    cityId: place.cityId,
    cityName: CITIES[place.cityId].name,
    districtName: place.name,
    companyId: row.owner_kind === 'company' ? row.owner_id : null,
    companyName: row.owner_kind === 'company' ? companyName : null,
    currency: row.currency,
    status: row.status,
    stage: row.stage,
    progressPpm: progressPpm(row, stages, now),
    dueAt: row.due_at?.toISOString() ?? null,
    paidMinor: row.paid_minor.toString(),
    priceMinor: row.contract?.priceMinor ?? null,
    createdAt: row.created_at.toISOString(),
    closedAt: row.closed_at?.toISOString() ?? null,
  };
}

export async function projects(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const now = deps.clock.now();
  const companies = await companiesOf(db, actor.characterId);
  const owners = [actor.characterId, ...companies.map((row) => row.id)];
  const [rows, lands] = await Promise.all([
    db
      .selectFrom('construction_projects')
      .selectAll()
      .where('world_id', '=', actor.worldId)
      .where('owner_id', 'in', owners)
      .orderBy('created_at', 'desc')
      .limit(60)
      .execute(),
    db
      .selectFrom('properties')
      .selectAll()
      .where('world_id', '=', actor.worldId)
      .where('type', '=', 'land')
      .where('owner_id', 'in', owners)
      .where('locked_by', 'is', null)
      .where('pledged_to', 'is', null)
      .where('use', '=', 'idle')
      .orderBy('acquired_at', 'desc')
      .limit(60)
      .execute(),
  ]);
  return {
    items: (await load(db, rows)).map((item) => projectDto(item, now)),
    lands: lands.map((row) => {
      const place = found(districtOf(row.district_id));
      return {
        id: row.id,
        title: row.title,
        cityId: place.cityId,
        cityName: CITIES[place.cityId].name,
        area: row.area,
        valueMinor: marketValueOf(row, now).toString(),
        currency: row.currency,
        companyName: companies.find((item) => item.id === row.owner_id)?.name ?? null,
      };
    }),
  };
}

/** صاحب المشروع، أو من له صلاحية على شركته. */
async function permission(
  db: DbOrTrx,
  actor: PlayerActor,
  row: ProjectRow | undefined,
  need: 'view' | 'money',
): Promise<{ row: ProjectRow; canSpend: boolean }> {
  if (row === undefined || row.world_id !== actor.worldId) throw new AppError('NOT_FOUND');
  if (row.owner_kind === 'character') {
    if (row.owner_id !== actor.characterId) throw new AppError('NOT_FOUND');
    return { row, canSpend: true };
  }
  const seen = await access(db, actor, row.owner_id, need);
  return { row, canSpend: seen.permissions.has('money') };
}

function stageDto(row: ProjectRow, stage: StageRow): BuildStageDto {
  return {
    stage: stage.stage,
    name: BUILD_STAGES[stage.stage]?.name ?? '',
    status: stage.status,
    minutes: stage.minutes,
    amountMinor: stage.amount_minor.toString(),
    startsAt: stage.starts_at?.toISOString() ?? null,
    endsAt: stage.ends_at?.toISOString() ?? null,
    delay:
      stage.delay_fault === null || stage.delay_reason === null
        ? null
        : {
            minutes: stage.delay_minutes,
            reason: stage.delay_reason,
            fault: stage.delay_fault,
            canObject:
              stage.objection_result === null &&
              (row.status === 'building' || row.status === 'payment'),
            answer:
              stage.objection_result === null || stage.objection_answer === null
                ? null
                : {
                    accepted: stage.objection_result === 'accepted',
                    text: stage.objection_answer,
                  },
          },
    deductionMinor: stage.deduction_minor.toString(),
    report: stage.report,
    paidMinor: stage.paid_minor.toString(),
    paidAt: stage.paid_at?.toISOString() ?? null,
  };
}

/** بنود العقد كما يقرؤها المالك قبل التوقيع. */
function termsText(
  row: ProjectRow,
  contract: StoredContract,
  policy: ConstructionPolicy,
  area: number,
) {
  const contractor = found(contractorOf(contract.contractorId));
  const plan = BUILD_PLANS[row.plan ?? 'standard'];
  return [
    `${contractor.name} ينفذ ${kindName(row.kind)} بمساحة ${area} متر حسب المخطط ال${plan.name}`,
    `المدة ${contract.hours} ساعة من التوقيع، على خمس مراحل موثقة`,
    'كل دفعة تنطلب بعد توثيق مرحلتها. لو ما كفى الرصيد يتوقف العمل حتى تندفع',
    `${SUPPLIES[contract.supply].name}: ${SUPPLIES[contract.supply].text}`,
    `تأخير المقاول عليه خصم من دفعة المرحلة، وأقصاه ${policy.penaltyCapBps / 100}%، والاعتراض من صفحة المشروع`,
    'ملاحظات الفحص يعالجها المقاول على حسابه قبل التسليم',
    `إنهاء العقد من طرفك: تدفع العمل المنجز و${policy.terminationBps / 100}% من الباقي`,
  ];
}

/** كلفة الإنهاء الحين. وقت المرحلة يُحسب بالعُشر حتى ما يتغير المبلغ بين القراءة والتأكيد. */
function cancelCost(
  row: ProjectRow,
  stages: readonly StageRow[],
  policy: ConstructionPolicy,
  now: Date,
): bigint | null {
  if (row.status === 'done' || row.status === 'cancelled') return null;
  if (row.stage === null) return 0n;
  const current = stages[row.stage];
  if (current === undefined) return 0n;
  const later = stages.slice(row.stage + 1).reduce((sum, stage) => sum + stage.amount_minor, 0n);
  let donePpm = 1_000_000;
  if (current.status === 'running' && current.starts_at !== null && current.ends_at !== null) {
    const span = current.ends_at.getTime() - current.starts_at.getTime();
    donePpm = Math.min(
      1_000_000,
      Math.floor(((now.getTime() - current.starts_at.getTime()) / span) * 10) * 100_000,
    );
  }
  return terminationMinor({
    stageMinor: current.amount_minor - current.deduction_minor,
    donePpm,
    laterMinor: later,
    policy,
  });
}

export async function projectDetails(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<ProjectDetailsDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const { row, canSpend } = await permission(
    db,
    actor,
    await db
      .selectFrom('construction_projects')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst(),
    'view',
  );
  const [shown] = await load(db, [row]);
  invariant(shown !== undefined, 'project vanished');
  const { policy } = await rules(db, now);
  const land = landFacts(row, shown.property.district_id);
  const target = row.plan === null ? null : builtFacts(row.kind, row.plan, land);
  const contract = row.contract;
  return {
    ...projectDto(shown, now),
    canSpend,
    land: { area: row.land_area, valueMinor: propertyValueMinor(land, now).toString() },
    result:
      target === null
        ? null
        : {
            area: target.area,
            development: target.development,
            valueMinor: propertyValueMinor(target, now).toString(),
          },
    permitMinor: row.permit_minor.toString(),
    plans: BUILD_PLAN_IDS.map((plan) => {
      const facts = builtFacts(row.kind, plan, land);
      const cost = buildCostMinor(row.kind, plan, land, now);
      return {
        id: plan,
        name: BUILD_PLANS[plan].name,
        text: BUILD_PLANS[plan].text,
        area: facts.area,
        development: facts.development,
        costMinor: cost.toString(),
        feeMinor: planFeeMinor(cost, plan).toString(),
        valueMinor: propertyValueMinor(facts, now).toString(),
      };
    }),
    plan: row.plan,
    offers: row.offers.map((offer) => {
      const contractor = found(contractorOf(offer.contractorId));
      return {
        contractorId: offer.contractorId,
        name: contractor.name,
        text: contractor.text,
        reliabilityPercent: Math.round(contractor.reliability * 100),
        qualityPercent: Math.round(contractor.quality * 100),
        priceMinor: offer.priceMinor,
        hours: offer.hours,
      };
    }),
    supplies: SUPPLY_IDS.map((supply) => ({
      id: supply,
      name: SUPPLIES[supply].name,
      text: SUPPLIES[supply].text,
    })),
    contract:
      contract === null
        ? null
        : {
            version: row.contract_version,
            contractorId: contract.contractorId,
            contractor: found(contractorOf(contract.contractorId)).name,
            supply: contract.supply,
            supplyName: SUPPLIES[contract.supply].name,
            priceMinor: contract.priceMinor,
            hours: contract.hours,
            terms: termsText(row, contract, policy, target?.area ?? row.land_area),
            signedAt: row.signed_at?.toISOString() ?? null,
          },
    autoPay: row.auto_pay,
    stages: shown.stages.map((stage) => stageDto(row, stage)),
    cancelMinor: cancelCost(row, shown.stages, policy, now)?.toString() ?? null,
    reason: row.reason,
  };
}

/* ---------- التصريح والمخطط والعقد ---------- */

const tell = async (trx: Trx, deps: Deps, row: Pick<ProjectRow, 'world_id'>, owner: PartyRef) =>
  emit(
    trx,
    deps,
    row.world_id,
    await eventsFor(trx, [{ party: owner, types: ['balance', 'property', 'company'] }]),
  );

async function announce(
  trx: Trx,
  deps: Deps,
  row: ProjectRow,
  key: string,
  subject: string,
  kind: 'construction_update' | 'construction_done' = 'construction_update',
): Promise<void> {
  for (const batch of await eventsFor(trx, [
    { party: ownerRef(row), types: ['property', 'notification', 'balance'] },
  ])) {
    await notify(trx, deps, {
      worldId: row.world_id,
      characterId: batch.characterId,
      eventKey: `build:${row.id}:${key}`,
      kind,
      subject,
      link: { type: 'module', id: 'real_estate', ref: `project:${row.id}` },
    });
    await emit(trx, deps, row.world_id, [batch]);
  }
}

export async function startProject(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  propertyId: string,
  input: { kind: BuildKind; permitMinor: string },
): Promise<ProjectDetailsDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'construction.start',
      key,
      request: { propertyId, input },
    },
    async (trx) => {
      const now = deps.clock.now();
      const land = await lockProperty(trx, propertyId);
      const owner = await mayManage(trx, actor, land);
      if (land.type !== 'land') throw new AppError('NOT_SUITABLE');
      if (land.pledged_to !== null) throw new AppError('ASSET_PLEDGED');
      if (land.locked_by !== null || land.use !== 'idle') throw new AppError('ASSET_BUSY');
      const facts = factsOf(land, now);
      if (buildProblem(input.kind, facts) !== null) throw new AppError('NOT_SUITABLE');
      const { policy, anchors } = await rules(trx, now);
      const fee = permitFeeMinor(buildCostMinor(input.kind, 'standard', facts, now), policy);
      if (fee.toString() !== input.permitMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: fee.toString() });
      }
      const projectId = newId(deps);
      await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'building_permit',
        dedupeKey: `building-permit:${projectId}`,
        currency: land.currency,
        from: owner,
        to: { system: 'treasury' },
        amountMinor: fee,
        fromKind: 'government_fee',
        toKind: 'government_fee',
        subject: `تصريح بناء ${kindName(input.kind)}`,
      });
      const minutes = permitMinutes(buildHours(input.kind, policy, anchors));
      await trx
        .insertInto('construction_projects')
        .values({
          id: projectId,
          world_id: actor.worldId,
          reference: newReference(deps.random),
          property_id: land.id,
          owner_kind: owner.kind,
          owner_id: owner.id,
          opened_by: actor.characterId,
          kind: input.kind,
          land_area: land.area,
          permit_minor: fee,
          currency: land.currency,
          status: 'permit',
          offers: json([]),
          due_at: new Date(now.getTime() + minutes * MINUTE),
          paid_minor: fee,
          created_at: now,
          updated_at: now,
        })
        .execute();
      await trx
        .updateTable('properties')
        .set({ use: 'building', locked_by: lockKey(projectId), updated_at: now })
        .where('id', '=', land.id)
        .execute();
      await tell(trx, deps, { world_id: actor.worldId }, owner);
      return { id: projectId };
    },
  );
  return projectDetails(deps, actor, id);
}

const lockProject = (trx: Trx, id: string): Promise<ProjectRow | undefined> =>
  trx
    .selectFrom('construction_projects')
    .selectAll()
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirst();

const stagesOf = (trx: Trx, id: string): Promise<StageRow[]> =>
  trx
    .selectFrom('construction_stages')
    .selectAll()
    .where('project_id', '=', id)
    .orderBy('stage')
    .forUpdate()
    .execute();

async function act(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  scope: string,
  id: string,
  request: unknown,
  work: (trx: Trx, row: ProjectRow, now: Date) => Promise<void>,
): Promise<ProjectDetailsDto> {
  await once(
    deps,
    { actorId: actor.characterId, worldId: actor.worldId, scope, key, request: { id, request } },
    async (trx) => {
      const { row } = await permission(trx, actor, await lockProject(trx, id), 'money');
      await work(trx, row, deps.clock.now());
      await tell(trx, deps, row, ownerRef(row));
      return {};
    },
  );
  return projectDetails(deps, actor, id);
}

const change = (trx: Trx, id: string, now: Date, values: Partial<Record<string, unknown>>) =>
  trx
    .updateTable('construction_projects')
    .set({ ...values, updated_at: now })
    .where('id', '=', id)
    .execute();

export const chooseBuildPlan = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { plan: BuildPlanId; feeMinor: string },
) =>
  act(deps, actor, key, 'construction.plan', id, input, async (trx, row, now) => {
    if (row.status !== 'plan') throw new AppError('STAGE_PASSED');
    const property = await lockProperty(trx, row.property_id);
    const { policy, anchors } = await rules(trx, now);
    const cost = buildCostMinor(row.kind, input.plan, landFacts(row, property.district_id), now);
    const fee = planFeeMinor(cost, input.plan);
    if (fee.toString() !== input.feeMinor) {
      throw new AppError('PRICE_CHANGED', { priceMinor: fee.toString() });
    }
    await settle(trx, deps, {
      worldId: row.world_id,
      kind: 'building_plan',
      dedupeKey: `building-plan:${id}`,
      currency: row.currency,
      from: ownerRef(row),
      to: { system: 'market' },
      amountMinor: fee,
      fromKind: 'construction',
      toKind: 'construction',
      subject: `مخطط ${kindName(row.kind)}`,
    });
    const offers = buildOffers(id, cost, buildHours(row.kind, policy, anchors)).map(
      (offer): StoredOffer => ({ ...offer, priceMinor: offer.priceMinor.toString() }),
    );
    await change(trx, id, now, {
      status: 'bids',
      plan: input.plan,
      offers: json(offers),
      paid_minor: row.paid_minor + fee,
    });
  });

export const chooseContractor = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { contractorId: string; supply: SupplyId },
) =>
  act(deps, actor, key, 'construction.offer', id, input, async (trx, row, now) => {
    if (row.status !== 'bids' && row.status !== 'contract') throw new AppError('STAGE_PASSED');
    const offer = found(row.offers.find((item) => item.contractorId === input.contractorId));
    const terms = buildTerms({ ...offer, priceMinor: BigInt(offer.priceMinor) }, input.supply);
    const contract: StoredContract = {
      contractorId: input.contractorId,
      supply: input.supply,
      priceMinor: terms.priceMinor.toString(),
      hours: offer.hours,
      stages: terms.stages.map((stage) => ({
        minutes: stage.minutes,
        amountMinor: stage.amountMinor.toString(),
      })),
    };
    await change(trx, id, now, {
      status: 'contract',
      contract: json(contract),
      contract_version: row.contract_version + 1,
    });
  });

export const signBuild = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { version: number; autoPay: boolean },
) =>
  act(deps, actor, key, 'construction.sign', id, input, async (trx, row, now) => {
    if (row.status !== 'contract' || row.contract === null) throw new AppError('STAGE_PASSED');
    if (row.contract_version !== input.version) {
      throw new AppError('CONTRACT_CHANGED', { version: row.contract_version });
    }
    for (const [index, stage] of row.contract.stages.entries()) {
      const starts = index === 0 ? now : null;
      const ends = index === 0 ? new Date(now.getTime() + stage.minutes * MINUTE) : null;
      await trx
        .insertInto('construction_stages')
        .values({
          world_id: row.world_id,
          project_id: id,
          stage: index,
          status: index === 0 ? 'running' : 'waiting',
          minutes: stage.minutes,
          amount_minor: BigInt(stage.amountMinor),
          starts_at: starts,
          planned_at: ends,
          ends_at: ends,
        })
        .execute();
    }
    await change(trx, id, now, {
      status: 'building',
      stage: 0,
      signed_version: input.version,
      signed_by: actor.characterId,
      signed_at: now,
      auto_pay: input.autoPay,
      due_at: new Date(now.getTime() + (row.contract.stages[0]?.minutes ?? 1) * MINUTE),
    });
  });

/* ---------- المراحل ---------- */

const REPORTS = [
  'وصلت المواد وتجهز الموقع، ومطابقة للكميات بالعقد',
  'اكتمل الحفر والأساسات، واختبار التربة والخرسانة سليم',
  'اكتمل الهيكل وطابق المخطط المعتمد',
  'اكتمل التشطيب والكهرباء والسباكة، واختبارها سليم',
  'اجتاز الفحص النهائي وصدرت شهادة الإشغال',
] as const;

/** دفعة مرحلة موثقة، ثم تبدأ اللي بعدها من لحظة الدفع. آخر دفعة تسلّم المبنى. */
async function payStage(
  trx: Trx,
  deps: Deps,
  row: ProjectRow,
  stage: StageRow,
  at: Date,
): Promise<ProjectRow> {
  const amount = stage.amount_minor - stage.deduction_minor;
  if (amount > 0n) {
    await settle(trx, deps, {
      worldId: row.world_id,
      kind: 'construction_stage',
      dedupeKey: `construction-stage:${row.id}:${stage.stage}`,
      currency: row.currency,
      from: ownerRef(row),
      to: { system: 'market' },
      amountMinor: amount,
      fromKind: 'construction',
      toKind: 'construction',
      subject: `${kindName(row.kind)}: ${BUILD_STAGES[stage.stage]?.name ?? ''}`,
    });
  }
  await trx
    .updateTable('construction_stages')
    .set({ status: 'paid', paid_minor: amount, paid_at: at })
    .where('project_id', '=', row.id)
    .where('stage', '=', stage.stage)
    .execute();
  const paid = { ...row, paid_minor: row.paid_minor + amount };
  if (stage.stage === LAST) {
    await handOver(trx, deps, paid, at);
    return { ...paid, status: 'done', due_at: null };
  }
  const next = found((await stagesOf(trx, row.id))[stage.stage + 1]);
  const ends = new Date(at.getTime() + next.minutes * MINUTE);
  await trx
    .updateTable('construction_stages')
    .set({ status: 'running', starts_at: at, planned_at: ends, ends_at: ends })
    .where('project_id', '=', row.id)
    .where('stage', '=', next.stage)
    .execute();
  await change(trx, row.id, deps.clock.now(), {
    status: 'building',
    stage: next.stage,
    due_at: ends,
    paid_minor: paid.paid_minor,
  });
  return { ...paid, status: 'building', stage: next.stage, due_at: ends };
}

/** التسليم: الأرض تصير المبنى نفسه بصكها، وينفك القفل. */
async function handOver(trx: Trx, deps: Deps, row: ProjectRow, at: Date): Promise<void> {
  const property = await lockProperty(trx, row.property_id);
  invariant(property.locked_by === lockKey(row.id), 'project lost its land');
  invariant(row.plan !== null && row.contract !== null, 'project handed over without a contract');
  const facts = builtFacts(row.kind, row.plan, landFacts(row, property.district_id));
  const place = found(districtOf(property.district_id));
  const title = `${kindName(row.kind)} في ${place.name}`;
  const now = deps.clock.now();
  await trx
    .updateTable('properties')
    .set({
      type: row.kind,
      title,
      area: facts.area,
      development: facts.development,
      condition_ppm: 1_000_000,
      condition_at: at,
      use: 'idle',
      locked_by: null,
      cost_minor: property.cost_minor + row.paid_minor,
      updated_at: now,
    })
    .where('id', '=', property.id)
    .execute();
  await log(
    trx,
    deps,
    property,
    'built',
    row.paid_minor,
    found(contractorOf(row.contract.contractorId)).name,
  );
  await change(trx, row.id, now, {
    status: 'done',
    due_at: null,
    closed_at: at,
    paid_minor: row.paid_minor,
  });
  await announce(trx, deps, row, 'done', title, 'construction_done');
  await headline(trx, deps, {
    worldId: row.world_id,
    topic: 'property',
    cityId: property.city_id,
    title: `اكتمل ${title}`,
    body: `بناء جديد بمساحة ${facts.area} م² دخل السوق.`,
    link: { type: 'module', id: 'real_estate', ref: property.id },
    sourceKey: `build:${row.id}`,
    at,
  });
}

/** يمشّي المشروع لحد الحين: مراجعة التصريح، ونهاية كل مرحلة بموعدها حتى لو تأخرت الجولة. */
async function advance(trx: Trx, deps: Deps, start: ProjectRow): Promise<void> {
  const now = deps.clock.now();
  let row = start;
  if (row.status === 'permit') {
    if (row.due_at === null || row.due_at > now) return;
    await change(trx, row.id, now, { status: 'plan', due_at: null });
    await announce(trx, deps, row, 'permit', `${kindName(row.kind)}: صدر التصريح، اختر المخطط`);
    return;
  }
  while (row.status === 'building' && row.due_at !== null && row.due_at <= now) {
    const stage = found((await stagesOf(trx, row.id))[row.stage ?? 0]);
    invariant(row.contract !== null && stage.ends_at !== null, 'building without a contract');
    const name = BUILD_STAGES[stage.stage]?.name ?? '';
    const delay =
      stage.delay_fault === null
        ? stageDelay({
            seed: row.id,
            stage: stage.stage,
            minutes: stage.minutes,
            contractor: found(contractorOf(row.contract.contractorId)),
            supply: row.contract.supply,
          })
        : null;
    if (delay !== null) {
      const ends = new Date(stage.ends_at.getTime() + delay.minutes * MINUTE);
      await trx
        .updateTable('construction_stages')
        .set({
          ends_at: ends,
          delay_minutes: delay.minutes,
          delay_fault: delay.fault,
          delay_reason: delay.reason,
        })
        .where('project_id', '=', row.id)
        .where('stage', '=', stage.stage)
        .execute();
      await change(trx, row.id, now, { due_at: ends });
      await announce(trx, deps, row, `delay:${stage.stage}`, `${name}: ${delay.reason}`);
      row = { ...row, due_at: ends };
      continue;
    }
    const at = stage.ends_at;
    const delivered = {
      ...stage,
      status: 'delivered' as const,
      report: REPORTS[stage.stage] ?? null,
      delivered_at: at,
    };
    await trx
      .updateTable('construction_stages')
      .set({ status: 'delivered', report: delivered.report, delivered_at: at })
      .where('project_id', '=', row.id)
      .where('stage', '=', stage.stage)
      .execute();
    let paid: ProjectRow | undefined;
    if (row.auto_pay) {
      const current = row;
      await attempt(
        trx,
        async () => {
          paid = await payStage(trx, deps, current, delivered, at);
        },
        (error) => {
          // الرصيد ما كفى أو الحساب مجمّد: المشروع ينتظر الدفعة. غيرها خلل يظهر في المهام.
          if (!(error instanceof AppError)) throw error;
        },
      );
    }
    if (paid !== undefined) {
      row = paid;
      continue;
    }
    await change(trx, row.id, now, { status: 'payment', due_at: null });
    await announce(trx, deps, row, `pay:${stage.stage}`, `${name}: اكتملت وتنتظر دفعتها`);
    return;
  }
}

export const payBuildStage = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { stage: number; amountMinor: string },
) =>
  act(deps, actor, key, 'construction.pay', id, input, async (trx, row, now) => {
    if (row.status !== 'payment' || row.stage !== input.stage) throw new AppError('STAGE_PASSED');
    const stage = found((await stagesOf(trx, id))[input.stage]);
    const amount = stage.amount_minor - stage.deduction_minor;
    if (amount.toString() !== input.amountMinor) {
      throw new AppError('PRICE_CHANGED', { priceMinor: amount.toString() });
    }
    await payStage(trx, deps, row, stage, now);
  });

export const setBuildAutoPay = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  autoPay: boolean,
) =>
  act(deps, actor, key, 'construction.auto', id, autoPay, async (trx, row, now) => {
    if (row.status !== 'building' && row.status !== 'payment') throw new AppError('STAGE_PASSED');
    await change(trx, id, now, { auto_pay: autoPay });
  });

/** الجواب من سجل الموقع والعقد: مين المسؤول عن السبب، ووش يقول البند. */
const ANSWERS = {
  contractor: 'سجل الموقع يثبت إن التأخير على المقاول، وانخصم من دفعة المرحلة حسب بند التأخير',
  owner: 'الشحنة المستوردة على مسؤوليتك حسب بند المواد اللي وقّعته، فما ينخصم من المقاول',
  weather: 'العمل توقف لسلامة العمال بسبب الجو، والعقد يمدد المدة بهذي الحالة بدون خصم',
} as const;

export const objectDelay = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { stage: number; note: string },
) =>
  act(deps, actor, key, 'construction.object', id, input, async (trx, row, now) => {
    if (row.status !== 'building' && row.status !== 'payment') throw new AppError('STAGE_PASSED');
    const stage = found((await stagesOf(trx, id))[input.stage]);
    if (stage.delay_fault === null || stage.objection_result !== null) {
      throw new AppError('STAGE_PASSED');
    }
    await answerDelay(trx, deps, row, stage, input.note, now);
  });

/** المشروع بمراحله كما تقرأها المحكمة، مع اسم المقاول من العقد الموقّع. */
export async function projectForCourt(db: DbOrTrx, id: string) {
  const [project, stages] = await Promise.all([
    db
      .selectFrom('construction_projects')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('construction_stages')
      .selectAll()
      .where('project_id', '=', id)
      .orderBy('stage')
      .execute(),
  ]);
  const contractor = contractorOf(project.contract?.contractorId ?? '')?.name ?? 'المقاول';
  return { project, stages, contractor };
}

/** ما يستحقه المالك من حسم على مرحلة تأخرت بسبب المقاول. */
export async function delayDue(db: DbOrTrx, stage: StageRow, now: Date): Promise<bigint> {
  const { policy } = await rules(db, now);
  return delayDeductionMinor(stage.amount_minor, stage.delay_minutes, stage.minutes, policy);
}

/** جواب واحد لكل تأخير، من اعتراض المالك أو من حكم محكمة. يعيد ما انحسم. */
export async function answerDelay(
  trx: Trx,
  deps: Deps,
  row: ProjectRow,
  stage: StageRow,
  note: string,
  now: Date,
): Promise<bigint> {
  if (stage.delay_fault === null || stage.objection_result !== null) return 0n;
  const accepted = stage.delay_fault === 'contractor';
  const deduction = accepted ? await delayDue(trx, stage, now) : 0n;
  await trx
    .updateTable('construction_stages')
    .set({
      objection: note,
      objection_result: accepted ? 'accepted' : 'refused',
      objection_answer: ANSWERS[stage.delay_fault],
      objected_at: now,
      deduction_minor: deduction,
      ...(stage.status === 'paid' ? { paid_minor: stage.paid_minor - deduction } : {}),
    })
    .where('project_id', '=', row.id)
    .where('stage', '=', stage.stage)
    .execute();
  // المرحلة اندفعت قبل الاعتراض: الخصم يرجع لحساب المالك.
  if (stage.status !== 'paid' || deduction === 0n) return deduction;
  await settle(trx, deps, {
    worldId: row.world_id,
    kind: 'construction_deduction',
    dedupeKey: `construction-deduction:${row.id}:${stage.stage}`,
    currency: row.currency,
    from: { system: 'market' },
    to: ownerRef(row),
    amountMinor: deduction,
    fromKind: 'refund',
    toKind: 'refund',
    subject: `خصم تأخير: ${BUILD_STAGES[stage.stage]?.name ?? ''}`,
  });
  await change(trx, row.id, now, { paid_minor: row.paid_minor - deduction });
  return deduction;
}

/* ---------- الإنهاء ---------- */

async function closeProject(trx: Trx, deps: Deps, row: ProjectRow, reason: string): Promise<void> {
  const now = deps.clock.now();
  await trx
    .updateTable('properties')
    .set({ use: 'idle', locked_by: null, updated_at: now })
    .where('id', '=', row.property_id)
    .where('locked_by', '=', lockKey(row.id))
    .execute();
  await change(trx, row.id, now, { status: 'cancelled', due_at: null, closed_at: now, reason });
}

export const cancelProject = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  amountMinor: string,
) =>
  act(deps, actor, key, 'construction.cancel', id, amountMinor, async (trx, row, now) => {
    const { policy } = await rules(trx, now);
    const cost = cancelCost(row, await stagesOf(trx, id), policy, now);
    if (cost === null) throw new AppError('STAGE_PASSED');
    if (cost.toString() !== amountMinor) {
      throw new AppError('PRICE_CHANGED', { priceMinor: cost.toString() });
    }
    if (cost > 0n) {
      await settle(trx, deps, {
        worldId: row.world_id,
        kind: 'construction_end',
        dedupeKey: `construction-end:${id}`,
        currency: row.currency,
        from: ownerRef(row),
        to: { system: 'market' },
        amountMinor: cost,
        fromKind: 'construction',
        toKind: 'construction',
        subject: `إنهاء عقد ${kindName(row.kind)}`,
      });
      await change(trx, id, now, { paid_minor: row.paid_minor + cost });
    }
    await closeProject(trx, deps, row, 'أنهاه المالك');
  });

/** المالك ترك اللعبة أو انقفلت شركته: العمل يتوقف بلا مطالبة جديدة، والأرض تنفك. */
export async function releaseProjects(
  trx: Trx,
  deps: Deps,
  owner: PartyRef,
  reason: string,
): Promise<void> {
  const rows = await trx
    .selectFrom('construction_projects')
    .selectAll()
    .where('owner_kind', '=', owner.kind)
    .where('owner_id', '=', owner.id)
    .where('status', 'in', OPEN)
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const row of rows) await closeProject(trx, deps, row, reason);
}

const BATCH = 25;
export async function constructionRounds(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('construction_projects')
    .selectAll()
    .where('due_at', '<=', now)
    .orderBy('due_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  let failed = 0;
  for (const row of rows) {
    await attempt(
      trx,
      () => advance(trx, deps, row),
      (error) => {
        failed += 1;
        deps.log.error('construction.failed', {
          project: row.id,
          message: error instanceof Error ? error.message : 'unknown error',
        });
      },
    );
  }
  return rows.length === BATCH && failed < BATCH;
}

registerCompanyEnd({
  stop: (trx, deps, company) => releaseProjects(trx, deps, firm(company.id), 'انقفلت الشركة'),
  async merge(trx, _deps, company, into) {
    await trx
      .updateTable('construction_projects')
      .set({ owner_id: into.id })
      .where('owner_kind', '=', 'company')
      .where('owner_id', '=', company.id)
      .execute();
  },
});
