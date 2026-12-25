/**
 * محفظة اللاعب: طريق واحد لكل دفع واستلام مع اقتصاد النظام، فوق الدفتر.
 *
 * الدفع من الحساب للاستثمارات والالتزامات. والدفع بالبطاقة لمشتريات الحياة اليومية، وعليه حد
 * يومي وتجميد واسترجاع نقدي حسب نوع البطاقة.
 */
import type { EntryKind, MoneyKind } from '@sumu/contracts';
import {
  civilDateKey,
  convertMinor,
  costMinor,
  type CurrencyCode,
  fxRatePpm,
  RIYADH,
  toRiyals,
} from '@sumu/economy';
import type { SystemAccountKind } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { sql } from 'kysely';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { bankById, bankCost, bankLine } from './bank-terms.ts';
import { post, type PostingInput, type PostResult, systemAccountId } from './ledger.ts';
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

/* ---------- الصرف التلقائي ---------- */

/** نصيب اللاعب من عملية بعملة قد تخالف عملة حسابه. */
export interface Leg {
  readonly wallet: Wallet;
  readonly currency: CurrencyCode;
  /** ما يقابل مبلغ العملية بعملة الحساب: الخصم يُقرّب لأعلى والإيداع لأسفل. */
  readonly own: (signedMinor: bigint) => bigint;
  /** تفاصيل الصرف لإيصال الحركة، وغيابها يعني نفس العملة. */
  readonly exchange: { currency: CurrencyCode; ratePpm: string; spreadBps: number } | null;
}

/**
 * الحساب الذي يدفع أو يستلم: المحدد، أو حساب بعملة العملية إذا كفى، وإلا الأساسي بصرف اليوم.
 * الصرف التلقائي للدفع الفوري فقط. الحجوزات تحتاج حساباً بنفس العملة.
 */
export async function legOf(
  db: DbOrTrx,
  deps: Deps,
  owner: Owner,
  input: {
    readonly side: 'pay' | 'receive';
    readonly needMinor: bigint;
    readonly accountId?: string | undefined;
    readonly currency?: CurrencyCode | undefined;
    /** البديل عند غياب حساب بعملة العملية. بدونه الحساب الأساسي. */
    readonly fallbackId?: string | undefined;
  },
): Promise<Leg> {
  const same = (own: Wallet): Leg => ({
    wallet: own,
    currency: own.currency,
    own: (amount) => amount,
    exchange: null,
  });
  const { currency } = input;
  if (currency === undefined) return same(await wallet(db, owner, { accountId: input.accountId }));
  let own: Wallet | undefined;
  if (input.accountId !== undefined) own = await wallet(db, owner, { accountId: input.accountId });
  else {
    try {
      own = await wallet(db, owner, { currency });
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'CURRENCY_MISMATCH') throw error;
    }
    const enough =
      own !== undefined && (input.side === 'receive' || own.availableMinor >= input.needMinor);
    if (own !== undefined && (enough || own.currency === 'SAR')) return same(own);
    own = await wallet(db, owner, { accountId: input.fallbackId });
  }
  if (own.currency === currency) return same(own);
  const now = deps.clock.now();
  const { value: policy } = await setting(db, 'fx.policy', now);
  const from = own.currency;
  return {
    wallet: own,
    currency,
    own: (amount) =>
      amount < 0n
        ? -costMinor(-amount, from, currency, now, policy.autoBps)
        : convertMinor(amount, currency, from, now, policy.autoBps) || 1n,
    exchange: {
      currency,
      ratePpm: ((fxRatePpm(currency, now) * 1_000_000n) / fxRatePpm(from, now)).toString(),
      spreadBps: policy.autoBps,
    },
  };
}

/** سطور القيد لنصيب اللاعب. اختلاف العملة يمر بحساب تسوية لكل عملة، فتتوازن كل عملة وحدها. */
export async function legPostings(
  trx: Trx,
  worldId: string,
  leg: Leg,
  signedMinor: bigint,
  line: Omit<PostingInput, 'accountId' | 'amountMinor' | 'currency'>,
): Promise<PostingInput[]> {
  const own = leg.own(signedMinor);
  const mine = {
    ...line,
    accountId: leg.wallet.ledgerId,
    currency: leg.wallet.currency,
    amountMinor: own,
  };
  if (leg.exchange === null) return [mine];
  const clearing = (currency: CurrencyCode) => systemAccountId(trx, worldId, 'clearing', currency);
  return [
    mine,
    {
      accountId: await clearing(leg.wallet.currency),
      currency: leg.wallet.currency,
      amountMinor: -own,
      entryKind: 'system',
    },
    {
      accountId: await clearing(leg.currency),
      currency: leg.currency,
      amountMinor: signedMinor,
      entryKind: 'system',
    },
  ];
}

