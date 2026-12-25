import type { MeDto, SessionInfoDto } from '@sumu/contracts';
import { PLAY_WORLD } from '../db/reference-data.ts';
import { transact, violatedConstraint } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError } from '../errors.ts';
import { sha256Bytes, toHex } from '../util/crypto.ts';
import { newId, newRecoveryCode, newToken, normalizeRecoveryCode } from '../util/ids.ts';
import { DELETED_PLAYER } from './bank.ts';
import { retireCharacters } from './retire.ts';
import { emit, notify } from './events.ts';
import { me, type UserActor } from './players.ts';
import { limit } from './rate-limit.ts';
import { setting } from './settings.ts';

export interface Device {
  readonly name: string;
  readonly platform: 'ios' | 'android' | 'web' | 'unknown';
}

export interface OpenedSession {
  readonly token: string;
  readonly expiresAt: string;
  readonly me: MeDto;
}

const COMMON_PASSWORDS = [
  '12345678',
  '123456789',
  '1234567890',
  '11111111',
  '00000000',
  'password',
  'password1',
  'qwertyui',
  'qwerty123',
  'asdfghjk',
  'sumu1234',
  'abc12345',
  'iloveyou',
  '87654321',
  'admin123',
];

function checkPassword(password: string, username: string): void {
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.includes(lower) || lower.includes(username) || new Set(lower).size < 4) {
    throw new AppError('WEAK_PASSWORD');
  }
}

const recoveryHash = (code: string) => toHex(sha256Bytes(normalizeRecoveryCode(code)));

export async function openSession(
  db: DbOrTrx,
  deps: Deps,
  {
    userId,
    worldId,
    device,
    maxExpiresAt,
  }: { userId: string; worldId: string; device: Device; maxExpiresAt?: Date | null },
): Promise<OpenedSession> {
  const now = deps.clock.now();
  const { value: days } = await setting(db, 'auth.session_days', now);
  let expiresAt = new Date(now.getTime() + days * 86_400_000);
  if (maxExpiresAt && maxExpiresAt < expiresAt) expiresAt = maxExpiresAt;
  const token = newToken(deps.random);
  const sessionId = newId(deps);
  await db
    .insertInto('sessions')
    .values({
      id: sessionId,
      user_id: userId,
      world_id: worldId,
      token_hash: sha256Bytes(token),
      device_name: device.name,
      platform: device.platform,
      created_at: now,
      last_seen_at: now,
      expires_at: expiresAt,
    })
    .execute();
  return {
    token,
    expiresAt: expiresAt.toISOString(),
    me: await me(db, deps, { userId, sessionId, worldId }),
  };
}

async function playWorldId(db: DbOrTrx): Promise<string> {
  return (
    await db
      .selectFrom('worlds')
      .select('id')
      .where('code', '=', PLAY_WORLD)
      .executeTakeFirstOrThrow()
  ).id;
}

export async function register(
  deps: Deps,
  ip: string,
  input: { username: string; password: string; device: Device },
  origin: 'player' | 'dev' = 'player',
): Promise<OpenedSession & { recoveryCode: string }> {
  await limit(deps, 'register.ip', ip);
  checkPassword(input.password, input.username);
  const passwordHash = await deps.hasher.hash(input.password);
  const recoveryCode = newRecoveryCode(deps.random);
  const now = deps.clock.now();
  const userId = newId(deps);
  try {
    return await transact(deps, async (trx) => {
      await trx
        .insertInto('users')
        .values({
          id: userId,
          login_name: input.username,
          password_hash: passwordHash,
          recovery_hash: recoveryHash(recoveryCode),
          origin,
          created_at: now,
          updated_at: now,
        })
        .execute();
      const session = await openSession(trx, deps, {
        userId,
        worldId: await playWorldId(trx),
        device: input.device,
      });
      return { ...session, recoveryCode };
    });
  } catch (error) {
    if (violatedConstraint(error) === 'users_login_name') throw new AppError('USERNAME_TAKEN');
    throw error;
  }
}

