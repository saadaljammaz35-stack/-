import { type ErrorCode, isErrorCode } from '@sumu/contracts';
import { sql } from 'kysely';
import { json, transact } from '../db/tx.ts';
import type { Deps, Trx } from '../deps.ts';
import { AppError } from '../errors.ts';
import { sha256Bytes, toHex } from '../util/crypto.ts';

/** تسلسل ثابت لا يتأثر بترتيب المفاتيح، لبصمة الطلب. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

interface Scope {
  readonly actorId: string;
  readonly worldId: string;
  readonly scope: string;
  readonly key: string;
  readonly request: unknown;
}

type Outcome<T> =
  | { readonly ok: T }
  | { readonly error: { readonly code: ErrorCode; readonly details: Record<string, unknown> } };

/**
 * ينفّذ كتابة حساسة مرة واحدة لكل مفتاح.
 *
 * طلبان متزامنان بالمفتاح نفسه: الثاني ينتظر عند إدراج المفتاح حتى يُعتمد الأول، ثم يعيد نتيجته.
 * الرفض المفهوم (مثل عدم كفاية الرصيد) يُحفظ أيضاً كنتيجة نهائية، بعد التراجع عن أثره بالكامل.
 */
export async function once<T>(
  deps: Deps,
  scope: Scope,
  work: (trx: Trx) => Promise<T>,
  onReject?: (trx: Trx, error: AppError) => Promise<void>,
): Promise<T> {
  const hash = sha256Bytes(canonical(scope.request));
  const outcome = await transact(deps, async (trx): Promise<Outcome<T>> => {
    const claimed = await trx
      .insertInto('idempotency_keys')
      .values({
        actor_id: scope.actorId,
        scope: scope.scope,
        key: scope.key,
        world_id: scope.worldId,
        request_hash: hash,
        created_at: deps.clock.now(),
      })
      .onConflict((oc) => oc.columns(['actor_id', 'scope', 'key']).doNothing())
      .returning('key')
      .executeTakeFirst();

    if (claimed === undefined) {
      const saved = await trx
        .selectFrom('idempotency_keys')
        .select(['outcome', sql<string>`encode(request_hash, 'hex')`.as('hash')])
        .where('actor_id', '=', scope.actorId)
        .where('scope', '=', scope.scope)
        .where('key', '=', scope.key)
        .executeTakeFirstOrThrow();
      if (saved.hash !== toHex(hash)) throw new AppError('IDEMPOTENCY_CONFLICT');
      return saved.outcome as unknown as Outcome<T>;
    }

    let result: Outcome<T>;
    await sql`savepoint work`.execute(trx);
    try {
      result = { ok: await work(trx) };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      await sql`rollback to savepoint work`.execute(trx);
      await onReject?.(trx, error);
      result = { error: { code: error.code, details: { ...error.details } } };
    }
    await trx
      .updateTable('idempotency_keys')
      .set({ outcome: json(result) })
      .where('actor_id', '=', scope.actorId)
      .where('scope', '=', scope.scope)
      .where('key', '=', scope.key)
      .execute();
    return result;
  });
  if ('error' in outcome) {
    throw new AppError(
      isErrorCode(outcome.error.code) ? outcome.error.code : 'INTERNAL',
      outcome.error.details,
    );
  }
  return outcome.ok;
}
