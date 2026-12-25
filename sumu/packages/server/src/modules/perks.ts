/** الصحة والضيافة والاتصالات (القسم 6): خدمات بالبطاقة ترفع راحتك، والراحة ترفع إنتاجية دوامك. */
import type { PerkDto } from '@sumu/contracts';
import {
  CITIES,
  HEALTH_COVER_BPS,
  isCityId,
  localMinor,
  MAX_COMFORT_PPM,
  type PerkDef,
  PERKS,
  perkOf,
} from '@sumu/economy';
import type { DbOrTrx, Deps } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { emit } from './events.ts';
import { once } from './idempotency.ts';
import { placeOfPlayer } from './market.ts';
import type { PlayerActor } from './players.ts';
import { activePerks } from './productivity.ts';
import { chargeCard } from './wallet.ts';
import { requirePresence } from './whereabouts.ts';

/** عقد دوام كامل ساري يعني تأمين صحي من جهة العمل. */
const insuredAt = async (db: DbOrTrx, characterId: string): Promise<boolean> =>
  (await db
    .selectFrom('employment_contracts')
    .select('id')
    .where('character_id', '=', characterId)
    .where('status', '=', 'active')
    .where('kind', '=', 'full')
    .limit(1)
    .executeTakeFirst()) !== undefined;

/** السعر عليك: خدمات الصحة يغطي التأمين نصفها، والباقي بسعر المدينة. */
const priceOf = (perk: PerkDef, cityId: string, insured: boolean): bigint => {
  const full = localMinor(perk.riyals, cityId);
  return insured && perk.kind === 'health'
    ? full - (full * BigInt(HEALTH_COVER_BPS)) / 10_000n
    : full;
};

export async function perks(deps: Deps, actor: PlayerActor) {
  const now = deps.clock.now();
  const [place, active, insured] = await Promise.all([
    placeOfPlayer(deps.db, actor.characterId),
    activePerks(deps.db, actor.characterId, now),
    insuredAt(deps.db, actor.characterId),
  ]);
  const items: PerkDto[] = PERKS.map((perk) => ({
    id: perk.id,
    kind: perk.kind,
    name: perk.name,
    about: perk.about,
    priceMinor: priceOf(perk, place.id, insured).toString(),
    covered: insured && perk.kind === 'health',
    currency: place.currency,
    hours: perk.hours,
    comfortPpm: perk.comfortPpm,
    activeUntil: active.find((row) => row.perk === perk.id)?.until.toISOString() ?? null,
  }));
  return {
    city: { id: place.id, name: isCityId(place.id) ? CITIES[place.id].name : place.name },
    comfortPpm: Math.min(
      MAX_COMFORT_PPM,
      active.reduce((sum, row) => sum + row.comfort_ppm, 0),
    ),
    maxComfortPpm: MAX_COMFORT_PPM,
    items,
  };
}

export async function buyPerk(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { perk: string; priceMinor: string },
) {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'perks.buy',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      await requirePresence(trx, actor.characterId, now);
      const place = await placeOfPlayer(trx, actor.characterId);
      const perk = found(perkOf(input.perk));
      const priceMinor = priceOf(perk, place.id, await insuredAt(trx, actor.characterId));
      if (priceMinor.toString() !== input.priceMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: priceMinor.toString() });
      }
      const paid = await chargeCard(trx, deps, {
        owner: actor,
        amountMinor: priceMinor,
        currency: place.currency,
        kind: 'city_service',
        entryKind: 'city_service',
        subject: perk.name,
        dedupeKey: `perk:${actor.characterId}:${key}`,
        to: { system: 'market' },
      });
      // التجديد قبل الانتهاء يمدد من نهاية الحالية.
      const last = await trx
        .selectFrom('perks')
        .select((eb) => eb.fn.max('ends_at').as('until'))
        .where('character_id', '=', actor.characterId)
        .where('perk', '=', perk.id)
        .executeTakeFirst();
      const until = last?.until ?? null;
      const starts = until !== null && until > now ? until : now;
      await trx
        .insertInto('perks')
        .values({
          id: newId(deps),
          world_id: actor.worldId,
          character_id: actor.characterId,
          perk: perk.id,
          city_id: place.id,
          price_minor: priceMinor,
          currency: place.currency,
          comfort_ppm: perk.comfortPpm,
          transaction_id: paid.transactionId,
          starts_at: starts,
          ends_at: new Date(starts.getTime() + perk.hours * 3_600_000),
          created_at: now,
        })
        .execute();
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance', 'career', 'government'] },
      ]);
      return { entryId: paid.entryId, balanceMinor: paid.balanceMinor.toString() };
    },
  );
}
