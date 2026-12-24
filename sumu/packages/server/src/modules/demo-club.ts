/** نادي لأحد شخصيات عالم العرض، بلاعبين موقعين وبطولة تجريبية قادمة، بنفس قواعد النادي الحقيقي. */
import { defaultFormation, type Discipline, lastDailyOccurrence, RIYADH } from '@sumu/economy';
import type { Deps, Trx } from '../deps.ts';
import { newId } from '../util/ids.ts';
import { searchKey } from '../util/text.ts';
import { demandOf, policyAt, startContract } from './club-core.ts';
import { stockPeople } from './club-people.ts';
import { openLedgerAccount, post, systemAccountId } from './ledger.ts';

const NAME = 'نادي الواحة';
const TREASURY = 40_000_000n;
const SQUADS: readonly { discipline: Discipline; players: number; rating: number }[] = [
  { discipline: 'football', players: 14, rating: 1_080 },
  { discipline: 'arena', players: 6, rating: 1_040 },
];

export async function seedClub(
  trx: Trx,
  deps: Deps,
  { worldId, ownerId }: { readonly worldId: string; readonly ownerId: string },
): Promise<void> {
  const now = deps.clock.now();
  const policy = await policyAt(trx, now);
  await stockPeople(trx, deps, worldId, policy);
  const ledgerId = await openLedgerAccount(trx, deps, worldId, 'club', 'SAR');
  await post(trx, deps, {
    worldId,
    kind: 'opening',
    dedupeKey: `demo-club:${ledgerId}`,
    currency: 'SAR',
    occurredAt: now,
    postings: [
      {
        accountId: await systemAccountId(trx, worldId, 'issuance', 'SAR'),
        amountMinor: -TREASURY,
        entryKind: 'system',
      },
      { accountId: ledgerId, amountMinor: TREASURY, entryKind: 'club_income' },
    ],
  });
  const look = { name: NAME, crest: 'palm', colour: '#3B78C2', city_id: 'riyadh' };
  const club = await trx
    .insertInto('clubs')
    .values({
      ...look,
      id: newId(deps),
      world_id: worldId,
      owner_id: ownerId,
      name_key: searchKey(NAME),
      bio: 'نادي شبابي من الرياض، ندور على مواهب جديدة.',
      ledger_account_id: ledgerId,
      fans: 640,
      ticket_minor: BigInt(policy.startTicketMinor),
      venue_ready_at: now,
      training_ready_at: now,
      settled_through: lastDailyOccurrence(now, '21:00', RIYADH),
      founded_at: now,
      updated_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  for (const { discipline, players, rating } of SQUADS) {
    const teamId = newId(deps);
    await trx
      .insertInto('club_teams')
      .values({
        ...look,
        id: teamId,
        world_id: worldId,
        club_id: club.id,
        discipline,
        rating,
        formation: defaultFormation(discipline),
        created_at: now,
        updated_at: now,
      })
      .execute();
    for (const [role, count] of [
      ['player', players],
      ['coach', 1],
    ] as const) {
      const people = await trx
        .selectFrom('club_people')
        .selectAll()
        .where('world_id', '=', worldId)
        .where('status', '=', 'free')
        .where('role', '=', role)
        .where('discipline', '=', discipline)
        .orderBy('id')
        .limit(count)
        .execute();
      for (const person of people) {
        await startContract(trx, deps, club, person, {
          id: newId(deps),
          teamId,
          wageMinor: demandOf(person),
          signingMinor: 0n,
          days: 30,
        });
      }
    }
  }
}
