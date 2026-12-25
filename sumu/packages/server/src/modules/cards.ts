/** البطاقات (القسم 10): إصدار بشروط معلنة، تجميد، حد يومي، وإلغاء بلا مساس بالحركات السابقة. */
import type { CardChargeDto, CardDto, CardOfferDto } from '@sumu/contracts';
import { lockFor } from '../db/lock.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, randomDigits } from '../util/ids.ts';
import { bankCards } from './bank-cards.ts';
import { bankById, termsAt } from './bank-terms.ts';
import { emit } from './events.ts';
import { wealthOf } from './finance.ts';
import { once } from './idempotency.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { cardDayKey, pay, wallet } from './wallet.ts';

const MAX_CARDS = 5;
type ProductId = CardDto['product'];

async function cardRows(db: DbOrTrx, deps: Deps, actor: PlayerActor) {
  const now = deps.clock.now();
  const [rows, products] = await Promise.all([
    db
      .selectFrom('cards as c')
      .innerJoin('bank_accounts as a', 'a.id', 'c.bank_account_id')
      .innerJoin('banks as b', 'b.id', 'a.bank_id')
      .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
      .leftJoin('card_days as d', (join) =>
        join.onRef('d.card_id', '=', 'c.id').on('d.day_key', '=', cardDayKey(now)),
      )
      .selectAll('c')
      .select([
        'a.account_no',
        'a.bank_id',
        'b.name_ar as bank_name',
        'l.currency',
        'd.spent_minor',
      ])
      .where('c.character_id', '=', actor.characterId)
      .where('c.status', '<>', 'cancelled')
      .orderBy('c.is_free_basic', 'desc')
      .orderBy('c.issued_at')
      .execute(),
    setting(db, 'cards.products', now),
  ]);
  return rows.map((row) => {
    const product = products.value[row.product as ProductId];
    const card: CardDto = {
      id: row.id,
      label: row.label,
      product: row.product as ProductId,
      productName: row.product_name ?? product.name,
      last4: row.last4,
      status: row.status,
      free: row.is_free_basic,
      accountId: row.bank_account_id,
      accountLast4: row.account_no.slice(-4),
      bankName: row.bank_name,
      currency: row.currency,
      dailyLimitMinor: row.daily_limit_minor.toString(),
      maxDailyLimitMinor: row.max_daily_minor?.toString() ?? product.maxDailyMinor,
      spentTodayMinor: (row.spent_minor ?? 0n).toString(),
      cashbackBps: row.cashback_bps ?? product.cashbackBps,
      issuedAt: row.issued_at.toISOString(),
    };
    return { card, bankId: row.bank_id };
  });
}

type Owned = Awaited<ReturnType<typeof cardRows>>;

/** عروض البنك بشروطه. الموقوف إصدارها ما تنعرض. */
async function offersFor(
  db: DbOrTrx,
  deps: Deps,
  actor: PlayerActor,
  owned: Owned,
  bankId: string,
): Promise<CardOfferDto[]> {
  const now = deps.clock.now();
  const [{ netMinor }, terms] = await Promise.all([
    wealthOf(db, actor, now),
    termsAt(db, bankId, now),
  ]);
  const cards = (await bankCards(db, [terms], now)).get(bankId) ?? [];
  return cards
    .filter(({ offered }) => offered)
    .map(({ product, name, feeMinor, maxDailyMinor, cashbackBps, minWealthMinor }) => ({
      product,
      name,
      feeMinor: feeMinor.toString(),
      maxDailyLimitMinor: maxDailyMinor.toString(),
      cashbackBps,
      minWealthMinor: minWealthMinor.toString(),
      eligible: netMinor >= minWealthMinor,
      owned: owned.some((item) => item.bankId === bankId && item.card.product === product),
    }));
}

/** عروض بنك الحساب المختار، أو الأساسي. لكل بنك سعر إصداره. */
export async function cards(deps: Deps, actor: PlayerActor, accountId?: string) {
  const [owned, account] = await Promise.all([
    cardRows(deps.db, deps, actor),
    wallet(deps.db, actor, { accountId }),
  ]);
  const bank = await bankById(deps.db, actor.worldId, account.bankId);
  return {
    cards: owned.map(({ card }) => card),
    accountId: account.id,
    bankId: bank.id,
    bankName: bank.name_ar,
    offers: await offersFor(deps.db, deps, actor, owned, account.bankId),
  };
}

async function cardById(deps: Deps, actor: PlayerActor, id: string): Promise<CardDto> {
  return found((await cardRows(deps.db, deps, actor)).find(({ card }) => card.id === id)).card;
}

