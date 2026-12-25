import {
  DEFAULT_WIDGETS,
  defaultLayout,
  type AvatarKeyDto,
  type CharacterDto,
  type CityDto,
  HOME_WIDGETS,
  type HomeDto,
  type HomeWidget,
  type MeDto,
  type ModuleId,
  MODULES,
  moduleStatus,
  type PhoneSettingsDto,
  type PlayerCardDto,
  resolveLayout,
  type Wallpaper,
} from '@sumu/contracts';
import { dayNumber, nextDailyOccurrence, RIYADH } from '@sumu/economy';
import type { Selectable } from 'kysely';
import { SUMU_BANK, TRAINING_TASK } from '../db/reference-data.ts';
import type { DB } from '../db/schema.ts';
import { json, transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, randomDigits } from '../util/ids.ts';
import { isReservedName, searchKey } from '../util/text.ts';
import { primaryAccount } from './bank.ts';
import { nextContest } from './contest-next.ts';
import { emit, notify } from './events.ts';
import { dropFollows, unreadThreads } from './follows.ts';
import { freelanceSummary } from './freelance.ts';
import { once } from './idempotency.ts';
import { looksOf, type Wardrobe, wardrobe } from './looks.ts';
import { pausedAreas } from './paused.ts';
import { membershipAt } from './membership.ts';
import { payClock, periodDue } from './payroll.ts';
import { setting } from './settings.ts';
import { assignTask } from './tasks.ts';
import { nextTrip } from './whereabouts.ts';

/** هوية المنفّذ من الجلسة دائماً، ولا تُقرأ من جسم الطلب. */
export interface UserActor {
  readonly userId: string;
  readonly sessionId: string;
  readonly worldId: string;
}

export interface PlayerActor extends UserActor {
  readonly characterId: string;
}

type CharacterRow = Selectable<DB['characters']>;

export function characterDto(row: CharacterRow): CharacterDto {
  return {
    id: row.id,
    publicNo: row.public_no,
    displayName: row.display_name,
    avatar: row.avatar as AvatarKeyDto,
    storyAge: row.story_age,
    difficulty: row.difficulty,
    experience: row.experience,
    cityId: row.city_id,
    searchable: row.searchable,
    honour: row.honour as CharacterDto['honour'],
    frame: row.frame,
    createdAt: row.created_at.toISOString(),
  };
}

