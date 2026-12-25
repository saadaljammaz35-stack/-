/**
 * الدفتر مزدوج القيد. البوابة الوحيدة لحركة المال في الخادم كله.
 *
 * ترتيب التنفيذ داخل المعاملة الواحدة:
 *   1) حجز هوية الحدث (dedupe_key). الحدث المكرر يعيد القيد الأصلي ولا يلمس الأرصدة.
 *   2) قفل الحسابات بترتيب ثابت، فلا يتشابك تحويلان متعاكسان.
 *   3) فحص المتاح بعد القفل.
 *   4) إدراج القيود. الأرصدة يحدّثها مشغّل القاعدة، والتوازن يُفحص عند الاعتماد.
 */
import { randomUUID } from 'node:crypto';
import type { EntryKind, MoneyKind } from '@sumu/contracts';
import type { CurrencyCode } from '@sumu/economy';
import type { OwnedAccountKind, SystemAccountKind } from '../db/schema.ts';
import { json } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, invariant } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';

export interface PostingInput {
  readonly accountId: string;
  readonly amountMinor: bigint;
  /** عملة هذا الطرف إن خالفت عملة المعاملة. كل عملة تتوازن وحدها. */
  readonly currency?: CurrencyCode;
  /** كيف تظهر الحركة لصاحب هذا الحساب. */
  readonly entryKind: EntryKind | 'system';
  readonly subject?: string | null;
  readonly counterpartyId?: string | null;
}

export interface PostInput {
  readonly worldId: string;
  readonly kind: MoneyKind;
  readonly dedupeKey: string;
  readonly currency: CurrencyCode;
  readonly occurredAt: Date;
  readonly postings: readonly PostingInput[];
  readonly metadata?: Record<string, unknown>;
  readonly reversalOf?: string;
}

export interface PostedEntry {
  readonly id: bigint;
  readonly accountId: string;
  readonly balanceAfterMinor: bigint;
}

export interface PostResult {
  readonly transactionId: string;
  readonly reference: string;
  readonly postedAt: Date;
  readonly entries: readonly PostedEntry[];
  /** true = الحدث مُقيَّد من قبل، ولم يتحرك شيء الآن. */
  readonly duplicate: boolean;
}

/** تقبل السالب بطبيعتها: الإصدار، وذمم القروض، وتسوية العملات. */
const OVERDRAWN: ReadonlySet<string> = new Set(['issuance', 'lending', 'clearing']);
/** لها صاحب، فالنقص فيها رفض مفهوم وليس خللاً. */
const OWNED: ReadonlySet<string> = new Set(['customer', 'company', 'bank', 'club', 'fund']);
/** ميزانيات اقتصاد النظام. */
const FUNDED: ReadonlySet<string> = new Set([
  'market',
  'training_budget',
  'prizes',
  'insurance',
  'treasury',
]);
/** دفعة التمويل: 10 ملايين ريال، حتى لا يتكرر القيد مع كل عملية. */
const FUNDING_CHUNK = 1_000_000_000n;

