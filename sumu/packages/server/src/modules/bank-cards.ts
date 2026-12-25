/**
 * بطاقات كل بنك (القسم 10): اسم الفئة وشرطها وحدها ومكافأتها من البنك، ورسمها من أسعاره المعلنة.
 * بنك ما غيّر شي يعطي الشروط المرجعية. وحدة خفيفة تستعملها البطاقات والبنوك.
 */
import {
  type BankCardId,
  BANK_CARD_IDS,
  type BankCardValue,
  cardBounds,
  type CardProduct,
} from '@sumu/economy';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError } from '../errors.ts';
import type { TermsRow } from './bank-terms.ts';
import { setting } from './settings.ts';

export interface BankCardTerms extends BankCardValue {
  readonly product: BankCardId;
  readonly feeMinor: bigint;
}

const referenceValue = (product: CardProduct): BankCardValue => ({
  name: product.name,
  cashbackBps: product.cashbackBps,
  maxDailyMinor: BigInt(product.maxDailyMinor),
  minWealthMinor: BigInt(product.minWealthMinor),
  offered: true,
});

/** بطاقات البنوك المطلوبة بترتيب فئاتها، حتى الموقوف إصدارها. */
export async function bankCards(
  db: DbOrTrx,
  terms: readonly Pick<TermsRow, 'bank_id' | 'card_fee_bps'>[],
  now: Date,
): Promise<ReadonlyMap<string, readonly BankCardTerms[]>> {
  if (terms.length === 0) return new Map();
  const [products, rows] = await Promise.all([
    setting(db, 'cards.products', now),
    db
      .selectFrom('bank_cards')
      .selectAll()
      .where(
        'bank_id',
        'in',
        terms.map((row) => row.bank_id),
      )
      .execute(),
  ]);
  return new Map(
    terms.map(({ bank_id, card_fee_bps }) => [
      bank_id,
      BANK_CARD_IDS.map((product): BankCardTerms => {
        const reference = products.value[product];
        const own = rows.find((row) => row.bank_id === bank_id && row.product === product);
        return {
          ...(own === undefined
            ? referenceValue(reference)
            : {
                name: own.name,
                cashbackBps: own.cashback_bps,
                maxDailyMinor: own.max_daily_minor,
                minWealthMinor: own.min_wealth_minor,
                offered: own.offered,
              }),
          product,
          feeMinor: (BigInt(reference.feeMinor) * BigInt(card_fee_bps)) / 10_000n,
        };
      }),
    ]),
  );
}

export const bankCardDto = (card: BankCardTerms) => ({
  product: card.product,
  name: card.name,
  feeMinor: card.feeMinor.toString(),
  maxDailyLimitMinor: card.maxDailyMinor.toString(),
  cashbackBps: card.cashbackBps,
  minWealthMinor: card.minWealthMinor.toString(),
  offered: card.offered,
});

/** حدود البنك المركزي لكل فئة، حول شروطها المرجعية. */
export async function bankCardBounds(db: DbOrTrx, now: Date) {
  const { value } = await setting(db, 'cards.products', now);
  return Object.fromEntries(
    BANK_CARD_IDS.map((product) => {
      const { cashbackBps, maxDailyMinor, minWealthMinor } = cardBounds(value[product]);
      return [
        product,
        {
          cashbackBps,
          maxDailyMinor: {
            min: maxDailyMinor.min.toString(),
            max: maxDailyMinor.max.toString(),
          },
          minWealthMinor: {
            min: minWealthMinor.min.toString(),
            max: minWealthMinor.max.toString(),
          },
        },
      ];
    }),
  ) as Record<
    BankCardId,
    {
      cashbackBps: { min: number; max: number };
      maxDailyMinor: { min: string; max: string };
      minWealthMinor: { min: string; max: string };
    }
  >;
}

/** يكتب شروط فئة عند بنك. `once` تترك المكتوب كما هو، وتنفع لبداية العالم. */
export async function writeBankCard(
  trx: Trx,
  deps: Deps,
  bank: { readonly id: string; readonly world_id: string },
  product: BankCardId,
  value: BankCardValue,
  by: { readonly characterId: string } | 'opening',
): Promise<void> {
  const now = deps.clock.now();
  if (by !== 'opening') {
    const { value: products } = await setting(trx, 'cards.products', now);
    const bounds = cardBounds(products[product]);
    for (const field of ['cashbackBps', 'maxDailyMinor', 'minWealthMinor'] as const) {
      if (value[field] < bounds[field].min || value[field] > bounds[field].max) {
        throw new AppError('VALIDATION', { field });
      }
    }
  }
  const row = {
    name: value.name,
    cashback_bps: value.cashbackBps,
    max_daily_minor: value.maxDailyMinor,
    min_wealth_minor: value.minWealthMinor,
    offered: value.offered,
    changed_by: by === 'opening' ? null : by.characterId,
    updated_at: now,
  };
  const insert = trx
    .insertInto('bank_cards')
    .values({ world_id: bank.world_id, bank_id: bank.id, product, ...row });
  await (
    by === 'opening'
      ? insert.onConflict((oc) => oc.columns(['bank_id', 'product']).doNothing())
      : insert.onConflict((oc) => oc.columns(['bank_id', 'product']).doUpdateSet(row))
  ).execute();
}
