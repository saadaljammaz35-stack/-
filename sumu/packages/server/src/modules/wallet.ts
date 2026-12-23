/**
 * محفظة اللاعب: طريق واحد لكل دفع واستلام مع اقتصاد النظام، فوق الدفتر.
 *
 * الدفع من الحساب للاستثمارات والالتزامات. والدفع بالبطاقة لمشتريات الحياة اليومية، وعليه حد
 * يومي وتجميد واسترجاع نقدي حسب نوع البطاقة.
 */
import type { EntryKind } from '@sumu/contracts';
import { civilDateKey, type CurrencyCode, RIYADH } from '@sumu/economy';
import type { SystemAccountKind } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { post, type PostResult, systemAccountId } from './ledger.ts';
import { setting } from './settings.ts';

export interface Owner {
  readonly worldId: string;
  readonly characterId: string;
}

export interface Wallet {
  readonly id: string;
  readonly ledgerId: string;
  readonly bankId: string;
  readonly currency: CurrencyCode;
  readonly availableMinor: bigint;
}

/** الحساب المقصود، أو الأساسي، أو أول حساب مفتوح بالعملة المطلوبة. */
export async function wallet(
  db: DbOrTrx,
  owner: Owner,
  { accountId, currency }: { accountId?: string | undefined; currency?: CurrencyCode } = {},
): Promise<Wallet> {
  let query = db
    .selectFrom('bank_accounts as a')
    .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
    .select(['a.id', 'a.status', 'a.bank_id', 'l.id as ledger_id', 'l.currency'])
    .select((eb) => eb('l.balance_minor', '-', eb.ref('l.held_minor')).as('available'))
    .where('a.character_id', '=', owner.characterId)
    .where('a.world_id', '=', owner.worldId)
    .where('a.type', '=', 'current');
  if (accountId !== undefined) query = query.where('a.id', '=', accountId);
  else if (currency === undefined) query = query.where('a.is_primary', '=', true);
  else {
    query = query
      .where('l.currency', '=', currency)
      .where('a.status', '=', 'open')
      .orderBy('a.is_primary', 'desc')
      .orderBy('a.opened_at');
  }
  const row = await query.limit(1).executeTakeFirst();
  if (row === undefined) {
    if (accountId !== undefined) throw new AppError('NOT_FOUND');
    throw new AppError('CURRENCY_MISMATCH', { currency });
  }
  if (row.status !== 'open') throw new AppError('ACCOUNT_UNAVAILABLE');
  return {
    id: row.id,
    ledgerId: row.ledger_id,
    bankId: row.bank_id,
    currency: row.currency,
    availableMinor: BigInt(row.available),
  };
}

export type Counterparty =
  | { readonly system: SystemAccountKind }
  | { readonly ledgerId: string; readonly entryKind: EntryKind; readonly characterId?: string };

interface Movement {
  readonly owner: Owner;
  readonly amountMinor: bigint;
  readonly kind: string;
  readonly entryKind: EntryKind;
  readonly subject: string | null;
  readonly dedupeKey: string;
  readonly accountId?: string | undefined;
  readonly currency?: CurrencyCode;
  readonly occurredAt?: Date;
  readonly metadata?: Record<string, unknown>;
}

export interface Moved extends PostResult {
  readonly walletId: string;
  /** حركة اللاعب نفسها في كشفه. */
  readonly entryId: string;
  readonly balanceMinor: bigint;
}