export async function post(trx: Trx, deps: Deps, input: PostInput): Promise<PostResult> {
  const { worldId, currency, postings } = input;
  invariant(postings.length >= 2, 'a transaction needs at least two postings');
  invariant(
    postings.every((posting) => posting.amountMinor !== 0n),
    'zero posting',
  );
  const sums = new Map<CurrencyCode, bigint>();
  for (const posting of postings) {
    const code = posting.currency ?? currency;
    sums.set(code, (sums.get(code) ?? 0n) + posting.amountMinor);
  }
  invariant(
    [...sums.values()].every((sum) => sum === 0n),
    'transaction is not balanced',
  );

  const postedAt = deps.clock.now();
  const inserted = await trx
    .insertInto('ledger_transactions')
    .values({
      id: newId(deps),
      world_id: worldId,
      reference: newReference(deps.random),
      kind: input.kind,
      dedupe_key: input.dedupeKey,
      reversal_of: input.reversalOf ?? null,
      occurred_at: input.occurredAt,
      posted_at: postedAt,
      metadata: json(input.metadata ?? {}),
    })
    .onConflict((oc) => oc.columns(['world_id', 'dedupe_key']).doNothing())
    .returning(['id', 'reference'])
    .executeTakeFirst();
  if (inserted === undefined) return loadPosted(trx, worldId, input.dedupeKey);

  const net = new Map<string, bigint>();
  const currencyOf = new Map<string, CurrencyCode>();
  for (const posting of postings) {
    net.set(posting.accountId, (net.get(posting.accountId) ?? 0n) + posting.amountMinor);
    currencyOf.set(posting.accountId, posting.currency ?? currency);
  }
  const locked = await trx
    .selectFrom('ledger_accounts')
    .select(['id', 'kind', 'currency', 'balance_minor', 'held_minor'])
    .where('world_id', '=', worldId)
    .where('id', 'in', [...net.keys()])
    .orderBy('id')
    .forUpdate()
    .execute();
  invariant(locked.length === net.size, 'posting references an unknown account');
  for (const account of locked) {
    invariant(
      account.currency === currencyOf.get(account.id),
      'posting currency differs from its account',
    );
    const available = account.balance_minor - account.held_minor;
    const missing = -(available + (net.get(account.id) ?? 0n));
    if (missing <= 0n || OVERDRAWN.has(account.kind)) continue;
    if (OWNED.has(account.kind)) {
      throw new AppError('INSUFFICIENT_FUNDS', { availableMinor: available.toString() });
    }
    if (!FUNDED.has(account.kind)) {
      throw new Error(`system account ${account.kind} cannot cover ${input.kind}`);
    }
    // ميزانيات اقتصاد النظام تُموَّل من الإصدار بقيد مستقل يظهر في لوحة الإدارة، فلا يُخلق مال صامت.
    const amount = missing > FUNDING_CHUNK ? missing : FUNDING_CHUNK;
    await post(trx, deps, {
      worldId,
      kind: 'budget_top_up',
      dedupeKey: `fund:${account.kind}:${inserted.id}`,
      currency: account.currency,
      occurredAt: input.occurredAt,
      metadata: { budget: account.kind, for: input.kind },
      postings: [
        {
          accountId: await systemAccountId(trx, worldId, 'issuance', account.currency),
          amountMinor: -amount,
          entryKind: 'system',
        },
        { accountId: account.id, amountMinor: amount, entryKind: 'system' },
      ],
    });
  }

  const rows = await trx
    .insertInto('ledger_postings')
    .values(
      postings.map((posting) => ({
        world_id: worldId,
        transaction_id: inserted.id,
        account_id: posting.accountId,
        currency: posting.currency ?? currency,
        amount_minor: posting.amountMinor,
        entry_kind: posting.entryKind,
        subject: posting.subject ?? null,
        counterparty_id: posting.counterpartyId ?? null,
        posted_at: postedAt,
      })),
    )
    .returning(['id', 'account_id', 'balance_after_minor'])
    .execute();

  return {
    transactionId: inserted.id,
    reference: inserted.reference,
    postedAt,
    entries: rows.map((row) => ({
      id: row.id,
      accountId: row.account_id,
      balanceAfterMinor: row.balance_after_minor,
    })),
    duplicate: false,
  };
}

async function loadPosted(trx: Trx, worldId: string, dedupeKey: string): Promise<PostResult> {
  const original = await trx
    .selectFrom('ledger_transactions')
    .select(['id', 'reference', 'posted_at'])
    .where('world_id', '=', worldId)
    .where('dedupe_key', '=', dedupeKey)
    .executeTakeFirstOrThrow();
  const rows = await trx
    .selectFrom('ledger_postings')
    .select(['id', 'account_id', 'balance_after_minor'])
    .where('transaction_id', '=', original.id)
    .orderBy('id')
    .execute();
  return {
    transactionId: original.id,
    reference: original.reference,
    postedAt: original.posted_at,
    entries: rows.map((row) => ({
      id: row.id,
      accountId: row.account_id,
      balanceAfterMinor: row.balance_after_minor,
    })),
    duplicate: true,
  };
}

