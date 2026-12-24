/**
 * البلاغات (القسم 24): بلاغ ← تحقيق ← مراجعة ← قرار متناسب ومؤقت.
 *
 * مساران منفصلان: «عالم اللعبة» يفحصه النظام من السجلات، وما يثبت منه يروح للمحكمة الجزائية،
 * و«استخدام المنصة» يقرره مشرف. الحساس له صلاحية خاصة. البلاغ وحده ما يقيّد أحد.
 */
import type { AdminCaseDto, AdminReportDto, ReportDto, RouteParsed } from '@sumu/contracts';
import { CLAIMS, COURTS, formatMinor, REPORT_CATEGORIES } from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import type { DB } from '../db/schema.ts';
import { attempt } from '../db/lock.ts';
import { json, transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { type AdminActor, audit, setPlayerStatus } from './admin.ts';
import { controls } from './companies.ts';
import { prosecute } from './courts.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { company as firm, type PartyRef, partyName } from './party.ts';
import { playWorld } from './play-world.ts';
import { characterByPublicNo, type PlayerActor } from './players.ts';
import { limit } from './rate-limit.ts';
import { setting } from './settings.ts';

export type ReportRow = Selectable<DB['reports']>;
const MINUTE = 60_000;
const DAY = 86_400_000;
const NOTIFIED = 'إدارة سُمُوّ';

/* ---------- محتوى المنصة ---------- */

/** وحدات المحتوى (المنشورات والرسائل…) تسجل كيف يُقرأ نصها وكيف ينشال. */
export interface ReportSource {
  /** يتأكد أن المبلّغ يقدر يشوف المحتوى فعلاً، ويعيد صاحبه ونسخة منه. */
  readonly read: (
    db: DbOrTrx,
    actor: PlayerActor,
    id: string,
  ) => Promise<{ owner: PartyRef; content: string } | null>;
  readonly content: (db: DbOrTrx, id: string) => Promise<string | null>;
  readonly remove: (trx: Trx, deps: Deps, id: string, reason: string) => Promise<void>;
  /** ينبّه صاحب المحتوى بنفسه، فما يوصله تنبيهين عن نفس الإزالة. */
  readonly tellsOwner?: boolean;
}
const SOURCES = new Map<string, ReportSource>();
export const registerReportSource = (kind: string, source: ReportSource): void => {
  SOURCES.set(kind, source);
};

const reportDto = (row: ReportRow): ReportDto => ({
  id: row.id,
  reference: row.reference,
  track: row.track,
  category: row.category,
  categoryName: REPORT_CATEGORIES[row.category].name,
  target: row.target_name,
  note: row.note,
  status: row.status,
  decision: row.decision,
  canAppeal: row.status === 'dismissed' && !row.appealed,
  createdAt: row.created_at.toISOString(),
  closedAt: row.closed_at?.toISOString() ?? null,
});

export async function myReports(deps: Deps, actor: PlayerActor): Promise<ReportDto[]> {
  const rows = await deps.db
    .selectFrom('reports')
    .selectAll()
    .where('reporter_id', '=', actor.characterId)
    .orderBy('created_at', 'desc')
    .limit(30)
    .execute();
  return rows.map(reportDto);
}

export async function myRestrictions(deps: Deps, actor: PlayerActor) {
  const rows = await deps.db
    .selectFrom('restrictions')
    .selectAll()
    .where('character_id', '=', actor.characterId)
    .where('lifted_at', 'is', null)
    .where('ends_at', '>', deps.clock.now())
    .orderBy('ends_at')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    reason: row.reason,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    caseId: row.case_id,
  }));
}