export async function me(db: DbOrTrx, deps: Deps, actor: UserActor): Promise<MeDto> {
  const row = await db
    .selectFrom('users')
    .innerJoin('worlds', (join) => join.on('worlds.id', '=', actor.worldId))
    .select([
      'users.login_name',
      'users.origin',
      'worlds.id as world_id',
      'worlds.kind',
      'worlds.name_ar',
      'worlds.started_at',
      'worlds.expires_at',
    ])
    .where('users.id', '=', actor.userId)
    .executeTakeFirstOrThrow();
  const character = await db
    .selectFrom('characters')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where('user_id', '=', actor.userId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  // اليوم يُحسب من دخول اللاعب لعالمه: أول يوم له هو اليوم 1.
  const startedAt = character?.created_at ?? deps.clock.now();
  return {
    user: {
      id: actor.userId,
      username: row.origin === 'demo' ? null : row.login_name,
      origin: row.origin,
    },
    world: {
      id: row.world_id,
      kind: row.kind,
      name: row.name_ar,
      day: dayNumber(row.kind === 'demo' ? row.started_at : startedAt, deps.clock.now(), RIYADH),
      startedAt: startedAt.toISOString(),
      expiresAt: row.expires_at?.toISOString() ?? null,
    },
    character: character ? characterDto(character) : null,
  };
}

export async function cities(db: DbOrTrx, filter: { id?: string } = {}): Promise<CityDto[]> {
  let query = db
    .selectFrom('cities')
    .innerJoin('countries', 'countries.code', 'cities.country_code')
    .select([
      'cities.id',
      'cities.name_ar as name',
      'countries.name_ar as country',
      'countries.currency',
      'cities.time_zone',
      'cities.living_cost_daily_minor',
      'cities.opportunities_ar',
      'cities.is_start_city',
    ])
    .orderBy('cities.sort');
  if (filter.id !== undefined) query = query.where('cities.id', '=', filter.id);
  return (await query.execute()).map((row) => ({
    id: row.id,
    name: row.name,
    countryName: row.country,
    currency: row.currency,
    timeZone: row.time_zone,
    livingCostDailyMinor: row.living_cost_daily_minor.toString(),
    opportunities: row.opportunities_ar,
    startCity: row.is_start_city,
  }));
}

export interface NewCharacter {
  readonly displayName: string;
  readonly avatar: string;
  readonly cityId: string;
  readonly difficulty: 'easy' | 'medium' | 'hard';
}

async function freePublicNo(trx: Trx, deps: Deps, worldId: string): Promise<string> {
  const candidates = Array.from({ length: 6 }, () => randomDigits(deps.random, 7)).filter(
    (no) => no[0] !== '0',
  );
  if (candidates.length === 0) return freePublicNo(trx, deps, worldId);
  const taken = await trx
    .selectFrom('characters')
    .select('public_no')
    .where('world_id', '=', worldId)
    .where('public_no', 'in', candidates)
    .execute();
  const free = candidates.find((no) => !taken.some((row) => row.public_no === no));
  return free ?? freePublicNo(trx, deps, worldId);
}

/** الشخصية وجوالها وحسابها الجاري الأساسي وبطاقتها المجانية. الرصيد صفر دائماً. */
export async function insertCharacter(
  trx: Trx,
  deps: Deps,
  input: NewCharacter & {
    worldId: string;
    userId: string;
    accountLast4?: string;
    createdAt?: Date;
  },
): Promise<{ characterId: string; ledgerAccountId: string; bankAccountId: string }> {
  const now = deps.clock.now();
  const createdAt = input.createdAt ?? now;
  const { worldId } = input;
  const characterId = newId(deps);
  const { value: storyAge } = await setting(trx, 'player.story_age', now);
  await trx
    .insertInto('characters')
    .values({
      id: characterId,
      world_id: worldId,
      user_id: input.userId,
      public_no: await freePublicNo(trx, deps, worldId),
      display_name: input.displayName,
      search_name: searchKey(input.displayName),
      avatar: input.avatar,
      story_age: storyAge,
      difficulty: input.difficulty,
      city_id: input.cityId,
      created_at: createdAt,
      updated_at: createdAt,
    })
    .execute();
  await trx
    .insertInto('phone_settings')
    .values({ character_id: characterId, world_id: worldId, updated_at: now })
    .execute();

  const bank = await trx
    .selectFrom('banks')
    .select('id')
    .where('world_id', '=', worldId)
    .where('code', '=', SUMU_BANK)
    .executeTakeFirstOrThrow();
  const ledgerAccountId = newId(deps);
  await trx
    .insertInto('ledger_accounts')
    .values({
      id: ledgerAccountId,
      world_id: worldId,
      currency: 'SAR',
      kind: 'customer',
      created_at: createdAt,
      updated_at: createdAt,
    })
    .execute();
  const bankAccountId = newId(deps);
  await trx
    .insertInto('bank_accounts')
    .values({
      id: bankAccountId,
      world_id: worldId,
      bank_id: bank.id,
      character_id: characterId,
      ledger_account_id: ledgerAccountId,
      account_no: `SU01${randomDigits(deps.random, 8)}${input.accountLast4 ?? randomDigits(deps.random, 4)}`,
      name: 'الحساب الجاري',
      type: 'current',
      is_primary: true,
      opened_at: createdAt,
    })
    .execute();
  await trx
    .insertInto('cards')
    .values({
      id: newId(deps),
      world_id: worldId,
      character_id: characterId,
      bank_account_id: bankAccountId,
      product: 'basic',
      label: 'بطاقتي',
      last4: randomDigits(deps.random, 4),
      is_free_basic: true,
      issued_at: createdAt,
      updated_at: createdAt,
    })
    .execute();
  return { characterId, ledgerAccountId, bankAccountId };
}

export async function createCharacter(
  deps: Deps,
  actor: UserActor,
  key: string,
  input: NewCharacter,
): Promise<MeDto> {
  if (isReservedName(input.displayName)) throw new AppError('NAME_NOT_ALLOWED');
  await once(
    deps,
    {
      actorId: actor.userId,
      worldId: actor.worldId,
      scope: 'character.create',
      key,
      request: input,
    },
    async (trx) => {
      // قفل المستخدم يصطفّ عنده طلبان بمفتاحين مختلفين من جهازين.
      await trx
        .selectFrom('users')
        .select('id')
        .where('id', '=', actor.userId)
        .forUpdate()
        .execute();
      const existing = await trx
        .selectFrom('characters')
        .select('id')
        .where('world_id', '=', actor.worldId)
        .where('user_id', '=', actor.userId)
        .executeTakeFirst();
      if (existing !== undefined) throw new AppError('CHARACTER_EXISTS');
      const [city] = await cities(trx, { id: input.cityId });
      if (city?.startCity !== true) throw new AppError('CITY_NOT_AVAILABLE');

      const { characterId } = await insertCharacter(trx, deps, {
        ...input,
        worldId: actor.worldId,
        userId: actor.userId,
      });
      await assignTask(trx, deps, { worldId: actor.worldId, characterId, taskId: TRAINING_TASK });
      await notify(trx, deps, {
        worldId: actor.worldId,
        characterId,
        eventKey: 'welcome',
        kind: 'welcome',
        link: { type: 'tasks' },
      });
      await emit(trx, deps, actor.worldId, [{ characterId, types: ['profile', 'notification'] }]);
      return { characterId };
    },
  );
  return me(deps.db, deps, actor);
}

function phoneDto(
  row: Selectable<DB['phone_settings']>,
  worldKind: 'play' | 'demo',
  have: Wardrobe,
): PhoneSettingsDto {
  const { apps, other } = resolveLayout(worldKind, row.layout);
  return {
    layout: { apps: [...apps], other: [...other] },
    customized: row.layout !== null,
    hideBalances: row.hide_balances,
    haptics: row.haptics,
    sounds: row.sounds,
    notifyTransfers: row.notify_transfers,
    notifyRewards: row.notify_rewards,
    welcomeDone: row.welcome_done_at !== null,
    lockScreen: row.lock_screen,
    wallpaper: row.wallpaper,
    // قيمة محفوظة انشالت من التطبيق ما تكسر الشاشة.
    widgets: (row.widgets ?? [...DEFAULT_WIDGETS]).filter((id) => HOME_WIDGETS.includes(id)),
    looks: looksOf(row, have),
  };
}

export async function home(deps: Deps, actor: PlayerActor): Promise<HomeDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const character = await db
    .selectFrom('characters')
    .selectAll()
    .where('id', '=', actor.characterId)
    .executeTakeFirstOrThrow();
  const [
    profile,
    [city],
    account,
    phone,
    contract,
    task,
    unread,
    clock,
    freelance,
    member,
    trip,
    contest,
    unreadMessages,
    paused,
  ] = await Promise.all([
    me(db, deps, actor),
    cities(db, { id: character.city_id }),
    primaryAccount(db, actor),
    db
      .selectFrom('phone_settings')
      .selectAll()
      .where('character_id', '=', actor.characterId)
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('employment_contracts')
      .selectAll()
      .where('character_id', '=', actor.characterId)
      .where('status', '=', 'active')
      .orderBy('slot')
      .limit(1)
      .executeTakeFirst(),
    db
      .selectFrom('task_assignments as a')
      .innerJoin('task_definitions as d', (join) =>
        join.onRef('d.id', '=', 'a.task_id').onRef('d.version', '=', 'a.task_version'),
      )
      .select(['a.id', 'd.title_ar', 'a.reward_minor', 'a.currency', 'a.status'])
      .where('a.character_id', '=', actor.characterId)
      .orderBy('a.created_at', 'desc')
      .limit(1)
      .executeTakeFirst(),
    db
      .selectFrom('notifications')
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('character_id', '=', actor.characterId)
      .where('read_at', 'is', null)
      .executeTakeFirstOrThrow(),
    payClock(db, now),
    freelanceSummary(db, deps, actor.characterId),
    membershipAt(db, actor.characterId, now),
    nextTrip(db, actor.characterId),
    nextContest(db, actor, now),
    unreadThreads(db, actor.characterId),
    pausedAreas(db),
  ]);
  const { kind } = profile.world;
  const payday = nextDailyOccurrence(now, clock.at, clock.zone);
  return {
    serverTime: now.toISOString(),
    lastSeq: Number(character.event_seq),
    world: profile.world,
    city: found(city),
    character: characterDto(character),
    account,
    job: contract
      ? {
          title: contract.job_title,
          employer: contract.employer_name,
          dailyWageMinor: contract.daily_wage_minor.toString(),
          currency: contract.currency,
        }
      : null,
    nextSalary: contract
      ? {
          amountMinor: (await periodDue(db, contract, clock, payday)).dueMinor.toString(),
          currency: contract.currency,
          at: payday.toISOString(),
        }
      : null,
    trip,
    task: task
      ? {
          id: task.id,
          title: task.title_ar,
          rewardMinor: task.reward_minor.toString(),
          currency: task.currency,
          status: task.status,
        }
      : null,
    freelance,
    member: member?.tier ?? null,
    contest,
    unreadNotifications: Number(unread.count),
    unreadMessages,
    paused,
    phone: phoneDto(phone, kind, await wardrobe(db, actor.characterId, now, member?.tier ?? null)),
    modules: MODULES.map((module) => ({ id: module.id, status: moduleStatus(module, kind) })),
  };
}