/** إيقاف انتهى موعده يُرفع عند الدخول، فلا يعتمد على مهمة مجدولة. */
async function assertNotSuspended(
  db: DbOrTrx,
  now: Date,
  user: { id: string; status: string; suspended_until: Date | null },
): Promise<void> {
  if (user.status !== 'suspended') return;
  if (user.suspended_until !== null && user.suspended_until <= now) {
    await db
      .updateTable('users')
      .set({ status: 'active', suspended_until: null, updated_at: now })
      .where('id', '=', user.id)
      .execute();
    return;
  }
  throw new AppError('ACCOUNT_SUSPENDED', { until: user.suspended_until?.toISOString() ?? null });
}

export async function login(
  deps: Deps,
  ip: string,
  input: { username: string; password: string; device: Device },
): Promise<OpenedSession> {
  await limit(deps, 'login.ip', ip);
  await limit(deps, 'login.user', input.username);
  const user = await deps.db
    .selectFrom('users')
    .select(['id', 'password_hash', 'status', 'suspended_until', 'origin'])
    .where('login_name', '=', input.username)
    .executeTakeFirst();
  if (!user?.password_hash) {
    // نفس الزمن تقريباً لاسم غير موجود، فلا يُستنتج وجود الحسابات.
    await deps.hasher.hash(input.password);
    throw new AppError('BAD_CREDENTIALS');
  }
  if (!(await deps.hasher.verify(input.password, user.password_hash)))
    throw new AppError('BAD_CREDENTIALS');
  if (user.origin === 'dev' && deps.config.env === 'production')
    throw new AppError('BAD_CREDENTIALS');
  const now = deps.clock.now();
  await assertNotSuspended(deps.db, now, user);
  return transact(deps, async (trx) => {
    const elsewhere = await trx
      .selectFrom('sessions')
      .select('id')
      .where('user_id', '=', user.id)
      .where('revoked_at', 'is', null)
      .where('expires_at', '>', now)
      .limit(1)
      .executeTakeFirst();
    const session = await openSession(trx, deps, {
      userId: user.id,
      worldId: await playWorldId(trx),
      device: input.device,
    });
    if (elsewhere !== undefined) await announceAccess(trx, deps, user.id, { notice: true });
    return session;
  });
}

/**
 * تغيّر على الدخول يوصل كل الأجهزة المفتوحة فوراً. الجهاز اللي انتهت جلسته يسأل الخادم فيخرج،
 * والبقية يوصلها تنبيه أمني يفتح قائمة الأجهزة.
 */
async function announceAccess(
  trx: Trx,
  deps: Deps,
  userId: string,
  { notice }: { readonly notice: boolean },
): Promise<void> {
  const characters = await trx
    .selectFrom('characters')
    .select(['id', 'world_id'])
    .where('user_id', '=', userId)
    .where('status', '=', 'active')
    .execute();
  for (const { id: characterId, world_id: worldId } of characters) {
    if (notice) {
      await notify(trx, deps, {
        worldId,
        characterId,
        eventKey: `security:${newId(deps)}`,
        kind: 'security',
        link: { type: 'sessions' },
      });
    }
    await emit(trx, deps, worldId, [{ characterId, types: [notice ? 'notification' : 'profile'] }]);
  }
}

async function revokeSessions(
  trx: Trx,
  deps: Deps,
  userId: string,
  exceptSessionId?: string,
): Promise<void> {
  let query = trx
    .updateTable('sessions')
    .set({ revoked_at: deps.clock.now() })
    .where('user_id', '=', userId)
    .where('revoked_at', 'is', null);
  if (exceptSessionId !== undefined) query = query.where('id', '<>', exceptSessionId);
  await query.execute();
  await announceAccess(trx, deps, userId, { notice: true });
}