export type Counterparty =
  | { readonly system: SystemAccountKind }
  | {
      readonly ledgerId: string;
      readonly entryKind: EntryKind | 'system';
      readonly characterId?: string;
    }
  /** سطور جاهزة متوازنة مع سطر اللاعب، مثل بنك يدفع من ماله. */
  | { readonly lines: readonly PostingInput[] };

interface Movement {
  readonly owner: Owner;
  readonly amountMinor: bigint;
  readonly kind: MoneyKind;
  readonly entryKind: EntryKind;
  readonly subject: string | null;
  readonly dedupeKey: string;
  readonly accountId?: string | undefined;
  readonly currency?: CurrencyCode;
  readonly occurredAt?: Date;
  readonly metadata?: Record<string, unknown>;
  /**
   * مبلغ محجوز بعملته الأصلية، مثل تذكرة بالضمان: يخرج منه هذا القدر كاملاً، واللاعب يستلم ما دفعه
   * بعملته، والفرق (استرجاع نقدي سابق) يرجع للسوق.
   */
  readonly held?: { readonly currency: CurrencyCode; readonly amountMinor: bigint };
}

export interface Moved extends PostResult {
  readonly walletId: string;
  /** ما تحرك في حساب اللاعب بعملته، موجباً دائماً. */
  readonly ownMinor: bigint;
  readonly currency: CurrencyCode;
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
  const leg = await legOf(trx, deps, input.owner, {
    side: signed < 0n ? 'pay' : 'receive',
    needMinor: input.amountMinor,
    accountId: input.accountId,
    currency: input.currency,
  });
  const { currency } = leg;
  const { held } = input;
  const system = (kind: SystemAccountKind, of: CurrencyCode) =>
    systemAccountId(trx, input.owner.worldId, kind, of);
  // الضمان بعملة ثانية يمر بحسابي التسوية، فتتوازن كل عملة وحدها.
  const fromHeld = async (kind: SystemAccountKind): Promise<PostingInput[]> => {
    invariant(held !== undefined && signed > 0n, 'held funds only pay a player');
    const line = (accountId: string, amountMinor: bigint, of: CurrencyCode): PostingInput => ({
      accountId,
      amountMinor,
      currency: of,
      entryKind: 'system',
    });
    const other = held.currency === currency ? 'market' : 'clearing';
    const rest = held.currency === currency ? held.amountMinor - signed : held.amountMinor;
    return [
      line(await system(kind, held.currency), -held.amountMinor, held.currency),
      ...(rest === 0n ? [] : [line(await system(other, held.currency), rest, held.currency)]),
      ...(held.currency === currency
        ? []
        : [line(await system('clearing', currency), -signed, currency)]),
    ];
  };
  const posted = await post(trx, deps, {
    worldId: input.owner.worldId,
    kind: input.kind,
    dedupeKey: input.dedupeKey,
    currency,
    occurredAt: input.occurredAt ?? deps.clock.now(),
    ...(input.metadata === undefined && leg.exchange === null
      ? {}
      : {
          metadata: {
            ...input.metadata,
            ...(leg.exchange === null
              ? {}
              : { fx: { ...leg.exchange, amountMinor: input.amountMinor.toString() } }),
          },
        }),
    postings: [
      ...(await legPostings(trx, input.owner.worldId, leg, signed, {
        entryKind: input.entryKind,
        subject: input.subject,
        ...('ledgerId' in other && other.characterId !== undefined
          ? { counterpartyId: other.characterId }
          : {}),
      })),
      ...('system' in other && held !== undefined
        ? await fromHeld(other.system)
        : 'system' in other
          ? [
              {
                accountId: await system(other.system, currency),
                amountMinor: -signed,
                entryKind: 'system' as const,
                counterpartyId: input.owner.characterId,
              },
            ]
          : 'lines' in other
            ? other.lines
            : [
                {
                  accountId: other.ledgerId,
                  amountMinor: -signed,
                  entryKind: other.entryKind,
                  subject: input.subject,
                  counterpartyId: input.owner.characterId,
                },
              ]),
    ],
  });
  const mine = posted.entries.find((entry) => entry.accountId === leg.wallet.ledgerId);
  invariant(mine !== undefined, 'movement lost its own entry');
  const moved = leg.own(signed);
  return {
    ...posted,
    walletId: leg.wallet.id,
    ownMinor: moved < 0n ? -moved : moved,
    currency: leg.wallet.currency,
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
      'c.cashback_bps',
      'a.id as account_id',
      'a.bank_id',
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
  // البطاقة تدفع من حسابك بنفس العملة إن كفى، وإلا من حسابها بصرف اليوم. الحد يُحسب بالريال.
  const leg = await legOf(trx, deps, input.owner, {
    side: 'pay',
    needMinor: input.amountMinor,
    currency: input.currency,
    fallbackId: card.account_id,
    ...(input.currency === undefined ? { accountId: card.account_id } : {}),
  });
  const spentMinor = -leg.own(-input.amountMinor);
  const countedMinor = toRiyals(spentMinor, leg.wallet.currency, now);
  const dayKey = cardDayKey(now);
  const day = await trx
    .insertInto('card_days')
    .values({
      world_id: input.owner.worldId,
      card_id: card.id,
      day_key: dayKey,
      spent_minor: countedMinor,
    })
    .onConflict((oc) =>
      oc.columns(['card_id', 'day_key']).doUpdateSet((eb) => ({
        spent_minor: eb('card_days.spent_minor', '+', countedMinor),
      })),
    )
    .returning('spent_minor')
    .executeTakeFirstOrThrow();
  if (day.spent_minor > card.daily_limit_minor) {
    throw new AppError('CARD_LIMIT', {
      limitMinor: card.daily_limit_minor.toString(),
      leftMinor: (card.daily_limit_minor - (day.spent_minor - countedMinor)).toString(),
    });
  }
  const moved = await pay(trx, deps, { ...input, accountId: leg.wallet.id });
  const products = await setting(trx, 'cards.products', now);
  const bps =
    card.cashback_bps ??
    products.value[card.product as keyof typeof products.value]?.cashbackBps ??
    0;
  const cashbackMinor = (spentMinor * BigInt(bps)) / 10_000n;
  // بنك سمو مكافأته من السوق، والبنك الخاص يدفعها من ماله.
  const bank = cashbackMinor === 0n ? null : await bankById(trx, input.owner.worldId, card.bank_id);
  const own = bank === null || bank.kind === 'system' ? null : bank;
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
      amount_minor: spentMinor,
      cashback_minor: cashbackMinor,
      bank_account_id: leg.wallet.id,
      cashback_bank_id: own?.id ?? null,
      created_at: now,
    })
    .execute();
  if (cashbackMinor > 0n) {
    await receive(trx, deps, {
      owner: input.owner,
      accountId: leg.wallet.id,
      amountMinor: cashbackMinor,
      kind: 'card_cashback',
      entryKind: 'cashback',
      subject: input.subject,
      dedupeKey: `cashback:${moved.transactionId}`,
      from:
        own === null
          ? { system: 'market' }
          : { lines: await bankCost(trx, deps, own, leg.wallet.currency, cashbackMinor) },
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
    /** نصيب الاسترجاع بنقاط الأساس. غيابه يعني كامل المبلغ. */
    readonly bps?: number;
    readonly held?: Movement['held'];
  },
): Promise<Moved> {
  const now = deps.clock.now();
  const part = (amount: bigint) => (amount * BigInt(input.bps ?? 10_000)) / 10_000n;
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
        'x.cashback_bank_id',
        'x.refunded_at',
        'x.bank_account_id as paid_from',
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
  const accountId = charge.paid_from ?? charge.bank_account_id;
  const { currency } = await wallet(trx, input.owner, { accountId });
  const counted = toRiyals(part(charge.amount_minor), currency, now);
  await trx
    .updateTable('card_days')
    .set((eb) => ({ spent_minor: sql<bigint>`greatest(0, ${eb.ref('spent_minor')} - ${counted})` }))
    .where('card_id', '=', charge.card_id)
    .where('day_key', '=', charge.day_key)
    .execute();
  // المكافأة بقيت في السوق لأن اللاعب ما استلمها مرتين، والبنك اللي دفعها ترجع له.
  const back = part(charge.cashback_minor);
  if (charge.cashback_bank_id !== null && back > 0n) {
    const bank = await bankById(trx, input.owner.worldId, charge.cashback_bank_id);
    await post(trx, deps, {
      worldId: input.owner.worldId,
      kind: 'card_cashback',
      dedupeKey: `cashback-back:${input.transactionId}`,
      currency,
      occurredAt: now,
      postings: [
        {
          accountId: await systemAccountId(trx, input.owner.worldId, 'market', currency),
          currency,
          amountMinor: -back,
          entryKind: 'system',
        },
        ...(await bankLine(trx, deps, bank, currency, back)),
      ],
    });
  }
  return receive(trx, deps, {
    owner: input.owner,
    accountId,
    amountMinor: part(charge.amount_minor - charge.cashback_minor),
    kind: 'card_refund',
    entryKind: 'refund',
    subject: input.subject,
    dedupeKey: `refund:${input.transactionId}`,
    from: input.from,
    ...(input.held === undefined ? {} : { held: input.held }),
  });
}