export async function updateProfile(
  deps: Deps,
  actor: PlayerActor,
  input: {
    displayName?: string | undefined;
    avatar?: string | undefined;
    searchable?: boolean | undefined;
  },
): Promise<MeDto> {
  if (input.displayName !== undefined && isReservedName(input.displayName))
    throw new AppError('NAME_NOT_ALLOWED');
  await transact(deps, async (trx) => {
    await trx
      .updateTable('characters')
      .set({
        ...(input.displayName === undefined
          ? {}
          : { display_name: input.displayName, search_name: searchKey(input.displayName) }),
        ...(input.avatar === undefined ? {} : { avatar: input.avatar }),
        ...(input.searchable === undefined ? {} : { searchable: input.searchable }),
        updated_at: deps.clock.now(),
      })
      .where('id', '=', actor.characterId)
      .execute();
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['profile'] }]);
  });
  return me(deps.db, deps, actor);
}

export interface PhonePatch {
  readonly layout?: { apps: ModuleId[]; other: ModuleId[]; removed: ModuleId[] } | null | undefined;
  readonly hideBalances?: boolean | undefined;
  readonly haptics?: boolean | undefined;
  readonly sounds?: boolean | undefined;
  readonly notifyTransfers?: boolean | undefined;
  readonly notifyRewards?: boolean | undefined;
  readonly welcomeDone?: boolean | undefined;
  readonly lockScreen?: boolean | undefined;
  readonly wallpaper?: Wallpaper | null | undefined;
  /** null يرجع الترتيب الأصلي. */
  readonly widgets?: HomeWidget[] | null | undefined;
}

