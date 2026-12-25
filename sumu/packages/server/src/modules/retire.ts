/** حذف الحساب يوقف كل ما يعمل باسم الشخصية بعدها. القيود والعقود السابقة تبقى كما هي. */
import { attempt, lockFor } from '../db/lock.ts';
import type { Deps, Trx } from '../deps.ts';
import { withdrawBids } from './auctions.ts';
import { releaseBanks } from './banks.ts';
import { controls, LIVE } from './companies.ts';
import { releaseClubs } from './clubs.ts';
import { closeCompany } from './company-pay.ts';
import { listedStock } from './company-listing.ts';
import { releaseProjects } from './construction.ts';
import { releaseCases } from './courts.ts';
import { surrenderStocks } from './exchange-events.ts';
import { withdraw, withdrawOffers } from './listings.ts';
import { finishLoans, seizeLoans } from './loans.ts';
import { character } from './party.ts';
import { releaseMessages } from './messages.ts';
import { dropNotes } from './notes.ts';
import { returnToMarket } from './property.ts';
import { closeReferrals } from './referrals.ts';
import { releaseSchedules } from './schedules.ts';
import { releaseSocial } from './social.ts';
import { endSubscriptions } from './subscriptions.ts';
import { releaseTrips } from './travel.ts';
import { releaseVehicles } from './vehicles.ts';
import { withdrawWanted } from './wanted.ts';
import { dropFiles } from './work-record.ts';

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
  await dropFiles(trx, ids, now);
  await dropNotes(trx, ids);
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
  await releaseSchedules(trx, deps, ids);
  for (const id of ids) await releaseAssets(trx, deps, id);
}

/** العروض والمزايدات تنفك، والشركة اللي يسيطر عليها تنقفل بحقوق عمالها، والعقار يرجع للسوق. */
async function releaseAssets(trx: Trx, deps: Deps, id: string): Promise<void> {
  await releaseSocial(trx, deps, id);
  await releaseMessages(trx, deps, id);
  await releaseClubs(trx, deps, id);
  await closeReferrals(trx, deps, id);
  await endSubscriptions(trx, deps, id);
  const listed = await trx
    .selectFrom('listings')
    .selectAll()
    .where('seller_kind', '=', 'character')
    .where('seller_id', '=', id)
    .where('status', '=', 'open')
    .forUpdate()
    .execute();
  for (const row of listed) await withdraw(trx, deps, row);
  await withdrawOffers(trx, deps, id);
  await withdrawWanted(trx, deps, id);
  await withdrawBids(trx, deps, id);
  await releaseCases(trx, deps, character(id));
  const companies = await trx
    .selectFrom('company_shares as s')
    .innerJoin('companies as c', 'c.id', 's.company_id')
    .select('c.id')
    .where('s.holder_kind', '=', 'character')
    .where('s.holder_id', '=', id)
    .where('c.status', 'in', LIVE)
    .execute();
  for (const { id: companyId } of companies) {
    if (!(await controls(trx, id, companyId))) continue;
    // المدرجة لها ملاك غيره: أسهمه تروح لمستثمري السوق والشركة تكمل.
    const stock = await listedStock(trx, companyId);
    if (stock !== undefined && stock.status !== 'offering') continue;
    await attempt(
      trx,
      async () => {
        await lockFor(trx, 'company', companyId);
        const company = await trx
          .selectFrom('companies')
          .selectAll()
          .where('id', '=', companyId)
          .forUpdate()
          .executeTakeFirstOrThrow();
        await closeCompany(trx, deps, company);
      },
      // شركة عليها ذمم أو أصول محجوزة تكمل مسارها النظامي بدون مالكها.
      () => undefined,
    );
  }
  await surrenderStocks(trx, deps, character(id), false);
  // المرهون يُباع لبنكه، والباقي ينسد من رصيد الحساب أو يصير خسارة على البنك.
  await seizeLoans(trx, deps, character(id));
  await finishLoans(trx, deps, character(id));
  await releaseBanks(trx, deps, id);
  await releaseProjects(trx, deps, character(id), 'حذف الحساب');
  const owned = await trx
    .selectFrom('properties')
    .selectAll()
    .where('owner_kind', '=', 'character')
    .where('owner_id', '=', id)
    .where('locked_by', 'is', null)
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const row of owned) await returnToMarket(trx, deps, row, 'حذف الحساب');
  await releaseTrips(trx, deps, id);
  await releaseVehicles(trx, deps, id);
}
