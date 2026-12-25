/**
 * الدفع لشركة، والتحويل من خزينتها (القسم 9).
 *
 * حد المسؤول تفويض من المالك ومنفصل عن حدود حسابه الشخصي. الخزينة ما تحوّل لملاكها ومسؤوليها:
 * نصيبهم له طريق معلن بحصصهم. وما ينلمس مبلغ الرواتب والالتزامات الجاية، ولا تحويل وعلى الشركة ذمم.
 */
import type { CompanyPaymentDto, PayPreviewDto } from '@sumu/contracts';
import { lastDailyOccurrence, RIYADH, transferCost } from '@sumu/economy';
import { lockFor } from '../db/lock.ts';
import type { CompanyRole, PartyKind } from '../db/economy-tables.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { bankLine } from './bank-terms.ts';
import {
  access,
  type CompanyRow,
  companyById,
  controls,
  requireClean,
  requireLive,
  tellCompany,
} from './companies.ts';
import { nextDues } from './company-pay.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { post, type PostingInput, systemAccountId } from './ledger.ts';
import { accountOf, audienceOf, company as firm } from './party.ts';
import { payPartyOf, requestByCode } from './payment-requests.ts';
import { claimRequest, markPaid, type RequestRow, requireUsable } from './payment-use.ts';
import { characterByPublicNo, isBlockedEitherWay, type PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { feeOf, party, sentToday } from './transfers.ts';
import { type Leg, legOf, legPostings } from './wallet.ts';

export interface PayInput {
  readonly from:
    | { readonly kind: 'me'; readonly accountId: string }
    | { readonly kind: 'company'; readonly id: string };
  readonly to:
    | { readonly kind: 'request'; readonly code: string }
    | {
        readonly kind: 'company';
        readonly id: string;
        readonly amountMinor: string;
        readonly note: string | null;
      }
    | {
        readonly kind: 'player';
        readonly publicNo: string;
        readonly amountMinor: string;
        readonly note: string | null;
      };
}

/** حد المسؤول اليومي كما هو الحين. المالك ما عليه إلا حد الشركة نفسها. */
export const mandateOf = (
  role: { role: CompanyRole; daily_limit_minor: bigint | null },
  limits: { officerDayMinor: string },
): bigint | null =>
  role.role === 'ceo' || role.role === 'accountant'
    ? (role.daily_limit_minor ?? BigInt(limits.officerDayMinor))
    : null;

interface Target {
  readonly kind: PartyKind;
  readonly id: string;
  readonly amountMinor: bigint;
  readonly note: string | null;
  readonly request: RequestRow | null;
}

async function targetOf(
  db: DbOrTrx,
  deps: Deps,
  actor: PlayerActor,
  to: PayInput['to'],
): Promise<Target> {
  if (to.kind === 'request') {
    const request = await requestByCode(db, actor.worldId, to.code);
    await requireUsable(db, request, actor.characterId, deps.clock.now());
    return {
      kind: request.party_kind,
      id: request.party_id,
      amountMinor: request.amount_minor,
      note: request.note,
      request,
    };
  }
  const base = {
    amountMinor: BigInt(to.amountMinor),
    note: to.note === '' ? null : to.note,
    request: null,
  };
  if (to.kind === 'company') return { kind: 'company', id: to.id, ...base };
  const target = found(await characterByPublicNo(db, actor.worldId, to.publicNo));
  return { kind: 'character', id: target.id, ...base };
}

interface Terms {
  readonly preview: PayPreviewDto;
  readonly target: Target;
  readonly payer: CompanyRow | null;
  readonly payee: CompanyRow | null;
  readonly leg: Leg | null;
  readonly feeMinor: bigint;
  readonly totalMinor: bigint;
}

/** كل الفحوص والأرقام. تنعاد كاملة عند التأكيد على أرصدة مقفلة. */
async function terms(db: DbOrTrx, deps: Deps, actor: PlayerActor, input: PayInput): Promise<Terms> {
  const now = deps.clock.now();
  const target = await targetOf(db, deps, actor, input.to);
  const { amountMinor } = target;
  const payee = target.kind === 'company' ? await companyById(db, actor.worldId, target.id) : null;
  if (payee !== null) requireLive(payee);
  const { value: companyLimits } = await setting(db, 'company.transfer_limits', now);

  if (input.from.kind === 'me') {
    // بين لاعبين له مسار الحوالة نفسه بإيصاله وحدوده.
    if (payee === null) throw new AppError('VALIDATION', { field: 'to' });
    const from = await party(db, actor.worldId, input.from.accountId);
    if (from.characterId !== actor.characterId) throw new AppError('NOT_FOUND');
    if (!from.usable) throw new AppError('ACCOUNT_UNAVAILABLE');
    const [{ value: limits }, fee, sent] = await Promise.all([
      setting(db, 'transfer.limits', now),
      feeOf(db, { from, to: null }, now),
      sentToday(db, actor.characterId, now),
    ]);
    if (amountMinor > BigInt(limits.perTransferMinor)) {
      throw new AppError('LIMIT_PER_TRANSFER', { limitMinor: limits.perTransferMinor });
    }
    const left = BigInt(limits.perDayMinor) - sent;
    if (amountMinor > left) {
      throw new AppError('LIMIT_PER_DAY', { remainingMinor: (left > 0n ? left : 0n).toString() });
    }
    const { feeMinor, totalMinor } = transferCost(amountMinor, fee.value);
    const leg = await legOf(
      db,
      deps,
      { worldId: actor.worldId, characterId: actor.characterId },
      {
        side: 'pay',
        needMinor: totalMinor,
        currency: payee.currency,
        accountId: input.from.accountId,
      },
    );
    const charged = -leg.own(-amountMinor) + (feeMinor === 0n ? 0n : -leg.own(-feeMinor));
    if (leg.wallet.availableMinor < charged) {
      throw new AppError('INSUFFICIENT_FUNDS', {
        availableMinor: leg.wallet.availableMinor.toString(),
        neededMinor: charged.toString(),
      });
    }
    return {
      target,
      payer: null,
      payee,
      leg,
      feeMinor,
      totalMinor,
      preview: {
        from: await payPartyOf(db, actor.worldId, 'character', actor.characterId),
        to: await payPartyOf(db, actor.worldId, 'company', payee.id),
        currency: payee.currency,
        amountMinor: amountMinor.toString(),
        feeMinor: feeMinor.toString(),
        totalMinor: totalMinor.toString(),
        note: target.note,
        charged: {
          currency: leg.wallet.currency,
          minor: charged.toString(),
          ratePpm: leg.exchange?.ratePpm ?? null,
          spreadBps: leg.exchange?.spreadBps ?? 0,
        },
        balanceBeforeMinor: leg.wallet.availableMinor.toString(),
        balanceAfterMinor: (leg.wallet.availableMinor - charged).toString(),
        mandateLeftMinor: null,
      },
    };
  }

  const { company: payer, role, shares } = await access(db, actor, input.from.id, 'money');
  requireLive(payer);
  await requireClean(db, payer.id);
  if (payee !== null) {
    if (payee.id === payer.id) throw new AppError('SAME_ACCOUNT');
    if (payee.currency !== payer.currency) throw new AppError('CURRENCY_MISMATCH');
    // شركة ثانية لنفس المالك: مسموح لو الدافعة ملكه كاملة، وإلا صارت طريقاً حول حصص الشركاء.
    if (shares !== payer.total_shares && (await controls(db, actor.characterId, payee.id))) {
      throw new AppError('RELATED_PAYEE');
    }
  } else {
    const [insiders, blocked, person] = await Promise.all([
      audienceOf(db, payer.id),
      isBlockedEitherWay(db, actor.characterId, target.id),
      db
        .selectFrom('characters')
        .select('status')
        .where('id', '=', target.id)
        .executeTakeFirstOrThrow(),
    ]);
    if (target.id === actor.characterId || insiders.includes(target.id)) {
      throw new AppError('RELATED_PAYEE');
    }
    if (blocked || person.status !== 'active') throw new AppError('RECIPIENT_UNAVAILABLE');
  }
  if (amountMinor > BigInt(companyLimits.perTransferMinor)) {
    throw new AppError('LIMIT_PER_TRANSFER', { limitMinor: companyLimits.perTransferMinor });
  }
  const since = lastDailyOccurrence(now, '00:00', RIYADH);
  const [{ value: feePolicy }, account, dues, mine, all, own] = await Promise.all([
    setting(db, 'transfer.fee', now),
    accountOf(db, actor.worldId, firm(payer.id)),
    nextDues(db, deps, payer),
    paidOut(db, payer.id, since, actor.characterId),
    paidOut(db, payer.id, since),
    db
      .selectFrom('company_roles')
      .select(['role', 'daily_limit_minor'])
      .where('company_id', '=', payer.id)
      .where('character_id', '=', actor.characterId)
      .executeTakeFirst(),
  ]);
  const { feeMinor, totalMinor } = transferCost(amountMinor, feePolicy);
  const dayLeft = BigInt(companyLimits.perDayMinor) - all;
  if (amountMinor > dayLeft) {
    throw new AppError('LIMIT_PER_DAY', {
      remainingMinor: (dayLeft > 0n ? dayLeft : 0n).toString(),
    });
  }
  const mandate =
    role === 'owner'
      ? null
      : own === undefined
        ? BigInt(companyLimits.officerDayMinor)
        : (mandateOf(own, companyLimits) ?? 0n);
  const mandateLeft = mandate === null ? null : mandate > mine ? mandate - mine : 0n;
  if (mandateLeft !== null && amountMinor > mandateLeft) {
    throw new AppError('MANDATE_LIMIT', { remainingMinor: mandateLeft.toString() });
  }
  const free = account.availableMinor - dues.totalMinor;
  if (free < totalMinor) {
    throw new AppError('INSUFFICIENT_FUNDS', {
      availableMinor: (free > 0n ? free : 0n).toString(),
      neededMinor: totalMinor.toString(),
      reservedMinor: dues.totalMinor.toString(),
    });
  }
  return {
    target,
    payer,
    payee,
    leg: null,
    feeMinor,
    totalMinor,
    preview: {
      from: await payPartyOf(db, actor.worldId, 'company', payer.id),
      to: await payPartyOf(db, actor.worldId, target.kind, target.id),
      currency: payer.currency,
      amountMinor: amountMinor.toString(),
      feeMinor: feeMinor.toString(),
      totalMinor: totalMinor.toString(),
      note: target.note,
      charged: {
        currency: payer.currency,
        minor: totalMinor.toString(),
        ratePpm: null,
        spreadBps: 0,
      },
      balanceBeforeMinor: account.availableMinor.toString(),
      balanceAfterMinor: (account.availableMinor - totalMinor).toString(),
      mandateLeftMinor: mandateLeft?.toString() ?? null,
    },
  };
}

/** اللي طلع من الخزينة اليوم، كله أو اللي نفذه مسؤول بعينه. */
async function paidOut(
  db: DbOrTrx,
  companyId: string,
  since: Date,
  actorId?: string,
): Promise<bigint> {
  let query = db
    .selectFrom('company_payments')
    .select((eb) =>
      eb.fn.coalesce(eb.fn.sum<string | bigint>('amount_minor'), eb.val(0n)).as('total'),
    )
    .where('company_id', '=', companyId)
    .where('direction', '=', 'out')
    .where('created_at', '>=', since);
  if (actorId !== undefined) query = query.where('actor_id', '=', actorId);
  return BigInt((await query.executeTakeFirstOrThrow()).total);
}

export async function previewPay(
  deps: Deps,
  actor: PlayerActor,
  input: PayInput,
): Promise<PayPreviewDto> {
  return (await terms(deps.db, deps, actor, input)).preview;
}

export async function pay(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: PayInput & { totalMinor: string },
): Promise<{ reference: string; preview: PayPreviewDto; entryId: string | null }> {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'company.payment',
      key,
      request: input,
    },
    async (trx) => {
      const { from, to } = input;
      const early = to.kind === 'request' ? await requestByCode(trx, actor.worldId, to.code) : null;
      const firms = [
        ...(from.kind === 'company' ? [from.id] : []),
        ...(to.kind === 'company' ? [to.id] : []),
        ...(early?.party_kind === 'company' ? [early.party_id] : []),
      ];
      for (const id of [...new Set(firms)].sort()) await lockFor(trx, 'company', id);
      if (early !== null) await claimRequest(trx, deps, early.id, actor.characterId);
      const deal = await terms(trx, deps, actor, input);
      if (deal.totalMinor !== BigInt(input.totalMinor)) throw new AppError('QUOTE_CHANGED');
      return settlePay(trx, deps, actor, key, input, deal);
    },
  );
}

