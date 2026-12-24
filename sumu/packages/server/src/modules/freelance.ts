/**
 * العمل الحر (القسمان 16 و17) فوق محرك packages/economy.
 *
 * الحالة المحفوظة لحظة تسوية واحدة. كل قراءة أو فعل يحسب ما بعدها بساعة الخادم، فلا عدّاد يعمل
 * والتطبيق مقفل ولا دورة تُحسب مرتين.
 */
import type { FreelanceDto } from '@sumu/contracts';
import {
  capacitySeconds,
  collectFreelance,
  cyclePayMinor,
  cycleSeconds,
  type CycleTerms,
  divideRounded,
  equipmentFactor,
  type FreelanceState,
  hqFactor,
  hqScore,
  potentialDailyPayMinor,
  settleFreelance,
  skillFactor,
  startFreelance as beginCycle,
  storageFullAtMs,
  UPGRADE_KINDS,
  UPGRADE_LIMITS,
  type UpgradeKind,
  upgradePriceMinor,
  type UpgradePrices,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { membershipAt } from './membership.ts';
import type { PlayerActor } from './players.ts';
import { factsOf } from './property-value.ts';
import { setting } from './settings.ts';
import { pay, receive } from './wallet.ts';

type Row = Selectable<DB['freelance_profiles']>;
type Levels = Readonly<Record<UpgradeKind, number>> & { readonly hq_score_ppm: bigint | null };

const UPGRADE_NAMES: Readonly<Record<UpgradeKind, string>> = {
  speed: 'ترقية السرعة',
  storage: 'ترقية السعة',
  skill: 'ترقية المهارات',
  equipment: 'ترقية المعدات',
};

const START: Levels = { speed: 0, storage: 0, skill: 0, equipment: 0, hq_score_ppm: null };

function termsOf(levels: Levels): CycleTerms {
  return {
    cycleMs: cycleSeconds(levels.speed) * 1_000,
    payMinor: cyclePayMinor({
      skill: skillFactor(levels.skill),
      equipment: equipmentFactor(levels.equipment),
      hq: hqFactor(levels.hq_score_ppm),
    }),
  };
}

const capacityOf = (levels: Levels) => capacitySeconds(levels.storage) * 1_000;
const hourly = ({ payMinor, cycleMs }: CycleTerms) =>
  divideRounded(payMinor * 3_600_000n, BigInt(cycleMs), 'DOWN');

function stateOf(row: Row): FreelanceState {
  return {
    settledAtMs: row.settled_at.getTime(),
    current: { cycleMs: Number(row.cycle_ms), payMinor: row.cycle_pay_minor },
    progressMs: Number(row.progress_ms),
    storedMs: Number(row.stored_ms),
    readyMinor: row.ready_minor,
    readyCycles: row.ready_cycles,
  };
}

interface Advanced {
  readonly state: FreelanceState;
  readonly autoMinor: bigint;
  readonly autoCycles: number;
  readonly autoOn: boolean;
}

/** يسوّي إلى الآن، وينتقل من التلقائي إلى اليدوي عند لحظة انتهاء العضوية نفسها. */
async function advance(db: DbOrTrx, row: Row, now: Date): Promise<Advanced> {
  const next = termsOf(row);
  const capacityMs = capacityOf(row);
  const until = now.getTime();
  let state = stateOf(row);
  let autoMinor = 0n;
  let autoCycles = 0;
  let autoOn = row.auto_collect;
  if (autoOn && state.settledAtMs < until) {
    const windows = await db
      .selectFrom('memberships')
      .select(['starts_at', 'ends_at'])
      .where('character_id', '=', row.character_id)
      .where('ends_at', '>', row.settled_at)
      .where('starts_at', '<=', now)
      .execute();
    while (autoOn && state.settledAtMs < until) {
      const at = state.settledAtMs;
      const end = Math.max(
        0,
        ...windows.filter((w) => w.starts_at.getTime() <= at).map((w) => w.ends_at.getTime()),
      );
      if (end <= at) {
        // التجديد بالطريق: نوقف عند نهاية المدة، والجمع يكمل أول ما يوصل إشعار المتجر.
        autoOn = await renewalPending(db, row.character_id, now);
        break;
      }
      const step = settleFreelance(state, {
        untilMs: Math.min(end, until),
        next,
        capacityMs,
        autoCollect: true,
      });
      state = step.state;
      autoMinor += step.autoMinor;
      autoCycles += step.autoCycles;
    }
  }
  if (!autoOn) {
    state = settleFreelance(state, { untilMs: until, next, capacityMs, autoCollect: false }).state;
  }
  return { state, autoMinor, autoCycles, autoOn };
}

/** اشتراك تجديده شغّال ومدته خلصت من وقت قريب، وإشعار تجديده ما انسجل للحين. */
async function renewalPending(db: DbOrTrx, characterId: string, now: Date): Promise<boolean> {
  const row = await db
    .selectFrom('subscriptions')
    .select('id')
    .where('character_id', '=', characterId)
    .where('status', '=', 'active')
    .where('auto_renew', '=', true)
    .where('period_ends_at', '<=', now)
    .where('period_ends_at', '>', new Date(now.getTime() - 3 * 86_400_000))
    .executeTakeFirst();
  return row !== undefined;
}

function fullAt(state: FreelanceState, levels: Levels, autoOn: boolean): Date | null {
  if (autoOn) return null;
  return new Date(storageFullAtMs(state, capacityOf(levels)) ?? state.settledAtMs);
}

const lockProfile = (trx: Trx, characterId: string) =>
  trx
    .selectFrom('freelance_profiles')
    .selectAll()
    .where('character_id', '=', characterId)
    .forUpdate()
    .executeTakeFirst();

async function save(
  trx: Trx,
  deps: Deps,
  row: Row,
  state: FreelanceState,
  patch: Partial<
    Pick<
      Row,
      | 'speed'
      | 'storage'
      | 'skill'
      | 'equipment'
      | 'hq_score_ppm'
      | 'hq_label'
      | 'auto_collect'
      | 'collected_minor'
      | 'collected_cycles'
      | 'spent_minor'
    >
  >,
): Promise<Row> {
  const levels = { ...row, ...patch };
  const nextFull = fullAt(state, levels, levels.auto_collect);
  // بعد تنبيه الامتلاء لا نكرره حتى يتحرك الإنتاج من جديد.
  const stillFull = nextFull !== null && nextFull.getTime() <= state.settledAtMs;
  return trx
    .updateTable('freelance_profiles')
    .set({
      ...patch,
      settled_at: new Date(state.settledAtMs),
      cycle_ms: BigInt(state.current.cycleMs),
      cycle_pay_minor: state.current.payMinor,
      progress_ms: BigInt(state.progressMs),
      stored_ms: BigInt(state.storedMs),
      ready_minor: state.readyMinor,
      ready_cycles: state.readyCycles,
      full_at: nextFull,
      full_notified: stillFull && row.full_notified,
      version: row.version + 1n,
      updated_at: deps.clock.now(),
    })
    .where('character_id', '=', row.character_id)
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** يسوّي الصف المقفل ويودع ما جمعه المشترك تلقائياً في قيد واحد. */
async function settle(trx: Trx, deps: Deps, row: Row): Promise<Row> {
  const now = deps.clock.now();
  const result = await advance(trx, row, now);
  if (result.autoMinor > 0n) {
    await receive(trx, deps, {
      owner: { worldId: row.world_id, characterId: row.character_id },
      amountMinor: result.autoMinor,
      kind: 'freelance_auto',
      entryKind: 'freelance_income',
      subject: null,
      dedupeKey: `freelance:auto:${row.character_id}:${row.version}`,
      metadata: { cycles: result.autoCycles },
      from: { system: 'market' },
    });
  }
  return save(trx, deps, row, result.state, {
    auto_collect: result.autoOn,
    collected_minor: row.collected_minor + result.autoMinor,
    collected_cycles: row.collected_cycles + BigInt(result.autoCycles),
  });
}

/* ---------- العرض ---------- */

function dto(
  row: Row | undefined,
  state: FreelanceState | null,
  input: { now: Date; prices: UpgradePrices; member: boolean; autoOn: boolean },
): FreelanceDto {
  const levels: Levels = row ?? START;
  const next = termsOf(levels);
  const capacityMs = capacityOf(levels);
  const current = state === null || state.progressMs === 0 ? next : state.current;
  const full = state !== null && !input.autoOn ? fullAt(state, levels, false) : null;
  const isFull = full !== null && full.getTime() <= input.now.getTime();
  const cycleEnd =
    state === null ? null : new Date(state.settledAtMs + current.cycleMs - state.progressMs);
  const units = {
    speed: (level: number) => cycleSeconds(level),
    storage: (level: number) => capacitySeconds(level),
    skill: (level: number) => Number(skillFactor(level)),
    equipment: (level: number) => Number(equipmentFactor(level)),
  } satisfies Record<UpgradeKind, (level: number) => number>;
  return {
    started: row !== undefined,
    serverTime: input.now.toISOString(),
    currency: 'SAR',
    readyMinor: (state?.readyMinor ?? 0n).toString(),
    readyCycles: state?.readyCycles ?? 0,
    // إن كانت السعة تمتلئ قبل اكتمال الدورة، فالنهاية المعروضة هي لحظة الامتلاء في fullAt.
    cycleEndsAt:
      cycleEnd === null || isFull || (full !== null && cycleEnd > full)
        ? null
        : cycleEnd.toISOString(),
    cycleSeconds: next.cycleMs / 1_000,
    cyclePayMinor: next.payMinor.toString(),
    perHourMinor: hourly(next).toString(),
    perDayMinor: potentialDailyPayMinor(next.payMinor, next.cycleMs / 1_000).toString(),
    storageUsedSeconds: Math.min(
      capacityMs / 1_000,
      ((state?.storedMs ?? 0) + (input.autoOn ? 0 : (state?.progressMs ?? 0))) / 1_000,
    ),
    storageSeconds: capacityMs / 1_000,
    fullAt: full?.toISOString() ?? null,
    full: isFull,
    skillFactorPpm: units.skill(levels.skill),
    equipmentFactorPpm: units.equipment(levels.equipment),
    hqFactorPpm: Number(hqFactor(levels.hq_score_ppm)),
    hqLabel: row?.hq_label ?? null,
    autoCollect: input.autoOn,
    autoCollectAllowed: input.member,
    collectedMinor: (row?.collected_minor ?? 0n).toString(),
    collectedCycles: Number(row?.collected_cycles ?? 0n),
    spentMinor: (row?.spent_minor ?? 0n).toString(),
    upgrades: UPGRADE_KINDS.map((kind) => {
      const level = levels[kind];
      const price = upgradePriceMinor(input.prices, kind, level + 1);
      const after = price === null ? null : termsOf({ ...levels, [kind]: level + 1 });
      return {
        kind,
        level,
        max: UPGRADE_LIMITS[kind],
        priceMinor: price?.toString() ?? null,
        now: units[kind](level),
        next: price === null ? null : units[kind](level + 1),
        hourNowMinor: hourly(next).toString(),
        hourNextMinor: after === null ? null : hourly(after).toString(),
      };
    }),
  };
}

async function present(db: DbOrTrx, deps: Deps, row: Row | undefined): Promise<FreelanceDto> {
  const now = deps.clock.now();
  const { value: prices } = await setting(db, 'freelance.prices', now);
  if (row === undefined) return dto(undefined, null, { now, prices, member: false, autoOn: false });
  const [{ state, autoOn }, member] = await Promise.all([
    advance(db, row, now),
    membershipAt(db, row.character_id, now),
  ]);
  return dto(row, state, { now, prices, member: member !== undefined, autoOn });
}

const profile = (db: DbOrTrx, characterId: string) =>
  db
    .selectFrom('freelance_profiles')
    .selectAll()
    .where('character_id', '=', characterId)
    .executeTakeFirst();

export async function freelance(deps: Deps, actor: PlayerActor): Promise<FreelanceDto> {
  let row = await profile(deps.db, actor.characterId);
  // المشترك يرى رصيده محدثاً عند فتح المحطة بدل انتظار جولة العامل.
  if (row?.auto_collect === true) {
    const cycleMs = Number(row.cycle_ms);
    const due = row.settled_at.getTime() + cycleMs - Number(row.progress_ms);
    if (due <= deps.clock.now().getTime()) {
      row = await transact(deps, async (trx) => {
        const locked = found(await lockProfile(trx, actor.characterId));
        const settled = await settle(trx, deps, locked);
        await emit(trx, deps, actor.worldId, [
          { characterId: actor.characterId, types: ['balance'] },
        ]);
        return settled;
      });
    }
  }
  return present(deps.db, deps, row);
}

/** ملخص الشاشة الرئيسية: قراءة فقط بلا قفل. */
export async function freelanceSummary(db: DbOrTrx, deps: Deps, characterId: string) {
  const row = await profile(db, characterId);
  if (row === undefined) return null;
  const now = deps.clock.now();
  const { state, autoOn } = await advance(db, row, now);
  const terms = termsOf(row);
  const full = fullAt(state, row, autoOn);
  const isFull = full !== null && full <= now;
  const current = state.progressMs === 0 ? terms : state.current;
  return {
    readyMinor: state.readyMinor.toString(),
    perHourMinor: hourly(terms).toString(),
    currency: 'SAR' as const,
    full: isFull,
    fullAt: full?.toISOString() ?? null,
    cycleEndsAt: isFull
      ? null
      : new Date(state.settledAtMs + current.cycleMs - state.progressMs).toISOString(),
    usedPpm: autoOn
      ? 0
      : Math.min(
          1_000_000,
          Math.round(((state.storedMs + state.progressMs) / capacityOf(row)) * 1_000_000),
        ),
  };
}

/** دخل اليوم بجمع متواصل: الآن، ولو كان هذا العقار هو المقر. */
export async function hqOutlook(db: DbOrTrx, characterId: string, scorePpm: bigint) {
  const row = await profile(db, characterId);
  const levels: Levels = row ?? START;
  const day = ({ payMinor, cycleMs }: CycleTerms) =>
    potentialDailyPayMinor(payMinor, cycleMs / 1_000);
  return {
    dayNowMinor: day(termsOf(levels)),
    dayAfterMinor: day(termsOf({ ...levels, hq_score_ppm: scorePpm })),
    label: row?.hq_label ?? null,
  };
}

/* ---------- الأفعال ---------- */

/** مقر اختاره اللاعب قبل ما يبدأ العمل الحر. */
async function chosenHq(trx: Trx, characterId: string, now: Date) {
  const row = await trx
    .selectFrom('properties')
    .selectAll()
    .where('owner_kind', '=', 'character')
    .where('owner_id', '=', characterId)
    .where('use', '=', 'hq')
    .executeTakeFirst();
  return row === undefined
    ? { hq_score_ppm: null, hq_label: null }
    : { hq_score_ppm: hqScore(factsOf(row, now)).scorePpm, hq_label: row.title };
}

export async function start(deps: Deps, actor: PlayerActor): Promise<FreelanceDto> {
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    const hq = await chosenHq(trx, actor.characterId, now);
    const levels: Levels = { ...START, hq_score_ppm: hq.hq_score_ppm };
    const terms = termsOf(levels);
    const state = beginCycle(now.getTime(), terms);
    const inserted = await trx
      .insertInto('freelance_profiles')
      .values({
        character_id: actor.characterId,
        world_id: actor.worldId,
        settled_at: now,
        cycle_ms: BigInt(terms.cycleMs),
        cycle_pay_minor: terms.payMinor,
        ...hq,
        full_at: fullAt(state, levels, false),
        started_at: now,
        updated_at: now,
      })
      .onConflict((oc) => oc.column('character_id').doNothing())
      .returning('character_id')
      .executeTakeFirst();
    if (inserted !== undefined) {
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['freelance'] },
      ]);
    }
  });
  return present(deps.db, deps, await profile(deps.db, actor.characterId));
}

