/** مكتب الصرف (القسمان 10 و31): سعر مؤرخ، وعرض محجوز لثوانٍ، وتنفيذ بأربعة أطراف متوازنة. */
import type { FxQuoteDto, FxRateDto } from '@sumu/contracts';
import { convertMinor, CURRENCIES, type CurrencyCode, fxHistory, fxRatePpm } from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx, Deps } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { emit } from './events.ts';
import { once } from './idempotency.ts';
import { post, systemAccountId } from './ledger.ts';
import type { PlayerActor } from './players.ts';
import { limit } from './rate-limit.ts';
import { setting } from './settings.ts';
import { wallet } from './wallet.ts';

const FOREIGN = Object.values(CURRENCIES).filter(({ code }) => code !== 'SAR');

export async function fxRates(deps: Deps) {
  const now = deps.clock.now();
  const { value: policy } = await setting(deps.db, 'fx.policy', now);
  const rates: FxRateDto[] = FOREIGN.map(({ code, nameAr }) => {
    const history = fxHistory(code, now, 30);
    const today = fxRatePpm(code, now);
    const before = history.at(-2)?.ratePpm ?? today;
    return {
      currency: code,
      name: nameAr,
      ratePpm: today.toString(),
      changeBps: Number(((today - before) * 10_000n) / before),
      history: history.map((item) => ({
        at: item.at.toISOString(),
        ratePpm: item.ratePpm.toString(),
      })),
    };
  });
  return { at: now.toISOString(), rates, spreadBps: policy.accountBps, autoBps: policy.autoBps };
}

const crossPpm = (from: bigint, to: bigint) => (from * 1_000_000n) / to;

type QuoteRow = Selectable<DB['fx_quotes']>;

async function quoteDto(db: DbOrTrx, row: QuoteRow): Promise<FxQuoteDto> {
  const names = await db
    .selectFrom('bank_accounts')
    .select(['id', 'name'])
    .where('id', 'in', [row.from_account_id, row.to_account_id])
    .execute();
  const side = (accountId: string, currency: CurrencyCode, amount: bigint) => ({
    accountId,
    name: names.find((item) => item.id === accountId)?.name ?? '',
    currency,
    amountMinor: amount.toString(),
  });
  return {
    id: row.id,
    from: side(row.from_account_id, row.from_currency, row.from_minor),
    to: side(row.to_account_id, row.to_currency, row.to_minor),
    ratePpm: crossPpm(row.from_rate_ppm, row.to_rate_ppm).toString(),
    spreadBps: row.spread_bps,
    expiresAt: row.expires_at.toISOString(),
  };
}

export async function quoteFx(
  deps: Deps,
  actor: PlayerActor,
  input: { fromAccountId: string; toAccountId: string; amountMinor: string },
): Promise<FxQuoteDto> {
  await limit(deps, 'fx.quote', actor.characterId);
  const now = deps.clock.now();
  const [from, to, { value: policy }] = await Promise.all([
    wallet(deps.db, actor, { accountId: input.fromAccountId }),
    wallet(deps.db, actor, { accountId: input.toAccountId }),
    setting(deps.db, 'fx.policy', now),
  ]);
  if (from.currency === to.currency) throw new AppError('SAME_ACCOUNT');
  const amount = BigInt(input.amountMinor);
  const receive = convertMinor(amount, from.currency, to.currency, now, policy.accountBps);
  if (receive < 1n) throw new AppError('AMOUNT_TOO_SMALL');
  const row = await deps.db
    .insertInto('fx_quotes')
    .values({
      id: newId(deps),
      world_id: actor.worldId,
      character_id: actor.characterId,
      from_account_id: from.id,
      to_account_id: to.id,
      from_currency: from.currency,
      to_currency: to.currency,
      from_minor: amount,
      to_minor: receive,
      from_rate_ppm: fxRatePpm(from.currency, now),
      to_rate_ppm: fxRatePpm(to.currency, now),
      spread_bps: policy.accountBps,
      expires_at: new Date(now.getTime() + policy.quoteSeconds * 1000),
      created_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  return quoteDto(deps.db, row);
}

export async function confirmFx(deps: Deps, actor: PlayerActor, key: string, id: string) {
  return once(
    deps,
    { actorId: actor.characterId, worldId: actor.worldId, scope: 'fx.confirm', key, request: id },
    async (trx) => {
      const now = deps.clock.now();
      const quote = found(
        await trx
          .selectFrom('fx_quotes')
          .selectAll()
          .where('id', '=', id)
          .where('character_id', '=', actor.characterId)
          .forUpdate()
          .executeTakeFirst(),
      );
      if (quote.status !== 'open') throw new AppError('QUOTE_USED');
      if (quote.expires_at <= now) throw new AppError('QUOTE_EXPIRED');
      const [from, to] = await Promise.all([
        wallet(trx, actor, { accountId: quote.from_account_id }),
        wallet(trx, actor, { accountId: quote.to_account_id }),
      ]);
      const clearing = (currency: CurrencyCode) =>
        systemAccountId(trx, actor.worldId, 'clearing', currency);
      const subject = `${CURRENCIES[quote.from_currency].nameAr} إلى ${CURRENCIES[quote.to_currency].nameAr}`;
      const posted = await post(trx, deps, {
        worldId: actor.worldId,
        kind: 'currency_exchange',
        dedupeKey: `fx:${id}`,
        currency: quote.from_currency,
        occurredAt: now,
        metadata: {
          quoteId: id,
          fromRatePpm: quote.from_rate_ppm.toString(),
          toRatePpm: quote.to_rate_ppm.toString(),
          spreadBps: quote.spread_bps,
        },
        postings: [
          {
            accountId: from.ledgerId,
            amountMinor: -quote.from_minor,
            entryKind: 'currency_out',
            subject,
          },
          {
            accountId: await clearing(quote.from_currency),
            amountMinor: quote.from_minor,
            entryKind: 'system',
          },
          {
            accountId: await clearing(quote.to_currency),
            currency: quote.to_currency,
            amountMinor: -quote.to_minor,
            entryKind: 'system',
          },
          {
            accountId: to.ledgerId,
            currency: quote.to_currency,
            amountMinor: quote.to_minor,
            entryKind: 'currency_in',
            subject,
          },
        ],
      });
      await trx
        .updateTable('fx_quotes')
        .set({ status: 'used', transaction_id: posted.transactionId })
        .where('id', '=', id)
        .execute();
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance'] },
      ]);
      const arrived = posted.entries.find((entry) => entry.accountId === to.ledgerId);
      invariant(arrived !== undefined, 'exchange lost its arrival entry');
      return { entryId: arrived.id.toString(), balanceMinor: arrived.balanceAfterMinor.toString() };
    },
  );
}