async function settlePay(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: PayInput,
  { preview, target, payer, payee, leg, feeMinor }: Terms,
) {
  const { worldId } = actor;
  const now = deps.clock.now();
  const { amountMinor } = target;
  const { currency } = preview;
  const payerId = payer === null ? actor.characterId : null;
  const fromName = payer?.name ?? preview.from.name;
  const toName = preview.to.name;
  const treasury = async (company: CompanyRow, signed: bigint, line: Partial<PostingInput>) => ({
    accountId: (await accountOf(trx, worldId, firm(company.id))).ledgerId,
    amountMinor: signed,
    entryKind: 'transfer_in' as const,
    ...line,
  });

  const postings: PostingInput[] = [];
  if (leg !== null) {
    invariant(input.from.kind === 'me', 'a personal leg belongs to the player');
    const { bank } = await party(trx, worldId, input.from.accountId);
    postings.push(
      ...(await legPostings(trx, worldId, leg, -amountMinor, {
        entryKind: 'transfer_out',
        subject: toName,
      })),
      ...(feeMinor === 0n
        ? []
        : [
            ...(await legPostings(trx, worldId, leg, -feeMinor, {
              entryKind: 'transfer_fee',
              subject: toName,
            })),
            ...(await bankLine(trx, deps, bank, currency, feeMinor)),
          ]),
    );
  } else {
    invariant(payer !== null, 'someone pays');
    postings.push(
      await treasury(payer, -amountMinor, { entryKind: 'transfer_out', subject: toName }),
      ...(feeMinor === 0n
        ? []
        : [
            await treasury(payer, -feeMinor, { entryKind: 'transfer_fee', subject: toName }),
            {
              accountId: await systemAccountId(trx, worldId, 'fees', currency),
              amountMinor: feeMinor,
              entryKind: 'system' as const,
            },
          ]),
    );
  }
  if (payee !== null) {
    postings.push(
      await treasury(payee, amountMinor, {
        subject: fromName,
        ...(payerId === null ? {} : { counterpartyId: payerId }),
      }),
    );
  } else {
    const receiver = await legOf(
      trx,
      deps,
      { worldId, characterId: target.id },
      { side: 'receive', needMinor: amountMinor, currency },
    );
    postings.push(
      ...(await legPostings(trx, worldId, receiver, amountMinor, {
        entryKind: 'transfer_in',
        subject: fromName,
      })),
    );
  }
  const posted = await post(trx, deps, {
    worldId,
    kind: 'company_transfer',
    dedupeKey: `company-transfer:${actor.characterId}:${key}`,
    currency,
    occurredAt: now,
    postings,
    ...(target.note === null ? {} : { metadata: { note: target.note } }),
  });
  if (target.request !== null) {
    await markPaid(trx, deps, target.request, actor.characterId, posted.transactionId);
  }

  const line = {
    world_id: worldId,
    actor_id: actor.characterId,
    currency,
    amount_minor: amountMinor,
    note: target.note,
    reference: posted.reference,
    transaction_id: posted.transactionId,
    request_id: target.request?.id ?? null,
    created_at: now,
  };
  await trx
    .insertInto('company_payments')
    .values([
      ...(payer === null
        ? []
        : [
            {
              ...line,
              id: newId(deps),
              company_id: payer.id,
              direction: 'out' as const,
              other_kind: target.kind,
              other_id: target.id,
              other_name: toName,
              fee_minor: feeMinor,
            },
          ]),
      ...(payee === null
        ? []
        : [
            {
              ...line,
              id: newId(deps),
              company_id: payee.id,
              direction: 'in' as const,
              other_kind: payer === null ? ('character' as const) : ('company' as const),
              other_id: payer?.id ?? actor.characterId,
              other_name: fromName,
            },
          ]),
    ])
    .execute();

  const entryOf = (accountId: string | undefined) =>
    posted.entries.find((entry) => entry.accountId === accountId)?.id.toString() ?? null;
  const entryId = entryOf(leg?.wallet.ledgerId);
  const told = {
    worldId,
    eventKey: `company-transfer:${posted.transactionId}`,
    amountMinor,
    currency,
  } as const;
  if (payee === null) {
    await notify(trx, deps, {
      ...told,
      characterId: target.id,
      kind: 'transfer_in',
      subject: fromName,
      link: { type: 'module', id: 'main_bank' },
    });
    await emit(trx, deps, worldId, [
      { characterId: target.id, types: ['balance', 'notification'] },
    ]);
  } else {
    // اللي أنشأ الطلب يوصله الخبر، وإلا أكبر ملاك الشركة.
    const [owner] = await audienceOf(trx, payee.id);
    const told_ = target.request?.created_by ?? owner;
    if (told_ !== undefined && told_ !== actor.characterId) {
      await notify(trx, deps, {
        ...told,
        characterId: told_,
        kind: 'company_paid',
        subject: `${fromName} إلى ${payee.name}`,
        link: { type: 'module', id: 'company_hub', ref: `treasury:${payee.id}` },
      });
    }
    await tellCompany(
      trx,
      deps,
      worldId,
      payee.id,
      told_ === undefined ? [] : [{ characterId: told_, types: ['notification'] }],
    );
  }
  if (payer === null) {
    await emit(trx, deps, worldId, [{ characterId: actor.characterId, types: ['balance'] }]);
  } else {
    await tellCompany(trx, deps, worldId, payer.id);
  }
  return { reference: posted.reference, preview, entryId };
}