export async function fileReport(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: RouteParsed<'fileReport'>['body'],
): Promise<ReportDto> {
  await limit(deps, 'report.player', actor.characterId);
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'reports.file',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      const category = REPORT_CATEGORIES[input.category];
      let target: PartyRef;
      if (input.target.kind === 'character') {
        const row = found(await characterByPublicNo(trx, actor.worldId, input.target.publicNo));
        target = { kind: 'character', id: row.id };
      } else {
        target = firm(input.target.id);
        found(
          await trx
            .selectFrom('companies')
            .select('id')
            .where('id', '=', target.id)
            .where('world_id', '=', actor.worldId)
            .executeTakeFirst(),
        );
      }
      if (
        target.id === actor.characterId ||
        (target.kind === 'company' && (await controls(trx, actor.characterId, target.id)))
      ) {
        throw new AppError('OWN_SIDE');
      }
      const { ref } = input;
      if (ref !== undefined) {
        const item = await SOURCES.get(ref.kind)?.read(trx, actor, ref.id);
        if (item === undefined || item === null || item.owner.id !== target.id) {
          throw new AppError('NOT_FOUND');
        }
      }
      const { value: policy } = await setting(trx, 'justice.policy', now);
      const world = category.track === 'world';
      const row = await trx
        .insertInto('reports')
        .values({
          id: newId(deps),
          world_id: actor.worldId,
          reference: newReference(deps.random),
          track: category.track,
          category: input.category,
          sensitive: category.sensitive,
          reporter_id: actor.characterId,
          target_kind: target.kind,
          target_id: target.id,
          target_name: await partyName(trx, target),
          ref_kind: ref?.kind ?? null,
          ref_id: ref?.id ?? null,
          note: input.note,
          status: world ? 'investigating' : 'review',
          next_at: world ? new Date(now.getTime() + policy.investigationMinutes * MINUTE) : null,
          created_at: now,
          updated_at: now,
        })
        .onConflict((oc) => oc.doNothing())
        .returning('id')
        .executeTakeFirst();
      if (row === undefined) throw new AppError('CASE_EXISTS');
      await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['court'] }]);
      return { id: row.id };
    },
  );
  return reportDto(
    await deps.db.selectFrom('reports').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
  );
}

/** المبلّغ يطلب مراجعة بشرية لقرار الحفظ مرة وحدة. */
export async function appealReport(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  note: string,
): Promise<ReportDto> {
  return transact(deps, async (trx) => {
    const row = found(
      await trx
        .selectFrom('reports')
        .selectAll()
        .where('id', '=', id)
        .where('reporter_id', '=', actor.characterId)
        .forUpdate()
        .executeTakeFirst(),
    );
    if (row.status !== 'dismissed' || row.appealed) throw new AppError('STAGE_PASSED');
    const next = await trx
      .updateTable('reports')
      .set({
        status: 'review',
        appealed: true,
        appeal_note: note,
        closed_at: null,
        updated_at: deps.clock.now(),
      })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow();
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['court'] }]);
    return reportDto(next);
  });
}

/* ---------- القرار ---------- */

async function conclude(
  trx: Trx,
  deps: Deps,
  row: ReportRow,
  result: {
    readonly status: 'dismissed' | 'acted';
    readonly action: NonNullable<ReportRow['action']>;
    readonly decision: string;
    readonly findings?: readonly string[];
    readonly caseId?: string | null;
    readonly decidedBy?: string;
  },
): Promise<void> {
  const now = deps.clock.now();
  await trx
    .updateTable('reports')
    .set({
      status: result.status,
      action: result.action,
      decision: result.decision,
      ...(result.findings === undefined ? {} : { findings: json(result.findings) }),
      case_id: result.caseId ?? null,
      decided_by: result.decidedBy ?? null,
      next_at: null,
      updated_at: now,
      closed_at: now,
    })
    .where('id', '=', row.id)
    .execute();
  await notify(trx, deps, {
    worldId: row.world_id,
    characterId: row.reporter_id,
    eventKey: `report:${row.id}:${row.appealed ? 2 : 1}`,
    kind: 'case_update',
    // المبلّغ يعرف أن بلاغه انتهى، والعقوبة وتفاصيلها تخص صاحبها.
    subject:
      result.status === 'acted'
        ? `انراجع بلاغك ${row.reference} واتخذنا الإجراء المناسب`
        : `انراجع بلاغك ${row.reference} وانحفظ. السبب في صفحته`,
    link: { type: 'module', id: 'courts', ref: 'reports' },
  });
  await emit(trx, deps, row.world_id, [
    { characterId: row.reporter_id, types: ['court', 'notification'] },
  ]);
}

/** من يمثل الطرف أمام القضاء: اللاعب نفسه، أو من يدير الشركة. */
async function responsible(db: DbOrTrx, party: PartyRef): Promise<string | null> {
  if (party.kind === 'character') return party.id;
  const ceo = await db
    .selectFrom('company_roles')
    .select('character_id')
    .where('company_id', '=', party.id)
    .where('role', '=', 'ceo')
    .executeTakeFirst();
  if (ceo !== undefined) return ceo.character_id;
  const owner = await db
    .selectFrom('company_shares')
    .select('holder_id')
    .where('company_id', '=', party.id)
    .where('holder_kind', '=', 'character')
    .orderBy('shares', 'desc')
    .limit(1)
    .executeTakeFirst();
  return owner?.holder_id ?? null;
}