export async function collect(deps: Deps, actor: PlayerActor, key: string) {
  const result = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'freelance.collect',
      key,
      request: {},
    },
    async (trx) => {
      const row = await settle(trx, deps, found(await lockProfile(trx, actor.characterId)));
      const taken = collectFreelance(stateOf(row));
      if (taken.collectedCycles === 0) {
        const left = Number(row.cycle_ms) - Number(row.progress_ms);
        throw new AppError('NOTHING_READY', {
          readyAt: new Date(row.settled_at.getTime() + left).toISOString(),
        });
      }
      const moved = await receive(trx, deps, {
        owner: actor,
        amountMinor: taken.collectedMinor,
        kind: 'freelance_collect',
        entryKind: 'freelance_income',
        subject: null,
        dedupeKey: `freelance:collect:${actor.characterId}:${row.version}`,
        metadata: { cycles: taken.collectedCycles },
        from: { system: 'market' },
      });
      await save(trx, deps, row, taken.state, {
        collected_minor: row.collected_minor + taken.collectedMinor,
        collected_cycles: row.collected_cycles + BigInt(taken.collectedCycles),
      });
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance', 'freelance'] },
      ]);
      return { collectedNowMinor: taken.collectedMinor.toString(), entryId: moved.entryId };
    },
  );
  const view = await present(deps.db, deps, await profile(deps.db, actor.characterId));
  return { ...view, ...result };
}

