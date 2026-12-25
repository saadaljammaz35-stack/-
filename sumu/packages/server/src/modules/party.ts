/**
 * الطرف في الصفقة: لاعب من حسابه الجاري، أو شركة من خزينتها، أو جهة نظام.
 * كل بيع وشراء وإيجار وتوزيع بين الأطراف يمر من `settle`، بقيد واحد متوازن فيه الرسوم.
 */
import type { EntryKind, MoneyKind } from '@sumu/contracts';
import type { CurrencyCode } from '@sumu/economy';
import type { PartyKind } from '../db/economy-tables.ts';
import type { SystemAccountKind } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { type EventBatch } from './events.ts';
import { post, type PostingInput, type PostResult, systemAccountId } from './ledger.ts';
import { type Leg, legOf, legPostings, wallet } from './wallet.ts';

export interface PartyRef {
  readonly kind: PartyKind;
  readonly id: string;
  /** حساب بعينه للاعب، حين يكون المبلغ محجوزاً منه. */
  readonly accountId?: string;
}
export type Side = PartyRef | { readonly system: SystemAccountKind };

export const character = (id: string): PartyRef => ({ kind: 'character', id });
export const company = (id: string): PartyRef => ({ kind: 'company', id });
export const samePartyAs = (a: PartyRef, kind: string, id: string | null) =>
  a.kind === kind && a.id === id;

export interface PartyAccount {
  readonly ledgerId: string;
  readonly currency: CurrencyCode;
  readonly availableMinor: bigint;
}

/** حساب الطرف: خزينة الشركة، أو حساب اللاعب بالعملة المطلوبة وإلا فالأساسي. */
export async function accountOf(
  db: DbOrTrx,
  worldId: string,
  party: PartyRef,
  currency?: CurrencyCode,
): Promise<PartyAccount> {
  if (party.kind === 'character') {
    const own = await wallet(
      db,
      { worldId, characterId: party.id },
      currency === undefined ? {} : { currency },
    );
    return { ledgerId: own.ledgerId, currency: own.currency, availableMinor: own.availableMinor };
  }
  const row = found(
    await db
      .selectFrom('companies as c')
      .innerJoin('ledger_accounts as l', 'l.id', 'c.ledger_account_id')
      .select(['l.id', 'l.currency', 'l.balance_minor', 'l.held_minor'])
      .where('c.world_id', '=', worldId)
      .where('c.id', '=', party.id)
      .executeTakeFirst(),
  );
  if (currency !== undefined && row.currency !== currency) {
    throw new AppError('CURRENCY_MISMATCH', { currency });
  }
  return {
    ledgerId: row.id,
    currency: row.currency,
    availableMinor: row.balance_minor - row.held_minor,
  };
}

export async function partyName(db: DbOrTrx, party: PartyRef): Promise<string> {
  const row =
    party.kind === 'character'
      ? await db
          .selectFrom('characters')
          .select('display_name as name')
          .where('id', '=', party.id)
          .executeTakeFirst()
      : await db
          .selectFrom('companies')
          .select('name')
          .where('id', '=', party.id)
          .executeTakeFirst();
  return found(row).name;
}

export interface Settlement {
  readonly worldId: string;
  readonly kind: MoneyKind;
  readonly dedupeKey: string;
  readonly currency: CurrencyCode;
  readonly from: Side;
  readonly to: Side;
  readonly amountMinor: bigint;
  /** كيف تظهر الحركة في كشف كل طرف. */
  readonly fromKind: EntryKind;
  readonly toKind: EntryKind;
  readonly subject: string | null;
  /** ما يراه المستلم، إن اختلف عما يراه الدافع. */
  readonly toSubject?: string | null;
  /** رسوم فوق المبلغ على الدافع، أو من المبلغ على المستلم. */
  readonly fees?: readonly {
    readonly amountMinor: bigint;
    readonly payer: 'from' | 'to';
    readonly to: SystemAccountKind;
    readonly entryKind: EntryKind;
    readonly subject?: string;
  }[];
  readonly occurredAt?: Date;
  readonly metadata?: Record<string, unknown>;
}

export interface Settled extends PostResult {
  /** حركة الدافع وحركة المستلم في كشفيهما، إن كان لهما كشف. */
  readonly fromEntry: { id: string; balanceMinor: bigint; currency: CurrencyCode };
  readonly toEntry: { id: string; balanceMinor: bigint; currency: CurrencyCode };
}

const isParty = (side: Side): side is PartyRef => 'kind' in side;