/** بلاغ التداول الذي أكده مشرف يصير دعوى على كل لاعب فيه. الحكم للمحكمة مو للمشرف. */
export async function prosecuteFlag(trx: Trx, deps: Deps, flagId: string): Promise<string[]> {
  const flag = await trx
    .selectFrom('stock_flags as f')
    .innerJoin('stocks as s', 's.id', 'f.stock_id')
    .innerJoin('stock_exchanges as x', 'x.id', 's.exchange_id')
    .select([
      'f.id',
      'f.world_id',
      'f.parties',
      'f.value_minor',
      'f.trades',
      'f.day_key',
      's.name',
      's.code',
      'x.currency',
    ])
    .where('f.id', '=', flagId)
    .executeTakeFirstOrThrow();
  const people = new Set<string>();
  for (const party of flag.parties) {
    const id = await responsible(trx, party);
    if (id !== null) people.add(id);
  }
  const cases: string[] = [];
  for (const characterId of [...people].sort()) {
    const id = await prosecute(trx, deps, {
      worldId: flag.world_id,
      characterId,
      // لكل لاعب قضيته من نفس الملف، بمعرّف ثابت فما تتكرر.
      subjectId: await caseKey(trx, `${flag.id}:${characterId}`),
      title: `تداول مخالف على سهم ${flag.name}`,
      statement: 'التحقيق أثبت تداولاً بين أطراف مترابطة يرفع حجم السهم بدون بيع حقيقي',
      valueMinor: flag.value_minor,
      currency: flag.currency,
      findings: [
        `${flag.trades} صفقات على ${flag.code} يوم ${flag.day_key}`,
        `قيمتها ${formatMinor(flag.value_minor, flag.currency)}`,
        `بين: ${flag.parties.map((party) => party.name).join('، ')}`,
      ],
    });
    if (id !== null) cases.push(id);
  }
  return cases;
}

const caseKey = async (db: DbOrTrx, text: string): Promise<string> =>
  (await sql<{ id: string }>`select md5(${text})::uuid::text as id`.execute(db)).rows[0]!.id;

/** التحقيق الآلي: سجلات فقط، وكل نتيجة لها سبب مكتوب. */
async function investigate(trx: Trx, deps: Deps, row: ReportRow): Promise<void> {
  const now = deps.clock.now();
  const since = new Date(now.getTime() - 30 * DAY);
  const target: PartyRef = { kind: row.target_kind, id: row.target_id };
  if (row.category === 'market') {
    const flags = await trx
      .selectFrom('stock_flags')
      .select(['id', 'status', 'day_key'])
      .where('world_id', '=', row.world_id)
      .where('created_at', '>=', since)
      .where(sql<boolean>`parties @> ${JSON.stringify([{ id: target.id }])}::jsonb`)
      .orderBy('created_at', 'desc')
      .execute();
    const confirmed = flags.filter((flag) => flag.status === 'confirmed');
    if (confirmed.length > 0) {
      const cases: string[] = [];
      for (const flag of confirmed) cases.push(...(await prosecuteFlag(trx, deps, flag.id)));
      await conclude(trx, deps, row, {
        status: 'acted',
        action: 'case',
        decision: 'التحقيق أثبت المخالفة، والموضوع عند المحكمة',
        findings: confirmed.map((flag) => `تداول مخالف مؤكد يوم ${flag.day_key}`),
        caseId: cases[0] ?? null,
      });
      return;
    }
    const pending = flags.filter((flag) => flag.status === 'open');
    if (pending.length > 0) {
      await trx
        .updateTable('reports')
        .set({
          status: 'review',
          next_at: null,
          findings: json(pending.map((flag) => `رصد آلي ينتظر المراجعة يوم ${flag.day_key}`)),
          updated_at: now,
        })
        .where('id', '=', row.id)
        .execute();
      return;
    }
    await conclude(trx, deps, row, {
      status: 'dismissed',
      action: 'none',
      decision: 'راجعنا تداولات آخر ٣٠ يوم وما لقينا صفقات دائرية أو مترابطة',
    });
    return;
  }
  // «ما يسدد الأحكام»: الأحكام المفتوحة تتنفذ لحالها، والتكرار بعد المهلة القصوى مخالفة.
  const unpaid = await trx
    .selectFrom('court_cases')
    .select(['id', 'reference', 'status', 'award_minor', 'paid_minor', 'currency'])
    .where('defendant_kind', '=', target.kind)
    .where('defendant_id', '=', target.id)
    .where('claim', '<>', 'conduct')
    .where('created_at', '>=', new Date(now.getTime() - 60 * DAY))
    .where('award_minor', 'is not', null)
    .whereRef('award_minor', '>', 'paid_minor')
    .where('status', 'in', ['enforcing', 'closed'])
    .execute();
  const failed = unpaid.filter((item) => item.status === 'closed');
  if (failed.length >= 2) {
    const characterId = await responsible(trx, target);
    const left = failed.reduce((sum, item) => sum + (item.award_minor ?? 0n) - item.paid_minor, 0n);
    const findings = failed.map(
      (item) =>
        `حكم ${item.reference} باقي منه ${formatMinor((item.award_minor ?? 0n) - item.paid_minor, item.currency)}`,
    );
    const caseId =
      characterId === null
        ? null
        : await prosecute(trx, deps, {
            worldId: row.world_id,
            characterId,
            subjectId: row.id,
            title: 'امتناع متكرر عن تنفيذ الأحكام',
            statement: 'أكثر من حكم نهائي انتهت مهلة تنفيذه بدون سداد',
            valueMinor: left,
            findings,
          });
    await conclude(trx, deps, row, {
      status: 'acted',
      action: 'case',
      decision: 'التحقيق أثبت التكرار، والموضوع عند المحكمة',
      findings,
      caseId,
    });
    return;
  }
  await conclude(trx, deps, row, {
    status: 'dismissed',
    action: 'none',
    decision:
      unpaid.length > 0
        ? 'الحكم الحالي تحت التنفيذ الآلي، والمخالفة تجي مع التكرار بعد انتهاء المهلة'
        : 'ما عليه أحكام نهائية متأخرة',
  });
}

