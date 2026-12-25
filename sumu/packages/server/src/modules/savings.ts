/**
 * الادخار (القسم 10): هدف له حساب حقيقي في الدفتر، وودائع بأصل وربح معلومين قبل الربط.
 * النقل بين حسابات اللاعب نفسه ما يُحسب دخلاً ولا مصروفاً.
 */
import type { SavingsDto, SavingsGoalDto, TermDepositDto } from '@sumu/contracts';
import { basisPoints, civilAt, instantOf, RIYADH } from '@sumu/economy';
import type { Selectable } from 'kysely';
import { attempt, lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { createBankAccount, sumuBankId } from './accounts.ts';
import { bankById, bankCost, depositBps, requireActivity, termsAt } from './bank-terms.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { post } from './ledger.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { type Owner, pay, receive, wallet } from './wallet.ts';

const MAX_GOALS = 6;
type GoalRow = Selectable<DB['savings_goals']> & { balance_minor: bigint; ledger_id: string };
type Every = NonNullable<GoalRow['auto_every']>;

/** الموعد القادم: 21:30 بالرياض، بعد الراتب بنصف ساعة. */
export function nextAutoAt(from: Date, every: Every): Date {
  const civil = civilAt(from, RIYADH);
  const at = { ...civil, hour: 21, minute: 30, second: 0 };
  const candidate = instantOf(at, RIYADH);
  if (every === 'daily' && candidate > from) return candidate;
  const moved =
    every === 'monthly'
      ? new Date(Date.UTC(civil.year, civil.month, Math.min(civil.day, 28)))
      : new Date(Date.UTC(civil.year, civil.month - 1, civil.day + (every === 'daily' ? 1 : 7)));
  return instantOf(
    {
      ...at,
      year: moved.getUTCFullYear(),
      month: moved.getUTCMonth() + 1,
      day: moved.getUTCDate(),
    },
    RIYADH,
  );
}

const goals = (db: DbOrTrx) =>
  db
    .selectFrom('savings_goals as g')
    .innerJoin('bank_accounts as a', 'a.id', 'g.bank_account_id')
    .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
    .selectAll('g')
    .select(['l.balance_minor', 'l.id as ledger_id']);

function goalDto(row: GoalRow): SavingsGoalDto {
  return {
    id: row.id,
    name: row.name,
    accountId: row.bank_account_id,
    savedMinor: row.balance_minor.toString(),
    targetMinor: row.target_minor.toString(),
    currency: 'SAR',
    autoMinor: row.auto_minor?.toString() ?? null,
    autoEvery: row.auto_every,
    nextAutoAt: row.next_auto_at?.toISOString() ?? null,
    reachedAt: row.reached_at?.toISOString() ?? null,
  };
}

const deposits = (db: DbOrTrx) =>
  db
    .selectFrom('term_deposits as d')
    .innerJoin('banks as b', 'b.id', 'd.bank_id')
    .selectAll('d')
    .select('b.name_ar as bank_name');

type DepositRow = Awaited<ReturnType<ReturnType<typeof deposits>['execute']>>[number];

function depositDto(row: DepositRow): TermDepositDto {
  return {
    id: row.id,
    name: row.name,
    bankName: row.bank_name,
    principalMinor: row.principal_minor.toString(),
    profitMinor: row.profit_minor.toString(),
    currency: 'SAR',
    startsAt: row.starts_at.toISOString(),
    maturesAt: row.matures_at.toISOString(),
    status: row.status,
    closedAt: row.closed_at?.toISOString() ?? null,
  };
}

export async function savings(deps: Deps, actor: PlayerActor): Promise<SavingsDto> {
  const now = deps.clock.now();
  const [account, goalRows, depositRows, products, min] = await Promise.all([
    wallet(deps.db, actor),
    goals(deps.db)
      .where('g.character_id', '=', actor.characterId)
      .where('g.status', '=', 'active')
      .orderBy('g.created_at')
      .execute(),
    deposits(deps.db)
      .where('d.character_id', '=', actor.characterId)
      .orderBy('d.created_at', 'desc')
      .limit(30)
      .execute(),
    setting(deps.db, 'deposits.products', now),
    setting(deps.db, 'deposits.min_minor', now),
  ]);
  return {
    serverTime: now.toISOString(),
    availableMinor: account.availableMinor.toString(),
    currency: 'SAR',
    goals: goalRows.map(goalDto),
    deposits: depositRows.map(depositDto),
    products: Object.entries(products.value).map(([id, product]) => ({ id, ...product })),
    minDepositMinor: min.value,
  };
}

/* ---------- الأهداف ---------- */

const goalById = async (db: DbOrTrx, actor: PlayerActor, id: string) =>
  found(
    await goals(db)
      .where('g.id', '=', id)
      .where('g.character_id', '=', actor.characterId)
      .where('g.status', '=', 'active')
      .executeTakeFirst(),
  );

export async function createGoal(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { name: string; targetMinor: string; autoMinor: string | null; autoEvery: Every | null },
): Promise<SavingsGoalDto> {
  if ((input.autoMinor === null) !== (input.autoEvery === null)) {
    throw new AppError('VALIDATION', { field: 'autoEvery' });
  }
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'savings.goal',
      key,
      request: input,
    },
    async (trx) => {
      await lockFor(trx, 'savings', actor.characterId);
      const { count } = await trx
        .selectFrom('savings_goals')
        .select((eb) => eb.fn.countAll<bigint>().as('count'))
        .where('character_id', '=', actor.characterId)
        .where('status', '=', 'active')
        .executeTakeFirstOrThrow();
      if (Number(count) >= MAX_GOALS) throw new AppError('LIMIT_REACHED', { max: MAX_GOALS });
      const now = deps.clock.now();
      const account = await createBankAccount(trx, deps, actor, {
        bankId: await sumuBankId(trx, actor.worldId),
        currency: 'SAR',
        name: input.name,
        type: 'savings',
      });
      const goalId = newId(deps);
      await trx
        .insertInto('savings_goals')
        .values({
          id: goalId,
          world_id: actor.worldId,
          character_id: actor.characterId,
          bank_account_id: account.id,
          name: input.name,
          target_minor: BigInt(input.targetMinor),
          auto_minor: input.autoMinor === null ? null : BigInt(input.autoMinor),
          auto_every: input.autoEvery,
          next_auto_at: input.autoEvery === null ? null : nextAutoAt(now, input.autoEvery),
          created_at: now,
          updated_at: now,
        })
        .execute();
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['savings', 'balance'] },
      ]);
      return { id: goalId };
    },
  );
  return goalDto(await goalById(deps.db, actor, id));
}

