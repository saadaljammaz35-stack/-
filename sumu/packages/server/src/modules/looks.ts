/** شكل الجوال والإطار: المقتنى يشتغل إذا اللاعب يملكه، أو باقته الحالية تشمله. */
import type { PhoneSettingsDto } from '@sumu/contracts';
import { type CosmeticKind, cosmeticOf, type MemberTier, tierCovers } from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { membershipAt } from './membership.ts';

export interface Wardrobe {
  readonly tier: MemberTier | null;
  readonly owned: ReadonlySet<string>;
}

export async function wardrobe(
  db: DbOrTrx,
  characterId: string,
  now: Date,
  tier?: MemberTier | null,
): Promise<Wardrobe> {
  const [member, rows] = await Promise.all([
    tier === undefined ? membershipAt(db, characterId, now) : { tier },
    db
      .selectFrom('owned_items')
      .select('item_id')
      .where('character_id', '=', characterId)
      .where('refunded_at', 'is', null)
      .execute(),
  ]);
  return { tier: member?.tier ?? null, owned: new Set(rows.map((row) => row.item_id)) };
}

export function canUse({ tier, owned }: Wardrobe, itemId: string): boolean {
  const item = cosmeticOf(itemId);
  if (item === undefined) return false;
  return owned.has(itemId) || (item.tier !== null && tierCovers(tier, item.tier));
}

type PhoneRow = Selectable<DB['phone_settings']>;

export function looksOf(
  row: Pick<PhoneRow, 'card_look' | 'theme' | 'icon_look'>,
  have: Wardrobe,
): PhoneSettingsDto['looks'] {
  const shown = (id: string | null) => (id !== null && canUse(have, id) ? id : null);
  return { card: shown(row.card_look), theme: shown(row.theme), icons: shown(row.icon_look) };
}

/** يلبس أو يرجع للأصلي. الإطار يشوفه الناس فمكانه مع الشخصية. */
export async function wear(
  trx: Trx,
  deps: Deps,
  characterId: string,
  kind: CosmeticKind,
  itemId: string | null,
): Promise<void> {
  const now = deps.clock.now();
  if (kind === 'frame') {
    await trx
      .updateTable('characters')
      .set({ frame: itemId, updated_at: now })
      .where('id', '=', characterId)
      .execute();
    return;
  }
  const change =
    kind === 'card'
      ? { card_look: itemId }
      : kind === 'theme'
        ? { theme: itemId }
        : { icon_look: itemId };
  await trx
    .updateTable('phone_settings')
    .set({ ...change, updated_at: now })
    .where('character_id', '=', characterId)
    .execute();
}

/** بعد نهاية الباقة أو تغييرها: كل شكل ما عاد من حقه يرجع للأصلي. ما اشتراه بجواهره يبقى له. */
export async function undress(trx: Trx, deps: Deps, characterId: string): Promise<void> {
  const [have, person, phone] = await Promise.all([
    wardrobe(trx, characterId, deps.clock.now()),
    trx
      .selectFrom('characters')
      .select('frame')
      .where('id', '=', characterId)
      .executeTakeFirstOrThrow(),
    trx
      .selectFrom('phone_settings')
      .select(['card_look', 'theme', 'icon_look'])
      .where('character_id', '=', characterId)
      .executeTakeFirstOrThrow(),
  ]);
  const worn = [
    ['frame', person.frame],
    ['card', phone.card_look],
    ['theme', phone.theme],
    ['icons', phone.icon_look],
  ] as const;
  for (const [kind, itemId] of worn) {
    if (itemId !== null && !canUse(have, itemId)) await wear(trx, deps, characterId, kind, null);
  }
}