const BATCH = 20;
export async function reportRounds(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('reports')
    .selectAll()
    .where('status', '=', 'investigating')
    .where('next_at', '<=', now)
    .orderBy('next_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    const done = await attempt(
      trx,
      async () => {
        await investigate(trx, deps, row);
        return true;
      },
      (error) => deps.log.error('report check failed', { report: row.id, error: String(error) }),
    );
    // تعذر الفحص الآلي يحوّل البلاغ لمراجعة بشرية بدل ما يضيع.
    if (done === undefined) {
      await trx
        .updateTable('reports')
        .set({ status: 'review', next_at: null, updated_at: now })
        .where('id', '=', row.id)
        .execute();
    }
  }
  return rows.length === BATCH;
}

/* ---------- لوحة الإدارة ---------- */

export async function adminReports(
  deps: Deps,
  actor: AdminActor,
  status: 'open' | 'closed' = 'open',
): Promise<{ items: AdminReportDto[] }> {
  const { db } = deps;
  const worldId = await playWorld(deps);
  let query = db
    .selectFrom('reports as r')
    .innerJoin('characters as p', 'p.id', 'r.reporter_id')
    .leftJoin('characters as t', 't.id', 'r.target_id')
    .selectAll('r')
    .select([
      'p.public_no as reporter_no',
      'p.display_name as reporter_name',
      't.public_no as target_no',
    ])
    .where('r.world_id', '=', worldId)
    .where(
      'r.status',
      'in',
      status === 'open' ? ['investigating', 'review'] : ['dismissed', 'acted'],
    );
  if (!actor.permissions.has('reports.sensitive')) query = query.where('r.sensitive', '=', false);
  const rows = await query
    .orderBy('r.created_at', status === 'open' ? 'asc' : 'desc')
    .limit(100)
    .execute();
  if (rows.length === 0) return { items: [] };
  const priors = await db
    .selectFrom('reports')
    .select(['target_id'])
    .select((eb) => eb.fn.countAll<bigint>().as('count'))
    .where('status', '=', 'acted')
    .where(
      'target_id',
      'in',
      rows.map((row) => row.target_id),
    )
    .groupBy('target_id')
    .execute();
  const items: AdminReportDto[] = [];
  for (const row of rows) {
    items.push({
      id: row.id,
      reference: row.reference,
      track: row.track,
      category: row.category,
      categoryName: REPORT_CATEGORIES[row.category].name,
      sensitive: row.sensitive,
      reporter: { publicNo: row.reporter_no, name: row.reporter_name },
      target: { kind: row.target_kind, name: row.target_name, publicNo: row.target_no },
      refKind: row.ref_kind,
      content:
        row.ref_kind === null || row.ref_id === null
          ? null
          : ((await SOURCES.get(row.ref_kind)?.content(db, row.ref_id)) ?? null),
      note: row.note,
      appealNote: row.appeal_note,
      findings: row.findings,
      status: row.status,
      decision: row.decision,
      action: row.action,
      priors: Number(priors.find((item) => item.target_id === row.target_id)?.count ?? 0),
      createdAt: row.created_at.toISOString(),
    });
  }
  return { items };
}

