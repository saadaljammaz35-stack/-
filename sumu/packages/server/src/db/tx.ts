import { type RawBuilder, sql } from 'kysely';
import type { Deps, Trx } from '../deps.ts';

/** يمرّر كائناً إلى عمود jsonb صراحة، فلا يحوّل المشغّل المصفوفات إلى مصفوفات PostgreSQL. */
export function json(value: unknown): RawBuilder<never> {
  return sql<never>`cast(${JSON.stringify(value)} as jsonb)`;
}

function sqlState(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : null;
}

export function violatedConstraint(error: unknown): string | null {
  const constraint = (error as { constraint?: unknown } | null)?.constraint;
  return typeof constraint === 'string' ? constraint : null;
}

/** تعارض تزامن أو تصادم معرّف عشوائي: إعادة المعاملة كاملة آمنة لأنها لم تُعتمد. */
function isRetryable(error: unknown): boolean {
  const state = sqlState(error);
  if (state === '40P01' || state === '40001') return true;
  const constraint = violatedConstraint(error);
  return (
    state === '23505' &&
    constraint !== null &&
    /_(public_no|account_no|reference)_key$/.test(constraint)
  );
}

export async function transact<T>(
  deps: Pick<Deps, 'db' | 'log'>,
  work: (trx: Trx) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await deps.db.transaction().execute(work);
    } catch (error) {
      if (attempt >= 4 || !isRetryable(error)) throw error;
      deps.log.warn('db.retry', { attempt, state: sqlState(error) });
      await new Promise((resolve) => setTimeout(resolve, attempt * 15));
    }
  }
}
