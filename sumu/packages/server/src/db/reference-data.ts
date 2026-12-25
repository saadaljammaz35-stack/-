import { BANK_CARD_IDS, CURRENCIES, MADA_CARDS, SETTINGS } from '@sumu/economy';
import type { Deps, Trx } from '../deps.ts';
import { openWeekly } from '../modules/auctions.ts';
import { writeBankCard } from '../modules/bank-cards.ts';
import { writeTerms } from '../modules/bank-terms.ts';
import { openJobMarket } from '../modules/careers.ts';
import { openExchanges } from '../modules/exchange-events.ts';
import { openLedgerAccount, post, systemAccountId } from '../modules/ledger.ts';
import { stockProperties } from '../modules/property.ts';
import { newId } from '../util/ids.ts';
import type { MatchShipmentPayload, SystemAccountKind } from './schema.ts';
import { json, transact } from './tx.ts';

export const PLAY_WORLD = 'main';
export const SUMU_BANK = 'sumu';

/** مقترح: تكلفة معيشة تجريبية لليوم بعملة المدينة، للعرض قبل الاختيار. لا تُخصم في المرحلة الأولى. */
const COUNTRIES = [
  { code: 'SA', name_ar: 'السعودية', currency: 'SAR' },
  { code: 'AE', name_ar: 'الإمارات', currency: 'AED' },
  { code: 'GB', name_ar: 'المملكة المتحدة', currency: 'GBP' },
] as const;

const CITIES = [
  [
    'riyadh',
    'SA',
    'الرياض',
    'Asia/Riyadh',
    12_000n,
    'شركات كبرى ووظائف حكومية وتقنية وتجارة',
    true,
  ],
  ['jeddah', 'SA', 'جدة', 'Asia/Riyadh', 11_500n, 'ميناء وتجارة وسياحة وضيافة', false],
  ['dammam', 'SA', 'الدمام', 'Asia/Riyadh', 10_500n, 'طاقة وصناعة ونقل بحري', false],
  ['dubai', 'AE', 'دبي', 'Asia/Dubai', 18_000n, 'مال وطيران وعقار وسياحة', false],
  ['london', 'GB', 'لندن', 'Europe/London', 6_500n, 'بنوك وإعلام وتعليم', false],
] as const;

export const TRAINING_TASK = 'training_store_order';

const TRAINING_PAYLOAD: MatchShipmentPayload = {
  scenarios: {
    a: {
      order: { orderNo: '2071', destination: 'حي النرجس', items: 'قهوة سعودية ×2، دلة ×1' },
      options: [
        {
          id: 'a1',
          code: 'ش-118',
          orderNo: '2017',
          destination: 'حي النرجس',
          items: 'قهوة سعودية ×2، دلة ×1',
        },
        {
          id: 'a2',
          code: 'ش-204',
          orderNo: '2071',
          destination: 'حي النرجس',
          items: 'قهوة سعودية ×2، دلة ×1',
        },
        {
          id: 'a3',
          code: 'ش-331',
          orderNo: '2071',
          destination: 'حي الياسمين',
          items: 'قهوة سعودية ×2، دلة ×1',
        },
      ],
      answer: 'a2',
    },
    b: {
      order: { orderNo: '4518', destination: 'حي الملقا', items: 'تمر سكري ×3' },
      options: [
        {
          id: 'b1',
          code: 'ش-402',
          orderNo: '4518',
          destination: 'حي الملقا',
          items: 'تمر سكري ×3',
        },
        {
          id: 'b2',
          code: 'ش-419',
          orderNo: '4581',
          destination: 'حي الملقا',
          items: 'تمر سكري ×3',
        },
        { id: 'b3', code: 'ش-477', orderNo: '4518', destination: 'حي الملز', items: 'تمر سكري ×3' },
      ],
      answer: 'b1',
    },
    c: {
      order: { orderNo: '3309', destination: 'حي الربوة', items: 'بخور ×1، عود ×2' },
      options: [
        {
          id: 'c1',
          code: 'ش-560',
          orderNo: '3309',
          destination: 'حي الروضة',
          items: 'بخور ×1، عود ×2',
        },
        {
          id: 'c2',
          code: 'ش-588',
          orderNo: '3390',
          destination: 'حي الربوة',
          items: 'بخور ×1، عود ×2',
        },
        {
          id: 'c3',
          code: 'ش-592',
          orderNo: '3309',
          destination: 'حي الربوة',
          items: 'بخور ×1، عود ×2',
        },
      ],
      answer: 'c3',
    },
  },
};