export async function recover(
  deps: Deps,
  ip: string,
  input: { username: string; recoveryCode: string; newPassword: string; device: Device },
): Promise<OpenedSession & { recoveryCode: string }> {
  await limit(deps, 'login.ip', ip);
  await limit(deps, 'recover.user', input.username);
  checkPassword(input.newPassword, input.username);
  const passwordHash = await deps.hasher.hash(input.newPassword);
  const nextCode = newRecoveryCode(deps.random);
  return transact(deps, async (trx) => {
    const now = deps.clock.now();
    const user = await trx
      .updateTable('users')
      .set({ password_hash: passwordHash, recovery_hash: recoveryHash(nextCode), updated_at: now })
      .where('login_name', '=', input.username)
      .where('recovery_hash', '=', recoveryHash(input.recoveryCode))
      .returning(['id', 'status', 'suspended_until'])
      .executeTakeFirst();
    if (user === undefined) throw new AppError('BAD_RECOVERY_CODE');
    await assertNotSuspended(trx, now, user);
    await revokeSessions(trx, deps, user.id);
    const session = await openSession(trx, deps, {
      userId: user.id,
      worldId: await playWorldId(trx),
      device: input.device,
    });
    return { ...session, recoveryCode: nextCode };
  });
}

/**
 * يحوّل رمز الجلسة إلى منفّذ موثوق، أو null إن انتهت أو أُلغيت.
 * جلسة الموقوف تبقى لكنها ترد ACCOUNT_SUSPENDED، فيعرف السبب داخل التطبيق ولا يظنها انتهاء جلسة.
 */
export async function authenticate(
  deps: Deps,
  token: string,
): Promise<(UserActor & { characterId: string | null }) | null> {
  const now = deps.clock.now();
  const row = await deps.db
    .selectFrom('sessions as s')
    .innerJoin('users as u', 'u.id', 's.user_id')
    .innerJoin('worlds as w', 'w.id', 's.world_id')
    .leftJoin('characters as c', (join) =>
      join
        .onRef('c.user_id', '=', 's.user_id')
        .onRef('c.world_id', '=', 's.world_id')
        .on('c.status', '=', 'active'),
    )
    .select([
      's.id',
      's.user_id',
      's.world_id',
      's.last_seen_at',
      'w.expires_at as world_ends',
      'c.id as character_id',
      'u.status',
      'u.suspended_until',
    ])
    .where('s.token_hash', '=', sha256Bytes(token))
    .where('s.revoked_at', 'is', null)
    .where('s.expires_at', '>', now)
    .where((eb) => eb.or([eb('w.expires_at', 'is', null), eb('w.expires_at', '>', now)]))
    .executeTakeFirst();
  if (row === undefined || row.status === 'deleted') return null;
  await assertNotSuspended(deps.db, now, {
    id: row.user_id,
    status: row.status,
    suspended_until: row.suspended_until,
  });
  if (now.getTime() - row.last_seen_at.getTime() > 300_000) {
    // اللي يلعب باستمرار ما تنتهي جلسته. المدة تنحسب من آخر دخول، إلا العرض له نهاية ثابتة.
    const { value: days } = await setting(deps.db, 'auth.session_days', now);
    const expiresAt = new Date(now.getTime() + days * 86_400_000);
    await deps.db
      .updateTable('sessions')
      .set({ last_seen_at: now, ...(row.world_ends === null && { expires_at: expiresAt }) })
      .where('id', '=', row.id)
      .execute();
  }
  return {
    userId: row.user_id,
    sessionId: row.id,
    worldId: row.world_id,
    characterId: row.character_id,
  };
}

export async function listSessions(deps: Deps, actor: UserActor): Promise<SessionInfoDto[]> {
  const rows = await deps.db
    .selectFrom('sessions')
    .selectAll()
    .where('user_id', '=', actor.userId)
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', deps.clock.now())
    .orderBy('last_seen_at', 'desc')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    deviceName: row.device_name,
    platform: row.platform,
    createdAt: row.created_at.toISOString(),
    lastSeenAt: row.last_seen_at.toISOString(),
    current: row.id === actor.sessionId,
  }));
}