/** قيد عكس كامل مرتبط بالأصل. يفشل إن لم يعد المال متاحاً لدى المستلم، ولا يُحذف الأصل أبداً. */
export async function reverse(
  trx: Trx,
  deps: Deps,
  { worldId, transactionId, reason }: { worldId: string; transactionId: string; reason: string },
): Promise<PostResult> {
  const postings = await trx
    .selectFrom('ledger_postings')
    .selectAll()
    .where('world_id', '=', worldId)
    .where('transaction_id', '=', transactionId)
    .orderBy('id')
    .execute();
  const [first] = postings;
  if (first === undefined) throw new AppError('NOT_FOUND');
  return post(trx, deps, {
    worldId,
    kind: 'reversal',
    dedupeKey: `reversal:${transactionId}`,
    currency: first.currency,
    occurredAt: deps.clock.now(),
    reversalOf: transactionId,
    metadata: { reason },
    postings: postings.map((posting) => ({
      accountId: posting.account_id,
      currency: posting.currency,
      amountMinor: -posting.amount_minor,
      entryKind: 'reversal' as const,
      subject: posting.subject,
      counterpartyId: posting.counterparty_id,
    })),
  });
}

export async function systemAccountId(
  db: DbOrTrx,
  worldId: string,
  kind: SystemAccountKind,
  currency: CurrencyCode,
): Promise<string> {
  const find = () =>
    db
      .selectFrom('ledger_accounts')
      .select('id')
      .where('world_id', '=', worldId)
      .where('kind', '=', kind)
      .where('currency', '=', currency)
      .executeTakeFirst();
  const existing = await find();
  if (existing !== undefined) return existing.id;
  // أول استعمال لنوع أو عملة في هذا العالم. الفهرس الفريد يحسم السباق.
  const now = new Date();
  await db
    .insertInto('ledger_accounts')
    .values({
      id: randomUUID(),
      world_id: worldId,
      currency,
      kind,
      created_at: now,
      updated_at: now,
    })
    .onConflict((oc) => oc.doNothing())
    .execute();
  const created = await find();
  invariant(created !== undefined, `system account ${kind} is missing`);
  return created.id;
}

/** حساب دفتري جديد له صاحب. يبدأ صفراً دائماً. */
export async function openLedgerAccount(
  trx: Trx,
  deps: Deps,
  worldId: string,
  kind: OwnedAccountKind,
  currency: CurrencyCode,
): Promise<string> {
  const id = newId(deps);
  const now = deps.clock.now();
  await trx
    .insertInto('ledger_accounts')
    .values({ id, world_id: worldId, currency, kind, created_at: now, updated_at: now })
    .execute();
  return id;
}

/** يحجز جزءاً من المتاح. الحجز لا يحرّك الدفتري، وتحويله لحركة نهائية لا يخصمه مرتين. */
export async function placeHold(
  trx: Trx,
  deps: Deps,
  input: {
    worldId: string;
    accountId: string;
    amountMinor: bigint;
    reason: string;
    sourceKey: string;
    expiresAt: Date;
  },
): Promise<string> {
  const account = await trx
    .selectFrom('ledger_accounts')
    .select(['balance_minor', 'held_minor'])
    .where('world_id', '=', input.worldId)
    .where('id', '=', input.accountId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const available = account.balance_minor - account.held_minor;
  if (available < input.amountMinor) {
    throw new AppError('INSUFFICIENT_FUNDS', { availableMinor: available.toString() });
  }
  const id = newId(deps);
  await trx
    .insertInto('ledger_holds')
    .values({
      id,
      world_id: input.worldId,
      account_id: input.accountId,
      amount_minor: input.amountMinor,
      reason: input.reason,
      source_key: input.sourceKey,
      expires_at: input.expiresAt,
      created_at: deps.clock.now(),
    })
    .execute();
  return id;
}

/** يغلق حجزاً مرة واحدة. `captured` يُستدعى في المعاملة نفسها مع القيد النهائي وقبله. */
export async function closeHold(
  trx: Trx,
  deps: Deps,
  holdId: string,
  status: 'captured' | 'released',
): Promise<boolean> {
  const { numUpdatedRows } = await trx
    .updateTable('ledger_holds')
    .set({ status, closed_at: deps.clock.now() })
    .where('id', '=', holdId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  return numUpdatedRows === 1n;
}
