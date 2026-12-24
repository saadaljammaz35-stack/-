import { sql } from 'kysely';
import type { Trx } from '../deps.ts';

/**
 * قفل منطقي حتى نهاية المعاملة. تصطفّ عنده قرارات المورد الواحد قبل أن تلمس الدفتر،
 * فلا نحتاج قفل صف الشخصية مبكراً ولا نكسر ترتيب الأقفال.
 */
export async function lockFor(trx: Trx, scope: string, id: string): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtextextended(${`${scope}:${id}`}, 0))`.execute(trx);
}

/** ينفّذ خطوة من دفعة، ويتراجع عنها وحدها إن رُفضت بدل إيقاف الدفعة كلها. */
export async function attempt<T>(
  trx: Trx,
  work: () => Promise<T>,
  onError: (error: unknown) => void,
): Promise<T | undefined> {
  await sql`savepoint step`.execute(trx);
  try {
    const result = await work();
    await sql`release savepoint step`.execute(trx);
    return result;
  } catch (error) {
    // التحرير بعد التراجع ضروري: بدونه تتراجع خطوة أكبر إلى هذي النقطة بدل نقطتها.
    await sql`rollback to savepoint step`.execute(trx);
    await sql`release savepoint step`.execute(trx);
    onError(error);
    return undefined;
  }
}
