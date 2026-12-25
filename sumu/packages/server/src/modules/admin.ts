/**
 * الإدارة: حسابات منفصلة عن اللاعبين، وأقل صلاحية لكل دور، وكل تغيير بسبب في سجل لا يُعدَّل.
 * لا يوجد هنا أي مسار يكتب رصيداً. التعويض قيد معلل مرتبط ببلاغ يمر بالدفتر كغيره.
 */
import type { AdminMeDto, AdminRoleDto, AdminSettingDto, BankAccountDto } from '@sumu/contracts';
import { isSettingKey, SETTINGS } from '@sumu/economy';
import { json, transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { sha256Bytes } from '../util/crypto.ts';
import { newId, newToken } from '../util/ids.ts';
import { searchKey } from '../util/text.ts';
import { askApproval, isWideChange } from './approvals.ts';
import { listAccounts, parseCursor } from './bank.ts';
import { emit } from './events.ts';
import { once } from './idempotency.ts';
import { post, systemAccountId } from './ledger.ts';
import { limit } from './rate-limit.ts';
import { setting } from './settings.ts';

const ALL = [
  'overview',
  'ledger.read',
  'ledger.check',
  'balances.read',
  'compensate',
  'settings.read',
  'settings.write',
  'jobs.read',
  'jobs.retry',
  'players.read',
  'players.suspend',
  'audit.read',
  'banks.read',
  'banks.order',
  'exchange.read',
  'exchange.order',
  'courts.read',
  'reports.read',
  'reports.decide',
  // خصوصية أو سلامة أشخاص: مسار ما يشوفه إلا صاحب هذه الصلاحية.
  'reports.sensitive',
  'contests.read',
  'contests.manage',
  'content.read',
  'content.moderate',
  'store.read',
  'market.read',
  'modules.read',
  // إيقاف وحدة معطلة مؤقتاً ورجوعها.
  'modules.pause',
] as const;
export type Permission = (typeof ALL)[number];

export const ROLE_PERMISSIONS: Readonly<Record<AdminRoleDto, readonly Permission[]>> = {
  owner: ALL,
  finance: [
    'overview',
    'ledger.read',
    'ledger.check',
    'balances.read',
    'compensate',
    'settings.read',
    'settings.write',
    'jobs.read',
    'players.read',
    'banks.read',
    'banks.order',
    'exchange.read',
    'exchange.order',
    'store.read',
    'market.read',
    'modules.read',
    'modules.pause',
  ],
  support: [
    'players.read',
    'courts.read',
    'reports.read',
    'reports.decide',
    'content.read',
    'modules.read',
  ],
  content: [
    'players.read',
    'players.suspend',
    'reports.read',
    'reports.decide',
    'content.read',
    'content.moderate',
  ],
  events: [
    'settings.read',
    'jobs.read',
    'players.read',
    'contests.read',
    'contests.manage',
    'modules.read',
  ],
  auditor: [
    'overview',
    'ledger.read',
    'ledger.check',
    'balances.read',
    'settings.read',
    'jobs.read',
    'players.read',
    'courts.read',
    'reports.read',
    'audit.read',
    'banks.read',
    'exchange.read',
    'contests.read',
    'content.read',
    'store.read',
    'market.read',
    'modules.read',
  ],
};

export interface AdminActor {
  readonly adminId: string;
  readonly sessionId: string;
  readonly username: string;
  readonly name: string;
  readonly roles: readonly AdminRoleDto[];
  readonly permissions: ReadonlySet<Permission>;
}

export function requirePermission(actor: AdminActor, permission: Permission): void {
  if (!actor.permissions.has(permission)) throw new AppError('FORBIDDEN');
}

function permissionsOf(roles: readonly AdminRoleDto[]): ReadonlySet<Permission> {
  return new Set(roles.flatMap((role) => ROLE_PERMISSIONS[role]));
}

export function adminDto(actor: AdminActor): AdminMeDto {
  return {
    id: actor.adminId,
    username: actor.username,
    name: actor.name,
    roles: [...actor.roles],
    permissions: [...actor.permissions],
  };
}

export async function audit(
  db: DbOrTrx,
  deps: Deps,
  entry: {
    adminId: string | null;
    action: string;
    target?: string;
    reason?: string;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await db
    .insertInto('audit_log')
    .values({
      admin_id: entry.adminId,
      action: entry.action,
      target: entry.target ?? null,
      reason: entry.reason ?? null,
      details: json(entry.details ?? {}),
      created_at: deps.clock.now(),
    })
    .execute();
}

export async function createAdmin(
  deps: Deps,
  input: {
    username: string;
    password: string;
    name: string;
    roles: readonly AdminRoleDto[];
    origin: 'admin' | 'dev';
  },
): Promise<string> {
  const id = newId(deps);
  const passwordHash = await deps.hasher.hash(input.password);
  await transact(deps, async (trx) => {
    await trx
      .insertInto('admin_users')
      .values({
        id,
        login_name: input.username,
        display_name: input.name,
        password_hash: passwordHash,
        roles: [...input.roles],
        origin: input.origin,
        created_at: deps.clock.now(),
      })
      .execute();
    await audit(trx, deps, {
      adminId: null,
      action: 'admin.create',
      target: input.username,
      details: { roles: input.roles },
    });
  });
  return id;
}

export async function adminLogin(
  deps: Deps,
  ip: string,
  input: { username: string; password: string },
) {
  await limit(deps, 'admin.login', ip);
  await limit(deps, 'admin.login', input.username);
  const admin = await deps.db
    .selectFrom('admin_users')
    .selectAll()
    .where('login_name', '=', input.username)
    .executeTakeFirst();
  const valid =
    admin !== undefined && (await deps.hasher.verify(input.password, admin.password_hash));
  if (admin === undefined) await deps.hasher.hash(input.password);
  if (
    admin === undefined ||
    !valid ||
    admin.status !== 'active' ||
    (admin.origin === 'dev' && deps.config.env === 'production')
  ) {
    throw new AppError('BAD_CREDENTIALS');
  }
  const now = deps.clock.now();
  const { value: hours } = await setting(deps.db, 'auth.admin_session_hours', now);
  const expiresAt = new Date(now.getTime() + hours * 3_600_000);
  const token = newToken(deps.random);
  const sessionId = newId(deps);
  await transact(deps, async (trx) => {
    await trx
      .insertInto('admin_sessions')
      .values({
        id: sessionId,
        admin_id: admin.id,
        token_hash: sha256Bytes(token),
        created_at: now,
        expires_at: expiresAt,
      })
      .execute();
    await audit(trx, deps, { adminId: admin.id, action: 'admin.login' });
  });
  const actor: AdminActor = {
    adminId: admin.id,
    sessionId,
    username: admin.login_name,
    name: admin.display_name,
    roles: admin.roles,
    permissions: permissionsOf(admin.roles),
  };
  return { token, expiresAt: expiresAt.toISOString(), admin: adminDto(actor) };
}

export async function authenticateAdmin(deps: Deps, token: string): Promise<AdminActor | null> {
  const row = await deps.db
    .selectFrom('admin_sessions as s')
    .innerJoin('admin_users as a', 'a.id', 's.admin_id')
    .select(['s.id', 'a.id as admin_id', 'a.login_name', 'a.display_name', 'a.roles'])
    .where('s.token_hash', '=', sha256Bytes(token))
    .where('s.revoked_at', 'is', null)
    .where('s.expires_at', '>', deps.clock.now())
    .where('a.status', '=', 'active')
    .executeTakeFirst();
  return row === undefined
    ? null
    : {
        adminId: row.admin_id,
        sessionId: row.id,
        username: row.login_name,
        name: row.display_name,
        roles: row.roles,
        permissions: permissionsOf(row.roles),
      };
}

export async function adminLogout(deps: Deps, actor: AdminActor): Promise<void> {
  await deps.db
    .updateTable('admin_sessions')
    .set({ revoked_at: deps.clock.now() })
    .where('id', '=', actor.sessionId)
    .execute();
}

/* ---------- اللاعبون ---------- */

function playersQuery(db: DbOrTrx) {
  return db
    .selectFrom('characters as c')
    .innerJoin('worlds as w', 'w.id', 'c.world_id')
    .innerJoin('users as u', 'u.id', 'c.user_id')
    .select((eb) => [
      'c.id',
      'c.world_id',
      'c.user_id',
      'c.public_no',
      'c.display_name',
      'c.created_at',
      'w.kind',
      'u.status',
      'u.origin',
      eb
        .selectFrom('sessions as s')
        .select((e) => e.fn.max('s.last_seen_at').as('seen'))
        .whereRef('s.user_id', '=', 'c.user_id')
        .as('last_seen_at'),
    ])
    .where('w.kind', '=', 'play');
}

type PlayerRow = Awaited<ReturnType<ReturnType<typeof playersQuery>['execute']>>[number];

const adminPlayerDto = (row: PlayerRow) => ({
  publicNo: row.public_no,
  displayName: row.display_name,
  worldKind: row.kind,
  status: row.status,
  origin: row.origin,
  createdAt: row.created_at.toISOString(),
  lastSeenAt: (row.last_seen_at as Date | null)?.toISOString() ?? null,
});

export async function findPlayers(deps: Deps, q: string) {
  const key = searchKey(q);
  let query = playersQuery(deps.db);
  if (/^\d{3,7}$/.test(key)) query = query.where('c.public_no', 'like', `${key}%`);
  else if (key !== '')
    query = query.where('c.search_name', 'like', `%${key.replace(/[\\%_]/g, '\\$&')}%`);
  return (await query.orderBy('c.created_at', 'desc').limit(50).execute()).map(adminPlayerDto);
}

async function playerRow(db: DbOrTrx, publicNo: string): Promise<PlayerRow> {
  return found(await playersQuery(db).where('c.public_no', '=', publicNo).executeTakeFirst());
}

/** قرارات الإدارة على اللاعب كما تظهر في خطه الزمني. المنفّذ وسببه في سجل الإدارة وحده. */
const DECISIONS: Readonly<Record<string, string>> = {
  'player.suspended': 'الإدارة أوقفت الحساب',
  'player.active': 'الإدارة فعّلت الحساب',
  'player.compensate': 'نزل له تعويض ببلاغ',
};

/** خط زمني للدعم: ماذا حدث ومتى وبأي مرجع. المبالغ والأرصدة لا تظهر إلا لصلاحية المال. */
export async function playerDetails(deps: Deps, actor: AdminActor, publicNo: string) {
  const row = await playerRow(deps.db, publicNo);
  const money = actor.permissions.has('balances.read');
  const [transfers, tasks, decisions, accounts] = await Promise.all([
    deps.db
      .selectFrom('transfers')
      .select(['created_at', 'status', 'reference', 'sender_id', 'rejection_code'])
      .where((eb) =>
        eb.or([
          eb('sender_id', '=', row.id),
          eb.and([eb('receiver_id', '=', row.id), eb('status', '=', 'posted')]),
        ]),
      )
      .orderBy('created_at', 'desc')
      .limit(50)
      .execute(),
    deps.db
      .selectFrom('task_assignments as a')
      .innerJoin('task_definitions as d', (join) =>
        join.onRef('d.id', '=', 'a.task_id').onRef('d.version', '=', 'a.task_version'),
      )
      .leftJoin('ledger_transactions as t', 't.id', 'a.reward_transaction_id')
      .select(['a.completed_at', 'd.title_ar', 't.reference'])
      .where('a.character_id', '=', row.id)
      .where('a.status', '=', 'completed')
      .limit(50)
      .execute(),
    deps.db
      .selectFrom('audit_log')
      .select(['created_at', 'action', 'details'])
      .where('target', '=', publicNo)
      .where('action', 'in', Object.keys(DECISIONS))
      .orderBy('id', 'desc')
      .limit(50)
      .execute(),
    money ? listAccounts(deps.db, row.id) : Promise.resolve<BankAccountDto[] | null>(null),
  ]);
  const timeline = [
    ...transfers.map((item) => ({
      at: item.created_at,
      type: `transfer.${item.status}`,
      title:
        item.status === 'rejected'
          ? `حوالة مرفوضة: ${item.rejection_code ?? ''}`
          : item.sender_id === row.id
            ? 'أرسل حوالة'
            : 'استلم حوالة',
      reference: item.reference as string | null,
    })),
    ...tasks.map((item) => ({
      at: found(item.completed_at),
      type: 'task.completed',
      title: `أكمل مهمة: ${item.title_ar}`,
      reference: item.reference,
    })),
    ...decisions.map((item) => ({
      at: item.created_at,
      type: item.action,
      title: DECISIONS[item.action] ?? item.action,
      reference: (item.details['reference'] as string | undefined) ?? null,
    })),
    { at: row.created_at, type: 'created', title: 'أنشأ شخصيته', reference: null },
  ];
  return {
    ...adminPlayerDto(row),
    accounts,
    timeline: timeline
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .map((item) => ({ ...item, at: item.at.toISOString() })),
  };
}

/** يوقف لاعباً أو يفعّله. اللاعب يرى أن النظام أوقفه، والمنفّذ وسببه في السجل الداخلي. */
export async function setPlayerStatus(
  trx: Trx,
  deps: Deps,
  {
    publicNo,
    status,
    until = null,
  }: { publicNo: string; status: 'active' | 'suspended'; until?: Date | null },
): Promise<void> {
  const row = await playerRow(trx, publicNo);
  if (row.status === 'deleted') throw new AppError('NOT_FOUND');
  await trx
    .updateTable('users')
    .set({
      status,
      suspended_until: status === 'suspended' ? until : null,
      updated_at: deps.clock.now(),
    })
    .where('id', '=', row.user_id)
    .execute();
  // تطبيقه المفتوح يتلقى إشارة تحديث، فيسأل الخادم ويرى حالة حسابه فوراً.
  await emit(trx, deps, row.world_id, [{ characterId: row.id, types: ['profile'] }]);
}

export async function changePlayerStatus(
  deps: Deps,
  actor: AdminActor,
  publicNo: string,
  input: { status: 'active' | 'suspended'; reason: string },
): Promise<void> {
  await transact(deps, async (trx) => {
    await setPlayerStatus(trx, deps, { publicNo, status: input.status });
    await audit(trx, deps, {
      adminId: actor.adminId,
      action: `player.${input.status}`,
      target: publicNo,
      reason: input.reason,
    });
  });
}

/** سقف مقترح للتعويض الفردي بمشرف واحد: 100,000 ريال. ما فوقه يحتاج مراجعة ثانية في مرحلة لاحقة. */
/** فوقه ينتظر مشرف ثاني. */
const COMPENSATION_LIMIT = 10_000_000n;
/** ما يعبره أي تعويض ولو بمشرفين. */
const COMPENSATION_CEILING = 1_000_000_000n;

export async function compensate(
  deps: Deps,
  actor: AdminActor,
  key: string,
  publicNo: string,
  input: { amountMinor: string; ticket: string; reason: string },
): Promise<{ reference: string | null; approvalId: string | null }> {
  const amount = BigInt(input.amountMinor);
  if (amount > COMPENSATION_CEILING)
    throw new AppError('LIMIT_PER_TRANSFER', { limitMinor: COMPENSATION_CEILING.toString() });
  const row = await playerRow(deps.db, publicNo);
  return once(
    deps,
    {
      actorId: actor.adminId,
      worldId: row.world_id,
      scope: 'admin.compensate',
      key,
      request: { publicNo, ...input },
    },
    async (trx) => {
      if (amount > COMPENSATION_LIMIT) {
        const approvalId = await askApproval(trx, deps, {
          kind: 'compensation',
          target: publicNo,
          payload: { amountMinor: input.amountMinor, ticket: input.ticket },
          reason: input.reason,
          adminId: actor.adminId,
        });
        return { reference: null, approvalId };
      }
      const reference = await payCompensation(trx, deps, {
        adminId: actor.adminId,
        dedupeKey: `compensation:${actor.adminId}:${key}`,
        publicNo,
        amountMinor: amount,
        ticket: input.ticket,
        reason: input.reason,
      });
      return { reference, approvalId: null };
    },
  );
}

/** قيد التعويض نفسه، سواء نزل مباشرة أو بعد اعتماد مشرف ثاني. */
export async function payCompensation(
  trx: Trx,
  deps: Deps,
  input: {
    adminId: string;
    dedupeKey: string;
    publicNo: string;
    amountMinor: bigint;
    ticket: string;
    reason: string;
  },
): Promise<string> {
  const row = await playerRow(trx, input.publicNo);
  const { ledger_account_id: accountId } = await trx
    .selectFrom('bank_accounts')
    .select('ledger_account_id')
    .where('character_id', '=', row.id)
    .where('is_primary', '=', true)
    .executeTakeFirstOrThrow();
  const posted = await post(trx, deps, {
    worldId: row.world_id,
    kind: 'compensation',
    dedupeKey: input.dedupeKey,
    currency: 'SAR',
    occurredAt: deps.clock.now(),
    metadata: { ticket: input.ticket },
    postings: [
      {
        accountId: await systemAccountId(trx, row.world_id, 'issuance', 'SAR'),
        amountMinor: -input.amountMinor,
        entryKind: 'system',
        counterpartyId: row.id,
      },
      {
        accountId,
        amountMinor: input.amountMinor,
        entryKind: 'compensation',
        subject: `بلاغ ${input.ticket}`,
      },
    ],
  });
  await audit(trx, deps, {
    adminId: input.adminId,
    action: 'player.compensate',
    target: input.publicNo,
    reason: input.reason,
    details: {
      ticket: input.ticket,
      amountMinor: input.amountMinor.toString(),
      reference: posted.reference,
    },
  });
  await emit(trx, deps, row.world_id, [{ characterId: row.id, types: ['balance'] }]);
  return posted.reference;
}

/* ---------- الدفتر والمهام ---------- */

export async function adminTransactions(
  deps: Deps,
  filter: {
    reference?: string | undefined;
    kind?: string | undefined;
    cursor?: string | undefined;
    limit: number;
  },
) {
  let query = deps.db
    .selectFrom('ledger_transactions as t')
    .innerJoin('worlds as w', 'w.id', 't.world_id')
    .leftJoin('ledger_transactions as original', 'original.id', 't.reversal_of')
    .leftJoin('ledger_transactions as undone', 'undone.reversal_of', 't.id')
    .select([
      't.id',
      't.reference',
      't.kind',
      'w.kind as world_kind',
      't.occurred_at',
      't.posted_at',
      'original.reference as reversal_of',
      'undone.reference as reversed_by',
    ]);
  if (filter.reference) query = query.where('t.reference', '=', filter.reference.toUpperCase());
  if (filter.kind) query = query.where('t.kind', '=', filter.kind);
  if (filter.cursor !== undefined) {
    if (!/^[0-9a-f-]{36}$/.test(filter.cursor))
      throw new AppError('VALIDATION', { field: 'cursor' });
    query = query.where('t.id', '<', filter.cursor);
  }
  const rows = await query
    .orderBy('t.id', 'desc')
    .limit(filter.limit + 1)
    .execute();
  const page = rows.slice(0, filter.limit);
  const postings =
    page.length === 0
      ? []
      : await deps.db
          .selectFrom('ledger_postings as p')
          .innerJoin('ledger_accounts as l', 'l.id', 'p.account_id')
          .leftJoin('bank_accounts as a', 'a.ledger_account_id', 'l.id')
          .leftJoin('characters as c', 'c.id', 'a.character_id')
          .select([
            'p.transaction_id',
            'l.kind',
            'c.public_no',
            'p.amount_minor',
            'p.currency',
            'p.balance_after_minor',
          ])
          .where(
            'p.transaction_id',
            'in',
            page.map((row) => row.id),
          )
          .orderBy('p.id')
          .execute();
  return {
    items: page.map((row) => ({
      id: row.id,
      reference: row.reference,
      kind: row.kind,
      worldKind: row.world_kind,
      occurredAt: row.occurred_at.toISOString(),
      postedAt: row.posted_at.toISOString(),
      reversalOf: row.reversal_of,
      reversedBy: row.reversed_by,
      postings: postings
        .filter((item) => item.transaction_id === row.id)
        .map((item) => ({
          accountKind: item.kind,
          owner: item.public_no,
          amountMinor: item.amount_minor.toString(),
          currency: item.currency,
          balanceAfterMinor: item.balance_after_minor.toString(),
        })),
    })),
    nextCursor: rows.length > filter.limit ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function adminJobs(
  deps: Deps,
  status: 'queued' | 'running' | 'done' | 'dead' | undefined,
) {
  let query = deps.db.selectFrom('jobs').selectAll();
  if (status !== undefined) query = query.where('status', '=', status);
  return (await query.orderBy('run_at', 'desc').limit(100).execute()).map((row) => ({
    id: row.id,
    kind: row.kind,
    status: row.status,
    dedupeKey: row.dedupe_key,
    runAt: row.run_at.toISOString(),
    attempts: row.attempts,
    lastError: row.last_error,
    finishedAt: row.finished_at?.toISOString() ?? null,
  }));
}

export async function retryJob(
  deps: Deps,
  actor: AdminActor,
  id: string,
  reason: string,
): Promise<void> {
  await transact(deps, async (trx) => {
    const { numUpdatedRows } = await trx
      .updateTable('jobs')
      .set({ status: 'queued', attempts: 0, run_at: deps.clock.now(), finished_at: null })
      .where('id', '=', id)
      .where('status', '=', 'dead')
      .executeTakeFirst();
    if (numUpdatedRows === 0n) throw new AppError('NOT_FOUND');
    await audit(trx, deps, { adminId: actor.adminId, action: 'job.retry', target: id, reason });
  });
}

/* ---------- الإعدادات ---------- */

export async function listSettings(deps: Deps): Promise<AdminSettingDto[]> {
  const now = deps.clock.now();
  const rows = await deps.db
    .selectFrom('economy_settings as e')
    .leftJoin('admin_users as a', 'a.id', 'e.created_by')
    .select([
      'e.key',
      'e.version',
      'e.value',
      'e.status',
      'e.effective_from',
      'e.reason',
      'a.display_name as by',
    ])
    .orderBy('e.version', 'desc')
    .execute();
  const waiting = await deps.db
    .selectFrom('admin_approvals as p')
    .innerJoin('admin_users as a', 'a.id', 'p.requested_by')
    .select(['p.id', 'p.target', 'p.payload', 'p.requested_at', 'a.display_name as by'])
    .where('p.kind', '=', 'setting')
    .where('p.status', '=', 'pending')
    .execute();
  return Object.entries(SETTINGS).map(([key, definition]) => {
    const versions = rows.filter((row) => row.key === key);
    const current = found(versions.find((row) => row.effective_from <= now));
    const next = versions.find((row) => row.effective_from > now && row.version > current.version);
    const pending = waiting.find((row) => row.target === key);
    return {
      key,
      label: definition.label,
      status: definition.status,
      source: definition.source,
      version: current.version,
      value: current.value,
      effectiveFrom: current.effective_from.toISOString(),
      scheduled: next
        ? {
            version: next.version,
            value: next.value,
            effectiveFrom: next.effective_from.toISOString(),
          }
        : null,
      pending: pending
        ? {
            id: pending.id,
            value: pending.payload['to'],
            by: pending.by,
            at: pending.requested_at.toISOString(),
          }
        : null,
      history: versions.map((row) => ({
        version: row.version,
        value: row.value,
        effectiveFrom: row.effective_from.toISOString(),
        by: row.by,
        reason: row.reason,
      })),
    };
  });
}

/** نفس شكل القيمة الأولى تماماً: عدد موجب، أو مبلغ نصي، أو كائن بالحقول نفسها. */
function sameShape(value: unknown, sample: unknown): boolean {
  if (typeof sample === 'number')
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
  if (typeof sample === 'string')
    return (
      typeof value === 'string' &&
      (/^\d+$/.test(sample) ? /^\d{1,17}$/.test(value) : value.length > 0)
    );
  if (
    sample !== null &&
    typeof sample === 'object' &&
    value !== null &&
    typeof value === 'object'
  ) {
    const [a, b] = [Object.keys(sample).sort(), Object.keys(value).sort()];
    return (
      a.join() === b.join() &&
      a.every((key) =>
        sameShape(
          (value as Record<string, unknown>)[key],
          (sample as Record<string, unknown>)[key],
        ),
      )
    );
  }
  return false;
}

/** المعتمد من صاحب المشروع لا يتغير من اللوحة. المقترح يتغير بإصدار جديد وسبب وموعد سريان. */
export async function changeSetting(
  deps: Deps,
  actor: AdminActor,
  key: string,
  input: { value: unknown; expectedVersion: number; effectiveFrom: string | null; reason: string },
): Promise<AdminSettingDto> {
  if (!isSettingKey(key)) throw new AppError('NOT_FOUND');
  const definition = SETTINGS[key];
  if (definition.status === 'approved') throw new AppError('FORBIDDEN', { reason: 'approved' });
  if (!sameShape(input.value, definition.value))
    throw new AppError('VALIDATION', { field: 'value' });
  const now = deps.clock.now();
  const effectiveFrom = input.effectiveFrom === null ? now : new Date(input.effectiveFrom);
  if (effectiveFrom.getTime() < now.getTime() - 60_000)
    throw new AppError('VALIDATION', { field: 'effectiveFrom' });
  await transact(deps, async (trx) => {
    const latest = await latestSetting(trx, key, input.expectedVersion);
    if (isWideChange(latest.value, input.value)) {
      await askApproval(trx, deps, {
        kind: 'setting',
        target: key,
        payload: {
          from: latest.value,
          to: input.value,
          version: latest.version,
          effectiveFrom: input.effectiveFrom,
        },
        reason: input.reason,
        adminId: actor.adminId,
      });
      return;
    }
    await applySetting(trx, deps, {
      adminId: actor.adminId,
      key,
      value: input.value,
      expectedVersion: input.expectedVersion,
      effectiveFrom,
      reason: input.reason,
    });
  });
  return found((await listSettings(deps)).find((item) => item.key === key));
}

async function latestSetting(trx: Trx, key: string, expected: number) {
  const latest = await trx
    .selectFrom('economy_settings')
    .select(['version', 'value'])
    .where('key', '=', key)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirstOrThrow();
  if (latest.version !== expected) {
    throw new AppError('SETTING_CONFLICT', { version: latest.version });
  }
  return latest;
}

/** الإصدار الجديد نفسه، سواء نزل مباشرة أو بعد اعتماد مشرف ثاني. */
export async function applySetting(
  trx: Trx,
  deps: Deps,
  input: {
    adminId: string;
    key: string;
    value: unknown;
    expectedVersion: number;
    effectiveFrom: Date;
    reason: string;
  },
): Promise<void> {
  const latest = await latestSetting(trx, input.key, input.expectedVersion);
  const inserted = await trx
    .insertInto('economy_settings')
    .values({
      key: input.key,
      version: latest.version + 1,
      value: json(input.value),
      status: 'proposed',
      effective_from: input.effectiveFrom,
      created_by: input.adminId,
      reason: input.reason,
      created_at: deps.clock.now(),
    })
    .onConflict((oc) => oc.columns(['key', 'version']).doNothing())
    .returning('version')
    .executeTakeFirst();
  if (inserted === undefined) throw new AppError('SETTING_CONFLICT');
  await audit(trx, deps, {
    adminId: input.adminId,
    action: 'setting.change',
    target: input.key,
    reason: input.reason,
    details: {
      from: latest.value,
      to: input.value,
      version: inserted.version,
      effectiveFrom: input.effectiveFrom.toISOString(),
    },
  });
}

export async function auditEntries(
  deps: Deps,
  { cursor, limit: size }: { cursor?: string | undefined; limit: number },
) {
  let query = deps.db
    .selectFrom('audit_log as l')
    .leftJoin('admin_users as a', 'a.id', 'l.admin_id')
    .select([
      'l.id',
      'l.created_at',
      'a.display_name',
      'l.action',
      'l.target',
      'l.reason',
      'l.details',
    ]);
  const before = parseCursor(cursor);
  if (before !== null) query = query.where('l.id', '<', before);
  const rows = await query
    .orderBy('l.id', 'desc')
    .limit(size + 1)
    .execute();
  const page = rows.slice(0, size);
  return {
    items: page.map((row) => ({
      id: row.id.toString(),
      at: row.created_at.toISOString(),
      admin: row.display_name,
      action: row.action,
      target: row.target,
      reason: row.reason,
      details: row.details,
    })),
    nextCursor: rows.length > size ? (page.at(-1)?.id.toString() ?? null) : null,
  };
}
