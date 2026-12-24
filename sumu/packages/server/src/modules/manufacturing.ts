/** المصنع والمزرعة (القسم 20): وصفة ومدخلات ووقت وهالك وتطوير وترخيص. */
import type { LicenceDto, RunDto } from '@sumu/contracts';
import {
  goodOf,
  localMinor,
  MAX_RESEARCH,
  productName,
  qualityAfterResearch,
  recipeOf,
  type RecipeDef,
  researchCost,
  runYield,
  SECTORS,
  staffNeeded,
  wholesaleMinor,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import { lockFor } from '../db/lock.ts';
import { json, transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { book } from './books.ts';
import { managementOf, workersOf } from './branches.ts';
import {
  access,
  type BranchRow,
  type CompanyRow,
  isLive,
  requireClean,
  requireLive,
  tellCompany,
} from './companies.ts';
import { notify } from './events.ts';
import { once } from './idempotency.ts';
import { audienceOf, company as firm, settle } from './party.ts';
import type { PlayerActor } from './players.ts';
import { addStock, freeUnits, lockStock, takeStock } from './stock.ts';
import { branchById } from './supply.ts';

type RunRow = Selectable<DB['production_runs']>;
type LicenceRow = Selectable<DB['recipe_licences']>;

export const runDto = (row: RunRow): RunDto => ({
  id: row.id,
  recipe: row.recipe,
  name: productName(row.recipe),
  batches: row.batches,
  startsAt: row.starts_at.toISOString(),
  endsAt: row.ends_at.toISOString(),
  status: row.status,
  goodUnits: row.good_units,
  wasteUnits: row.waste_units,
  costMinor: row.cost_minor.toString(),
});

/** ما تحتاجه الدفعات من كل مدخل، مقرباً للأعلى بالوحدة الكاملة. */
export const inputsFor = (recipe: RecipeDef, batches: number): Record<string, number> =>
  Object.fromEntries(
    Object.entries(recipe.inputs).map(([good, need]) => [good, Math.ceil(need * batches - 1e-9)]),
  );

/** أفضل مستوى وصفة متاح للشركة: تطويرها، أو ترخيص ساري من شركة ثانية. */
export async function knowHow(
  db: DbOrTrx,
  companyId: string,
  recipe: string,
): Promise<{ level: number; licence: LicenceRow | null }> {
  const [own, licences] = await Promise.all([
    db
      .selectFrom('company_research')
      .select('level')
      .where('company_id', '=', companyId)
      .where('recipe', '=', recipe)
      .executeTakeFirst(),
    db
      .selectFrom('recipe_licences')
      .selectAll()
      .where('licensee_id', '=', companyId)
      .where('recipe', '=', recipe)
      .where('status', '=', 'active')
      .orderBy('level', 'desc')
      .execute(),
  ]);
  const [best] = licences;
  const level = own?.level ?? 0;
  return best !== undefined && best.level > level
    ? { level: best.level, licence: best }
    : { level, licence: null };
}

export async function startRun(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  branchId: string,
  input: { recipe: string; batches: number },
): Promise<RunDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'production.start',
      key,
      request: { branchId, input },
    },
    async (trx) => {
      await lockFor(trx, 'branch', branchId);
      const branch = await branchById(trx, actor.worldId, branchId);
      const { company } = await access(trx, actor, branch.company_id, 'manage', branchId);
      requireLive(company);
      const sector = SECTORS[company.sector];
      const recipe = recipeOf(input.recipe);
      if (recipe === undefined || recipe.model !== sector.model) throw new AppError('NOT_SUITABLE');
      if (branch.status !== 'open') throw new AppError('STAGE_PASSED');
      const runId = newId(deps);
      await begin(trx, deps, company, branch, recipe, input.batches, runId);
      await tellCompany(trx, deps, actor.worldId, company.id);
      return { id: runId };
    },
  );
  return runDto(
    await deps.db
      .selectFrom('production_runs')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow(),
  );
}

