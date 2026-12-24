/**
 * الطرح العام (القسم 19): الشركة تبيع أسهماً جديدة للجمهور، والمبلغ يدخل خزينتها.
 *
 * الاكتتاب يحجز المبلغ كاملاً، والتخصيص عند الإقفال مرة واحدة: اللاعبون أولاً بالنسبة، ثم مستثمرو النظام
 * بحد معلن. الزائد يرجع لصاحبه. طرح تغطيته أقل من الحد ينلغي ويرجع كل ريال.
 */
import type { OfferPreviewDto, StockOfferDto } from '@sumu/contracts';
import {
  allocateByWeights,
  convertMinor,
  type CurrencyCode,
  exchangeOfCurrency,
  type ExchangePolicy,
  offerShares,
  SECTORS,
  sharePpm,
  systemDemand,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import { lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { book } from './books.ts';
import { access, addShares, type CompanyRow, isLive, shareholders } from './companies.ts';
import { registerCompanyEnd } from './company-end.ts';
import { listedStock, type OfferTerms, registerListing } from './company-listing.ts';
import { notify } from './events.ts';
import {
  addNews,
  companyFair,
  currencyOf,
  lastReport,
  ledgerOf,
  rebaseIndex,
  Round,
  type StockRow,
  tradingParty,
} from './exchange.ts';
import { announceDividend } from './exchange-events.ts';
import { once } from './idempotency.ts';
import { closeHold, placeHold } from './ledger.ts';
import { owns } from './listings.ts';
import { accountOf, company as firm, type PartyRef, settle } from './party.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { giveShares, SYSTEM_HOLDER } from './stock-register.ts';

type OfferRow = Selectable<DB['stock_offers']>;

const local = (riyalMinor: string, currency: CurrencyCode, now: Date) =>
  convertMinor(BigInt(riyalMinor), 'SAR', currency, now);

interface Terms {
  readonly policy: ExchangePolicy;
  readonly checks: OfferPreviewDto['checks'];
  readonly fairMinor: bigint;
  readonly debtMinor: bigint;
  readonly low: bigint;
  readonly high: bigint;
  readonly feeMinor: bigint;
}

/** شروط الطرح كلها في مكان واحد: تُعرض قبل التصويت وتُفحص عند التنفيذ. */
async function termsOf(
  db: DbOrTrx,
  company: CompanyRow,
  offerBps: number,
  priceMinor: bigint | null,
  now: Date,
): Promise<Terms> {
  const { value: policy } = await setting(db, 'exchange.policy', now);
  const { ipo } = policy;
  const [fair, claims, loans, stock] = await Promise.all([
    companyFair(db, company, now),
    db
      .selectFrom('company_claims')
      .select('id')
      .where('company_id', '=', company.id)
      .where('status', '=', 'open')
      .limit(1)
      .executeTakeFirst(),
    db
      .selectFrom('loans')
      .select('id')
      .where('borrower_kind', '=', 'company')
      .where('borrower_id', '=', company.id)
      .where('status', 'in', ['late', 'disputed', 'defaulted'])
      .limit(1)
      .executeTakeFirst(),
    listedStock(db, company.id),
  ]);
  const minimum = local(ipo.minEquityMinor, company.currency, now);
  const feeMinor = local(ipo.feeMinor, company.currency, now);
  const age = company.activated_at === null ? 0 : now.getTime() - company.activated_at.getTime();
  const low = (fair.fairMinor * BigInt(ipo.minPriceBps)) / 10_000n || 1n;
  const high = (fair.fairMinor * BigInt(ipo.maxPriceBps)) / 10_000n || 1n;
  const riyals = (minor: bigint) => Math.round(Number(minor) / 100).toLocaleString('en-US');
  const checks: Terms['checks'] = [
    {
      id: 'live',
      label: 'الشركة شغّالة وما هي مدرجة',
      met: company.status === 'active' && stock === undefined,
    },
    {
      id: 'age',
      label: `عمر الشركة ${ipo.minAgeDays} أيام أو أكثر`,
      met: age >= ipo.minAgeDays * 86_400_000,
    },
    {
      id: 'equity',
      label: `صافي قيمتها ${riyals(minimum)} أو أكثر`,
      met: fair.netMinor >= minimum,
    },
    {
      id: 'clean',
      label: 'بلا ذمم مفتوحة ولا أقساط متأخرة',
      met: claims === undefined && loans === undefined,
    },
    {
      id: 'size',
      label: `نسبة الطرح بين ${ipo.minOfferBps / 100}% و${ipo.maxOfferBps / 100}%`,
      met: offerBps >= ipo.minOfferBps && offerBps <= ipo.maxOfferBps,
    },
    {
      id: 'price',
      label: 'سعر السهم قريب من قيمته العادلة',
      met: priceMinor === null || (priceMinor >= low && priceMinor <= high),
    },
  ];
  return {
    policy,
    checks,
    fairMinor: fair.fairMinor,
    debtMinor: fair.debtMinor,
    low,
    high,
    feeMinor,
  };
}

export async function previewOffer(
  deps: Deps,
  actor: PlayerActor,
  companyId: string,
  input: { offerBps: number; priceMinor?: string | undefined },
): Promise<OfferPreviewDto> {
  const now = deps.clock.now();
  const { company } = await access(deps.db, actor, companyId);
  const exchange = exchangeOfCurrency(company.currency);
  if (exchange === undefined) throw new AppError('NOT_ELIGIBLE');
  const asked = input.priceMinor === undefined ? null : BigInt(input.priceMinor);
  const terms = await termsOf(deps.db, company, input.offerBps, asked, now);
  const priceMinor = asked ?? terms.fairMinor;
  const { ipo } = terms.policy;
  const shares = offerShares(company.total_shares, input.offerBps);
  const total = company.total_shares + shares;
  const holders = await shareholders(deps.db, company.id);
  return {
    exchange: exchange.id,
    exchangeName: exchange.name,
    currency: company.currency,
    checks: terms.checks,
    eligible: terms.checks.every((check) => check.met),
    shares: shares.toString(),
    priceMinor: priceMinor.toString(),
    raiseMinor: (shares * priceMinor).toString(),
    feeMinor: terms.feeMinor.toString(),
    fairMinor: terms.fairMinor.toString(),
    priceRange: { lowMinor: terms.low.toString(), highMinor: terms.high.toString() },
    valueAfterMinor: (total * priceMinor).toString(),
    debtMinor: terms.debtMinor.toString(),
    hours: ipo.hours,
    minFillPpm: ipo.minFillBps * 100,
    holders: holders.map((holder) => ({
      name: holder.name ?? 'مستثمرو السوق',
      beforePpm: sharePpm(holder.shares, company.total_shares),
      afterPpm: sharePpm(holder.shares, total),
      control:
        holder.shares * 2n <= company.total_shares
          ? ('none' as const)
          : holder.shares * 2n > total
            ? ('keeps' as const)
            : ('loses' as const),
    })),
    clauses: [
      'المبلغ يدخل خزينة الشركة مقابل أسهم جديدة، وما ينباع سهم من حصتك.',
      'عقود الشركة وموظفوها وديونها تبقى كما هي بعد الطرح.',
      `إذا ما تغطى ${ipo.minFillBps / 100}% من الطرح خلال ${ipo.hours} ساعة ينلغي ويرجع كل مبلغ لصاحبه.`,
      `مستثمرو النظام ياخذون ${ipo.systemBps / 100}% كحد أقصى، ويقلون إذا ارتفع السعر عن القيمة العادلة.`,
      'بعد الإدراج تنشر الشركة نتائجها كل أسبوع، وكل ملكية توصل 5% تُعلن.',
    ],
  };
}

async function requireOffer(trx: Trx, company: CompanyRow, terms: OfferTerms, now: Date) {
  if (exchangeOfCurrency(company.currency) === undefined) throw new AppError('NOT_ELIGIBLE');
  const result = await termsOf(trx, company, terms.offerBps, terms.priceMinor, now);
  const missing = result.checks.filter((check) => !check.met).map((check) => check.id);
  if (missing.length > 0) throw new AppError('NOT_ELIGIBLE', { missing });
  const { availableMinor } = await accountOf(trx, company.world_id, firm(company.id));
  if (availableMinor < result.feeMinor) {
    throw new AppError('INSUFFICIENT_FUNDS', { availableMinor: availableMinor.toString() });
  }
  return result;
}

/* ---------- رمز التداول ---------- */

const LATIN: Readonly<Record<string, string>> = {
  ا: 'A',
  أ: 'A',
  إ: 'A',
  آ: 'A',
  ب: 'B',
  ت: 'T',
  ث: 'T',
  ج: 'J',
  ح: 'H',
  خ: 'K',
  د: 'D',
  ذ: 'D',
  ر: 'R',
  ز: 'Z',
  س: 'S',
  ش: 'S',
  ص: 'S',
  ض: 'D',
  ط: 'T',
  ظ: 'Z',
  ع: 'A',
  غ: 'G',
  ف: 'F',
  ق: 'Q',
  ك: 'K',
  ل: 'L',
  م: 'M',
  ن: 'N',
  ه: 'H',
  ة: 'H',
  و: 'W',
  ي: 'Y',
  ى: 'A',
};

/** رمز من أربعة حروف مشتق من الاسم، ويتغير آخره إلى أن يصير غير مأخوذ. */
async function newCode(trx: Trx, deps: Deps, worldId: string, name: string): Promise<string> {
  const letters = [...name.toUpperCase()]
    .map((char) => LATIN[char] ?? (/[A-Z]/.test(char) ? char : ''))
    .join('');
  const base = `${letters}SUMU`.slice(0, 4);
  for (let tries = 0; tries < 60; tries += 1) {
    const keep = tries === 0 ? 4 : tries < 26 ? 3 : 2;
    const rest = Array.from(deps.random.bytes(4 - keep), (byte) =>
      String.fromCharCode(65 + (byte % 26)),
    );
    const code = base.slice(0, keep) + rest.join('');
    const taken = await trx
      .selectFrom('stocks')
      .select('id')
      .where('world_id', '=', worldId)
      .where('code', '=', code)
      .executeTakeFirst();
    if (taken === undefined) return code;
  }
  throw new AppError('NAME_TAKEN');
}

async function openOffer(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  proposalId: string,
  terms: OfferTerms,
): Promise<void> {
  const now = deps.clock.now();
  const { policy, feeMinor, fairMinor } = await requireOffer(trx, company, terms, now);
  const exchange = exchangeOfCurrency(company.currency);
  invariant(exchange !== undefined, 'the company has no exchange');
  await settle(trx, deps, {
    worldId: company.world_id,
    kind: 'listing_fee',
    dedupeKey: `listing-fee:${proposalId}`,
    currency: company.currency,
    from: firm(company.id),
    to: { system: 'fees' },
    amountMinor: feeMinor,
    fromKind: 'government_fee',
    toKind: 'government_fee',
    subject: 'رسوم إدراج',
  });
  await book(
    trx,
    { worldId: company.world_id, companyId: company.id, branchId: null },
    now,
    'fees',
    -feeMinor,
  );
  const stockId = newId(deps);
  const code = await newCode(trx, deps, company.world_id, company.name);
  await trx
    .insertInto('stocks')
    .values({
      id: stockId,
      world_id: company.world_id,
      exchange_id: exchange.id,
      code,
      name: company.name,
      sector: company.sector,
      bio: company.bio,
      company_id: company.id,
      seed: newId(deps),
      base_minor: terms.priceMinor,
      total_shares: company.total_shares,
      vol: 100,
      payout_bps: 0,
      status: 'offering',
      fair_minor: fairMinor,
      fair_at: now,
      prev_close_minor: terms.priceMinor,
      limit_bps: policy.firstDayBps,
      day_key: '',
      reported_no: lastReport({ code }, now),
      ticked_at: now,
      created_at: now,
      updated_at: now,
    })
    .execute();
  const shares = offerShares(company.total_shares, terms.offerBps);
  await trx
    .insertInto('stock_offers')
    .values({
      id: newId(deps),
      world_id: company.world_id,
      stock_id: stockId,
      company_id: company.id,
      proposal_id: proposalId,
      shares,
      price_minor: terms.priceMinor,
      opens_at: now,
      closes_at: new Date(now.getTime() + policy.ipo.hours * 3_600_000),
    })
    .execute();
  await addNews(
    trx,
    deps,
    { id: stockId, world_id: company.world_id },
    'offer',
    `${company.name} تطرح أسهمها للجمهور`,
    `الاكتتاب مفتوح ${policy.ipo.hours} ساعة، والمبلغ الزائد يرجع لصاحبه بعد التخصيص.`,
  );
}

registerListing({
  async check(trx, deps, company, terms) {
    await requireOffer(trx, company, terms, deps.clock.now());
  },
  open: openOffer,
  async dividend(trx, deps, company, amountMinor, sourceKey) {
    const stock = found(await listedStock(trx, company.id));
    const own = await accountOf(trx, company.world_id, firm(company.id));
    const holdId = await placeHold(trx, deps, {
      worldId: company.world_id,
      accountId: own.ledgerId,
      amountMinor,
      reason: 'dividend',
      sourceKey,
      expiresAt: new Date(deps.clock.now().getTime() + 30 * 86_400_000),
    });
    await announceDividend(trx, deps, stock, amountMinor, sourceKey, holdId);
  },
  async resized(trx, _deps, companyId, totalShares) {
    const stock = await listedStock(trx, companyId);
    if (stock === undefined) return;
    await rebaseIndex(trx, stock.world_id, stock.exchange_id, async () => {
      await trx
        .updateTable('stocks')
        .set({ total_shares: totalShares })
        .where('id', '=', stock.id)
        .execute();
    });
  },
  async notice(trx, deps, companyId, kind, title, body) {
    const stock = await listedStock(trx, companyId);
    if (stock !== undefined && stock.status !== 'offering') {
      await addNews(trx, deps, stock, kind, title, body);
    }
  },
});

/* ---------- الاكتتاب ---------- */

export async function offerDtos(
  db: DbOrTrx,
  actor: PlayerActor,
  rows: readonly OfferRow[],
  now: Date,
): Promise<StockOfferDto[]> {
  if (rows.length === 0) return [];
  const { value: policy } = await setting(db, 'exchange.policy', now);
  const [stocks, mine, demand] = await Promise.all([
    db
      .selectFrom('stocks')
      .selectAll()
      .where(
        'id',
        'in',
        rows.map((row) => row.stock_id),
      )
      .execute(),
    db
      .selectFrom('stock_subscriptions as s')
      .innerJoin('ledger_holds as h', 'h.id', 's.hold_id')
      .selectAll('s')
      .select(['h.amount_minor', 'h.status as hold_status'])
      .where(
        's.offer_id',
        'in',
        rows.map((row) => row.id),
      )
      .where('s.party_kind', '=', 'character')
      .where('s.party_id', '=', actor.characterId)
      .orderBy('s.created_at', 'desc')
      .execute(),
    db
      .selectFrom('stock_subscriptions')
      .select('offer_id')
      .select((eb) => eb.fn.sum<bigint>('shares').as('shares'))
      .where(
        'offer_id',
        'in',
        rows.map((row) => row.id),
      )
      .where('status', '=', 'open')
      .groupBy('offer_id')
      .execute(),
  ]);
  return rows.map((row) => {
    const stock = found(stocks.find((item) => item.id === row.stock_id));
    const own = mine.find((item) => item.offer_id === row.id && item.status !== 'cancelled');
    const wanted =
      row.status === 'open'
        ? BigInt(demand.find((item) => item.offer_id === row.id)?.shares ?? 0n)
        : row.demand_shares;
    // بعد نجاح الطرح تصير الأسهم المباعة ضمن المصدرة.
    const before =
      row.status === 'done' ? stock.total_shares - row.sold_shares : stock.total_shares;
    return {
      id: row.id,
      stockId: stock.id,
      companyId: row.company_id,
      code: stock.code,
      name: stock.name,
      sector: SECTORS[stock.sector].name,
      bio: stock.bio,
      currency: currencyOf(stock),
      exchange: stock.exchange_id,
      shares: row.shares.toString(),
      priceMinor: row.price_minor.toString(),
      raiseMinor: (row.shares * row.price_minor).toString(),
      offerPpm: sharePpm(row.shares, before + row.shares),
      valueMinor: ((before + row.shares) * row.price_minor).toString(),
      fairMinor: stock.fair_minor.toString(),
      demandShares: wanted.toString(),
      coveragePpm: Number((wanted * 1_000_000n) / row.shares),
      minShares: policy.ipo.minShares,
      minFillPpm: policy.ipo.minFillBps * 100,
      status: row.status,
      closesAt: row.closes_at.toISOString(),
      mine:
        own === undefined
          ? null
          : {
              id: own.id,
              shares: own.shares.toString(),
              allotted: own.allotted.toString(),
              heldMinor: own.hold_status === 'active' ? own.amount_minor.toString() : '0',
              status: own.status,
            },
    };
  });
}

export async function stockOffers(deps: Deps, actor: PlayerActor): Promise<StockOfferDto[]> {
  const now = deps.clock.now();
  const rows = await deps.db
    .selectFrom('stock_offers')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where((eb) =>
      eb.or([
        eb('status', '=', 'open'),
        eb('closed_at', '>', new Date(now.getTime() - 14 * 86_400_000)),
      ]),
    )
    .orderBy('closes_at', 'desc')
    .limit(30)
    .execute();
  return offerDtos(deps.db, actor, rows, now);
}

const offerDto = async (deps: Deps, actor: PlayerActor, id: string): Promise<StockOfferDto> => {
  const row = await deps.db
    .selectFrom('stock_offers')
    .selectAll()
    .where('id', '=', id)
    .where('world_id', '=', actor.worldId)
    .executeTakeFirst();
  return found((await offerDtos(deps.db, actor, [found(row)], deps.clock.now()))[0]);
};

export async function subscribeOffer(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  offerId: string,
  input: { shares: string; companyId?: string | undefined },
): Promise<StockOfferDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'stocks.subscribe',
      key,
      request: { offerId, input },
    },
    async (trx) => {
      const now = deps.clock.now();
      const known = found(
        await trx
          .selectFrom('stock_offers')
          .select('stock_id')
          .where('id', '=', offerId)
          .where('world_id', '=', actor.worldId)
          .executeTakeFirst(),
      );
      await lockFor(trx, 'stock', known.stock_id);
      const offer = await trx
        .selectFrom('stock_offers')
        .selectAll()
        .where('id', '=', offerId)
        .executeTakeFirstOrThrow();
      if (offer.status !== 'open' || offer.closes_at <= now) throw new AppError('OFFER_CLOSED');
      const party = await tradingParty(trx, actor, input.companyId);
      if (party.kind === 'company' && (await owns(trx, offer.company_id, party.id))) {
        throw new AppError('OWNERSHIP_LOOP');
      }
      const { value: policy } = await setting(trx, 'exchange.policy', now);
      const shares = BigInt(input.shares);
      if (shares < BigInt(policy.ipo.minShares) || shares > offer.shares) {
        throw new AppError('LIMIT_REACHED', { max: offer.shares.toString() });
      }
      // طلب جديد من نفس الطرف يحل محل السابق، فلا يُحجز المبلغ مرتين.
      const previous = await trx
        .updateTable('stock_subscriptions')
        .set({ status: 'cancelled', closed_at: now })
        .where('offer_id', '=', offerId)
        .where('party_kind', '=', party.kind)
        .where('party_id', '=', party.id)
        .where('status', '=', 'open')
        .returning('hold_id')
        .executeTakeFirst();
      if (previous !== undefined) await closeHold(trx, deps, previous.hold_id, 'released');
      const stock = await trx
        .selectFrom('stocks')
        .selectAll()
        .where('id', '=', offer.stock_id)
        .executeTakeFirstOrThrow();
      const account = await ledgerOf(trx, stock, party);
      const id = newId(deps);
      const holdId = await placeHold(trx, deps, {
        worldId: actor.worldId,
        accountId: account.ledgerId,
        amountMinor: shares * offer.price_minor,
        reason: 'subscription',
        sourceKey: `subscription:${id}`,
        expiresAt: new Date(offer.closes_at.getTime() + 7 * 86_400_000),
      });
      await trx
        .insertInto('stock_subscriptions')
        .values({
          id,
          world_id: actor.worldId,
          offer_id: offerId,
          party_kind: party.kind,
          party_id: party.id,
          placed_by: actor.characterId,
          account_id: account.accountId,
          shares,
          hold_id: holdId,
          created_at: now,
        })
        .execute();
      const round = new Round();
      round.tell(party, 'stocks', 'balance');
      await round.flush(trx, deps, actor.worldId);
      return { id };
    },
  );
  return offerDto(deps, actor, offerId);
}

