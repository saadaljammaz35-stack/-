/** حذف الحساب يوقف كل ما يعمل باسم الشخصية بعدها. القيود والعقود السابقة تبقى كما هي. */
import type { Deps, Trx } from '../deps.ts';

export async function retireCharacters(
  trx: Trx,
  deps: Deps,
  ids: readonly string[],
): Promise<void> {
  const now = deps.clock.now();
  const contracts = await trx
    .updateTable('employment_contracts')
    .set({ status: 'ended', ends_at: now, ended_reason: 'حذف الحساب' })
    .where('character_id', 'in', ids)
    .where('status', '=', 'active')
    .returning('opening_id')
    .execute();
  for (const { opening_id: openingId } of contracts) {
    if (openingId === null) continue;
    await trx
      .updateTable('job_openings')
      .set((eb) => ({ filled: eb('filled', '-', 1) }))
      .where('id', '=', openingId)
      .where('filled', '>', 0)
      .execute();
  }
  await trx
    .updateTable('job_applications')
    .set({ status: 'declined', updated_at: now })
    .where('character_id', 'in', ids)
    .where('status', 'in', ['review', 'interview', 'offer'])
    .execute();
  await trx
    .updateTable('freelance_profiles')
    .set({ auto_collect: false, full_notified: true, full_at: null })
    .where('character_id', 'in', ids)
    .execute();
  await trx
    .updateTable('savings_goals')
    .set({ auto_minor: null, auto_every: null, next_auto_at: null })
    .where('character_id', 'in', ids)
    .execute();
}