async function begin(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  branch: BranchRow,
  recipe: RecipeDef,
  batches: number,
  runId: string,
): Promise<void> {
  const now = deps.clock.now();
  const busy = await trx
    .selectFrom('production_runs')
    .select((eb) => eb.fn.countAll<bigint>().as('count'))
    .where('branch_id', '=', branch.id)
    .where('status', '=', 'running')
    .executeTakeFirstOrThrow();
  if (Number(busy.count) >= branch.level) {
    throw new AppError('LIMIT_REACHED', { max: branch.level });
  }
  const [workers, management, skill] = await Promise.all([
    workersOf(trx, branch.id, deps.clock.now()),
    managementOf(trx, company.id),
    knowHow(trx, company.id, recipe.output),
  ]);
  const crew = branch.staff + workers.length;
  if (crew === 0) throw new AppError('NO_STAFF');
  // الفريق الناقص يبطّئ الخط، ولا يسرّعه الزايد.
  const speed = Math.max(
    0.25,
    Math.min(1, crew / staffNeeded(SECTORS[company.sector], branch.level)) * management.factor,
  );
  const inputs = inputsFor(recipe, batches);
  let cost = 0n;
  for (const good of Object.keys(inputs).sort()) {
    const need = inputs[good] ?? 0;
    const row = await lockStock(trx, branch.id, good);
    if (row === undefined || freeUnits(row) < need) {
      throw new AppError('NO_STOCK', {
        name: goodOf(good)?.name,
        have: row === undefined ? 0 : freeUnits(row),
        need,
      });
    }
    cost += await takeStock(trx, deps, row, need);
  }
  const running = localMinor(recipe.running, branch.city_id) * BigInt(batches);
  await settle(trx, deps, {
    worldId: company.world_id,
    kind: 'production',
    dedupeKey: `run:${runId}`,
    currency: company.currency,
    from: firm(company.id),
    to: { system: 'market' },
    amountMinor: running,
    fromKind: 'operating_cost',
    toKind: 'operating_cost',
    subject: `تشغيل ${productName(recipe.output)}`,
  });
  cost += running;
  // حصة صاحب الترخيص من قيمة الناتج بالجملة، تُسدد مع بدء التشغيل.
  if (skill.licence !== null && skill.licence.royalty_bps > 0) {
    const { good } = runYield(recipe, batches, skill.level, runId);
    const item = found(goodOf(recipe.output));
    const royalty =
      (wholesaleMinor(item, branch.city_id, now) *
        BigInt(good) *
        BigInt(skill.licence.royalty_bps)) /
      10_000n;
    if (royalty > 0n) {
      await settle(trx, deps, {
        worldId: company.world_id,
        kind: 'royalty',
        dedupeKey: `run:${runId}:royalty`,
        currency: company.currency,
        from: firm(company.id),
        to: firm(skill.licence.owner_id),
        amountMinor: royalty,
        fromKind: 'operating_cost',
        toKind: 'store_sales',
        subject: `ترخيص وصفة ${productName(recipe.output)}`,
      });
      await book(
        trx,
        { worldId: company.world_id, companyId: skill.licence.owner_id, branchId: null },
        now,
        'royalty',
        royalty,
      );
      await trx
        .updateTable('recipe_licences')
        .set((eb) => ({ paid_minor: eb('paid_minor', '+', royalty), updated_at: now }))
        .where('id', '=', skill.licence.id)
        .execute();
      cost += royalty;
    }
  }
  await trx
    .insertInto('production_runs')
    .values({
      id: runId,
      world_id: company.world_id,
      company_id: company.id,
      branch_id: branch.id,
      recipe: recipe.output,
      batches,
      research: skill.level,
      licence_id: skill.licence?.id ?? null,
      inputs: json(inputs),
      cost_minor: cost,
      starts_at: now,
      ends_at: new Date(now.getTime() + Math.round((recipe.minutes * batches * 60_000) / speed)),
      created_at: now,
    })
    .execute();
}

const BATCH = 40;