async function move(
  trx: Trx,
  deps: Deps,
  input: Movement,
  other: Counterparty,
  signed: bigint,
): Promise<Moved> {
  invariant(input.amountMinor > 0n, 'movement amount must be positive');
  const own = await wallet(trx, input.owner, {
    accountId: input.accountId,
    ...(input.currency === undefined ? {} : { currency: input.currency }),
  });
  const posted = await post(trx, deps, {
    worldId: input.owner.worldId,
    kind: input.kind,
    dedupeKey: input.dedupeKey,
    currency: own.currency,
    occurredAt: input.occurredAt ?? deps.clock.now(),
    ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
    postings: [
      {
        accountId: own.ledgerId,
        amountMinor: signed,
        entryKind: input.entryKind,
        subject: input.subject,
        ...('ledgerId' in other && other.characterId !== undefined
          ? { counterpartyId: other.characterId }
          : {}),
      },
      'system' in other
        ? {
            accountId: await systemAccountId(trx, input.owner.worldId, other.system, own.currency),
            amountMinor: -signed,
            entryKind: 'system',
            counterpartyId: input.owner.characterId,
          }
        : {
            accountId: other.ledgerId,
            amountMinor: -signed,
            entryKind: other.entryKind,
            subject: input.subject,
            counterpartyId: input.owner.characterId,
          },
    ],
  });
  const mine = posted.entries.find((entry) => entry.accountId === own.ledgerId);
  invariant(mine !== undefined, 'movement lost its own entry');
  return {
    ...posted,
    walletId: own.id,
    entryId: mine.id.toString(),
    balanceMinor: mine.balanceAfterMinor,
  };
}

/** يدفع من حساب اللاعب. يرفض بوضوح إذا ما كفى المتاح. */
export const pay = (trx: Trx, deps: Deps, input: Movement & { readonly to: Counterparty }) =>
  move(trx, deps, input, input.to, -input.amountMinor);

/** يودع في حساب اللاعب. */
export const receive = (trx: Trx, deps: Deps, input: Movement & { readonly from: Counterparty }) =>
  move(trx, deps, input, input.from, input.amountMinor);

/* ---------- البطاقة ---------- */

/** بطاقة الدفع: المحددة، أو أحدث بطاقة شغّالة مربوطة بالحساب الأساسي. */
async function cardFor(trx: Trx, owner: Owner, cardId: string | undefined) {
  const base = trx
    .selectFrom('cards as c')
    .innerJoin('bank_accounts as a', 'a.id', 'c.bank_account_id')
    .select([
      'c.id',
      'c.status',
      'c.product',
      'c.daily_limit_minor',
      'a.id as account_id',
      'a.is_primary',
    ])
    .where('c.character_id', '=', owner.characterId)
    .where('c.world_id', '=', owner.worldId)
    .where('c.status', '<>', 'cancelled');
  if (cardId !== undefined) {
    return found(await base.where('c.id', '=', cardId).forUpdate('c').executeTakeFirst());
  }
  const rows = await base
    .orderBy('a.is_primary', 'desc')
    .orderBy('c.issued_at', 'desc')
    .orderBy('c.id', 'desc')
    .forUpdate('c')
    .execute();
  const usable = rows.find((row) => row.status === 'active') ?? rows[0];
  return found(usable);
}

export const cardDayKey = (at: Date) => civilDateKey(at, RIYADH);

/**
 * شراء بالبطاقة. قفل البطاقة يصطفّ عنده شراءان متزامنان، فلا يتجاوز مجموعهما حد اليوم.
 */