export async function upgrade(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { kind: UpgradeKind; level: number; priceMinor: string },
): Promise<FreelanceDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'freelance.upgrade',
      key,
      request: input,
    },
    async (trx) => {
      const row = await settle(trx, deps, found(await lockProfile(trx, actor.characterId)));
      const level = row[input.kind] + 1;
      const { value: prices } = await setting(trx, 'freelance.prices', deps.clock.now());
      const price = upgradePriceMinor(prices, input.kind, level);
      if (price === null) throw new AppError('LIMIT_REACHED');
      if (input.level !== level || price.toString() !== input.priceMinor) {
        throw new AppError('PRICE_CHANGED', { level, priceMinor: price.toString() });
      }
      const moved = await pay(trx, deps, {
        owner: actor,
        amountMinor: price,
        kind: 'freelance_upgrade',
        entryKind: 'freelance_upgrade',
        subject: `${UPGRADE_NAMES[input.kind]} ${level}`,
        dedupeKey: `freelance:upgrade:${actor.characterId}:${input.kind}:${level}`,
        to: { system: 'market' },
      });
      invariant(!moved.duplicate, 'an upgrade level was paid twice');
      await trx
        .insertInto('freelance_upgrades')
        .values({
          id: newId(deps),
          world_id: actor.worldId,
          character_id: actor.characterId,
          kind: input.kind,
          level,
          price_minor: price,
          transaction_id: moved.transactionId,
          created_at: deps.clock.now(),
        })
        .execute();
      // الدورة الجارية تكمل بشروطها، والجديدة تأخذ المستوى الجديد.
      await save(trx, deps, row, stateOf(row), {
        [input.kind]: level,
        spent_minor: row.spent_minor + price,
      });
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance', 'freelance'] },
      ]);
      return {};
    },
  );
  return present(deps.db, deps, await profile(deps.db, actor.characterId));
}