export async function revokeSession(
  deps: Deps,
  actor: UserActor,
  sessionId: string,
): Promise<void> {
  await transact(deps, async (trx) => {
    const { numUpdatedRows } = await trx
      .updateTable('sessions')
      .set({ revoked_at: deps.clock.now() })
      .where('id', '=', sessionId)
      .where('user_id', '=', actor.userId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    if (numUpdatedRows === 0n) throw new AppError('NOT_FOUND');
    await announceAccess(trx, deps, actor.userId, { notice: false });
  });
}

async function verifyOwnPassword(
  deps: Deps,
  actor: UserActor,
  password: string,
): Promise<{ username: string }> {
  await limit(deps, 'login.user', actor.userId);
  const user = await deps.db
    .selectFrom('users')
    .select(['login_name', 'password_hash'])
    .where('id', '=', actor.userId)
    .executeTakeFirstOrThrow();
  if (
    user.password_hash === null ||
    user.login_name === null ||
    !(await deps.hasher.verify(password, user.password_hash))
  ) {
    throw new AppError('BAD_CREDENTIALS');
  }
  return { username: user.login_name };
}

export async function changePassword(
  deps: Deps,
  actor: UserActor,
  input: { currentPassword: string; newPassword: string },
): Promise<void> {
  const { username } = await verifyOwnPassword(deps, actor, input.currentPassword);
  checkPassword(input.newPassword, username);
  const passwordHash = await deps.hasher.hash(input.newPassword);
  await transact(deps, async (trx) => {
    await trx
      .updateTable('users')
      .set({ password_hash: passwordHash, updated_at: deps.clock.now() })
      .where('id', '=', actor.userId)
      .execute();
    await revokeSessions(trx, deps, actor.userId, actor.sessionId);
  });
}

/** رمز استعادة جديد لمن أضاع رمزه وهو مسجّل الدخول. الرمز السابق يتعطل بنفس الحفظ. */
export async function newRecoveryCodeFor(
  deps: Deps,
  actor: UserActor,
  password: string,
): Promise<{ recoveryCode: string }> {
  await verifyOwnPassword(deps, actor, password);
  const recoveryCode = newRecoveryCode(deps.random);
  await transact(deps, async (trx) => {
    await trx
      .updateTable('users')
      .set({ recovery_hash: recoveryHash(recoveryCode), updated_at: deps.clock.now() })
      .where('id', '=', actor.userId)
      .execute();
    await announceAccess(trx, deps, actor.userId, { notice: true });
  });
  return { recoveryCode };
}

/**
 * حذف البيانات الشخصية: يُمحى اسم الدخول وكلمة المرور ورمز الاستعادة والاسم المستعار والأجهزة.
 * القيود تبقى باسم «لاعب سابق»، فلا يختل دفتر الطرف الآخر.
 */
export async function deleteAccount(deps: Deps, actor: UserActor, password: string): Promise<void> {
  await verifyOwnPassword(deps, actor, password);
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    await trx.deleteFrom('sessions').where('user_id', '=', actor.userId).execute();
    const characters = await trx
      .updateTable('characters')
      .set({
        status: 'deleted',
        display_name: DELETED_PLAYER,
        search_name: '',
        searchable: false,
        updated_at: now,
      })
      .where('user_id', '=', actor.userId)
      .returning('id')
      .execute();
    const ids = characters.map((row) => row.id);
    if (ids.length > 0) {
      await trx.deleteFrom('notifications').where('character_id', 'in', ids).execute();
      await trx
        .updateTable('beneficiaries')
        .set({ removed_at: now })
        .where('removed_at', 'is', null)
        .where((eb) => eb.or([eb('owner_id', 'in', ids), eb('target_id', 'in', ids)]))
        .execute();
      await trx
        .deleteFrom('player_blocks')
        .where((eb) => eb.or([eb('blocker_id', 'in', ids), eb('blocked_id', 'in', ids)]))
        .execute();
      await retireCharacters(trx, deps, ids);
    }
    await trx
      .updateTable('users')
      .set({
        login_name: null,
        password_hash: null,
        recovery_hash: null,
        status: 'deleted',
        suspended_until: null,
        deleted_at: now,
        updated_at: now,
      })
      .where('id', '=', actor.userId)
      .execute();
  });
}