export async function finishRuns(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('production_runs')
    .selectAll()
    .where('status', '=', 'running')
    .where('ends_at', '<=', now)
    .orderBy('ends_at')
    .orderBy('id')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    const recipe = found(recipeOf(row.recipe));
    const { good, waste } = runYield(recipe, row.batches, row.research, row.id);
    // تكلفة الهالك داخلة في تكلفة السليم.
    await addStock(trx, deps, {
      worldId: row.world_id,
      companyId: row.company_id,
      branchId: row.branch_id,
      goodId: row.recipe,
      units: good,
      costMinor: row.cost_minor,
      quality: qualityAfterResearch(row.research),
    });
    await trx
      .updateTable('production_runs')
      .set({ status: 'done', good_units: good, waste_units: waste })
      .where('id', '=', row.id)
      .execute();
    for (const characterId of await audienceOf(trx, row.company_id)) {
      await notify(trx, deps, {
        worldId: row.world_id,
        characterId,
        eventKey: `run:${row.id}`,
        kind: 'order_arrived',
        subject: `خلص إنتاج ${productName(row.recipe)} × ${good.toLocaleString('en-US')}`,
        link: { type: 'module', id: 'company_hub', ref: row.company_id },
      });
    }
    await tellCompany(trx, deps, row.world_id, row.company_id);
  }
  return rows.length === BATCH;
}

/* ---------- التطوير والترخيص ---------- */

export const researchPrice = (recipe: RecipeDef, level: number, cityId: string): bigint =>
  localMinor(researchCost(recipe, level), cityId);

export async function research(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  companyId: string,
  input: { recipe: string; priceMinor: string },
): Promise<void> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'company.research',
      key,
      request: { companyId, input },
    },
    async (trx) => {
      await lockFor(trx, 'company', companyId);
      const { company } = await access(trx, actor, companyId, 'money');
      requireLive(company);
      await requireClean(trx, companyId);
      const recipe = recipeOf(input.recipe);
      if (recipe === undefined || recipe.model !== SECTORS[company.sector].model) {
        throw new AppError('NOT_SUITABLE');
      }
      const now = deps.clock.now();
      const current = await trx
        .selectFrom('company_research')
        .select('level')
        .where('company_id', '=', companyId)
        .where('recipe', '=', input.recipe)
        .executeTakeFirst();
      const level = (current?.level ?? 0) + 1;
      if (level > MAX_RESEARCH) throw new AppError('LIMIT_REACHED', { max: MAX_RESEARCH });
      const price = researchPrice(recipe, level, company.city_id);
      if (price.toString() !== input.priceMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: price.toString() });
      }
      await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'research',
        dedupeKey: `research:${companyId}:${input.recipe}:${level}`,
        currency: company.currency,
        from: firm(companyId),
        to: { system: 'market' },
        amountMinor: price,
        fromKind: 'operating_cost',
        toKind: 'operating_cost',
        subject: `تطوير وصفة ${productName(input.recipe)}`,
      });
      await book(
        trx,
        { worldId: actor.worldId, companyId, branchId: null },
        now,
        'research',
        -price,
      );
      await trx
        .insertInto('company_research')
        .values({
          world_id: actor.worldId,
          company_id: companyId,
          recipe: input.recipe,
          level,
          updated_at: now,
        })
        .onConflict((oc) =>
          oc.columns(['company_id', 'recipe']).doUpdateSet({ level, updated_at: now }),
        )
        .execute();
      await tellCompany(trx, deps, actor.worldId, companyId);
      return {};
    },
  );
}

export async function licencesOf(db: DbOrTrx, companyId: string): Promise<LicenceDto[]> {
  const rows = await db
    .selectFrom('recipe_licences as l')
    .innerJoin('companies as o', 'o.id', 'l.owner_id')
    .innerJoin('companies as t', 't.id', 'l.licensee_id')
    .selectAll('l')
    .select(['o.name as owner_name', 't.name as licensee_name'])
    .where((eb) => eb.or([eb('l.owner_id', '=', companyId), eb('l.licensee_id', '=', companyId)]))
    .where('l.status', '<>', 'ended')
    .orderBy('l.created_at', 'desc')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    recipe: row.recipe,
    recipeName: productName(row.recipe),
    owner: row.owner_name,
    licensee: row.licensee_name,
    mineIsOwner: row.owner_id === companyId,
    level: row.level,
    royaltyBps: row.royalty_bps,
    paidMinor: row.paid_minor.toString(),
    status: row.status,
  }));
}