export async function setAutoCollect(
  deps: Deps,
  actor: PlayerActor,
  on: boolean,
): Promise<FreelanceDto> {
  await transact(deps, async (trx) => {
    let row = await settle(trx, deps, found(await lockProfile(trx, actor.characterId)));
    if (row.auto_collect === on) return;
    const now = deps.clock.now();
    if (on && (await membershipAt(trx, actor.characterId, now)) === undefined) {
      throw new AppError('MEMBERS_ONLY');
    }
    let state = stateOf(row);
    if (on && state.readyCycles > 0) {
      // ما اكتمل قبل التشغيل يُجمع معه، فلا يبقى مبلغ عالق في سعة ما عاد تُستعمل.
      const taken = collectFreelance(state);
      await receive(trx, deps, {
        owner: actor,
        amountMinor: taken.collectedMinor,
        kind: 'freelance_auto',
        entryKind: 'freelance_income',
        subject: null,
        dedupeKey: `freelance:auto:${actor.characterId}:${row.version}`,
        metadata: { cycles: taken.collectedCycles },
        from: { system: 'market' },
      });
      row = {
        ...row,
        collected_minor: row.collected_minor + taken.collectedMinor,
        collected_cycles: row.collected_cycles + BigInt(taken.collectedCycles),
      };
      state = taken.state;
    }
    await save(trx, deps, row, state, {
      auto_collect: on,
      collected_minor: row.collected_minor,
      collected_cycles: row.collected_cycles,
    });
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['balance', 'freelance'] },
    ]);
  });
  return present(deps.db, deps, await profile(deps.db, actor.characterId));
}