export async function adminDecideReport(
  deps: Deps,
  actor: AdminActor,
  id: string,
  input: RouteParsed<'adminDecideReport'>['body'],
): Promise<void> {
  const worldId = await playWorld(deps);
  await transact(deps, async (trx) => {
    const row = found(
      await trx
        .selectFrom('reports')
        .selectAll()
        .where('id', '=', id)
        .where('world_id', '=', worldId)
        .forUpdate()
        .executeTakeFirst(),
    );
    // من ما عنده صلاحية الحساس ما يعرف بوجوده.
    if (row.sensitive && !actor.permissions.has('reports.sensitive')) {
      throw new AppError('NOT_FOUND');
    }
    if (row.status !== 'review') throw new AppError('STAGE_PASSED');
    const target: PartyRef = { kind: row.target_kind, id: row.target_id };
    const characterId = await responsible(trx, target);
    const warn = async (text: string) => {
      if (characterId === null) return;
      await notify(trx, deps, {
        worldId,
        characterId,
        eventKey: `report-action:${row.id}:${row.appealed ? 2 : 1}`,
        kind: 'system',
        subject: `${NOTIFIED}: ${text}`,
        link: null,
      });
      await emit(trx, deps, worldId, [{ characterId, types: ['notification', 'profile'] }]);
    };
    let caseId: string | null = null;
    switch (input.action) {
      case 'dismiss':
        break;
      case 'warning':
        await warn(input.note);
        break;
      case 'removal': {
        if (row.ref_kind === null || row.ref_id === null) throw new AppError('VALIDATION');
        const source = SOURCES.get(row.ref_kind);
        await source?.remove(trx, deps, row.ref_id, input.note);
        if (source?.tellsOwner !== true) await warn(`انشال محتوى لك: ${input.note}`);
        break;
      }
      case 'suspension': {
        if (!actor.permissions.has('players.suspend')) throw new AppError('FORBIDDEN');
        if (input.days === undefined || characterId === null) throw new AppError('VALIDATION');
        const player = await trx
          .selectFrom('characters')
          .select('public_no')
          .where('id', '=', characterId)
          .executeTakeFirstOrThrow();
        await warn(`وقف حسابك ${input.days} يوم: ${input.note}`);
        await setPlayerStatus(trx, deps, {
          publicNo: player.public_no,
          status: 'suspended',
          until: new Date(deps.clock.now().getTime() + input.days * DAY),
        });
        break;
      }
      case 'case': {
        // عقوبات القصة لمسار القصة فقط، ومخالفات المنصة لها إجراءاتها.
        if (row.track !== 'world' || input.valueMinor === undefined || characterId === null) {
          throw new AppError('VALIDATION');
        }
        caseId = await prosecute(trx, deps, {
          worldId,
          characterId,
          subjectId: row.id,
          title: REPORT_CATEGORIES[row.category].name,
          statement: input.note,
          valueMinor: BigInt(input.valueMinor),
          findings: [...row.findings, input.note],
        });
        break;
      }
    }
    await conclude(trx, deps, row, {
      status: input.action === 'dismiss' ? 'dismissed' : 'acted',
      action: input.action === 'dismiss' ? 'none' : input.action,
      decision: input.action === 'dismiss' ? input.note : 'اتخذنا الإجراء المناسب حسب الأنظمة',
      caseId,
      decidedBy: actor.adminId,
    });
    await audit(trx, deps, {
      adminId: actor.adminId,
      action: `report.${input.action}`,
      target: `${row.reference} ${row.sensitive ? 'بلاغ حساس' : row.target_name}`,
      reason: input.note,
      details: {
        category: row.category,
        ...(input.days === undefined ? {} : { days: input.days }),
      },
    });
  });
}

export async function adminCases(deps: Deps): Promise<{ items: AdminCaseDto[] }> {
  const rows = await deps.db
    .selectFrom('court_cases')
    .selectAll()
    .where('world_id', '=', await playWorld(deps))
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(100)
    .execute();
  return {
    items: rows.map((row) => ({
      id: row.id,
      reference: row.reference,
      courtName: COURTS[row.court],
      claimName: CLAIMS[row.claim].name,
      title: row.title,
      plaintiff: row.plaintiff_name,
      defendant: row.defendant_name,
      status: row.status,
      currency: row.currency,
      askedMinor: row.asked_minor.toString(),
      awardMinor: row.award_minor?.toString() ?? null,
      paidMinor: row.paid_minor.toString(),
      nextAt: row.next_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
    })),
  };
}