export async function offerLicence(
  deps: Deps,
  actor: PlayerActor,
  companyId: string,
  input: { companyNo: string; recipe: string; royaltyBps: number },
): Promise<LicenceDto> {
  const id = newId(deps);
  await transact(deps, async (trx) => {
    await lockFor(trx, 'company', companyId);
    const { company } = await access(trx, actor, companyId, 'people');
    requireLive(company);
    const [target, own] = [
      found(
        await trx
          .selectFrom('companies')
          .selectAll()
          .where('world_id', '=', actor.worldId)
          .where('public_no', '=', input.companyNo)
          .executeTakeFirst(),
      ),
      await trx
        .selectFrom('company_research')
        .select('level')
        .where('company_id', '=', companyId)
        .where('recipe', '=', input.recipe)
        .executeTakeFirst(),
    ];
    if (
      own === undefined ||
      !isLive(target) ||
      target.id === companyId ||
      target.currency !== company.currency ||
      SECTORS[target.sector].model !== SECTORS[company.sector].model
    ) {
      throw new AppError('NOT_ELIGIBLE');
    }
    const open = await trx
      .selectFrom('recipe_licences')
      .select('id')
      .where('owner_id', '=', companyId)
      .where('licensee_id', '=', target.id)
      .where('recipe', '=', input.recipe)
      .where('status', '<>', 'ended')
      .executeTakeFirst();
    if (open !== undefined) throw new AppError('APPLIED_BEFORE');
    const now = deps.clock.now();
    await trx
      .insertInto('recipe_licences')
      .values({
        id,
        world_id: actor.worldId,
        owner_id: companyId,
        licensee_id: target.id,
        recipe: input.recipe,
        level: own.level,
        royalty_bps: input.royaltyBps,
        status: 'offered',
        created_at: now,
        updated_at: now,
      })
      .execute();
    for (const characterId of await audienceOf(trx, target.id)) {
      await notify(trx, deps, {
        worldId: actor.worldId,
        characterId,
        eventKey: `licence:${id}`,
        kind: 'offer_in',
        subject: `ترخيص وصفة ${productName(input.recipe)} من ${company.name}`,
        link: { type: 'module', id: 'company_hub', ref: target.id },
      });
    }
    await tellCompany(trx, deps, actor.worldId, companyId);
    await tellCompany(trx, deps, actor.worldId, target.id);
  });
  return found((await licencesOf(deps.db, companyId)).find((item) => item.id === id));
}

/** المرخَّص له يقبل أو يرفض، وأي طرف ينهي ترخيصاً سارياً. التشغيل الجاري يكمل بشروطه. */
export async function answerLicence(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  accept: boolean,
): Promise<LicenceDto> {
  const row = await transact(deps, async (trx) => {
    const licence = found(
      await trx
        .selectFrom('recipe_licences')
        .selectAll()
        .where('id', '=', id)
        .where('world_id', '=', actor.worldId)
        .forUpdate()
        .executeTakeFirst(),
    );
    if (licence.status === 'ended') throw new AppError('STAGE_PASSED');
    const side = async (companyId: string) => {
      try {
        await access(trx, actor, companyId, 'people');
        return true;
      } catch (error) {
        if (error instanceof AppError) return false;
        throw error;
      }
    };
    const licensee = await side(licence.licensee_id);
    if (!licensee && (accept || !(await side(licence.owner_id)))) throw new AppError('FORBIDDEN');
    if (accept && licence.status !== 'offered') throw new AppError('STAGE_PASSED');
    const status = accept ? ('active' as const) : ('ended' as const);
    await trx
      .updateTable('recipe_licences')
      .set({ status, updated_at: deps.clock.now() })
      .where('id', '=', id)
      .execute();
    await tellCompany(trx, deps, actor.worldId, licence.owner_id);
    await tellCompany(trx, deps, actor.worldId, licence.licensee_id);
    return { ...licence, status };
  });
  const [owner, licensee] = await Promise.all(
    [row.owner_id, row.licensee_id].map((companyId) =>
      deps.db
        .selectFrom('companies')
        .select('name')
        .where('id', '=', companyId)
        .executeTakeFirstOrThrow(),
    ),
  );
  return {
    id: row.id,
    recipe: row.recipe,
    recipeName: productName(row.recipe),
    owner: owner?.name ?? '',
    licensee: licensee?.name ?? '',
    mineIsOwner: false,
    level: row.level,
    royaltyBps: row.royalty_bps,
    paidMinor: row.paid_minor.toString(),
    status: row.status,
  };
}
