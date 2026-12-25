/**
 * عالم العرض: عالم مستقل لكل زائر بالقيم الظاهرة في الصور المعتمدة، ينتهي من تلقاء نفسه.
 * معزول بالكامل: لا حساب فيه يصل لعالم اللعب، ولا تختلط أرقامه بالعرض النقدي للاعبين.
 */
import type { MoneyKind } from '@sumu/contracts';
import { civilAt, instantOf, lastDailyOccurrence, RIYADH } from '@sumu/economy';
import { openWorldInstitutions } from '../db/reference-data.ts';
import { transact } from '../db/tx.ts';
import type { Deps } from '../deps.ts';
import { newId } from '../util/ids.ts';
import { type Device, type OpenedSession, openSession } from './auth.ts';
import { seedClub } from './demo-club.ts';
import { moveGems } from './gems.ts';
import { seedCommunity } from './demo-community.ts';
import { post, type PostingInput, systemAccountId } from './ledger.ts';
import { openWeekly } from './auctions.ts';
import { openJobMarket } from './careers.ts';
import { openExchanges } from './exchange-events.ts';
import { insertCharacter } from './players.ts';
import { openStudio, stockProperties } from './property.ts';
import { limit } from './rate-limit.ts';
import { setting } from './settings.ts';

const CONTACTS = [
  ['فهد', 'falcon'],
  ['نورة', 'star'],
  ['عمر', 'camel'],
  ['ريم', 'palm'],
] as const;

export async function startDemo(deps: Deps, ip: string, device: Device): Promise<OpenedSession> {
  await limit(deps, 'demo.ip', ip);
  const now = deps.clock.now();
  const { value: hours } = await setting(deps.db, 'demo.world_hours', now);
  const expiresAt = new Date(now.getTime() + hours * 3_600_000);

  // اليوم الأول ظهراً، واليوم الحالي هو الثاني كما في الصورة.
  const today = civilAt(now, RIYADH);
  const dayOne = (hour: number, minute = 0) =>
    new Date(instantOf({ ...today, hour, minute, second: 0 }, RIYADH).getTime() - 86_400_000);

  return transact(deps, async (trx) => {
    const worldId = newId(deps);
    await trx
      .insertInto('worlds')
      .values({
        id: worldId,
        kind: 'demo',
        code: `demo-${worldId}`,
        name_ar: 'عالم العرض',
        base_currency: 'SAR',
        started_at: dayOne(9),
        expires_at: expiresAt,
        created_at: now,
      })
      .execute();
    await openWorldInstitutions(trx, deps, worldId);
    await openJobMarket(trx, deps, worldId);
    await stockProperties(trx, deps, worldId, ['riyadh']);
    await openWeekly(trx, deps, worldId);
    await openExchanges(trx, deps, worldId, ['riyadh']);

    const addUser = async () => {
      const userId = newId(deps);
      await trx
        .insertInto('users')
        .values({ id: userId, origin: 'demo', created_at: now, updated_at: now })
        .execute();
      return userId;
    };
    const userId = await addUser();
    const visitor = await insertCharacter(trx, deps, {
      worldId,
      userId,
      displayName: 'لاعب العرض',
      avatar: 'tower',
      cityId: 'riyadh',
      difficulty: 'medium',
      accountLast4: '4826',
      createdAt: dayOne(9),
    });
    await trx
      .updateTable('phone_settings')
      .set({ welcome_done_at: now })
      .where('character_id', '=', visitor.characterId)
      .execute();

    const contacts: string[] = [];
    for (const [index, [displayName, avatar]] of CONTACTS.entries()) {
      const contact = await insertCharacter(trx, deps, {
        worldId,
        userId: await addUser(),
        displayName,
        avatar,
        cityId: 'riyadh',
        difficulty: 'medium',
        createdAt: dayOne(9),
      });
      await trx
        .insertInto('beneficiaries')
        .values({
          id: newId(deps),
          world_id: worldId,
          owner_id: visitor.characterId,
          target_id: contact.characterId,
          sort: index,
          created_at: dayOne(10),
        })
        .execute();
      contacts.push(contact.characterId);
    }
    await seedCommunity(trx, deps, { worldId, visitorId: visitor.characterId, contacts });
    const [clubOwner] = contacts;
    if (clubOwner !== undefined) await seedClub(trx, deps, { worldId, ownerId: clubOwner });
    await moveGems(trx, deps, {
      worldId,
      characterId: visitor.characterId,
      kind: 'earn',
      amount: 140,
      title: 'هدية العرض',
      sourceKey: 'demo',
    });

    await trx
      .insertInto('employment_contracts')
      .values({
        id: newId(deps),
        world_id: worldId,
        character_id: visitor.characterId,
        employer_name: 'متجر الحي',
        job_title: 'بائع',
        daily_wage_minor: 39_000n,
        currency: 'SAR',
        starts_at: dayOne(10),
        // راتب اليوم الأول ظاهر في السجل، والصرف القادم من التاسعة التي بعده.
        paid_through: lastDailyOccurrence(now, '21:00', RIYADH),
        paid_days: 1,
        created_at: now,
      })
      .execute();

    const market = await systemAccountId(trx, worldId, 'market', 'SAR');
    const issuance = await systemAccountId(trx, worldId, 'issuance', 'SAR');
    const history: [MoneyKind, Date, bigint, string, PostingInput['entryKind'], string | null][] = [
      ['opening', dayOne(9), 10_000_000n, issuance, 'opening', null],
      ['property_purchase', dayOne(13, 20), -6_400_000n, market, 'property_purchase', 'استوديو'],
      ['rent_income', dayOne(18), 36_000n, market, 'rent_income', 'الاستوديو'],
      ['salary', dayOne(21), 39_000n, market, 'salary', 'متجر الحي'],
    ];
    for (const [kind, occurredAt, amount, source, entryKind, subject] of history) {
      await post(trx, deps, {
        worldId,
        kind,
        dedupeKey: `demo:${kind}`,
        currency: 'SAR',
        occurredAt,
        postings: [
          { accountId: source, amountMinor: -amount, entryKind: 'system' },
          { accountId: visitor.ledgerAccountId, amountMinor: amount, entryKind, subject },
        ],
      });
    }
    await openStudio(trx, deps, {
      worldId,
      characterId: visitor.characterId,
      priceMinor: 6_400_000n,
      rentMinor: 36_000n,
      boughtAt: dayOne(13, 20),
      paidThrough: dayOne(18),
    });
    return openSession(trx, deps, { userId, worldId, device, maxExpiresAt: expiresAt });
  });
}