/** يغيّر المقر بعد تسوية الإنتاج السابق بشروطه (القسم 18). */
export async function setHeadquarters(
  trx: Trx,
  deps: Deps,
  characterId: string,
  hq: { scorePpm: bigint; label: string } | null,
): Promise<void> {
  const locked = await lockProfile(trx, characterId);
  if (locked === undefined) return;
  const row = await settle(trx, deps, locked);
  await save(trx, deps, row, stateOf(row), {
    hq_score_ppm: hq?.scorePpm ?? null,
    hq_label: hq?.label ?? null,
  });
}

/* ---------- الأعمال المجدولة ---------- */

const BATCH = 50;

/** يودع للمشتركين دوراتهم المكتملة. يعيد true إذا بقي غيرهم. */
export async function autoCollectBatch(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('freelance_profiles')
    .selectAll()
    .where('auto_collect', '=', true)
    .where('settled_at', '<=', new Date(now.getTime() - 10 * 60_000))
    .orderBy('settled_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    const settled = await settle(trx, deps, row);
    if (settled.collected_minor !== row.collected_minor) {
      await emit(trx, deps, row.world_id, [
        { characterId: row.character_id, types: ['balance', 'freelance'] },
      ]);
    }
  }
  return rows.length === BATCH;
}

export async function notifyFull(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('freelance_profiles')
    .selectAll()
    .where('full_notified', '=', false)
    .where('full_at', '<=', now)
    .orderBy('full_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    const { state } = await advance(trx, row, now);
    await trx
      .updateTable('freelance_profiles')
      .set({ full_notified: true })
      .where('character_id', '=', row.character_id)
      .execute();
    await notify(trx, deps, {
      worldId: row.world_id,
      characterId: row.character_id,
      eventKey: `freelance-full:${row.version}`,
      kind: 'freelance_full',
      amountMinor: state.readyMinor,
      currency: 'SAR',
      link: { type: 'module', id: 'freelance' },
    });
    await emit(trx, deps, row.world_id, [
      { characterId: row.character_id, types: ['notification', 'freelance'] },
    ]);
  }
  return rows.length === BATCH;
}