export async function updateGoal(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: {
    name?: string | undefined;
    targetMinor?: string | undefined;
    auto?: { amountMinor: string; every: Every } | null | undefined;
  },
): Promise<SavingsGoalDto> {
  await transact(deps, async (trx) => {
    await lockFor(trx, 'goal', id);
    const goal = await goalById(trx, actor, id);
    const now = deps.clock.now();
    await trx
      .updateTable('savings_goals')
      .set({
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.targetMinor === undefined ? {} : { target_minor: BigInt(input.targetMinor) }),
        ...(input.auto === undefined
          ? {}
          : input.auto === null
            ? { auto_minor: null, auto_every: null, next_auto_at: null }
            : {
                auto_minor: BigInt(input.auto.amountMinor),
                auto_every: input.auto.every,
                next_auto_at: nextAutoAt(now, input.auto.every),
              }),
        updated_at: now,
      })
      .where('id', '=', id)
      .execute();
    if (input.name !== undefined) {
      await trx
        .updateTable('bank_accounts')
        .set({ name: input.name })
        .where('id', '=', goal.bank_account_id)
        .execute();
    }
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['savings'] }]);
  });
  return goalDto(await goalById(deps.db, actor, id));
}

/** ينقل بين الأساسي والهدف، ويعلن الوصول مرة واحدة. */
async function move(
  trx: Trx,
  deps: Deps,
  owner: Owner,
  goal: GoalRow,
  signedMinor: bigint,
  dedupeKey: string,
): Promise<void> {
  const own = await wallet(trx, owner);
  const entryKind = signedMinor > 0n ? 'savings_in' : 'savings_out';
  const posted = await post(trx, deps, {
    worldId: owner.worldId,
    kind: entryKind,
    dedupeKey,
    currency: 'SAR',
    occurredAt: deps.clock.now(),
    postings: [
      { accountId: own.ledgerId, amountMinor: -signedMinor, entryKind, subject: goal.name },
      { accountId: goal.ledger_id, amountMinor: signedMinor, entryKind, subject: goal.name },
    ],
  });
  const saved = posted.entries.find((entry) => entry.accountId === goal.ledger_id);
  invariant(saved !== undefined, 'goal posting is missing');
  if (goal.reached_at === null && saved.balanceAfterMinor >= goal.target_minor) {
    await trx
      .updateTable('savings_goals')
      .set({ reached_at: deps.clock.now() })
      .where('id', '=', goal.id)
      .execute();
    await notify(trx, deps, {
      ...owner,
      eventKey: `goal:${goal.id}`,
      kind: 'goal_reached',
      subject: goal.name,
      amountMinor: saved.balanceAfterMinor,
      currency: 'SAR',
      link: { type: 'module', id: 'main_bank', ref: 'savings' },
    });
  }
}