export async function chargeCard(
  trx: Trx,
  deps: Deps,
  input: Omit<Movement, 'accountId'> & {
    readonly to: Counterparty;
    readonly cardId?: string | undefined;
  },
): Promise<Moved & { readonly cardId: string; readonly cashbackMinor: bigint }> {
  const now = deps.clock.now();
  const card = await cardFor(trx, input.owner, input.cardId);
  if (card.status === 'frozen') throw new AppError('CARD_FROZEN');
  // البطاقة تدفع بعملة حسابها، والدفع بعملة ثانية يحتاج حساباً فيها.
  if (input.currency !== undefined) {
    const { currency } = await trx
      .selectFrom('bank_accounts as b')
      .innerJoin('ledger_accounts as l', 'l.id', 'b.ledger_account_id')
      .select('l.currency')
      .where('b.id', '=', card.account_id)
      .executeTakeFirstOrThrow();
    if (currency !== input.currency) {
      throw new AppError('CURRENCY_MISMATCH', { currency: input.currency });
    }
  }
  const dayKey = cardDayKey(now);
  const day = await trx
    .insertInto('card_days')
    .values({
      world_id: input.owner.worldId,
      card_id: card.id,
      day_key: dayKey,
      spent_minor: input.amountMinor,
    })
    .onConflict((oc) =>
      oc.columns(['card_id', 'day_key']).doUpdateSet((eb) => ({
        spent_minor: eb('card_days.spent_minor', '+', input.amountMinor),
      })),
    )
    .returning('spent_minor')
    .executeTakeFirstOrThrow();
  if (day.spent_minor > card.daily_limit_minor) {
    throw new AppError('CARD_LIMIT', {
      limitMinor: card.daily_limit_minor.toString(),
      leftMinor: (card.daily_limit_minor - (day.spent_minor - input.amountMinor)).toString(),
    });
  }
  const moved = await pay(trx, deps, { ...input, accountId: card.account_id });
  const products = await setting(trx, 'cards.products', now);
  const bps = products.value[card.product as keyof typeof products.value]?.cashbackBps ?? 0;
  const cashbackMinor = (input.amountMinor * BigInt(bps)) / 10_000n;
  await trx
    .insertInto('card_charges')
    .values({
      id: newId(deps),
      world_id: input.owner.worldId,
      card_id: card.id,
      character_id: input.owner.characterId,
      transaction_id: moved.transactionId,
      day_key: dayKey,
      subject: input.subject ?? input.kind,
      amount_minor: input.amountMinor,
      cashback_minor: cashbackMinor,
      created_at: now,
    })
    .execute();
  if (cashbackMinor > 0n) {
    await receive(trx, deps, {
      owner: input.owner,
      accountId: card.account_id,
      amountMinor: cashbackMinor,
      kind: 'card_cashback',
      entryKind: 'cashback',
      subject: input.subject,
      dedupeKey: `cashback:${moved.transactionId}`,
      from: { system: 'market' },
    });
  }
  return { ...moved, cardId: card.id, cashbackMinor };
}

/**
 * يعكس شراءً بالبطاقة مرة واحدة: يرجع المبلغ ناقص الاسترجاع النقدي الذي أُخذ عليه،
 * ويرجع حد اليوم إن كان الشراء في اليوم نفسه.
 */
export async function refundCharge(
  trx: Trx,
  deps: Deps,
  input: {
    readonly owner: Owner;
    readonly transactionId: string;
    readonly from: Counterparty;
    readonly subject: string;
  },
): Promise<Moved> {
  const now = deps.clock.now();
  const charge = found(
    await trx
      .selectFrom('card_charges as x')
      .innerJoin('cards as c', 'c.id', 'x.card_id')
      .select([
        'x.id',
        'x.card_id',
        'x.day_key',
        'x.amount_minor',
        'x.cashback_minor',
        'x.refunded_at',
        'c.bank_account_id',
      ])
      .where('x.transaction_id', '=', input.transactionId)
      .where('x.character_id', '=', input.owner.characterId)
      .forUpdate('x')
      .executeTakeFirst(),
  );
  if (charge.refunded_at !== null) throw new AppError('STAGE_PASSED');
  await trx
    .updateTable('card_charges')
    .set({ refunded_at: now })
    .where('id', '=', charge.id)
    .execute();
  await trx
    .updateTable('card_days')
    .set((eb) => ({ spent_minor: eb('spent_minor', '-', charge.amount_minor) }))
    .where('card_id', '=', charge.card_id)
    .where('day_key', '=', charge.day_key)
    .execute();
  return receive(trx, deps, {
    owner: input.owner,
    accountId: charge.bank_account_id,
    amountMinor: charge.amount_minor - charge.cashback_minor,
    kind: 'card_refund',
    entryKind: 'refund',
    subject: input.subject,
    dedupeKey: `refund:${input.transactionId}`,
    from: input.from,
  });
}
