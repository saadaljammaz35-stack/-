/** استعمال طلب الدفع: فحص واحد وتسجيل واحد، يستعمله تحويل اللاعبين ودفع الشركات. */
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';

export type RequestRow = Selectable<DB['payment_requests']>;

export async function requireUsable(
  db: DbOrTrx,
  request: RequestRow,
  payerId: string,
  now: Date,
): Promise<void> {
  const paid = await db
    .selectFrom('payment_request_payments')
    .select('payer_id')
    .where('request_id', '=', request.id)
    .where('payer_id', '=', payerId)
    .executeTakeFirst();
  if (paid !== undefined) throw new AppError('PAID_BEFORE');
  if (request.status !== 'open' || request.expires_at.getTime() <= now.getTime()) {
    throw new AppError('REQUEST_CLOSED');
  }
}

/** يقفل الطلب ويعيد فحصه قبل القيد، فآخر استعمال ما ياخذه اثنين. */
export async function claimRequest(
  trx: Trx,
  deps: Deps,
  requestId: string,
  payerId: string,
): Promise<RequestRow> {
  const request = found(
    await trx
      .selectFrom('payment_requests')
      .selectAll()
      .where('id', '=', requestId)
      .forUpdate()
      .executeTakeFirst(),
  );
  await requireUsable(trx, request, payerId, deps.clock.now());
  return request;
}

export async function markPaid(
  trx: Trx,
  deps: Deps,
  request: RequestRow,
  payerId: string,
  transactionId: string,
): Promise<void> {
  const now = deps.clock.now();
  const uses = request.uses + 1;
  const closed = uses >= request.max_uses;
  await trx
    .insertInto('payment_request_payments')
    .values({
      request_id: request.id,
      world_id: request.world_id,
      payer_id: payerId,
      transaction_id: transactionId,
      created_at: now,
    })
    .execute();
  await trx
    .updateTable('payment_requests')
    .set({ uses, ...(closed ? { status: 'paid' as const, closed_at: now } : {}) })
    .where('id', '=', request.id)
    .execute();
}
