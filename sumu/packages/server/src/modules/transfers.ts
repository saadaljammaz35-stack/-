/**
 * التحويلات (القسمان 8 و9): مستفيد ← عرض تكلفة ← تأكيد مستقل ← إيصال.
 *
 * العرض وحده لا يحرّك المال ولا يحجزه. التأكيد يعيد كل الفحوص على الأرصدة المقفلة، ويرفض العرض
 * المنتهي أو الذي تغيّرت رسومه مع إرجاع عرض جديد يحتاج موافقة جديدة.
 */
import type {
  BeneficiaryDto,
  ErrorCode,
  PartyDto,
  TransferDto,
  TransferQuoteDto,
} from '@sumu/contracts';
import { type CurrencyCode, lastDailyOccurrence, RIYADH, transferCost } from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { DELETED_PLAYER } from './bank.ts';
import { bankLine, type BankRow, termsAt } from './bank-terms.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { post } from './ledger.ts';
import { claimRequest, markPaid, type RequestRow, requireUsable } from './payment-use.ts';
import {
  characterByPublicNo,
  isBlockedEitherWay,
  playerCard,
  type PlayerActor,
} from './players.ts';
import { limit } from './rate-limit.ts';
import { setting } from './settings.ts';
import { wallet } from './wallet.ts';

/* ---------- المستفيدون ---------- */

function beneficiariesQuery(db: DbOrTrx, ownerId: string) {
  return db
    .selectFrom('beneficiaries as b')
    .innerJoin('characters as c', 'c.id', 'b.target_id')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .innerJoin('bank_accounts as a', (join) =>
      join.onRef('a.character_id', '=', 'c.id').on('a.is_primary', '=', true),
    )
    .innerJoin('banks', 'banks.id', 'a.bank_id')
    .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
    .select((eb) => [
      'b.id',
      'b.nickname',
      'b.created_at',
      'b.last_used_at',
      'c.public_no',
      'c.display_name',
      'c.avatar',
      'c.honour',
      'c.verified',
      'c.frame',
      'c.status',
      'cities.name_ar as city_name',
      'a.account_no',
      'a.status as account_status',
      'banks.name_ar as bank_name',
      'l.currency',
      eb
        .exists(
          eb
            .selectFrom('player_blocks as pb')
            .select('pb.blocker_id')
            .where((e) =>
              e.or([
                e.and([e('pb.blocker_id', '=', e.ref('c.id')), e('pb.blocked_id', '=', ownerId)]),
                e.and([e('pb.blocked_id', '=', e.ref('c.id')), e('pb.blocker_id', '=', ownerId)]),
              ]),
            ),
        )
        .as('blocked'),
    ])
    .where('b.owner_id', '=', ownerId)
    .where('b.removed_at', 'is', null);
}

type BeneficiaryRow = Awaited<ReturnType<ReturnType<typeof beneficiariesQuery>['execute']>>[number];

function beneficiaryDto(row: BeneficiaryRow): BeneficiaryDto {
  return {
    id: row.id,
    nickname: row.nickname,
    player: playerCard(row),
    account: { last4: row.account_no.slice(-4), bankName: row.bank_name, currency: row.currency },
    available: row.status === 'active' && row.account_status === 'open' && !row.blocked,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
  };
}

/** من حظرته أنت يختفي من قائمتك، ويرجع بمكانه لو ألغيت الحظر. ومن حظرك يبقى «غير متاح» بلا سبب معلن. */
export async function listBeneficiaries(deps: Deps, actor: PlayerActor): Promise<BeneficiaryDto[]> {
  const rows = await beneficiariesQuery(deps.db, actor.characterId)
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('player_blocks as mine')
            .select('mine.blocker_id')
            .where('mine.blocker_id', '=', actor.characterId)
            .whereRef('mine.blocked_id', '=', 'b.target_id'),
        ),
      ),
    )
    .orderBy('b.sort')
    .orderBy('b.last_used_at', (order) => order.desc().nullsLast())
    .orderBy('b.created_at', 'desc')
    .execute();
  return rows.map(beneficiaryDto);
}