export async function moveGoal(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { direction: 'in' | 'out'; amountMinor: string },
): Promise<SavingsGoalDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'savings.move',
      key,
      request: { id, ...input },
    },
    async (trx) => {
      await lockFor(trx, 'goal', id);
      const goal = await goalById(trx, actor, id);
      const amount = BigInt(input.amountMinor);
      await move(
        trx,
        deps,
        actor,
        goal,
        input.direction === 'in' ? amount : -amount,
        `goal:${id}:${key}`,
      );
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['savings', 'balance', 'notification'] },
      ]);
      return {};
    },
  );
  return goalDto(await goalById(deps.db, actor, id));
}

export async function closeGoal(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    await lockFor(trx, 'goal', id);
    const goal = await goalById(trx, actor, id);
    const now = deps.clock.now();
    if (goal.balance_minor > 0n) {
      await move(trx, deps, actor, goal, -goal.balance_minor, `goal:${id}:close`);
    }
    await trx
      .updateTable('savings_goals')
      .set({
        status: 'closed',
        auto_minor: null,
        auto_every: null,
        next_auto_at: null,
        updated_at: now,
      })
      .where('id', '=', id)
      .execute();
    await trx
      .updateTable('bank_accounts')
      .set({ status: 'closed', closed_at: now })
      .where('id', '=', goal.bank_account_id)
      .execute();
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['savings', 'balance'] },
    ]);
  });
}

const BATCH = 50;

/** الإيداع الدوري. إن ما كفى الرصيد يُتخطى الموعد بلا دين ولا سحب جزئي. */
export async function autoSaveBatch(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await goals(trx)
    .where('g.status', '=', 'active')
    .where('g.next_auto_at', '<=', now)
    .orderBy('g.next_auto_at')
    .limit(BATCH)
    .forUpdate('g')
    .skipLocked()
    .execute();
  for (const goal of rows) {
    const { auto_minor: amount, auto_every: every, next_auto_at: at } = goal;
    if (amount === null || every === null || at === null) continue;
    const owner = { worldId: goal.world_id, characterId: goal.character_id };
    await attempt(
      trx,
      () => move(trx, deps, owner, goal, amount, `goal-auto:${goal.id}:${at.toISOString()}`),
      (error) => {
        if (!(error instanceof AppError)) throw error;
      },
    );
    await trx
      .updateTable('savings_goals')
      .set({ next_auto_at: nextAutoAt(now, every) })
      .where('id', '=', goal.id)
      .execute();
    await emit(trx, deps, goal.world_id, [
      { characterId: goal.character_id, types: ['savings', 'balance', 'notification'] },
    ]);
  }
  return rows.length === BATCH;
}

/* ---------- الودائع ---------- */

const depositById = async (db: DbOrTrx, actor: PlayerActor, id: string) =>
  found(
    await deposits(db)
      .where('d.id', '=', id)
      .where('d.character_id', '=', actor.characterId)
      .executeTakeFirst(),
  );

export async function openDeposit(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: {
    product: string;
    amountMinor: string;
    accountId?: string | undefined;
    bankId?: string | undefined;
  },
): Promise<TermDepositDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'savings.deposit',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      const [products, min] = await Promise.all([
        setting(trx, 'deposits.products', now),
        setting(trx, 'deposits.min_minor', now),
      ]);
      const product = found(products.value[input.product as keyof typeof products.value]);
      const principal = BigInt(input.amountMinor);
      if (principal < BigInt(min.value)) {
        throw new AppError('AMOUNT_TOO_SMALL', { minMinor: min.value });
      }
      const bank = await bankById(
        trx,
        actor.worldId,
        input.bankId ?? (await sumuBankId(trx, actor.worldId)),
      );
      await requireActivity(trx, bank, 'deposits');
      const terms = await termsAt(trx, bank.id, now);
      const depositId = newId(deps);
      const moved = await pay(trx, deps, {
        owner: actor,
        accountId: input.accountId,
        currency: 'SAR',
        amountMinor: principal,
        kind: 'deposit_open',
        entryKind: 'deposit_open',
        subject: product.name,
        dedupeKey: `deposit:${depositId}`,
        to: { system: 'deposits' },
      });
      await trx
        .insertInto('term_deposits')
        .values({
          id: depositId,
          world_id: actor.worldId,
          character_id: actor.characterId,
          bank_id: bank.id,
          product: input.product,
          name: product.name,
          principal_minor: principal,
          profit_minor: basisPoints(
            principal,
            BigInt(depositBps(product, terms.deposit_extra_bps)),
          ),
          starts_at: now,
          matures_at: new Date(now.getTime() + product.days * 86_400_000),
          open_transaction_id: moved.transactionId,
          created_at: now,
        })
        .execute();
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['savings', 'balance'] },
      ]);
      return { id: depositId };
    },
  );
  return depositDto(await depositById(deps.db, actor, id));
}