export async function cancelSubscription(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<StockOfferDto> {
  const offerId = await transact(deps, async (trx) => {
    const row = found(
      await trx
        .selectFrom('stock_subscriptions as s')
        .innerJoin('stock_offers as o', 'o.id', 's.offer_id')
        .select(['s.party_kind', 's.party_id', 's.offer_id', 'o.stock_id'])
        .where('s.id', '=', id)
        .where('s.world_id', '=', actor.worldId)
        .executeTakeFirst(),
    );
    if (row.party_kind === 'character' && row.party_id !== actor.characterId) {
      throw new AppError('NOT_FOUND');
    }
    if (row.party_kind === 'company') await access(trx, actor, row.party_id, 'money');
    await lockFor(trx, 'stock', row.stock_id);
    const closed = await trx
      .updateTable('stock_subscriptions')
      .set({ status: 'cancelled', closed_at: deps.clock.now() })
      .where('id', '=', id)
      .where('status', '=', 'open')
      .returning('hold_id')
      .executeTakeFirst();
    if (closed === undefined) throw new AppError('OFFER_CLOSED');
    await closeHold(trx, deps, closed.hold_id, 'released');
    const round = new Round();
    round.tell({ kind: row.party_kind, id: row.party_id }, 'stocks', 'balance');
    await round.flush(trx, deps, actor.worldId);
    return row.offer_id;
  });
  return offerDto(deps, actor, offerId);
}

/* ---------- التخصيص ---------- */

export async function closeOffers(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const due = await trx
    .selectFrom('stock_offers')
    .select(['id', 'stock_id'])
    .where('status', '=', 'open')
    .where('closes_at', '<=', now)
    .orderBy('closes_at')
    .limit(1)
    .executeTakeFirst();
  if (due === undefined) return false;
  await lockFor(trx, 'stock', due.stock_id);
  const offer = await trx
    .selectFrom('stock_offers')
    .selectAll()
    .where('id', '=', due.id)
    .where('status', '=', 'open')
    .executeTakeFirst();
  if (offer === undefined) return true;
  const stock = await trx
    .selectFrom('stocks')
    .selectAll()
    .where('id', '=', offer.stock_id)
    .executeTakeFirstOrThrow();
  const company = await trx
    .selectFrom('companies')
    .selectAll()
    .where('id', '=', offer.company_id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  await allot(trx, deps, offer, stock, company);
  return true;
}

async function allot(
  trx: Trx,
  deps: Deps,
  offer: OfferRow,
  stock: StockRow,
  company: CompanyRow,
): Promise<void> {
  const now = deps.clock.now();
  const { value: policy } = await setting(trx, 'exchange.policy', now);
  const asks = await trx
    .selectFrom('stock_subscriptions')
    .selectAll()
    .where('offer_id', '=', offer.id)
    .where('status', '=', 'open')
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const wanted = asks.reduce((sum, ask) => sum + ask.shares, 0n);
  const forPlayers = wanted < offer.shares ? wanted : offer.shares;
  const appetite = systemDemand(
    offer.shares,
    offer.price_minor,
    stock.fair_minor,
    policy.ipo.systemBps,
  );
  const room = offer.shares - forPlayers;
  const forSystem = appetite < room ? appetite : room;
  const sold = forPlayers + forSystem;
  const enough = isLive(company) && sold * 10_000n >= offer.shares * BigInt(policy.ipo.minFillBps);
  const round = new Round();
  const parts =
    wanted <= offer.shares
      ? asks.map((ask) => ask.shares)
      : allocateByWeights(
          offer.shares,
          asks.map((ask) => ask.shares),
        );
  const [currency, total] = [currencyOf(stock), company.total_shares + sold];

  await trx
    .updateTable('stock_offers')
    .set({
      status: enough ? 'done' : 'cancelled',
      demand_shares: wanted,
      system_shares: enough ? forSystem : 0n,
      sold_shares: enough ? sold : 0n,
      closed_at: now,
      close_reason: enough ? null : 'التغطية أقل من الحد المعلن',
    })
    .where('id', '=', offer.id)
    .execute();
  if (enough) {
    await trx
      .updateTable('companies')
      .set((eb) => ({
        total_shares: total,
        capital_minor: eb('capital_minor', '+', sold * offer.price_minor),
        updated_at: now,
      }))
      .where('id', '=', company.id)
      .execute();
  }
  for (const [index, ask] of asks.entries()) {
    const party: PartyRef = {
      kind: ask.party_kind,
      id: ask.party_id,
      ...(ask.account_id === null ? {} : { accountId: ask.account_id }),
    };
    const allotted = enough ? (parts[index] ?? 0n) : 0n;
    const cost = allotted * offer.price_minor;
    await closeHold(trx, deps, ask.hold_id, allotted > 0n ? 'captured' : 'released');
    if (allotted > 0n) {
      await settle(trx, deps, {
        worldId: company.world_id,
        kind: 'share_offer',
        dedupeKey: `share-offer:${ask.id}`,
        currency,
        from: party,
        to: firm(company.id),
        amountMinor: cost,
        fromKind: 'stock_buy',
        toKind: 'company_capital',
        subject: company.name,
      });
      await addShares(trx, deps, company, ask.party_kind, ask.party_id, allotted, cost);
    }
    await trx
      .updateTable('stock_subscriptions')
      .set({ status: allotted > 0n ? 'allotted' : 'refunded', allotted, closed_at: now })
      .where('id', '=', ask.id)
      .execute();
    round.tell(party, 'stocks', 'balance', 'company');
    round.tell({ kind: 'character', id: ask.placed_by }, 'notification');
    await notify(trx, deps, {
      worldId: company.world_id,
      characterId: ask.placed_by,
      eventKey: `subscription:${ask.id}`,
      kind: 'shares_allotted',
      subject:
        allotted > 0n
          ? `${allotted.toLocaleString('en-US')} سهم من ${company.name}`
          : `انلغى طرح ${company.name}`,
      amountMinor: ask.shares * offer.price_minor - cost,
      currency,
      link: { type: 'module', id: 'stocks', ref: stock.id },
    });
  }
  if (!enough) {
    await trx
      .updateTable('stocks')
      .set({ status: 'cancelled', updated_at: now })
      .where('id', '=', stock.id)
      .execute();
    await addNews(
      trx,
      deps,
      stock,
      'offer',
      `انلغى طرح ${company.name}`,
      'التغطية أقل من الحد المعلن، ورجعت كل المبالغ المحجوزة لأصحابها.',
    );
  } else {
    if (forSystem > 0n) {
      await settle(trx, deps, {
        worldId: company.world_id,
        kind: 'share_offer',
        dedupeKey: `share-offer:${offer.id}:system`,
        currency,
        from: { system: 'market' },
        to: firm(company.id),
        amountMinor: forSystem * offer.price_minor,
        fromKind: 'stock_buy',
        toKind: 'company_capital',
        subject: company.name,
        toSubject: 'مستثمرو السوق',
      });
      await giveShares(trx, deps, stock, SYSTEM_HOLDER, forSystem, 0n);
    }
    await rebaseIndex(trx, stock.world_id, stock.exchange_id, async () => {
      await trx
        .updateTable('stocks')
        .set({
          status: 'listed',
          total_shares: total,
          // حدود أول يوم حول سعر الطرح.
          prev_close_minor: offer.price_minor,
          day_key: '',
          limit_bps: policy.firstDayBps,
          listed_at: now,
          ticked_at: new Date(now.getTime() - 60_000),
          updated_at: now,
        })
        .where('id', '=', stock.id)
        .execute();
    });
    await addNews(
      trx,
      deps,
      stock,
      'listing',
      `${company.name} صارت مدرجة برمز ${stock.code}`,
      `انباع ${sold.toLocaleString('en-US')} سهم، منها ${forSystem.toLocaleString('en-US')} لمستثمري النظام.`,
    );
  }
  round.tell(firm(company.id), 'company', 'stocks', 'balance');
  await round.flush(trx, deps, company.world_id);
}

/** طرح مفتوح لشركة انتهت: كل مكتتب يرجع له مبلغه. */
async function cancelOpenOffer(trx: Trx, deps: Deps, company: CompanyRow): Promise<void> {
  const offer = await trx
    .selectFrom('stock_offers')
    .selectAll()
    .where('company_id', '=', company.id)
    .where('status', '=', 'open')
    .executeTakeFirst();
  if (offer === undefined) return;
  await lockFor(trx, 'stock', offer.stock_id);
  const stock = await trx
    .selectFrom('stocks')
    .selectAll()
    .where('id', '=', offer.stock_id)
    .executeTakeFirstOrThrow();
  await allot(trx, deps, offer, stock, { ...company, status: 'closed' });
}

registerCompanyEnd({
  seize: cancelOpenOffer,
  settle: cancelOpenOffer,
  merge: (trx, deps, company) => cancelOpenOffer(trx, deps, company),
});