export async function companyPayments(
  deps: Deps,
  actor: PlayerActor,
  companyId: string,
  { cursor, limit: size }: { cursor?: string | undefined; limit: number },
): Promise<{ items: CompanyPaymentDto[]; nextCursor: string | null }> {
  await access(deps.db, actor, companyId);
  if (cursor !== undefined && !/^[0-9a-f-]{36}$/.test(cursor)) {
    throw new AppError('VALIDATION', { field: 'cursor' });
  }
  let query = deps.db
    .selectFrom('company_payments as p')
    .innerJoin('characters as c', 'c.id', 'p.actor_id')
    .selectAll('p')
    .select('c.display_name as by_name')
    .where('p.company_id', '=', companyId);
  if (cursor !== undefined) query = query.where('p.id', '<', cursor);
  const rows = await query
    .orderBy('p.id', 'desc')
    .limit(size + 1)
    .execute();
  const page = rows.slice(0, size);
  return {
    items: page.map((row) => ({
      id: row.id,
      direction: row.direction,
      other: { kind: row.other_kind === 'company' ? 'company' : 'player', name: row.other_name },
      by: row.by_name,
      currency: row.currency,
      amountMinor: row.amount_minor.toString(),
      feeMinor: row.fee_minor.toString(),
      note: row.note,
      reference: row.reference,
      createdAt: row.created_at.toISOString(),
    })),
    nextCursor: rows.length > size ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function setMandate(
  deps: Deps,
  actor: PlayerActor,
  companyId: string,
  input: { publicNo: string; dailyLimitMinor: string | null },
): Promise<{ dailyLimitMinor: string }> {
  return transact(deps, async (trx) => {
    await lockFor(trx, 'company', companyId);
    const { company } = await access(trx, actor, companyId, 'own');
    requireLive(company);
    const target = found(await characterByPublicNo(trx, actor.worldId, input.publicNo));
    const { value: limits } = await setting(trx, 'company.transfer_limits', deps.clock.now());
    const limit = input.dailyLimitMinor === null ? null : BigInt(input.dailyLimitMinor);
    if (limit !== null && limit > BigInt(limits.officerMaxMinor)) {
      throw new AppError('AMOUNT_OUT_OF_RANGE', { maxMinor: limits.officerMaxMinor });
    }
    const row = found(
      await trx
        .updateTable('company_roles')
        .set({ daily_limit_minor: limit })
        .where('company_id', '=', companyId)
        .where('character_id', '=', target.id)
        .where('role', 'in', ['ceo', 'accountant'])
        .returning(['role', 'daily_limit_minor'])
        .executeTakeFirst(),
    );
    await tellCompany(trx, deps, actor.worldId, companyId);
    return { dailyLimitMinor: (mandateOf(row, limits) ?? 0n).toString() };
  });
}