export async function updatePhone(
  deps: Deps,
  actor: PlayerActor,
  patch: PhonePatch,
): Promise<PhoneSettingsDto> {
  const now = deps.clock.now();
  const { kind } = await deps.db
    .selectFrom('worlds')
    .select('kind')
    .where('id', '=', actor.worldId)
    .executeTakeFirstOrThrow();
  if (patch.layout) {
    const placed = [...patch.layout.apps, ...patch.layout.other];
    // المثبّت هو ما كان في الترتيب الأصلي لعالم اللاعب: شاشة العرض مثلاً بلا أيقونة إعدادات.
    const base = defaultLayout(kind);
    const pinned = MODULES.filter(
      ({ id, pinned }) => pinned === true && [...base.apps, ...base.other].includes(id),
    );
    if (new Set(placed).size !== placed.length || pinned.some(({ id }) => !placed.includes(id))) {
      throw new AppError('VALIDATION', { field: 'layout' });
    }
  }
  if (patch.widgets && new Set(patch.widgets).size !== patch.widgets.length) {
    throw new AppError('VALIDATION', { field: 'widgets' });
  }
  return transact(deps, async (trx) => {
    const row = await trx
      .updateTable('phone_settings')
      .set({
        ...(patch.layout === undefined
          ? {}
          : { layout: patch.layout === null ? null : json(patch.layout) }),
        ...(patch.hideBalances === undefined ? {} : { hide_balances: patch.hideBalances }),
        ...(patch.haptics === undefined ? {} : { haptics: patch.haptics }),
        ...(patch.sounds === undefined ? {} : { sounds: patch.sounds }),
        ...(patch.notifyTransfers === undefined ? {} : { notify_transfers: patch.notifyTransfers }),
        ...(patch.notifyRewards === undefined ? {} : { notify_rewards: patch.notifyRewards }),
        ...(patch.welcomeDone === undefined
          ? {}
          : { welcome_done_at: patch.welcomeDone ? now : null }),
        ...(patch.lockScreen === undefined ? {} : { lock_screen: patch.lockScreen }),
        ...(patch.wallpaper === undefined ? {} : { wallpaper: patch.wallpaper }),
        ...(patch.widgets === undefined
          ? {}
          : { widgets: patch.widgets === null ? null : json(patch.widgets) }),
        updated_at: now,
      })
      .where('character_id', '=', actor.characterId)
      .returningAll()
      .executeTakeFirstOrThrow();
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['phone'] }]);
    return phoneDto(row, kind, await wardrobe(trx, actor.characterId, now));
  });
}