type LockedDeposit = Selectable<DB['term_deposits']>;

/** يعيد الأصل من وعاء الودائع، والربح بقيد مستقل عند الاستحقاق فقط. */
async function settleDeposit(
  trx: Trx,
  deps: Deps,
  deposit: LockedDeposit,
  status: 'matured' | 'broken',
): Promise<void> {
  const now = deps.clock.now();
  const owner = { worldId: deposit.world_id, characterId: deposit.character_id };
  const principal = await receive(trx, deps, {
    owner,
    amountMinor: deposit.principal_minor,
    kind: 'deposit_close',
    entryKind: 'deposit_principal',
    subject: deposit.name,
    dedupeKey: `deposit:${deposit.id}:close`,
    from: { system: 'deposits' },
  });
  if (status === 'matured' && deposit.profit_minor > 0n) await payProfit(trx, deps, deposit, owner);
  await trx
    .updateTable('term_deposits')
    .set({ status, close_transaction_id: principal.transactionId, closed_at: now })
    .where('id', '=', deposit.id)
    .execute();
  if (status === 'matured') {
    await notify(trx, deps, {
      ...owner,
      eventKey: `deposit:${deposit.id}`,
      kind: 'deposit_matured',
      subject: deposit.name,
      amountMinor: deposit.principal_minor + deposit.profit_minor,
      currency: 'SAR',
      link: { type: 'module', id: 'main_bank', ref: 'savings' },
    });
  }
  await emit(trx, deps, deposit.world_id, [
    { characterId: deposit.character_id, types: ['savings', 'balance', 'notification'] },
  ]);
}

/** ربح الوديعة: بنك سمو من السوق، والبنك الثاني من ماله. */
async function payProfit(
  trx: Trx,
  deps: Deps,
  deposit: LockedDeposit,
  owner: Owner,
): Promise<void> {
  const bank = await bankById(trx, deposit.world_id, deposit.bank_id);
  const line = {
    kind: 'deposit_profit' as const,
    entryKind: 'deposit_profit' as const,
    subject: deposit.name,
    dedupeKey: `deposit:${deposit.id}:profit`,
  };
  if (bank.kind === 'system') {
    await receive(trx, deps, {
      ...line,
      owner,
      amountMinor: deposit.profit_minor,
      from: { system: 'market' },
    });
    return;
  }
  const account = await wallet(trx, owner);
  await post(trx, deps, {
    worldId: owner.worldId,
    kind: line.kind,
    dedupeKey: line.dedupeKey,
    currency: 'SAR',
    occurredAt: deps.clock.now(),
    postings: [
      {
        accountId: account.ledgerId,
        amountMinor: deposit.profit_minor,
        entryKind: line.entryKind,
        subject: `${deposit.name}: ${bank.name_ar}`,
      },
      ...(await bankCost(trx, deps, bank, 'SAR', deposit.profit_minor)),
    ],
  });
}

export async function breakDeposit(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<TermDepositDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'savings.break',
      key,
      request: { id },
    },
    async (trx) => {
      const deposit = found(
        await trx
          .selectFrom('term_deposits')
          .selectAll()
          .where('id', '=', id)
          .where('character_id', '=', actor.characterId)
          .forUpdate()
          .executeTakeFirst(),
      );
      if (deposit.status !== 'active') throw new AppError('STAGE_PASSED');
      // وديعة حل أجلها وما وصلها العامل بعد تُصرف مستحقة، لا مكسورة.
      const due = deposit.matures_at <= deps.clock.now();
      await settleDeposit(trx, deps, deposit, due ? 'matured' : 'broken');
      return {};
    },
  );
  return depositDto(await depositById(deps.db, actor, id));
}

export async function matureBatch(trx: Trx, deps: Deps): Promise<boolean> {
  const rows = await trx
    .selectFrom('term_deposits')
    .selectAll()
    .where('status', '=', 'active')
    .where('matures_at', '<=', deps.clock.now())
    .orderBy('matures_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) await settleDeposit(trx, deps, row, 'matured');
  return rows.length === BATCH;
}