async function beneficiaryById(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<BeneficiaryDto> {
  return beneficiaryDto(
    found(
      await beneficiariesQuery(deps.db, actor.characterId)
        .where('b.id', '=', id)
        .executeTakeFirst(),
    ),
  );
}

export async function addBeneficiary(
  deps: Deps,
  actor: PlayerActor,
  input: { publicNo: string; nickname: string | null },
): Promise<BeneficiaryDto> {
  const target = found(await characterByPublicNo(deps.db, actor.worldId, input.publicNo));
  if (target.id === actor.characterId) throw new AppError('SAME_ACCOUNT');
  if (await isBlockedEitherWay(deps.db, actor.characterId, target.id))
    throw new AppError('RECIPIENT_UNAVAILABLE');
  const existing = () =>
    deps.db
      .selectFrom('beneficiaries')
      .select('id')
      .where('owner_id', '=', actor.characterId)
      .where('target_id', '=', target.id)
      .where('removed_at', 'is', null)
      .executeTakeFirst();
  const inserted = await deps.db
    .insertInto('beneficiaries')
    .values({
      id: newId(deps),
      world_id: actor.worldId,
      owner_id: actor.characterId,
      target_id: target.id,
      nickname: input.nickname,
      created_at: deps.clock.now(),
    })
    .onConflict((oc) =>
      oc.columns(['owner_id', 'target_id']).where('removed_at', 'is', null).doNothing(),
    )
    .returning('id')
    .executeTakeFirst();
  return beneficiaryById(deps, actor, found(inserted ?? (await existing())).id);
}

export async function renameBeneficiary(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  nickname: string | null,
): Promise<BeneficiaryDto> {
  await deps.db
    .updateTable('beneficiaries')
    .set({ nickname })
    .where('id', '=', id)
    .where('owner_id', '=', actor.characterId)
    .where('removed_at', 'is', null)
    .execute();
  return beneficiaryById(deps, actor, id);
}

export async function removeBeneficiary(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  const { numUpdatedRows } = await deps.db
    .updateTable('beneficiaries')
    .set({ removed_at: deps.clock.now() })
    .where('id', '=', id)
    .where('owner_id', '=', actor.characterId)
    .where('removed_at', 'is', null)
    .executeTakeFirst();
  if (numUpdatedRows === 0n) throw new AppError('NOT_FOUND');
}

/* ---------- الأطراف ---------- */

export interface PartyRow extends PartyDto {
  readonly characterId: string;
  readonly bankAccountId: string;
  readonly ledgerAccountId: string;
  readonly currency: CurrencyCode;
  readonly usable: boolean;
  readonly availableMinor: bigint;
  readonly bank: Pick<BankRow, 'id' | 'world_id' | 'kind' | 'ledger_account_id'>;
}

export async function party(
  db: DbOrTrx,
  worldId: string,
  bankAccountId: string,
): Promise<PartyRow> {
  const row = found(
    await db
      .selectFrom('bank_accounts as a')
      .innerJoin('characters as c', 'c.id', 'a.character_id')
      .innerJoin('banks as b', 'b.id', 'a.bank_id')
      .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
      .select([
        'a.id',
        'a.account_no',
        'a.status',
        'a.ledger_account_id',
        'c.id as character_id',
        'c.display_name',
        'c.public_no',
        'c.avatar',
        'c.status as character_status',
        'b.name_ar as bank_name',
        'b.id as bank_id',
        'b.world_id as bank_world',
        'b.kind as bank_kind',
        'b.ledger_account_id as bank_ledger',
        'l.currency',
        'l.balance_minor',
        'l.held_minor',
      ])
      .where('a.world_id', '=', worldId)
      .where('a.id', '=', bankAccountId)
      .executeTakeFirst(),
  );
  return {
    displayName: row.character_status === 'deleted' ? DELETED_PLAYER : row.display_name,
    publicNo: row.public_no,
    avatar: row.avatar as PartyDto['avatar'],
    bankName: row.bank_name,
    accountLast4: row.account_no.slice(-4),
    characterId: row.character_id,
    bankAccountId: row.id,
    ledgerAccountId: row.ledger_account_id,
    currency: row.currency,
    usable: row.status === 'open' && row.character_status === 'active',
    availableMinor: row.balance_minor - row.held_minor,
    bank: {
      id: row.bank_id,
      world_id: row.bank_world,
      kind: row.bank_kind,
      ledger_account_id: row.bank_ledger,
    },
  };
}

/** رسوم البنك المرسل. بنك سمو من إعداد التحويل العام، والبنك الثاني من أسعاره، وداخله مجاني. */
export async function feeOf(
  db: DbOrTrx,
  { from, to }: { from: Pick<PartyRow, 'bank'>; to: Pick<PartyRow, 'bank'> | null },
  now: Date,
) {
  if (from.bank.kind === 'system') return setting(db, 'transfer.fee', now);
  const terms = await termsAt(db, from.bank.id, now);
  const inside = from.bank.id === to?.bank.id;
  return {
    version: terms.version,
    value: {
      flatMinor: inside ? '0' : terms.transfer_flat_minor.toString(),
      bps: inside ? 0 : terms.transfer_bps,
    },
  };
}

export function partyDto({
  displayName,
  publicNo,
  avatar,
  bankName,
  accountLast4,
}: PartyRow): PartyDto {
  return { displayName, publicNo, avatar, bankName, accountLast4 };
}

/* ---------- العرض ---------- */

interface Terms {
  readonly from: PartyRow;
  readonly to: PartyRow;
  readonly amountMinor: bigint;
}

/** كل ما حوّله اللاعب من حساباته اليوم للاعبين وللشركات. يوم الحدود من منتصف ليل الرياض. */
export async function sentToday(db: DbOrTrx, characterId: string, now: Date): Promise<bigint> {
  const since = lastDailyOccurrence(now, '00:00', RIYADH);
  const [players, companies] = await Promise.all([
    db
      .selectFrom('transfers')
      .select((eb) =>
        eb.fn.coalesce(eb.fn.sum<string | bigint>('amount_minor'), eb.val(0n)).as('sent'),
      )
      .where('sender_id', '=', characterId)
      .where('status', '=', 'posted')
      .where('created_at', '>=', since)
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('company_payments')
      .select((eb) =>
        eb.fn.coalesce(eb.fn.sum<string | bigint>('amount_minor'), eb.val(0n)).as('sent'),
      )
      .where('direction', '=', 'in')
      .where('other_kind', '=', 'character')
      .where('other_id', '=', characterId)
      .where('created_at', '>=', since)
      .executeTakeFirstOrThrow(),
  ]);
  return BigInt(players.sent) + BigInt(companies.sent);
}

/** فحوص مشتركة بين العرض والتأكيد. تُعاد عند التأكيد لأن الحال قد يتغير بينهما. */
async function checkTerms(db: DbOrTrx, deps: Deps, { from, to, amountMinor }: Terms) {
  if (from.bankAccountId === to.bankAccountId) throw new AppError('SAME_ACCOUNT');
  if (!from.usable) throw new AppError('ACCOUNT_UNAVAILABLE');
  if (!to.usable || (await isBlockedEitherWay(db, from.characterId, to.characterId))) {
    throw new AppError('RECIPIENT_UNAVAILABLE');
  }
  if (from.currency !== to.currency) throw new AppError('CURRENCY_MISMATCH');

  const now = deps.clock.now();
  const [limits, fee] = await Promise.all([
    setting(db, 'transfer.limits', now),
    feeOf(db, { from, to }, now),
  ]);
  if (amountMinor < BigInt(limits.value.minMinor)) {
    throw new AppError('AMOUNT_TOO_SMALL', { minMinor: limits.value.minMinor });
  }
  if (amountMinor > BigInt(limits.value.perTransferMinor)) {
    throw new AppError('LIMIT_PER_TRANSFER', { limitMinor: limits.value.perTransferMinor });
  }
  const sent = await sentToday(db, from.characterId, now);
  const remaining = BigInt(limits.value.perDayMinor) - sent;
  if (amountMinor > remaining) {
    throw new AppError('LIMIT_PER_DAY', {
      remainingMinor: (remaining > 0n ? remaining : 0n).toString(),
    });
  }
  const cost = transferCost(amountMinor, fee.value);
  if (from.availableMinor < cost.totalMinor) {
    throw new AppError('INSUFFICIENT_FUNDS', {
      availableMinor: from.availableMinor.toString(),
      neededMinor: cost.totalMinor.toString(),
    });
  }
  return { ...cost, feeVersion: fee.version };
}

async function issueQuote(
  db: DbOrTrx,
  deps: Deps,
  actor: Pick<PlayerActor, 'worldId'>,
  terms: Terms & { beneficiaryId: string | null; requestId?: string | null },
): Promise<TransferQuoteDto> {
  const { from, to, amountMinor } = terms;
  const { feeMinor, totalMinor, feeVersion } = await checkTerms(db, deps, terms);
  const now = deps.clock.now();
  const { value: ttl } = await setting(db, 'transfer.quote_ttl_seconds', now);
  const expiresAt = new Date(now.getTime() + ttl * 1000);
  const id = newId(deps);
  await db
    .insertInto('transfer_quotes')
    .values({
      id,
      world_id: actor.worldId,
      sender_id: from.characterId,
      receiver_id: to.characterId,
      from_account_id: from.bankAccountId,
      to_account_id: to.bankAccountId,
      beneficiary_id: terms.beneficiaryId,
      request_id: terms.requestId ?? null,
      currency: from.currency,
      amount_minor: amountMinor,
      fee_minor: feeMinor,
      fee_version: feeVersion,
      balance_before_minor: from.availableMinor,
      expires_at: expiresAt,
      created_at: now,
    })
    .execute();
  return {
    id,
    from: partyDto(from),
    to: partyDto(to),
    currency: from.currency,
    amountMinor: amountMinor.toString(),
    feeMinor: feeMinor.toString(),
    totalDebitMinor: totalMinor.toString(),
    receiveMinor: amountMinor.toString(),
    balanceBeforeMinor: from.availableMinor.toString(),
    balanceAfterMinor: (from.availableMinor - totalMinor).toString(),
    settlesAt: 'instant',
    expiresAt: expiresAt.toISOString(),
    createdAt: now.toISOString(),
  };
}

export async function quoteTransfer(
  deps: Deps,
  actor: PlayerActor,
  input: {
    fromAccountId: string;
    beneficiaryId: string;
    amountMinor: string;
    currency: CurrencyCode;
  },
): Promise<TransferQuoteDto> {
  await limit(deps, 'quote.player', actor.characterId);
  const { db } = deps;
  const from = await party(db, actor.worldId, input.fromAccountId);
  // حساب لا تملكه يعود «غير موجود»، فلا يُكشف وجوده.
  if (from.characterId !== actor.characterId) throw new AppError('NOT_FOUND');
  if (from.currency !== input.currency) throw new AppError('CURRENCY_MISMATCH');
  const target = found(
    await db
      .selectFrom('beneficiaries as b')
      .innerJoin('bank_accounts as a', (join) =>
        join.onRef('a.character_id', '=', 'b.target_id').on('a.is_primary', '=', true),
      )
      .select('a.id')
      .where('b.id', '=', input.beneficiaryId)
      .where('b.owner_id', '=', actor.characterId)
      .where('b.removed_at', 'is', null)
      .executeTakeFirst(),
  );
  const to = await party(db, actor.worldId, target.id);
  return issueQuote(db, deps, actor, {
    from,
    to,
    amountMinor: BigInt(input.amountMinor),
    beneficiaryId: input.beneficiaryId,
  });
}

/* ---------- التأكيد ---------- */

const SCOPE = 'transfer.confirm';

/** نتائج تطلب موافقة جديدة من اللاعب، وليست رفضاً لحوالة. */
const NEEDS_NEW_QUOTE: readonly ErrorCode[] = ['QUOTE_EXPIRED', 'QUOTE_CHANGED'];

export async function confirmTransfer(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  quoteId: string,
): Promise<TransferDto> {
  const ownQuote = (db: DbOrTrx) =>
    db
      .selectFrom('transfer_quotes')
      .selectAll()
      .where('id', '=', quoteId)
      .where('sender_id', '=', actor.characterId);
  try {
    const { transferId } = await once(
      deps,
      {
        actorId: actor.characterId,
        worldId: actor.worldId,
        scope: SCOPE,
        key,
        request: { quoteId },
      },
      async (trx) => {
        const quote = found(await ownQuote(trx).forUpdate().executeTakeFirst());
        return { transferId: await settle(trx, deps, actor, key, quote) };
      },
      async (trx, error) => {
        const quote = await ownQuote(trx).executeTakeFirst();
        if (
          quote === undefined ||
          error.code === 'QUOTE_USED' ||
          NEEDS_NEW_QUOTE.includes(error.code)
        )
          return;
        await recordRejection(trx, deps, actor, key, quote, error.code);
      },
    );
    return await getTransfer(deps, actor, transferId);
  } catch (error) {
    if (!(error instanceof AppError) || !NEEDS_NEW_QUOTE.includes(error.code)) throw error;
    const quote = found(await ownQuote(deps.db).executeTakeFirst());
    const [from, to] = await Promise.all([
      party(deps.db, actor.worldId, quote.from_account_id),
      party(deps.db, actor.worldId, quote.to_account_id),
    ]);
    const freshQuote = await issueQuote(deps.db, deps, actor, {
      from,
      to,
      amountMinor: quote.amount_minor,
      beneficiaryId: quote.beneficiary_id,
      requestId: quote.request_id,
    });
    throw new AppError(error.code, { freshQuote });
  }
}

async function settle(
  trx: Trx,
  deps: Deps,
  actor: Pick<PlayerActor, 'worldId'>,
  key: string,
  quote: Selectable<DB['transfer_quotes']>,
): Promise<string> {
  const now = deps.clock.now();
  if (quote.status !== 'open') throw new AppError('QUOTE_USED');
  // طلب الدفع يُقفل قبل الأرصدة، فآخر استعمال له ما ياخذه دافعين.
  const request =
    quote.request_id === null
      ? null
      : await claimRequest(trx, deps, quote.request_id, quote.sender_id);

  // القفل أولاً وبترتيب ثابت، ثم الفحص على أرصدة لن تتغير تحتنا.
  const accounts = await trx
    .selectFrom('bank_accounts')
    .select(['id', 'ledger_account_id'])
    .where('id', 'in', [quote.from_account_id, quote.to_account_id])
    .execute();
  await trx
    .selectFrom('ledger_accounts')
    .select('id')
    .where(
      'id',
      'in',
      accounts.map((account) => account.ledger_account_id),
    )
    .orderBy('id')
    .forUpdate()
    .execute();
  const from = await party(trx, actor.worldId, quote.from_account_id);
  const to = await party(trx, actor.worldId, quote.to_account_id);
  const terms = { from, to, amountMinor: quote.amount_minor };

  const expired = quote.expires_at.getTime() <= now.getTime();
  const { version } = await feeOf(trx, terms, now);
  if (expired || version !== quote.fee_version) {
    throw new AppError(version === quote.fee_version ? 'QUOTE_EXPIRED' : 'QUOTE_CHANGED');
  }
  await checkTerms(trx, deps, terms);

  const transferId = newId(deps);
  const posted = await post(trx, deps, {
    worldId: actor.worldId,
    kind: 'transfer',
    dedupeKey: `transfer:${quote.id}`,
    currency: quote.currency,
    occurredAt: now,
    metadata: { transferId },
    postings: [
      {
        accountId: from.ledgerAccountId,
        amountMinor: -quote.amount_minor,
        entryKind: 'transfer_out',
        counterpartyId: to.characterId,
      },
      ...(quote.fee_minor > 0n
        ? [
            {
              accountId: from.ledgerAccountId,
              amountMinor: -quote.fee_minor,
              entryKind: 'transfer_fee' as const,
              counterpartyId: to.characterId,
            },
            ...(await bankLine(trx, deps, from.bank, quote.currency, quote.fee_minor)),
          ]
        : []),
      {
        accountId: to.ledgerAccountId,
        amountMinor: quote.amount_minor,
        entryKind: 'transfer_in',
        counterpartyId: from.characterId,
      },
    ],
  });
  invariant(!posted.duplicate, 'a fresh quote was already posted');
  if (request !== null) {
    await markPaid(trx, deps, request, quote.sender_id, posted.transactionId);
  }

  await trx
    .insertInto('transfers')
    .values({
      id: transferId,
      world_id: actor.worldId,
      request_key: key,
      quote_id: quote.id,
      sender_id: quote.sender_id,
      receiver_id: quote.receiver_id,
      from_account_id: quote.from_account_id,
      to_account_id: quote.to_account_id,
      currency: quote.currency,
      amount_minor: quote.amount_minor,
      fee_minor: quote.fee_minor,
      status: 'posted',
      reference: posted.reference,
      transaction_id: posted.transactionId,
      created_at: now,
      posted_at: posted.postedAt,
    })
    .execute();
  await trx
    .updateTable('transfer_quotes')
    .set({ status: 'used' })
    .where('id', '=', quote.id)
    .execute();
  if (quote.beneficiary_id !== null) {
    await trx
      .updateTable('beneficiaries')
      .set({ last_used_at: now })
      .where('id', '=', quote.beneficiary_id)
      .execute();
  }

  const shared = {
    worldId: actor.worldId,
    amountMinor: quote.amount_minor,
    currency: quote.currency,
    link: { type: 'transfer', id: transferId },
  } as const;
  await notify(trx, deps, {
    ...shared,
    characterId: to.characterId,
    eventKey: `transfer:${transferId}`,
    kind: 'transfer_in',
    subject: from.displayName,
  });
  await notify(trx, deps, {
    ...shared,
    characterId: from.characterId,
    eventKey: `transfer:${transferId}`,
    kind: 'transfer_out',
    subject: to.displayName,
  });
  await emit(trx, deps, actor.worldId, [
    { characterId: from.characterId, types: ['balance', 'notification'] },
    { characterId: to.characterId, types: ['balance', 'notification'] },
  ]);
  return transferId;
}

/** عرض طلب دفع من لاعب لحساب فيه بعملة الطلب. يتأكد بنفس طريق الحوالة. */
export async function quoteRequest(
  deps: Deps,
  actor: PlayerActor,
  request: RequestRow,
  fromAccountId: string,
): Promise<TransferQuoteDto> {
  await limit(deps, 'quote.player', actor.characterId);
  const { db } = deps;
  if (request.party_id === actor.characterId) throw new AppError('SAME_ACCOUNT');
  await requireUsable(db, request, actor.characterId, deps.clock.now());
  const from = await party(db, actor.worldId, fromAccountId);
  if (from.characterId !== actor.characterId) throw new AppError('NOT_FOUND');
  if (from.currency !== request.currency) throw new AppError('CURRENCY_MISMATCH');
  const receiver = await wallet(
    db,
    { worldId: actor.worldId, characterId: request.party_id },
    { currency: request.currency },
  );
  return issueQuote(db, deps, actor, {
    from,
    to: await party(db, actor.worldId, receiver.id),
    amountMinor: request.amount_minor,
    beneficiaryId: null,
    requestId: request.id,
  });
}

export interface StandingOrder {
  readonly worldId: string;
  readonly ownerId: string;
  readonly fromAccountId: string;
  readonly beneficiaryId: string;
  readonly amountMinor: bigint;
  readonly maxFeeMinor: bigint;
}

/** أطراف تحويل مجدول كما هي الحين: المستفيد لازم يكون باقي في قائمة صاحبه. */
export async function standingParties(db: DbOrTrx, order: StandingOrder) {
  const from = await party(db, order.worldId, order.fromAccountId);
  if (from.characterId !== order.ownerId) throw new AppError('NOT_FOUND');
  const target = await db
    .selectFrom('beneficiaries as b')
    .innerJoin('bank_accounts as a', (join) =>
      join.onRef('a.character_id', '=', 'b.target_id').on('a.is_primary', '=', true),
    )
    .select('a.id')
    .where('b.id', '=', order.beneficiaryId)
    .where('b.owner_id', '=', order.ownerId)
    .where('b.removed_at', 'is', null)
    .executeTakeFirst();
  if (target === undefined) throw new AppError('RECIPIENT_UNAVAILABLE');
  return { from, to: await party(db, order.worldId, target.id) };
}

/** ينفذ موعداً وافق عليه صاحبه من قبل: عرض وتأكيد في نفس المعاملة، بنفس فحوص الحوالة كلها. */
export async function runStandingOrder(
  trx: Trx,
  deps: Deps,
  order: StandingOrder,
  key: string,
): Promise<string> {
  const { from, to } = await standingParties(trx, order);
  const quote = await issueQuote(trx, deps, order, {
    from,
    to,
    amountMinor: order.amountMinor,
    beneficiaryId: order.beneficiaryId,
  });
  if (BigInt(quote.feeMinor) > order.maxFeeMinor) throw new AppError('QUOTE_CHANGED');
  const row = await trx
    .selectFrom('transfer_quotes')
    .selectAll()
    .where('id', '=', quote.id)
    .executeTakeFirstOrThrow();
  return settle(trx, deps, order, key, row);
}

/** الرفض يُسجَّل بمرجع الطلب وسببه بلا أي قيد مالي، ليجده اللاعب إذا ضاع الرد. */
async function recordRejection(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  key: string,
  quote: Selectable<DB['transfer_quotes']>,
  code: ErrorCode,
): Promise<void> {
  await trx
    .insertInto('transfers')
    .values({
      id: newId(deps),
      world_id: actor.worldId,
      request_key: key,
      quote_id: quote.id,
      sender_id: quote.sender_id,
      receiver_id: quote.receiver_id,
      from_account_id: quote.from_account_id,
      to_account_id: quote.to_account_id,
      currency: quote.currency,
      amount_minor: quote.amount_minor,
      fee_minor: quote.fee_minor,
      status: 'rejected',
      reference: newReference(deps.random),
      rejection_code: code,
      created_at: deps.clock.now(),
    })
    .execute();
}

/* ---------- الإيصال والسجل ---------- */

async function transferDto(
  db: DbOrTrx,
  actor: PlayerActor,
  row: Selectable<DB['transfers']>,
): Promise<TransferDto> {
  const [from, to] = await Promise.all([
    party(db, row.world_id, row.from_account_id),
    party(db, row.world_id, row.to_account_id),
  ]);
  const sent = row.sender_id === actor.characterId;
  const entry =
    row.transaction_id === null
      ? undefined
      : await db
          .selectFrom('ledger_postings')
          .select('id')
          .where('transaction_id', '=', row.transaction_id)
          .where('account_id', '=', (sent ? from : to).ledgerAccountId)
          .where('entry_kind', '=', sent ? 'transfer_out' : 'transfer_in')
          .executeTakeFirst();
  return {
    id: row.id,
    direction: sent ? 'sent' : 'received',
    status: row.status,
    reference: row.reference,
    from: partyDto(from),
    to: partyDto(to),
    currency: row.currency,
    amountMinor: row.amount_minor.toString(),
    feeMinor: sent ? row.fee_minor.toString() : null,
    totalDebitMinor: sent ? (row.amount_minor + row.fee_minor).toString() : null,
    rejectionCode: row.rejection_code,
    entryId: entry?.id.toString() ?? null,
    createdAt: row.created_at.toISOString(),
    postedAt: row.posted_at?.toISOString() ?? null,
  };
}

/** المرسل يرى كل حوالاته، والمستلم يرى المعتمدة فقط، وغيرهما لا يعرف بوجودها. */
function visibleTransfers(db: DbOrTrx, actor: PlayerActor) {
  return db
    .selectFrom('transfers')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where((eb) =>
      eb.or([
        eb('sender_id', '=', actor.characterId),
        eb.and([eb('receiver_id', '=', actor.characterId), eb('status', '=', 'posted')]),
      ]),
    );
}

export async function getTransfer(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<TransferDto> {
  const row = found(await visibleTransfers(deps.db, actor).where('id', '=', id).executeTakeFirst());
  return transferDto(deps.db, actor, row);
}

export async function transferByKey(
  deps: Deps,
  actor: PlayerActor,
  key: string,
): Promise<{ state: 'posted' | 'rejected' | 'unknown'; transfer: TransferDto | null }> {
  const row = await deps.db
    .selectFrom('transfers')
    .selectAll()
    .where('sender_id', '=', actor.characterId)
    .where('request_key', '=', key)
    .executeTakeFirst();
  return row === undefined
    ? { state: 'unknown', transfer: null }
    : { state: row.status, transfer: await transferDto(deps.db, actor, row) };
}

export async function listTransfers(
  deps: Deps,
  actor: PlayerActor,
  { cursor, limit: size }: { cursor?: string | undefined; limit: number },
): Promise<{ items: TransferDto[]; nextCursor: string | null }> {
  // المعرّف UUIDv7 مرتب زمنياً، فيكفي وحده مؤشراً.
  if (cursor !== undefined && !/^[0-9a-f-]{36}$/.test(cursor))
    throw new AppError('VALIDATION', { field: 'cursor' });
  let query = visibleTransfers(deps.db, actor);
  if (cursor !== undefined) query = query.where('id', '<', cursor);
  const rows = await query
    .orderBy('id', 'desc')
    .limit(size + 1)
    .execute();
  const page = rows.slice(0, size);
  return {
    items: await Promise.all(page.map((row) => transferDto(deps.db, actor, row))),
    nextCursor: rows.length > size ? (page.at(-1)?.id ?? null) : null,
  };
}