export async function issueCard(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { product: ProductId; label: string; accountId?: string | undefined },
): Promise<CardDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'cards.issue',
      key,
      request: input,
    },
    async (trx) => {
      await lockFor(trx, 'cards', actor.characterId);
      const owned = await cardRows(trx, deps, actor);
      const account = await wallet(trx, actor, { accountId: input.accountId });
      const offer = (await offersFor(trx, deps, actor, owned, account.bankId)).find(
        (item) => item.product === input.product,
      );
      if (offer === undefined || owned.length >= MAX_CARDS) throw new AppError('LIMIT_REACHED');
      if (offer.owned) throw new AppError('LIMIT_REACHED');
      if (!offer.eligible) {
        throw new AppError('NOT_ELIGIBLE', { minWealthMinor: offer.minWealthMinor });
      }
      const now = deps.clock.now();
      const cardId = newId(deps);
      const fee = BigInt(offer.feeMinor);
      if (fee > 0n) {
        const bank = await bankById(trx, actor.worldId, account.bankId);
        await pay(trx, deps, {
          owner: actor,
          accountId: account.id,
          currency: 'SAR',
          amountMinor: fee,
          kind: 'card_fee',
          entryKind: 'card_fee',
          subject: `البطاقة ${offer.name}`,
          dedupeKey: `card-fee:${cardId}`,
          to:
            bank.ledger_account_id === null
              ? { system: 'fees' }
              : { ledgerId: bank.ledger_account_id, entryKind: 'system' },
        });
      }
      await trx
        .insertInto('cards')
        .values({
          id: cardId,
          world_id: actor.worldId,
          character_id: actor.characterId,
          bank_account_id: account.id,
          product: input.product,
          label: input.label,
          last4: randomDigits(deps.random, 4),
          daily_limit_minor: BigInt(offer.maxDailyLimitMinor),
          product_name: offer.name,
          max_daily_minor: BigInt(offer.maxDailyLimitMinor),
          cashback_bps: offer.cashbackBps,
          issued_at: now,
          updated_at: now,
        })
        .execute();
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['cards', 'balance'] },
      ]);
      return { id: cardId };
    },
  );
  return cardById(deps, actor, id);
}

const lockCard = async (trx: Parameters<typeof wallet>[0], actor: PlayerActor, id: string) =>
  found(
    await trx
      .selectFrom('cards')
      .selectAll()
      .where('id', '=', id)
      .where('character_id', '=', actor.characterId)
      .where('status', '<>', 'cancelled')
      .forUpdate()
      .executeTakeFirst(),
  );

export async function updateCard(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: {
    frozen?: boolean | undefined;
    label?: string | undefined;
    dailyLimitMinor?: string | undefined;
  },
): Promise<CardDto> {
  await transact(deps, async (trx) => {
    const card = await lockCard(trx, actor, id);
    const products = await setting(trx, 'cards.products', deps.clock.now());
    const max =
      card.max_daily_minor ?? BigInt(products.value[card.product as ProductId].maxDailyMinor);
    const limit = input.dailyLimitMinor === undefined ? undefined : BigInt(input.dailyLimitMinor);
    if (limit !== undefined && limit > max) {
      throw new AppError('VALIDATION', { field: 'dailyLimitMinor', maxMinor: max.toString() });
    }
    await trx
      .updateTable('cards')
      .set({
        ...(input.frozen === undefined ? {} : { status: input.frozen ? 'frozen' : 'active' }),
        ...(input.label === undefined ? {} : { label: input.label }),
        ...(limit === undefined ? {} : { daily_limit_minor: limit }),
        updated_at: deps.clock.now(),
      })
      .where('id', '=', id)
      .execute();
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['cards'] }]);
  });
  return cardById(deps, actor, id);
}

export async function cancelCard(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const card = await lockCard(trx, actor, id);
    if (card.is_free_basic) throw new AppError('FORBIDDEN');
    const now = deps.clock.now();
    await trx
      .updateTable('cards')
      .set({ status: 'cancelled', cancelled_at: now, updated_at: now })
      .where('id', '=', id)
      .execute();
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['cards'] }]);
  });
}

export async function cardCharges(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<CardChargeDto[]> {
  found(
    await deps.db
      .selectFrom('cards')
      .select('id')
      .where('id', '=', id)
      .where('character_id', '=', actor.characterId)
      .executeTakeFirst(),
  );
  const rows = await deps.db
    .selectFrom('card_charges as x')
    .innerJoin('cards as c', 'c.id', 'x.card_id')
    .innerJoin('bank_accounts as a', 'a.id', 'c.bank_account_id')
    .innerJoin('ledger_postings as p', (join) =>
      join
        .onRef('p.transaction_id', '=', 'x.transaction_id')
        .onRef('p.account_id', '=', 'a.ledger_account_id'),
    )
    .selectAll('x')
    .select(['p.id as entry_id', 'p.currency'])
    .where('x.card_id', '=', id)
    .orderBy('x.created_at', 'desc')
    .limit(60)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    subject: row.subject,
    amountMinor: row.amount_minor.toString(),
    cashbackMinor: row.cashback_minor.toString(),
    currency: row.currency,
    refunded: row.refunded_at !== null,
    entryId: row.entry_id.toString(),
    createdAt: row.created_at.toISOString(),
  }));
}