export const cardColumns = [
  'c.id',
  'c.public_no',
  'c.display_name',
  'c.avatar',
  'c.honour',
  'c.verified',
  'c.frame',
  'cities.name_ar as city_name',
] as const;

export interface CardRow {
  readonly public_no: string;
  readonly display_name: string;
  readonly avatar: string;
  readonly honour: 1 | 2 | 3 | null;
  readonly verified: boolean;
  readonly frame: string | null;
  readonly city_name: string;
}

export const playerCard = (row: CardRow): PlayerCardDto => ({
  publicNo: row.public_no,
  displayName: row.display_name,
  avatar: row.avatar as AvatarKeyDto,
  cityName: row.city_name,
  honour: row.honour,
  verified: row.verified,
  frame: row.frame,
});

/** بطاقات لاعبين بمعرّفاتهم. من أقفل حسابه يطلع باسمه المستبدل. */
export async function cardsById(
  db: DbOrTrx,
  ids: readonly string[],
): Promise<Map<string, PlayerCardDto>> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const rows = await db
    .selectFrom('characters as c')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .select(cardColumns)
    .where('c.id', 'in', wanted)
    .execute();
  return new Map(rows.map((row) => [row.id, playerCard(row)]));
}

/**
 * البحث يستبعد من أغلق ظهوره ومن حظر أحدهما الآخر، ولا يفرّق في النتيجة بين «غير موجود» و«محظور».
 * الرقم العام الكامل يوصل للاعب حتى لو أغلق ظهوره بالاسم، لأنه أعطاك رقمه بنفسه.
 */