export async function settle(trx: Trx, deps: Deps, input: Settlement): Promise<Settled> {
  invariant(input.amountMinor > 0n, 'settlement amount must be positive');
  const { worldId, currency } = input;
  const fees = (input.fees ?? []).filter((fee) => fee.amountMinor > 0n);
  // اللاعب يدفع ويستلم بأي عملة: من حساب بنفس العملة، أو من الأساسي بصرف اليوم.
  const legFor = async (side: Side, role: 'from' | 'to'): Promise<Leg | string> => {
    if (!isParty(side)) return systemAccountId(trx, worldId, side.system, currency);
    if (side.kind === 'company') return (await accountOf(trx, worldId, side, currency)).ledgerId;
    const own = fees.filter((fee) => fee.payer === role);
    return legOf(
      trx,
      deps,
      { worldId, characterId: side.id },
      {
        side: role === 'from' ? 'pay' : 'receive',
        needMinor: own.reduce((sum, fee) => sum + fee.amountMinor, input.amountMinor),
        currency,
        accountId: side.accountId,
      },
    );
  };
  const [from, to] = [await legFor(input.from, 'from'), await legFor(input.to, 'to')];
  const line = async (
    leg: Leg | string,
    amountMinor: bigint,
    rest: Omit<PostingInput, 'accountId' | 'amountMinor' | 'currency'>,
  ): Promise<PostingInput[]> =>
    typeof leg === 'string'
      ? [{ accountId: leg, amountMinor, ...rest }]
      : legPostings(trx, worldId, leg, amountMinor, rest);
  const personOf = (side: Side) =>
    isParty(side) && side.kind === 'character' ? { counterpartyId: side.id } : {};
  const postings: PostingInput[] = [
    ...(await line(from, -input.amountMinor, {
      entryKind: isParty(input.from) ? input.fromKind : 'system',
      subject: input.subject,
      ...personOf(input.to),
    })),
    ...(await line(to, input.amountMinor, {
      entryKind: isParty(input.to) ? input.toKind : 'system',
      subject: input.toSubject === undefined ? input.subject : input.toSubject,
      ...personOf(input.from),
    })),
  ];
  for (const fee of fees) {
    postings.push(
      ...(await line(fee.payer === 'from' ? from : to, -fee.amountMinor, {
        entryKind: fee.entryKind,
        subject: fee.subject ?? input.subject,
      })),
      {
        accountId: await systemAccountId(trx, worldId, fee.to, currency),
        amountMinor: fee.amountMinor,
        entryKind: 'system',
      },
    );
  }
  const exchange = [from, to].flatMap((leg) =>
    typeof leg === 'string' || leg.exchange === null ? [] : [leg.exchange],
  )[0];
  const posted = await post(trx, deps, {
    worldId,
    kind: input.kind,
    dedupeKey: input.dedupeKey,
    currency,
    occurredAt: input.occurredAt ?? deps.clock.now(),
    postings,
    ...(input.metadata === undefined && exchange === undefined
      ? {}
      : {
          metadata: {
            ...input.metadata,
            ...(exchange === undefined
              ? {}
              : { fx: { ...exchange, amountMinor: input.amountMinor.toString() } }),
          },
        }),
  });
  const entry = (leg: Leg | string) => {
    const accountId = typeof leg === 'string' ? leg : leg.wallet.ledgerId;
    const own = posted.entries.filter((item) => item.accountId === accountId);
    const [first, last] = [own[0], own.at(-1)];
    invariant(first !== undefined && last !== undefined, 'settlement lost an entry');
    return {
      id: first.id.toString(),
      balanceMinor: last.balanceAfterMinor,
      currency: typeof leg === 'string' ? currency : leg.wallet.currency,
    };
  };
  return { ...posted, fromEntry: entry(from), toEntry: entry(to) };
}

/* ---------- من يتأثر بحركة شركة ---------- */

/** ملاك الشركة ومن لهم دور فيها، لإشعارهم بالتحديث. */
export async function audienceOf(db: DbOrTrx, companyId: string): Promise<string[]> {
  const [holders, roles] = await Promise.all([
    db
      .selectFrom('company_shares')
      .select('holder_id')
      .where('company_id', '=', companyId)
      .where('holder_kind', '=', 'character')
      .orderBy('shares', 'desc')
      .limit(40)
      .execute(),
    db
      .selectFrom('company_roles')
      .select('character_id')
      .where('company_id', '=', companyId)
      .execute(),
  ]);
  return [
    ...new Set([...holders.map((row) => row.holder_id), ...roles.map((row) => row.character_id)]),
  ];
}

/** دفعة أحداث لكل من يخصه الطرف. */
export async function eventsFor(
  db: DbOrTrx,
  parties: readonly { party: PartyRef | null; types: EventBatch['types'] }[],
): Promise<EventBatch[]> {
  const byCharacter = new Map<string, Set<EventBatch['types'][number]>>();
  for (const { party, types } of parties) {
    if (party === null) continue;
    const ids = party.kind === 'character' ? [party.id] : await audienceOf(db, party.id);
    for (const id of ids) {
      const known = byCharacter.get(id) ?? new Set();
      for (const type of types) known.add(type);
      byCharacter.set(id, known);
    }
  }
  return [...byCharacter].map(([characterId, types]) => ({ characterId, types: [...types] }));
}
