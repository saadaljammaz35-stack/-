/** طلب الدفع (القسم 9): رمز يفتح مراجعة وما يخصم تلقائياً، له وقت ينتهي فيه وعدد مرات معلن. */
import type { PaymentRequestDto, PayPartyDto, TransferQuoteDto } from '@sumu/contracts';
import type { CurrencyCode } from '@sumu/economy';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, newShortCode } from '../util/ids.ts';
import { access, companyById, requireLive } from './companies.ts';
import { once } from './idempotency.ts';
import { accountOf, character, company as firm } from './party.ts';
import type { RequestRow } from './payment-use.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { quoteRequest } from './transfers.ts';
import { limit } from './rate-limit.ts';

const MAX_OPEN = 50;

export async function payPartyOf(
  db: DbOrTrx,
  worldId: string,
  kind: 'character' | 'company',
  id: string,
): Promise<PayPartyDto> {
  if (kind === 'company') {
    const row = await companyById(db, worldId, id);
    return {
      kind: 'company',
      name: row.name,
      publicNo: row.public_no,
      avatar: null,
      logo: row.logo,
      colour: row.colour,
    };
  }
  const row = found(
    await db
      .selectFrom('characters')
      .select(['display_name', 'public_no', 'avatar'])
      .where('world_id', '=', worldId)
      .where('id', '=', id)
      .executeTakeFirst(),
  );
  return {
    kind: 'player',
    name: row.display_name,
    publicNo: row.public_no,
    avatar: row.avatar as PayPartyDto['avatar'],
    logo: null,
    colour: null,
  };
}

/** الطلب لي، أو لشركة لي صلاحية على فلوسها. */
async function isMine(db: DbOrTrx, actor: PlayerActor, row: RequestRow): Promise<boolean> {
  if (row.party_kind === 'character') return row.party_id === actor.characterId;
  try {
    await access(db, actor, row.party_id, 'money');
    return true;
  } catch (error) {
    if (error instanceof AppError) return false;
    throw error;
  }
}

async function dto(
  db: DbOrTrx,
  deps: Deps,
  actor: PlayerActor,
  row: RequestRow,
): Promise<PaymentRequestDto> {
  const [to, mine, paid] = await Promise.all([
    payPartyOf(db, row.world_id, row.party_kind, row.party_id),
    isMine(db, actor, row),
    db
      .selectFrom('payment_request_payments')
      .select('payer_id')
      .where('request_id', '=', row.id)
      .where('payer_id', '=', actor.characterId)
      .executeTakeFirst(),
  ]);
  const expired = row.status === 'open' && row.expires_at.getTime() <= deps.clock.now().getTime();
  return {
    code: row.code,
    to,
    currency: row.currency,
    amountMinor: row.amount_minor.toString(),
    note: row.note,
    maxUses: row.max_uses,
    uses: row.uses,
    status: expired ? 'expired' : row.status,
    expiresAt: row.expires_at.toISOString(),
    createdAt: row.created_at.toISOString(),
    mine,
    paidByMe: paid !== undefined,
  };
}

export async function requestByCode(
  db: DbOrTrx,
  worldId: string,
  code: string,
): Promise<RequestRow> {
  return found(
    await db
      .selectFrom('payment_requests')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('code', '=', code)
      .executeTakeFirst(),
  );
}

export async function paymentRequest(
  deps: Deps,
  actor: PlayerActor,
  code: string,
): Promise<PaymentRequestDto> {
  await limit(deps, 'quote.player', actor.characterId);
  return dto(deps.db, deps, actor, await requestByCode(deps.db, actor.worldId, code));
}

export async function paymentRequests(
  deps: Deps,
  actor: PlayerActor,
  companyId: string | undefined,
): Promise<PaymentRequestDto[]> {
  if (companyId !== undefined) await access(deps.db, actor, companyId, 'money');
  const rows = await deps.db
    .selectFrom('payment_requests')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where('party_kind', '=', companyId === undefined ? 'character' : 'company')
    .where('party_id', '=', companyId ?? actor.characterId)
    .orderBy('created_at', 'desc')
    .limit(60)
    .execute();
  return Promise.all(rows.map((row) => dto(deps.db, deps, actor, row)));
}

export async function createPaymentRequest(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: {
    companyId: string | null;
    amountMinor: string;
    currency: CurrencyCode;
    note: string | null;
    maxUses: number;
    hours: number;
  },
): Promise<PaymentRequestDto> {
  const { code } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'payment.request',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      const owner = input.companyId === null ? character(actor.characterId) : firm(input.companyId);
      if (input.companyId !== null) {
        const { company } = await access(trx, actor, input.companyId, 'money');
        requireLive(company);
      }
      // لازم يكون لصاحب الطلب حساب بنفس العملة من البداية.
      await accountOf(trx, actor.worldId, owner, input.currency);
      const { value: limits } = await setting(trx, 'transfer.limits', now);
      if (BigInt(input.amountMinor) > BigInt(limits.perTransferMinor)) {
        throw new AppError('LIMIT_PER_TRANSFER', { limitMinor: limits.perTransferMinor });
      }
      const { open } = await trx
        .selectFrom('payment_requests')
        .select((eb) => eb.fn.countAll<number>().as('open'))
        .where('party_id', '=', owner.id)
        .where('status', '=', 'open')
        .where('expires_at', '>', now)
        .executeTakeFirstOrThrow();
      if (Number(open) >= MAX_OPEN) throw new AppError('LIMIT_REACHED', { max: MAX_OPEN });
      const row = await trx
        .insertInto('payment_requests')
        .values({
          id: newId(deps),
          world_id: actor.worldId,
          code: newShortCode(deps.random),
          party_kind: owner.kind,
          party_id: owner.id,
          created_by: actor.characterId,
          currency: input.currency,
          amount_minor: BigInt(input.amountMinor),
          note: input.note === '' ? null : input.note,
          max_uses: input.maxUses,
          expires_at: new Date(now.getTime() + input.hours * 3_600_000),
          created_at: now,
        })
        .returning('code')
        .executeTakeFirstOrThrow();
      return { code: row.code };
    },
  );
  return dto(deps.db, deps, actor, await requestByCode(deps.db, actor.worldId, code));
}

export async function cancelPaymentRequest(
  deps: Deps,
  actor: PlayerActor,
  code: string,
): Promise<PaymentRequestDto> {
  await transact(deps, async (trx) => {
    const { id } = await requestByCode(trx, actor.worldId, code);
    const row = await trx
      .selectFrom('payment_requests')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (!(await isMine(trx, actor, row))) throw new AppError('NOT_FOUND');
    if (row.status !== 'open') throw new AppError('STAGE_PASSED');
    await trx
      .updateTable('payment_requests')
      .set({ status: 'cancelled', closed_at: deps.clock.now() })
      .where('id', '=', id)
      .execute();
  });
  return dto(deps.db, deps, actor, await requestByCode(deps.db, actor.worldId, code));
}

export async function quotePaymentRequest(
  deps: Deps,
  actor: PlayerActor,
  code: string,
  fromAccountId: string,
): Promise<TransferQuoteDto> {
  const row = await requestByCode(deps.db, actor.worldId, code);
  // طلب الشركة له مسار الدفع للشركات، لأن خزينتها ما هي حساب بنكي.
  if (row.party_kind !== 'character') throw new AppError('VALIDATION', { field: 'code' });
  return quoteRequest(deps, actor, row, fromAccountId);
}
