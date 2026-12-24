/**
 * جسر الشركات مع السوق. وحدة بلا اعتماد على محرك التداول، فتسأل الشركات عن إدراجها وتسلّم قرار
 * الطرح والتوزيع للسوق بدون دائرة استيراد.
 */
import type { StockNewsKind } from '../db/exchange-tables.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { invariant } from '../errors.ts';
import type { CompanyRow } from './companies.ts';

export interface OfferTerms {
  readonly offerBps: number;
  readonly priceMinor: bigint;
}

export interface ListingHooks {
  /** يرفض الطرح إن نقص شرط. */
  readonly check: (trx: Trx, deps: Deps, company: CompanyRow, terms: OfferTerms) => Promise<void>;
  readonly open: (
    trx: Trx,
    deps: Deps,
    company: CompanyRow,
    proposalId: string,
    terms: OfferTerms,
  ) => Promise<void>;
  /** يعلن توزيعاً بتاريخ استحقاق. */
  readonly dividend: (
    trx: Trx,
    deps: Deps,
    company: CompanyRow,
    amountMinor: bigint,
    sourceKey: string,
  ) => Promise<void>;
  /** زادت الأسهم المصدرة بزيادة رأس مال. */
  readonly resized: (trx: Trx, deps: Deps, companyId: string, totalShares: bigint) => Promise<void>;
  readonly notice: (
    trx: Trx,
    deps: Deps,
    companyId: string,
    kind: StockNewsKind,
    title: string,
    body: string,
  ) => Promise<void>;
}

let hooks: ListingHooks | undefined;
export const registerListing = (value: ListingHooks): void => {
  hooks = value;
};
export function listing(): ListingHooks {
  invariant(hooks !== undefined, 'the exchange module is not loaded');
  return hooks;
}

/** سهم الشركة في السوق إن كانت مدرجة أو تحت الطرح. */
export const listedStock = (db: DbOrTrx, companyId: string) =>
  db
    .selectFrom('stocks')
    .selectAll()
    .where('company_id', '=', companyId)
    .where('status', 'in', ['offering', 'listed', 'halted'])
    .executeTakeFirst();