export async function searchPlayers(
  deps: Deps,
  actor: PlayerActor,
  q: string,
): Promise<(PlayerCardDto & { beneficiaryId: string | null })[]> {
  const key = searchKey(q);
  const digits = key.replace(/\D/g, '');
  const byNumber = digits.length === 7 && digits === key;
  if (!byNumber && [...key].length < 2) return [];
  let query = deps.db
    .selectFrom('characters as c')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .leftJoin('beneficiaries as b', (join) =>
      join
        .onRef('b.target_id', '=', 'c.id')
        .on('b.owner_id', '=', actor.characterId)
        .on('b.removed_at', 'is', null),
    )
    .select([...cardColumns, 'b.id as beneficiary_id'])
    .where('c.world_id', '=', actor.worldId)
    .where('c.status', '=', 'active')
    .where('c.id', '<>', actor.characterId)
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('player_blocks as pb')
            .select('pb.blocker_id')
            .where((eb) =>
              eb.or([
                eb.and([
                  eb('pb.blocker_id', '=', eb.ref('c.id')),
                  eb('pb.blocked_id', '=', actor.characterId),
                ]),
                eb.and([
                  eb('pb.blocked_id', '=', eb.ref('c.id')),
                  eb('pb.blocker_id', '=', actor.characterId),
                ]),
              ]),
            ),
        ),
      ),
    );
  if (byNumber) {
    query = query.where('c.public_no', '=', digits);
  } else {
    const pattern = key.replace(/[\\%_]/g, '\\$&');
    query = query
      .where('c.searchable', '=', true)
      .where((eb) =>
        eb.or([
          eb('c.search_name', 'like', `${pattern}%`),
          eb('c.search_name', 'like', `% ${pattern}%`),
        ]),
      );
  }
  const rows = await query.orderBy('c.search_name').orderBy('c.public_no').limit(20).execute();
  return rows.map((row) => ({ ...playerCard(row), beneficiaryId: row.beneficiary_id }));
}

export async function characterByPublicNo(db: DbOrTrx, worldId: string, publicNo: string) {
  return db
    .selectFrom('characters')
    .select(['id', 'display_name', 'status'])
    .where('world_id', '=', worldId)
    .where('public_no', '=', publicNo)
    .where('status', '=', 'active')
    .executeTakeFirst();
}

export async function blockedList(deps: Deps, actor: PlayerActor): Promise<PlayerCardDto[]> {
  const rows = await deps.db
    .selectFrom('player_blocks as pb')
    .innerJoin('characters as c', 'c.id', 'pb.blocked_id')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .select(cardColumns)
    .where('pb.blocker_id', '=', actor.characterId)
    .orderBy('pb.created_at', 'desc')
    .execute();
  return rows.map(playerCard);
}

export async function setBlocked(
  deps: Deps,
  actor: PlayerActor,
  publicNo: string,
  blocked: boolean,
): Promise<void> {
  const target = found(await characterByPublicNo(deps.db, actor.worldId, publicNo));
  if (target.id === actor.characterId) throw new AppError('VALIDATION', { field: 'publicNo' });
  if (blocked) {
    await transact(deps, async (trx) => {
      await trx
        .insertInto('player_blocks')
        .values({
          world_id: actor.worldId,
          blocker_id: actor.characterId,
          blocked_id: target.id,
          created_at: deps.clock.now(),
        })
        .onConflict((oc) => oc.columns(['blocker_id', 'blocked_id']).doNothing())
        .execute();
      // الحظر يفك المتابعة من الطرفين.
      await dropFollows(trx, actor.characterId, target.id);
    });
  } else {
    await deps.db
      .deleteFrom('player_blocks')
      .where('blocker_id', '=', actor.characterId)
      .where('blocked_id', '=', target.id)
      .execute();
  }
}

export async function isBlockedEitherWay(db: DbOrTrx, a: string, b: string): Promise<boolean> {
  const row = await db
    .selectFrom('player_blocks')
    .select('blocker_id')
    .where((eb) =>
      eb.or([
        eb.and([eb('blocker_id', '=', a), eb('blocked_id', '=', b)]),
        eb.and([eb('blocker_id', '=', b), eb('blocked_id', '=', a)]),
      ]),
    )
    .executeTakeFirst();
  return row !== undefined;
}