/** يجهّز البيانات المرجعية وعالم اللعب. آمن للتكرار، ويعمل مع كل تشغيل. */
export async function ensureReferenceData(deps: Deps): Promise<void> {
  const now = deps.clock.now();
  await transact(deps, async (trx) => {
    await trx
      .insertInto('currencies')
      .values(
        Object.values(CURRENCIES).map(({ code, exponent, nameAr, symbolAr }) => ({
          code,
          exponent,
          name_ar: nameAr,
          symbol_ar: symbolAr,
        })),
      )
      .onConflict((oc) => oc.column('code').doNothing())
      .execute();
    await trx
      .insertInto('countries')
      .values([...COUNTRIES])
      .onConflict((oc) => oc.column('code').doNothing())
      .execute();
    await trx
      .insertInto('cities')
      .values(
        CITIES.map(
          ([id, country_code, name_ar, time_zone, cost, opportunities_ar, start], sort) => ({
            id,
            country_code,
            name_ar,
            time_zone,
            living_cost_daily_minor: cost,
            opportunities_ar,
            is_start_city: start,
            sort,
          }),
        ),
      )
      .onConflict((oc) => oc.column('id').doNothing())
      .execute();
    await trx
      .insertInto('task_definitions')
      .values({
        id: TRAINING_TASK,
        version: 1,
        title_ar: 'طلب متجر الحي',
        summary_ar: 'طابق الشحنة مع رقم الطلب ووجهته',
        kind: 'match_shipment',
        reward_key: 'task.training_reward_minor',
        repeat_rule: 'once',
        payload: json(TRAINING_PAYLOAD),
        created_at: now,
      })
      .onConflict((oc) => oc.columns(['id', 'version']).doNothing())
      .execute();
    await trx
      .insertInto('economy_settings')
      .values(
        Object.entries(SETTINGS).map(([key, { value, status, source }]) => ({
          key,
          version: 1,
          value: json(value),
          status,
          effective_from: new Date(0),
          reason: `الإصدار الأول: ${source}`,
          created_at: now,
        })),
      )
      .onConflict((oc) => oc.columns(['key', 'version']).doNothing())
      .execute();

    const world = await trx
      .insertInto('worlds')
      .values({
        id: newId(deps),
        kind: 'play',
        code: PLAY_WORLD,
        name_ar: 'عالم سُمُوّ',
        base_currency: 'SAR',
        started_at: now,
        created_at: now,
      })
      .onConflict((oc) => oc.column('code').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (world !== undefined) await openWorldInstitutions(trx, deps, world.id);
    const { id } = await trx
      .selectFrom('worlds')
      .select('id')
      .where('code', '=', PLAY_WORLD)
      .executeTakeFirstOrThrow();
    await openBanks(trx, deps, id);
    await openJobMarket(trx, deps, id);
    await stockProperties(trx, deps, id);
    await openWeekly(trx, deps, id);
    await openExchanges(trx, deps, id);
  });
}

const SYSTEM_ACCOUNTS: readonly SystemAccountKind[] = [
  'issuance',
  'treasury',
  'training_budget',
  'fees',
  'market',
];

/** بنك سُمُوّ وحسابات النظام لعالم جديد. */
export async function openWorldInstitutions(
  trx: Trx,
  deps: Deps,
  worldId: string,
): Promise<{ bankId: string }> {
  const now = deps.clock.now();
  const bankId = newId(deps);
  await trx
    .insertInto('banks')
    .values({
      id: bankId,
      world_id: worldId,
      code: SUMU_BANK,
      name_ar: 'بنك سمو',
      kind: 'system',
      status: 'open',
      created_at: now,
    })
    .execute();
  await trx
    .insertInto('ledger_accounts')
    .values(
      SYSTEM_ACCOUNTS.map((kind) => ({
        id: newId(deps),
        world_id: worldId,
        currency: 'SAR' as const,
        kind,
        created_at: now,
        updated_at: now,
      })),
    )
    .execute();
  await openBanks(trx, deps, worldId);
  return { bankId };
}

/** مقترح: مال «بنك المدى» وأسعاره. تمويله وودائعه أفضل، وحوالاته لبنك ثاني برسوم. */
const MADA = { code: 'mada', name: 'بنك المدى', capitalMinor: 25_000_000_000n } as const;

const openMadaCards = async (
  trx: Trx,
  deps: Deps,
  bank: { readonly id: string; readonly world_id: string },
) => {
  for (const product of BANK_CARD_IDS) {
    await writeBankCard(trx, deps, bank, product, MADA_CARDS[product], 'opening');
  }
};

/** أسعار بنك سمو، وبنك المدى الخاص برأس ماله. آمن للتكرار على عالم قائم. */
async function openBanks(trx: Trx, deps: Deps, worldId: string): Promise<void> {
  const now = deps.clock.now();
  const sumu = await trx
    .selectFrom('banks')
    .select(['id', 'world_id'])
    .where('world_id', '=', worldId)
    .where('code', '=', SUMU_BANK)
    .executeTakeFirstOrThrow();
  await writeTerms(trx, deps, sumu, 1, {
    transferFlatMinor: 0n,
    transferBps: 0,
    cardFeeBps: 10_000,
    depositExtraBps: 0,
    loanMarginPpm: 300,
    by: null,
    from: new Date(0),
  });
  const known = await trx
    .selectFrom('banks')
    .select('id')
    .where('world_id', '=', worldId)
    .where('code', '=', MADA.code)
    .executeTakeFirst();
  if (known !== undefined) {
    await openMadaCards(trx, deps, { id: known.id, world_id: worldId });
    return;
  }
  const id = newId(deps);
  const ledgerId = await openLedgerAccount(trx, deps, worldId, 'bank', 'SAR');
  await trx
    .insertInto('banks')
    .values({
      id,
      world_id: worldId,
      code: MADA.code,
      name_ar: MADA.name,
      kind: 'private',
      status: 'open',
      ledger_account_id: ledgerId,
      capital_minor: MADA.capitalMinor,
      colour: 'navy',
      emblem: 'wave',
      slogan: 'مداك أبعد',
      created_at: now,
    })
    .execute();
  await writeTerms(trx, deps, { id, world_id: worldId }, 1, {
    transferFlatMinor: 200n,
    transferBps: 0,
    cardFeeBps: 8_000,
    depositExtraBps: 40,
    loanMarginPpm: 150,
    by: null,
    from: new Date(0),
  });
  await openMadaCards(trx, deps, { id, world_id: worldId });
  await trx
    .insertInto('bank_branches')
    .values(
      ['riyadh', 'dubai'].map((city) => ({
        id: newId(deps),
        world_id: worldId,
        bank_id: id,
        city_id: city,
        cost_minor: 0n,
        opened_at: now,
      })),
    )
    .execute();
  await post(trx, deps, {
    worldId,
    kind: 'bank_capital',
    dedupeKey: `bank-capital:${id}`,
    currency: 'SAR',
    occurredAt: now,
    postings: [
      {
        accountId: await systemAccountId(trx, worldId, 'issuance', 'SAR'),
        amountMinor: -MADA.capitalMinor,
        entryKind: 'system',
      },
      { accountId: ledgerId, amountMinor: MADA.capitalMinor, entryKind: 'system' },
    ],
  });
}
