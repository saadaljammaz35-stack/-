/** متجر المقتنيات (القسم 28). كل المعروض شكل بس: ما ينباع ترتيب ولا فوز ولا دخل ولا ائتمان. */
import type { CosmeticKindDto, StoreDto } from '@sumu/contracts';
import { cosmeticOf, COSMETICS } from '@sumu/economy';
import { lockFor } from '../db/lock.ts';
import { transact } from '../db/tx.ts';
import type { Deps } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { emit } from './events.ts';
import { gemBalance, moveGems } from './gems.ts';
import { once } from './idempotency.ts';
import { canUse, wardrobe, wear } from './looks.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';

const HOUR = 3_600_000;

export async function store(deps: Deps, actor: PlayerActor): Promise<StoreDto> {
  const { db } = deps;
  const { characterId } = actor;
  const now = deps.clock.now();
  const [gems, have, rows, person, phone, { value: prices }, { value: refundHours }] =
    await Promise.all([
      gemBalance(db, characterId),
      wardrobe(db, characterId, now),
      db
        .selectFrom('owned_items')
        .select(['item_id', 'acquired_at', 'refunded_at'])
        .where('character_id', '=', characterId)
        .execute(),
      db
        .selectFrom('characters')
        .select('frame')
        .where('id', '=', characterId)
        .executeTakeFirstOrThrow(),
      db
        .selectFrom('phone_settings')
        .select(['card_look', 'theme', 'icon_look'])
        .where('character_id', '=', characterId)
        .executeTakeFirstOrThrow(),
      setting(db, 'store.prices', now),
      setting(db, 'store.refund_hours', now),
    ]);
  const worn = {
    frame: person.frame,
    card: phone.card_look,
    theme: phone.theme,
    icons: phone.icon_look,
  };
  return {
    gems,
    tier: have.tier,
    items: COSMETICS.map((item) => {
      const mine = rows.find((row) => row.item_id === item.id && row.refunded_at === null);
      const refunded = rows.some((row) => row.item_id === item.id && row.refunded_at !== null);
      const until = mine && new Date(mine.acquired_at.getTime() + refundHours * HOUR);
      const usable = canUse(have, item.id);
      return {
        id: item.id,
        kind: item.kind,
        name: item.name,
        about: item.about,
        gems: item.gems === null ? null : (prices[item.id] ?? item.gems),
        tier: item.tier,
        colours: [...item.colours],
        owned: mine !== undefined,
        usable,
        equipped: usable && worn[item.kind] === item.id,
        refundUntil: until !== undefined && until > now && !refunded ? until.toISOString() : null,
      };
    }),
  };
}

const tell = (types: ('store' | 'phone' | 'profile')[], characterId: string) => [
  { characterId, types },
];

export async function buyItem(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  itemId: string,
  offered: number,
): Promise<StoreDto> {
  const { characterId, worldId } = actor;
  const item = found(cosmeticOf(itemId));
  if (item.gems === null) throw new AppError('MEMBERS_ONLY');
  await once(
    deps,
    { actorId: characterId, worldId, scope: 'store.buy', key, request: { itemId, offered } },
    async (trx) => {
      await lockFor(trx, 'store', characterId);
      const { value: prices } = await setting(trx, 'store.prices', deps.clock.now());
      const price = prices[itemId] ?? item.gems!;
      if (price !== offered) throw new AppError('PRICE_CHANGED', { gems: price });
      const owned = await trx
        .selectFrom('owned_items')
        .select('id')
        .where('character_id', '=', characterId)
        .where('item_id', '=', itemId)
        .where('refunded_at', 'is', null)
        .executeTakeFirst();
      if (owned !== undefined) throw new AppError('STAGE_PASSED');
      const id = newId(deps);
      await moveGems(trx, deps, {
        worldId,
        characterId,
        kind: 'spend',
        amount: price,
        title: item.name,
        sourceKey: `item:${id}`,
      });
      await trx
        .insertInto('owned_items')
        .values({
          id,
          world_id: worldId,
          character_id: characterId,
          item_id: itemId,
          gems: price,
          acquired_at: deps.clock.now(),
        })
        .execute();
      // يلبسه على طول: ما نخليه يدور عليه بعد ما دفع.
      await wear(trx, deps, characterId, item.kind, itemId);
      await emit(trx, deps, worldId, tell(['store', 'phone', 'profile'], characterId));
      return {};
    },
  );
  return store(deps, actor);
}

/** استرجاع مرة وحدة لكل مقتنى وخلال المهلة، عشان ما يصير تجربة مفتوحة. */
export async function refundItem(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  itemId: string,
): Promise<StoreDto> {
  const { characterId, worldId } = actor;
  const item = found(cosmeticOf(itemId));
  await once(
    deps,
    { actorId: characterId, worldId, scope: 'store.refund', key, request: { itemId } },
    async (trx) => {
      await lockFor(trx, 'store', characterId);
      const now = deps.clock.now();
      const { value: hours } = await setting(trx, 'store.refund_hours', now);
      const rows = await trx
        .selectFrom('owned_items')
        .selectAll()
        .where('character_id', '=', characterId)
        .where('item_id', '=', itemId)
        .execute();
      const mine = found(rows.find((row) => row.refunded_at === null));
      const late = now.getTime() >= mine.acquired_at.getTime() + hours * HOUR;
      if (late || rows.length > 1) throw new AppError('STAGE_PASSED');
      await trx
        .updateTable('owned_items')
        .set({ refunded_at: now })
        .where('id', '=', mine.id)
        .execute();
      await moveGems(trx, deps, {
        worldId,
        characterId,
        kind: 'refund',
        amount: mine.gems,
        title: `استرجاع ${item.name}`,
        sourceKey: `refund:${mine.id}`,
      });
      const have = await wardrobe(trx, characterId, now);
      if (!canUse(have, itemId)) {
        const worn = await wornOf(trx, characterId, item.kind);
        if (worn === itemId) await wear(trx, deps, characterId, item.kind, null);
      }
      await emit(trx, deps, worldId, tell(['store', 'phone', 'profile'], characterId));
      return {};
    },
  );
  return store(deps, actor);
}

async function wornOf(
  db: Deps['db'],
  characterId: string,
  kind: CosmeticKindDto,
): Promise<string | null> {
  if (kind === 'frame') {
    const row = await db
      .selectFrom('characters')
      .select('frame')
      .where('id', '=', characterId)
      .executeTakeFirstOrThrow();
    return row.frame;
  }
  const row = await db
    .selectFrom('phone_settings')
    .select(['card_look', 'theme', 'icon_look'])
    .where('character_id', '=', characterId)
    .executeTakeFirstOrThrow();
  return { card: row.card_look, theme: row.theme, icons: row.icon_look }[kind];
}

export async function equipItem(
  deps: Deps,
  actor: PlayerActor,
  input: { kind: CosmeticKindDto; itemId: string | null },
): Promise<StoreDto> {
  const { characterId, worldId } = actor;
  if (input.itemId !== null && found(cosmeticOf(input.itemId)).kind !== input.kind) {
    throw new AppError('NOT_FOUND');
  }
  await transact(deps, async (trx) => {
    if (input.itemId !== null) {
      const have = await wardrobe(trx, characterId, deps.clock.now());
      if (!canUse(have, input.itemId)) {
        throw new AppError(cosmeticOf(input.itemId)!.tier === null ? 'NOT_FOUND' : 'MEMBERS_ONLY');
      }
    }
    await wear(trx, deps, characterId, input.kind, input.itemId);
    await emit(trx, deps, worldId, tell(['store', 'phone', 'profile'], characterId));
  });
  return store(deps, actor);
}
