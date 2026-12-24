import { cursor, route } from './define.ts';
import { Currency, Id, Instant, Minor, PlayerCard, PublicNo } from './schemas.ts';
import { z } from './zod.ts';

/** عقود المتجر والجواهر والإنجازات ودعوة الأصدقاء (القسم 28). */

export const COSMETIC_KINDS = ['frame', 'card', 'theme', 'icons'] as const;
const CosmeticKindId = z.enum(COSMETIC_KINDS);
const TierId = z.enum(['silver', 'gold', 'diamond']);
const Gems = z.number().int();

export const StoreItem = z
  .object({
    id: z.string(),
    kind: CosmeticKindId,
    name: z.string(),
    about: z.string(),
    /** null = يجي مع الباقة وما ينباع. */
    gems: Gems.nullable(),
    tier: TierId.nullable(),
    colours: z.tuple([z.string(), z.string()]),
    owned: z.boolean(),
    /** يقدر يستعمله الحين: يملكه أو باقته تشمله. */
    usable: z.boolean(),
    equipped: z.boolean(),
    /** آخر وقت يقدر يسترجعه فيه. */
    refundUntil: Instant.nullable(),
  })
  .meta({ id: 'StoreItem' });

export const Store = z
  .object({ gems: Gems, tier: TierId.nullable(), items: z.array(StoreItem) })
  .meta({ id: 'Store' });

export const GemEntry = z
  .object({
    id: Id,
    kind: z.enum(['earn', 'spend', 'refund']),
    amount: Gems,
    balanceAfter: Gems,
    title: z.string(),
    createdAt: Instant,
  })
  .meta({ id: 'GemEntry' });

export const Goal = z
  .object({
    id: z.string(),
    name: z.string(),
    about: z.string(),
    gems: Gems,
    have: z.number(),
    need: z.number(),
    state: z.enum(['open', 'ready', 'claimed']),
  })
  .meta({ id: 'Goal' });

export const Goals = z
  .object({
    gems: Gems,
    daily: z.array(Goal),
    /** متى تتجدد أهداف اليوم. */
    dailyResetsAt: Instant,
    items: z.array(Goal),
  })
  .meta({ id: 'Goals' });

export const Referral = z
  .object({
    /** رقم اللاعب نفسه هو رمز دعوته. */
    code: PublicNo,
    rewardMinor: Minor,
    needMinor: Minor,
    currency: Currency,
    max: z.number().int(),
    rewarded: z.number().int(),
    invited: z.array(
      z.object({
        player: PlayerCard,
        /** تقدمه نحو الشرط، جزء من المليون. */
        progressPpm: z.number().int(),
        state: z.enum(['waiting', 'rewarded', 'capped']),
      }),
    ),
    /** من دعاه، وإلى متى يقدر يدخل رمز. */
    inviter: PlayerCard.nullable(),
    enterUntil: Instant.nullable(),
  })
  .meta({ id: 'Referral' });

export const storeRoutes = {
  store: route({
    method: 'GET',
    path: '/v1/store',
    auth: 'player',
    summary: 'المقتنيات وما يملكه اللاعب وجواهره',
    response: Store,
  }),
  buyItem: route({
    method: 'POST',
    path: '/v1/store/items/{id}/buy',
    auth: 'player',
    idempotent: true,
    summary: 'يشتري مقتنى بالجواهر',
    params: z.object({ id: z.string().max(40) }),
    body: z.object({ gems: z.number().int().positive() }),
    response: Store,
    errors: ['NOT_FOUND', 'NOT_ENOUGH_GEMS', 'PRICE_CHANGED', 'STAGE_PASSED', 'MEMBERS_ONLY'],
  }),
  refundItem: route({
    method: 'POST',
    path: '/v1/store/items/{id}/refund',
    auth: 'player',
    idempotent: true,
    summary: 'يسترجع جواهر مقتنى خلال المهلة',
    params: z.object({ id: z.string().max(40) }),
    response: Store,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  equipItem: route({
    method: 'POST',
    path: '/v1/store/equip',
    auth: 'player',
    summary: 'يلبس مقتنى يملكه أو يرجع للشكل الأصلي',
    body: z.object({ kind: CosmeticKindId, itemId: z.string().max(40).nullable() }),
    response: Store,
    errors: ['NOT_FOUND', 'MEMBERS_ONLY'],
  }),
  gems: route({
    method: 'GET',
    path: '/v1/gems',
    auth: 'player',
    summary: 'سجل الجواهر',
    query: cursor,
    response: z.object({
      balance: Gems,
      items: z.array(GemEntry),
      nextCursor: z.string().nullable(),
    }),
  }),
  goals: route({
    method: 'GET',
    path: '/v1/goals',
    auth: 'player',
    summary: 'أهداف اليوم والإنجازات',
    response: Goals,
  }),
  claimGoal: route({
    method: 'POST',
    path: '/v1/goals/{id}/claim',
    auth: 'player',
    idempotent: true,
    summary: 'يستلم جواهر هدف كمّله',
    params: z.object({ id: z.string().max(40) }),
    response: Goals,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'NOTHING_READY'],
  }),
  referral: route({
    method: 'GET',
    path: '/v1/referral',
    auth: 'player',
    summary: 'رمز الدعوة ومن انضم فيه',
    response: Referral,
  }),
  useReferral: route({
    method: 'POST',
    path: '/v1/referral',
    auth: 'player',
    summary: 'يدخل رمز صديقه خلال أيامه الأولى',
    body: z.object({ code: PublicNo }),
    response: Referral,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'VALIDATION'],
  }),
} as const;

export const adminStoreRoutes = {
  adminStore: route({
    method: 'GET',
    path: '/admin/v1/store',
    auth: 'admin',
    summary: 'الاشتراكات وإشعارات المتجر وحركة الجواهر',
    response: z.object({
      subscriptions: z.object({
        active: z.number().int(),
        ended: z.number().int(),
        refunded: z.number().int(),
        /** مدتها فاتت وما وصل تجديد ولا إنهاء. */
        late: z.number().int(),
      }),
      gems: z.object({
        earned: z.number().int(),
        spent: z.number().int(),
        refunded: z.number().int(),
        held: z.number().int(),
      }),
      referrals: z.object({ open: z.number().int(), rewarded: z.number().int() }),
      events: z.array(
        z.object({
          id: Id,
          store: z.string(),
          kind: z.string(),
          outcome: z.enum(['applied', 'ignored']),
          note: z.string().nullable(),
          occurredAt: Instant,
          receivedAt: Instant,
        }),
      ),
    }),
    errors: ['FORBIDDEN'],
  }),
} as const;

export type StoreDto = z.infer<typeof Store>;
export type StoreItemDto = z.infer<typeof StoreItem>;
export type GemEntryDto = z.infer<typeof GemEntry>;
export type GoalDto = z.infer<typeof Goal>;
export type GoalsDto = z.infer<typeof Goals>;
export type ReferralDto = z.infer<typeof Referral>;
export type CosmeticKindDto = z.infer<typeof CosmeticKindId>;
