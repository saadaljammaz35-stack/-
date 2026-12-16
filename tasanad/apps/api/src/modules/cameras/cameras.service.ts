import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import {
  CAMERA_BUCKET_MS,
  CAMERA_OFFLINE_AFTER_MS,
  cameraConnection,
  checkBucket,
  currentReading,
  floorMinute,
  hourlyStats,
  hourProfile,
  isValidLine,
  isValidZone,
  peakHours,
  queueAlertDue,
  riyadhDateOf,
  riyadhMidnight,
  staffingPlan,
  summarizeBuckets,
  type BucketProblem,
  type CameraBucket,
  type CameraLine,
  type CameraSource,
  type CameraStatus,
  type CameraZone,
} from '@tasanad/domain';
import { CONFIG, type AppConfig } from '../../config.js';
import { DbService, many, maybe, one, type Db } from '../../db/db.service.js';
import { AppError, Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import { hmac, randomToken } from '../../common/crypto.js';
import { assertBranchAccess, tenantOf, type AuthContext } from '../../common/auth-context.js';
import { NotificationsService } from '../notifications/notifications.service.js';

/** رمز الربط: ٨ أحرف بدون الأحرف المتشابهة، صالح ٣٠ دقيقة، يُعرض للتاجر مرة واحدة */
const PAIRING_TTL_MS = 30 * 60_000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** فرق الساعة المقبول بين خدمة التحليل والخادم (الدقائق تُحسب بساعة الخدمة) */
export const CAMERA_MAX_CLOCK_SKEW_MS = 2 * 60_000;
/** تنبيه الطابور: مرة كل ٣٠ دقيقة لكل كاميرا كحد أعلى */
const QUEUE_ALERT_COOLDOWN_MIN = 30;
/** تنبيه الانقطاع: رسالة واحدة لكل كاميرا في كل نصف ساعة */
const OFFLINE_ALERT_WINDOW_MS = 30 * 60_000;
const DAY_MS = 86_400_000;

export interface IngestBucket extends CameraBucket {
  cpuMs: number;
}

export interface IngestBody {
  source: CameraSource;
  heartbeat: { at: number; streamUp: boolean; fps: number | null; latencyMs: number | null; droppedFrames: number; reconnects: number };
  buckets: IngestBucket[];
}

interface CamRow {
  id: string;
  tenant_id: string;
  branch_id: string;
  branch_name: string;
  name: string;
  status: CameraStatus;
  queue_zone: number[] | null;
  entry_line: number[] | null;
  source: CameraSource | null;
  stream_up: boolean;
  last_seen_at: Date | null;
  link_state: 'UNKNOWN' | 'ONLINE' | 'OFFLINE';
  pairing_expires_at: Date | null;
  first_paired_at: Date | null;
  paired_at: Date | null;
  paused_at: Date | null;
  revoked_at: Date | null;
  last_fps: number | null;
  last_latency_ms: number | null;
  dropped_frames: number;
  reconnects: number;
  created_at: Date;
  paired: boolean;
}

interface StatRow {
  camera_id?: string;
  bucket_start: Date;
  frames: number;
  people_avg: number;
  people_max: number;
  queue_avg: number | null;
  queue_max: number | null;
  entries: number | null;
  wait_seconds: number | null;
  synthetic?: boolean;
}

const CAM_COLUMNS = `c.id, c.tenant_id, c.branch_id, b.name_ar AS branch_name, c.name, c.status, c.queue_zone, c.entry_line, c.source, c.stream_up,
  c.last_seen_at, c.link_state, c.pairing_expires_at, c.first_paired_at, c.paired_at, c.paused_at, c.revoked_at, c.last_fps, c.last_latency_ms,
  c.dropped_frames, c.reconnects, c.created_at, (c.token_hash IS NOT NULL) AS paired`;

const STAT_COLUMNS = `bucket_start, frames, people_avg, people_max, queue_avg, queue_max, entries, wait_seconds`;

const ms = (d: Date | null) => (d ? new Date(d).getTime() : null);
const zoneOf = (z: number[] | null): CameraZone | null => (z ? { x: z[0]!, y: z[1]!, w: z[2]!, h: z[3]! } : null);
const lineOf = (l: number[] | null): CameraLine | null => (l ? { x1: l[0]!, y1: l[1]!, x2: l[2]!, y2: l[3]! } : null);
const toBucket = (r: StatRow): CameraBucket => ({
  start: new Date(r.bucket_start).getTime(),
  frames: r.frames,
  peopleAvg: r.people_avg,
  peopleMax: r.people_max,
  queueAvg: r.queue_avg,
  queueMax: r.queue_max,
  entries: r.entries,
  waitSeconds: r.wait_seconds,
});
/** الساعة بتوقيت الرياض (للرسائل) */
const riyadhClock = (t: number) => new Date(t + 3 * 3_600_000).toISOString().slice(11, 16);
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export function cameraView(r: CamRow, now: number) {
  const connection = cameraConnection({ status: r.status, lastSeenAt: ms(r.last_seen_at), streamUp: r.stream_up }, now);
  const pairingExpiresAt = r.pairing_expires_at && new Date(r.pairing_expires_at).getTime() > now ? r.pairing_expires_at : null;
  return {
    id: r.id,
    name: r.name,
    branchId: r.branch_id,
    branchName: r.branch_name,
    status: r.status,
    connection,
    // سبب عدم الاتصال: خدمة التحليل تبلغ أن البث مقطوع، أو ما وصلت منها نبضة
    offlineReason: connection === 'OFFLINE' ? (r.stream_up ? 'NO_HEARTBEAT' : 'STREAM_LOST') : null,
    paired: r.paired,
    pairingExpiresAt,
    source: r.source,
    lastSeenAt: r.last_seen_at,
    firstPairedAt: r.first_paired_at,
    pairedAt: r.paired_at,
    pausedAt: r.paused_at,
    revokedAt: r.revoked_at,
    createdAt: r.created_at,
    queueZone: zoneOf(r.queue_zone),
    entryLine: lineOf(r.entry_line),
    metrics: { fps: r.last_fps, latencyMs: r.last_latency_ms, droppedFrames: r.dropped_frames, reconnects: r.reconnects },
  };
}

/**
 * الكاميرات الذكية (القسم ٣٧) — الذكاء الاصطناعي الوحيد في تسنّد.
 *
 * - خدمة التحليل (apps/vision) منفصلة: تقرأ البث المصرح به في الذاكرة وترسل أرقامًا مجمعة لكل دقيقة.
 *   هذا الخادم ما يستقبل صورًا ولا مقاطع أبدًا: مخطط الاستلام صارم ويرفض أي حقل إضافي.
 * - الدقيقة التي ما وصلت أرقامها ما لها سطر: تظهر «لا بيانات» (سيناريو ٢١)، ولا يُعرض رقم «الآن» لكاميرا غير متصلة.
 * - الربط: رمز مؤقت يُعرض للتاجر مرة، وخدمة التحليل تستبدله برمز دائم تُحفظ بصمته فقط.
 */
@Injectable()
export class CamerasService {
  private readonly log = new Logger('Cameras');

  constructor(
    private readonly db: DbService,
    private readonly notifications: NotificationsService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  tokenHash(token: string): Buffer {
    return hmac(this.cfg.deviceTokenPepper, `camera:${token}`);
  }

  private pairingHash(code: string): Buffer {
    return hmac(this.cfg.deviceTokenPepper, `camera-pair:${code}`);
  }

  private newPairingCode() {
    const raw = Array.from({ length: 8 }, () => ALPHABET[randomInt(0, ALPHABET.length)]).join('');
    return { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, hash: this.pairingHash(raw), expiresAt: new Date(Date.now() + PAIRING_TTL_MS) };
  }

  private async event(db: Db, c: { id: string; tenantId: string }, kind: string, opts: { actorId?: string | null; data?: Record<string, unknown>; at?: Date } = {}) {
    await db.query(`INSERT INTO camera_events (tenant_id, camera_id, kind, actor_id, data, at) VALUES ($1,$2,$3,$4,$5,coalesce($6, now()))`, [
      c.tenantId,
      c.id,
      kind,
      opts.actorId ?? null,
      opts.data ? JSON.stringify(opts.data) : null,
      opts.at ?? null,
    ]);
  }

  /** الحد = عدد الكاميرات في الاشتراك الحالي؛ المستخدم = الكاميرات غير المفكوكة (النشطة والموقوفة) */
  private async quota(db: Db, tenantId: string) {
    const sub = await maybe<{ camera_count: number }>(db, `SELECT camera_count FROM subscriptions WHERE tenant_id=$1 AND status NOT IN ('CANCELLED','RETENTION_EXPIRED')`, [tenantId]);
    const used = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM cameras WHERE tenant_id=$1 AND status <> 'REVOKED'`, [tenantId]);
    return { limit: sub?.camera_count ?? 0, used: used.n };
  }

  private async settingsOf(db: Db, tenantId: string) {
    const s = await maybe<{ queue_alert_length: number | null; service_per_staff_hour: number | null }>(
      db,
      `SELECT queue_alert_length, service_per_staff_hour FROM camera_settings WHERE tenant_id=$1`,
      [tenantId],
    );
    return { queueAlertLength: s?.queue_alert_length ?? null, servicePerStaffHour: s?.service_per_staff_hour ?? null };
  }

  private async loadCamera(db: Db, ctx: AuthContext, tenantId: string, id: string, lock = false): Promise<CamRow> {
    const c = await maybe<CamRow>(db, `SELECT ${CAM_COLUMNS} FROM cameras c JOIN branches b ON b.id=c.branch_id WHERE c.tenant_id=$1 AND c.id=$2${lock ? ' FOR UPDATE OF c' : ''}`, [tenantId, id]);
    if (!c) throw Errors.notFound('camera');
    assertBranchAccess(ctx, c.branch_id);
    return c;
  }

  // ───────────── واجهة التاجر ─────────────

  async list(ctx: AuthContext) {
    const tenantId = tenantOf(ctx);
    const now = Date.now();
    const today = riyadhDateOf(now);
    const day0 = riyadhMidnight(today);
    return this.db.tenant(tenantId, async (db) => {
      const rows = await many<CamRow>(
        db,
        `SELECT ${CAM_COLUMNS} FROM cameras c JOIN branches b ON b.id=c.branch_id
         WHERE c.tenant_id=$1 AND ($2::uuid[] IS NULL OR c.branch_id = ANY($2::uuid[]))
         ORDER BY (c.status = 'REVOKED'), b.name_ar, c.created_at`,
        [tenantId, ctx.membership?.branchIds ?? null],
      );
      const todayRows = await many<{ camera_id: string; minutes: number; entries: number | null; entries_n: number; people_max: number | null; synthetic: boolean }>(
        db,
        `SELECT camera_id, count(*)::int AS minutes, sum(entries)::int AS entries, count(entries)::int AS entries_n, max(people_max) AS people_max, bool_or(synthetic) AS synthetic
         FROM camera_stats WHERE tenant_id=$1 AND bucket_start >= $2 AND bucket_start < $3 GROUP BY camera_id`,
        [tenantId, new Date(day0), new Date(day0 + DAY_MS)],
      );
      const latest = await many<StatRow & { camera_id: string }>(
        db,
        `SELECT DISTINCT ON (camera_id) camera_id, ${STAT_COLUMNS} FROM camera_stats
         WHERE tenant_id=$1 AND bucket_start >= $2 ORDER BY camera_id, bucket_start DESC`,
        [tenantId, new Date(now - 10 * 60_000)],
      );
      const todayBy = new Map(todayRows.map((r) => [r.camera_id, r]));
      const latestBy = new Map(latest.map((r) => [r.camera_id, toBucket(r)]));
      const cameras = rows.map((r) => {
        const v = cameraView(r, now);
        const t = todayBy.get(r.id);
        return {
          ...v,
          current: currentReading(latestBy.get(r.id) ?? null, v.connection, now),
          today: t
            ? { minutes: t.minutes, entries: t.entries_n ? t.entries : null, peopleMax: t.people_max, synthetic: t.synthetic }
            : { minutes: 0, entries: null, peopleMax: null, synthetic: false },
        };
      });
      return { date: today, quota: await this.quota(db, tenantId), settings: await this.settingsOf(db, tenantId), cameras };
    });
  }

  async detail(ctx: AuthContext, id: string, date: string | undefined) {
    const tenantId = tenantOf(ctx);
    const now = Date.now();
    const day = date ?? riyadhDateOf(now);
    if (!isDate(day)) throw Errors.badRequest('INVALID_DATE', 'التاريخ غير صحيح', 'Invalid date');
    const day0 = riyadhMidnight(day);
    return this.db.tenant(tenantId, async (db) => {
      const c = await this.loadCamera(db, ctx, tenantId, id);
      const v = cameraView(c, now);
      const rows = await many<StatRow>(
        db,
        `SELECT ${STAT_COLUMNS}, synthetic FROM camera_stats WHERE camera_id=$1 AND bucket_start >= $2 AND bucket_start < $3 ORDER BY bucket_start`,
        [id, new Date(day0), new Date(day0 + DAY_MS)],
      );
      const latest = await maybe<StatRow>(db, `SELECT ${STAT_COLUMNS} FROM camera_stats WHERE camera_id=$1 ORDER BY bucket_start DESC LIMIT 1`, [id]);
      const buckets = rows.map(toBucket);
      const events = await many(
        db,
        `SELECT kind, at, data FROM camera_events WHERE camera_id=$1 AND at >= $2 AND at < $3 ORDER BY at DESC LIMIT 200`,
        [id, new Date(day0), new Date(day0 + DAY_MS)],
      );
      return {
        camera: v,
        date: day,
        hours: hourlyStats(buckets, day),
        summary: summarizeBuckets(buckets),
        synthetic: rows.some((r) => r.synthetic),
        current: currentReading(latest ? toBucket(latest) : null, v.connection, now),
        events,
      };
    });
  }

  /** ساعات الذروة واقتراح عدد الموظفين لكاميرا من آخر `days` يوم. */
  async insights(ctx: AuthContext, id: string, days: number) {
    const tenantId = tenantOf(ctx);
    const now = Date.now();
    return this.db.tenant(tenantId, async (db) => {
      await this.loadCamera(db, ctx, tenantId, id);
      const rows = await many<StatRow>(db, `SELECT ${STAT_COLUMNS}, synthetic FROM camera_stats WHERE camera_id=$1 AND bucket_start >= $2 ORDER BY bucket_start`, [
        id,
        new Date(now - days * DAY_MS),
      ]);
      const profile = hourProfile(rows.map(toBucket));
      const settings = await this.settingsOf(db, tenantId);
      return {
        days,
        minutes: rows.length,
        synthetic: rows.some((r) => r.synthetic),
        profile,
        peaks: peakHours(profile),
        servicePerStaffHour: settings.servicePerStaffHour,
        staffing: settings.servicePerStaffHour ? staffingPlan(profile, settings.servicePerStaffHour) : null,
      };
    });
  }

  /** مقارنة الفروع لفترة: الداخلون مجموع كل الكاميرات (كل باب بكاميرته)، والأعلى والطابور من أعلى كاميرا. */
  async compare(ctx: AuthContext, from: string | undefined, to: string | undefined) {
    const tenantId = tenantOf(ctx);
    const now = Date.now();
    const toDay = to ?? riyadhDateOf(now);
    const fromDay = from ?? riyadhDateOf(riyadhMidnight(toDay) - 6 * DAY_MS);
    if (!isDate(fromDay) || !isDate(toDay)) throw Errors.badRequest('INVALID_DATE', 'التاريخ غير صحيح', 'Invalid date');
    const start = riyadhMidnight(fromDay);
    const end = riyadhMidnight(toDay) + DAY_MS;
    if (end <= start || end - start > 31 * DAY_MS) throw Errors.badRequest('INVALID_RANGE', 'الفترة لازم تكون من يوم إلى ٣١ يوم', 'The range must be 1 to 31 days');
    return this.db.tenant(tenantId, async (db) => {
      const branches = await many(
        db,
        `SELECT c.branch_id AS "branchId", b.name_ar AS "branchName",
                count(DISTINCT c.id) FILTER (WHERE c.status <> 'REVOKED')::int AS cameras,
                count(s.camera_id)::int AS minutes,
                CASE WHEN count(s.entries) > 0 THEN sum(s.entries)::int END AS entries,
                max(s.people_max) AS "peopleMax",
                max(s.queue_max) AS "queueMax",
                round(avg(s.wait_seconds))::int AS "waitSeconds",
                coalesce(bool_or(s.synthetic), false) AS synthetic
         FROM cameras c JOIN branches b ON b.id=c.branch_id
         LEFT JOIN camera_stats s ON s.camera_id=c.id AND s.bucket_start >= $2 AND s.bucket_start < $3
         WHERE c.tenant_id=$1 AND ($4::uuid[] IS NULL OR c.branch_id = ANY($4::uuid[]))
         GROUP BY c.branch_id, b.name_ar ORDER BY b.name_ar`,
        [tenantId, new Date(start), new Date(end), ctx.membership?.branchIds ?? null],
      );
      return { from: fromDay, to: toDay, branches };
    });
  }

  async create(ctx: AuthContext, input: { branchId: string; name: string }) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    return this.db.tenant(tenantId, async (db) => {
      // حد الاشتراك: طلبان متزامنان ما يتجاوزانه
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 17))`, [`cameras:${tenantId}`]);
      const b = await maybe(db, `SELECT 1 FROM branches WHERE tenant_id=$1 AND id=$2`, [tenantId, input.branchId]);
      if (!b) throw Errors.notFound('branch');
      const q = await this.quota(db, tenantId);
      if (q.used >= q.limit) {
        throw Errors.conflict(
          'CAMERA_LIMIT_REACHED',
          q.limit ? `اشتراكك يشمل ${q.limit} كاميرا وكلها مستخدمة. فك ربط كاميرا أو أضف كاميرات من إدارة الاشتراك` : 'اشتراكك ما يشمل كاميرات. تقدر تضيفها من إدارة الاشتراك',
          `Your subscription includes ${q.limit} camera(s) and all are in use`,
          q,
        );
      }
      const p = this.newPairingCode();
      const c = await one<{ id: string }>(
        db,
        `INSERT INTO cameras (tenant_id, branch_id, name, pairing_hash, pairing_expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [tenantId, input.branchId, input.name, p.hash, p.expiresAt, ctx.userId],
      );
      const ref = { id: c.id, tenantId };
      await this.event(db, ref, 'CREATED', { actorId: ctx.userId });
      await this.event(db, ref, 'PAIRING_CODE', { actorId: ctx.userId });
      await audit(db, ctx, { tenantId, action: 'camera.created', entityType: 'camera', entityId: c.id, after: { branchId: input.branchId, name: input.name } });
      const row = await this.loadCamera(db, ctx, tenantId, c.id);
      return { camera: cameraView(row, Date.now()), pairing: { code: p.code, expiresAt: p.expiresAt } };
    });
  }

  /** رمز ربط جديد (مثلًا عند تغيير جهاز خدمة التحليل). الرمز الحالي يبقى يعمل لين يُستخدم الجديد. */
  async newPairing(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const c = await this.loadCamera(db, ctx, tenantId, id, true);
      if (c.status === 'REVOKED') throw Errors.conflict('CAMERA_REVOKED', 'هذي الكاميرا مفكوك ربطها', 'This camera was unlinked');
      const p = this.newPairingCode();
      await db.query(`UPDATE cameras SET pairing_hash=$2, pairing_expires_at=$3 WHERE id=$1`, [id, p.hash, p.expiresAt]);
      await this.event(db, { id, tenantId }, 'PAIRING_CODE', { actorId: ctx.userId });
      await audit(db, ctx, { tenantId, action: 'camera.pairing_code', entityType: 'camera', entityId: id });
      return { code: p.code, expiresAt: p.expiresAt };
    });
  }

  async update(ctx: AuthContext, id: string, input: { name?: string; queueZone?: CameraZone | null; entryLine?: CameraLine | null }) {
    const tenantId = tenantOf(ctx);
    if (input.queueZone && !isValidZone(input.queueZone)) throw Errors.badRequest('INVALID_ZONE', 'منطقة الطابور غير صحيحة: لازم تكون داخل الصورة وما تقل عن ٥٪', 'Invalid queue zone');
    if (input.entryLine && !isValidLine(input.entryLine)) throw Errors.badRequest('INVALID_LINE', 'خط الدخول غير صحيح: لازم يكون داخل الصورة وطوله ٥٪ على الأقل', 'Invalid entry line');
    return this.db.tenant(tenantId, async (db) => {
      const c = await this.loadCamera(db, ctx, tenantId, id, true);
      if (c.status === 'REVOKED') throw Errors.conflict('CAMERA_REVOKED', 'هذي الكاميرا مفكوك ربطها', 'This camera was unlinked');
      const zone = input.queueZone === undefined ? c.queue_zone : input.queueZone && [input.queueZone.x, input.queueZone.y, input.queueZone.w, input.queueZone.h];
      const line = input.entryLine === undefined ? c.entry_line : input.entryLine && [input.entryLine.x1, input.entryLine.y1, input.entryLine.x2, input.entryLine.y2];
      await db.query(`UPDATE cameras SET name=$2, queue_zone=$3, entry_line=$4 WHERE id=$1`, [id, input.name ?? c.name, zone, line]);
      const changed = { name: input.name !== undefined, queueZone: input.queueZone !== undefined, entryLine: input.entryLine !== undefined };
      await this.event(db, { id, tenantId }, 'UPDATED', { actorId: ctx.userId, data: changed });
      await audit(db, ctx, { tenantId, action: 'camera.updated', entityType: 'camera', entityId: id, before: { name: c.name, queueZone: c.queue_zone, entryLine: c.entry_line }, after: { name: input.name ?? c.name, queueZone: zone, entryLine: line } });
      return cameraView(await this.loadCamera(db, ctx, tenantId, id), Date.now());
    });
  }

  /** إيقاف التحليل: خدمة التحليل تتوقف عن قراءة البث (ترجع لها ANALYSIS_PAUSED) وما تُقبل أرقام. */
  async pause(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const c = await this.loadCamera(db, ctx, tenantId, id, true);
      if (c.status === 'REVOKED') throw Errors.conflict('CAMERA_REVOKED', 'هذي الكاميرا مفكوك ربطها', 'This camera was unlinked');
      if (c.status === 'ACTIVE') {
        await db.query(`UPDATE cameras SET status='PAUSED', paused_at=now(), stream_up=false, link_state='UNKNOWN' WHERE id=$1`, [id]);
        await this.event(db, { id, tenantId }, 'PAUSED', { actorId: ctx.userId });
        await audit(db, ctx, { tenantId, action: 'camera.paused', entityType: 'camera', entityId: id });
      }
      return cameraView(await this.loadCamera(db, ctx, tenantId, id), Date.now());
    });
  }

  /** استئناف التحليل: الحالة «بانتظار الاتصال» لين توصل أول نبضة من خدمة التحليل. */
  async resume(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const c = await this.loadCamera(db, ctx, tenantId, id, true);
      if (c.status === 'REVOKED') throw Errors.conflict('CAMERA_REVOKED', 'هذي الكاميرا مفكوك ربطها', 'This camera was unlinked');
      if (c.status === 'PAUSED') {
        await db.query(`UPDATE cameras SET status='ACTIVE', paused_at=NULL, last_seen_at=NULL, stream_up=false, link_state='UNKNOWN' WHERE id=$1`, [id]);
        await this.event(db, { id, tenantId }, 'RESUMED', { actorId: ctx.userId });
        await audit(db, ctx, { tenantId, action: 'camera.resumed', entityType: 'camera', entityId: id });
      }
      return cameraView(await this.loadCamera(db, ctx, tenantId, id), Date.now());
    });
  }

  /** فك الربط: يمسح بصمة الرمز (يتوقف فورًا) ويحرر مكانها في الاشتراك. الأرقام السابقة تبقى للتقارير. */
  async revoke(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const c = await this.loadCamera(db, ctx, tenantId, id, true);
      if (c.status !== 'REVOKED') {
        await db.query(
          `UPDATE cameras SET status='REVOKED', revoked_at=now(), paused_at=NULL, token_hash=NULL, pairing_hash=NULL, pairing_expires_at=NULL, stream_up=false, link_state='UNKNOWN' WHERE id=$1`,
          [id],
        );
        await this.event(db, { id, tenantId }, 'REVOKED', { actorId: ctx.userId });
        await audit(db, ctx, { tenantId, action: 'camera.revoked', entityType: 'camera', entityId: id });
      }
      return { revoked: true };
    });
  }

  async saveSettings(ctx: AuthContext, input: { queueAlertLength: number | null; servicePerStaffHour: number | null }) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      await db.query(
        `INSERT INTO camera_settings (tenant_id, queue_alert_length, service_per_staff_hour, updated_by) VALUES ($1,$2,$3,$4)
         ON CONFLICT (tenant_id) DO UPDATE SET queue_alert_length=EXCLUDED.queue_alert_length, service_per_staff_hour=EXCLUDED.service_per_staff_hour, updated_by=EXCLUDED.updated_by`,
        [tenantId, input.queueAlertLength, input.servicePerStaffHour, ctx.userId],
      );
      await audit(db, ctx, { tenantId, action: 'camera.settings_updated', entityType: 'tenant', entityId: tenantId, after: input });
      return this.settingsOf(db, tenantId);
    });
  }

  // ───────────── خدمة التحليل ─────────────

  /** خدمة التحليل تستبدل رمز الربط برمز دائم. الرمز السابق للكاميرا (إن وجد) يتوقف. */
  async pair(code: string) {
    const raw = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z0-9]{8}$/.test(raw)) throw Errors.badRequest('INVALID_CODE', 'رمز الربط غير صحيح', 'Invalid pairing code');
    return this.db.platform(async (db) => {
      const c = await maybe<{ id: string; tenant_id: string; name: string; branch_name: string; pairing_expires_at: Date; status: CameraStatus; tenant_status: string; queue_zone: number[] | null; entry_line: number[] | null }>(
        db,
        `SELECT c.id, c.tenant_id, c.name, b.name_ar AS branch_name, c.pairing_expires_at, c.status, t.status AS tenant_status, c.queue_zone, c.entry_line
         FROM cameras c JOIN branches b ON b.id=c.branch_id JOIN tenants t ON t.id=c.tenant_id
         WHERE c.pairing_hash=$1 AND c.status <> 'REVOKED' FOR UPDATE OF c`,
        [this.pairingHash(raw)],
      );
      if (!c || new Date(c.pairing_expires_at).getTime() < Date.now()) throw Errors.badRequest('INVALID_CODE', 'رمز الربط غير صحيح أو منتهي', 'Invalid or expired pairing code');
      if (!['ACTIVE', 'GRACE'].includes(c.tenant_status)) throw Errors.tenantInactive(c.tenant_status);
      const token = randomToken(32);
      await db.query(
        `UPDATE cameras SET token_hash=$2, pairing_hash=NULL, pairing_expires_at=NULL, paired_at=now(), first_paired_at=coalesce(first_paired_at, now()),
                last_seen_at=NULL, stream_up=false, link_state='UNKNOWN' WHERE id=$1`,
        [c.id, this.tokenHash(token)],
      );
      await this.event(db, { id: c.id, tenantId: c.tenant_id }, 'PAIRED');
      await audit(db, null, { tenantId: c.tenant_id, action: 'camera.paired', entityType: 'camera', entityId: c.id });
      return {
        cameraId: c.id,
        token,
        name: c.name,
        branchName: c.branch_name,
        config: { status: c.status, queueZone: zoneOf(c.queue_zone), entryLine: lineOf(c.entry_line), bucketSeconds: CAMERA_BUCKET_MS / 1000 },
      };
    });
  }

  private async agentCamera(db: Db, token: string) {
    const c = await maybe<{
      id: string;
      tenant_id: string;
      branch_name: string;
      name: string;
      status: CameraStatus;
      link_state: 'UNKNOWN' | 'ONLINE' | 'OFFLINE';
      first_paired_at: Date;
      queue_zone: number[] | null;
      entry_line: number[] | null;
      tenant_status: string;
    }>(
      db,
      `SELECT c.id, c.tenant_id, b.name_ar AS branch_name, c.name, c.status, c.link_state, c.first_paired_at, c.queue_zone, c.entry_line, t.status AS tenant_status
       FROM cameras c JOIN tenants t ON t.id=c.tenant_id JOIN branches b ON b.id=c.branch_id
       WHERE c.token_hash=$1 FOR UPDATE OF c`,
      [this.tokenHash(token)],
    );
    if (!c) throw Errors.unauthenticated();
    if (!['ACTIVE', 'GRACE'].includes(c.tenant_status)) throw Errors.tenantInactive(c.tenant_status);
    return c;
  }

  /** إعدادات الكاميرا لخدمة التحليل (تستعلم عنها وقت الإيقاف لتعرف متى تستأنف). */
  async agentConfig(token: string) {
    return this.db.platform(async (db) => {
      const c = await this.agentCamera(db, token);
      return { cameraId: c.id, status: c.status, queueZone: zoneOf(c.queue_zone), entryLine: lineOf(c.entry_line), bucketSeconds: CAMERA_BUCKET_MS / 1000 };
    });
  }

  /**
   * نبضة + أرقام الدقائق المنتهية. كل دقيقة تُفحص (انتهت، بعد أول ربط، ما هي أقدم من ٢٤ ساعة، أرقامها متسقة)؛
   * المرفوضة ترجع بسببها ولا تُحفظ، والمكررة (إعادة إرسال بعد انقطاع الشبكة) تُتجاهل.
   */
  async ingest(token: string, body: IngestBody) {
    const now = Date.now();
    if (body.source === 'SYNTHETIC' && this.cfg.env === 'production') {
      throw Errors.badRequest('SYNTHETIC_NOT_ALLOWED', 'المشهد الاصطناعي للتجربة فقط وممنوع في الإنتاج', 'Synthetic input is not allowed in production');
    }
    if (Math.abs(body.heartbeat.at - now) > CAMERA_MAX_CLOCK_SKEW_MS) {
      throw Errors.badRequest('CLOCK_SKEW', 'ساعة جهاز التحليل مختلفة عن الخادم، اضبطها', 'The analysis host clock differs from the server', { serverTime: now });
    }
    return this.db.platform(async (db) => {
      const c = await this.agentCamera(db, token);
      if (c.status === 'PAUSED') throw Errors.conflict('ANALYSIS_PAUSED', 'صاحب المنشأة أوقف التحليل لهذي الكاميرا', 'Analysis is paused for this camera');
      const ref = { id: c.id, tenantId: c.tenant_id };
      const hb = body.heartbeat;
      const linkState = hb.streamUp ? 'ONLINE' : 'OFFLINE';
      await db.query(
        `UPDATE cameras SET last_seen_at=now(), stream_up=$2, source=$3, last_fps=$4, last_latency_ms=$5, dropped_frames=$6, reconnects=$7, link_state=$8 WHERE id=$1`,
        [c.id, hb.streamUp, body.source, hb.fps, hb.latencyMs, hb.droppedFrames, hb.reconnects, linkState],
      );
      if (hb.streamUp && c.link_state !== 'ONLINE') await this.event(db, ref, 'ONLINE');
      if (!hb.streamUp && c.link_state !== 'OFFLINE') {
        await this.event(db, ref, 'STREAM_LOST');
        // تنبيه فقط إذا كانت متصلة قبلها (ما ننبه وقت التركيب)
        if (c.link_state === 'ONLINE') await this.offlineAlert(db, { ...ref, name: c.name, branchName: c.branch_name }, now);
      }

      const firstPairedAt = new Date(c.first_paired_at).getTime();
      const valid: IngestBucket[] = [];
      const rejected: { start: number; problem: BucketProblem }[] = [];
      for (const b of body.buckets) {
        const problem = checkBucket(b, { now, firstPairedAt });
        if (problem) rejected.push({ start: b.start, problem });
        else valid.push(b);
      }
      let accepted = 0;
      if (valid.length) {
        const r = await db.query(
          `INSERT INTO camera_stats (tenant_id, camera_id, bucket_start, frames, people_avg, people_max, queue_avg, queue_max, entries, wait_seconds, cpu_ms, synthetic)
           SELECT $1, $2, to_timestamp(u.s / 1000.0), u.f, u.pa, u.pm, u.qa, u.qm, u.e, u.w, u.cpu, $3
           FROM unnest($4::bigint[], $5::int[], $6::numeric[], $7::int[], $8::numeric[], $9::int[], $10::int[], $11::int[], $12::int[]) AS u(s, f, pa, pm, qa, qm, e, w, cpu)
           ON CONFLICT (camera_id, bucket_start) DO NOTHING`,
          [
            c.tenant_id,
            c.id,
            body.source === 'SYNTHETIC',
            valid.map((b) => b.start),
            valid.map((b) => b.frames),
            valid.map((b) => b.peopleAvg),
            valid.map((b) => b.peopleMax),
            valid.map((b) => b.queueAvg),
            valid.map((b) => b.queueMax),
            valid.map((b) => b.entries),
            valid.map((b) => b.waitSeconds),
            valid.map((b) => b.cpuMs),
          ],
        );
        accepted = r.rowCount ?? 0;
      }
      if (accepted > 0) await this.checkQueueAlert(db, { ...ref, name: c.name, branchName: c.branch_name }, now);
      return {
        accepted,
        duplicates: valid.length - accepted,
        rejected,
        config: { status: c.status, queueZone: zoneOf(c.queue_zone), entryLine: lineOf(c.entry_line) },
      };
    });
  }

  private async ownerPhone(db: Db, tenantId: string): Promise<string | null> {
    const r = await maybe<{ phone: string | null }>(db, `SELECT u.phone FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=$1`, [tenantId]);
    return r?.phone ?? null;
  }

  private async offlineAlert(db: Db, c: { id: string; tenantId: string; name: string; branchName: string }, now: number) {
    const phone = await this.ownerPhone(db, c.tenantId);
    if (!phone) return;
    await this.notifications.enqueue(db, {
      tenantId: c.tenantId,
      channel: 'WHATSAPP',
      recipient: phone,
      template: 'CAMERA_OFFLINE',
      payload: { camera: c.name, branch: c.branchName, time: riyadhClock(now) },
      dedupeKey: `camera-offline:${c.id}:${Math.floor(now / OFFLINE_ALERT_WINDOW_MS)}`,
    });
  }

  private async checkQueueAlert(db: Db, c: { id: string; tenantId: string; name: string; branchName: string }, now: number) {
    const s = await maybe<{ queue_alert_length: number | null }>(db, `SELECT queue_alert_length FROM camera_settings WHERE tenant_id=$1`, [c.tenantId]);
    const threshold = s?.queue_alert_length;
    if (!threshold) return;
    // الدقائق الحديثة فقط: الأرقام المتأخرة (بعد انقطاع الشبكة) ما تطلق تنبيهًا عن وقت مضى
    const recent = await many<{ bucket_start: Date; queue_max: number | null }>(
      db,
      `SELECT bucket_start, queue_max FROM camera_stats WHERE camera_id=$1 AND bucket_start >= $2 ORDER BY bucket_start DESC LIMIT 3`,
      [c.id, new Date(floorMinute(now) - 5 * CAMERA_BUCKET_MS)],
    );
    const series = recent.map((r) => ({ start: new Date(r.bucket_start).getTime(), queueMax: r.queue_max }));
    if (!queueAlertDue(series, threshold)) return;
    const cooling = await maybe(db, `SELECT 1 FROM camera_events WHERE camera_id=$1 AND kind='QUEUE_ALERT' AND at > now() - make_interval(mins => $2)`, [c.id, QUEUE_ALERT_COOLDOWN_MIN]);
    if (cooling) return;
    const queue = Math.min(...series.map((x) => x.queueMax ?? 0));
    await this.event(db, c, 'QUEUE_ALERT', { data: { queue, threshold } });
    const phone = await this.ownerPhone(db, c.tenantId);
    if (!phone) return;
    await this.notifications.enqueue(db, {
      tenantId: c.tenantId,
      channel: 'WHATSAPP',
      recipient: phone,
      template: 'CAMERA_QUEUE_ALERT',
      payload: { camera: c.name, branch: c.branchName, queue, threshold },
      dedupeKey: `camera-queue:${c.id}:${floorMinute(now)}`,
    });
  }

  /**
   * مراقبة الانقطاع (العامل الخلفي كل دقيقة): كاميرا نشطة كانت متصلة وما وصلت نبضتها من ٩٠ ثانية
   * تُسجَّل غير متصلة بحدث NO_HEARTBEAT وتنبيه لصاحب المنشأة. ما يُنشأ أي رقم.
   */
  async monitor(now = new Date()) {
    return this.db.platform(async (db) => {
      const rows = await many<{ id: string; tenant_id: string; name: string; branch_name: string; last_seen_at: Date }>(
        db,
        `UPDATE cameras c SET link_state='OFFLINE' FROM branches b
         WHERE b.id=c.branch_id AND c.status='ACTIVE' AND c.link_state='ONLINE' AND c.last_seen_at < $1
         RETURNING c.id, c.tenant_id, c.name, b.name_ar AS branch_name, c.last_seen_at`,
        [new Date(now.getTime() - CAMERA_OFFLINE_AFTER_MS)],
      );
      for (const r of rows) {
        const ref = { id: r.id, tenantId: r.tenant_id };
        await this.event(db, ref, 'NO_HEARTBEAT', { at: now, data: { lastSeenAt: new Date(r.last_seen_at).toISOString() } });
        await this.offlineAlert(db, { ...ref, name: r.name, branchName: r.branch_name }, now.getTime());
      }
      if (rows.length) this.log.warn(`cameras offline (no heartbeat): ${rows.length}`);
      return { offline: rows.length };
    });
  }

  // ───────────── لوحة المؤسس ─────────────

  /** استخدام خدمة التحليل (لقياس التكلفة): آخر ٢٤ ساعة، مفصول بين المشهد الاصطناعي والبث الحقيقي. */
  async osUsage() {
    return this.db.platform(async (db) => {
      const counts = await one(
        db,
        `SELECT count(*) FILTER (WHERE c.status='ACTIVE')::int AS active, count(*) FILTER (WHERE c.status='PAUSED')::int AS paused,
                count(*) FILTER (WHERE c.status='REVOKED')::int AS revoked,
                count(*) FILTER (WHERE c.status='ACTIVE' AND c.stream_up AND c.last_seen_at > now() - interval '90 seconds')::int AS online,
                round(avg(c.last_latency_ms) FILTER (WHERE c.status='ACTIVE' AND c.last_seen_at > now() - interval '1 hour'))::int AS "avgLatencyMs"
         FROM cameras c`,
      );
      const usage = await many(
        db,
        `SELECT synthetic, count(DISTINCT camera_id)::int AS cameras, count(*)::int AS minutes, coalesce(sum(frames),0)::bigint AS frames, coalesce(sum(cpu_ms),0)::bigint AS "cpuMs"
         FROM camera_stats WHERE received_at > now() - interval '24 hours' GROUP BY synthetic ORDER BY synthetic`,
      );
      return { counts, usage };
    });
  }
}

export function isPayloadTooLarge(size: number | undefined, limit: number): AppError | null {
  return size !== undefined && size > limit ? new AppError(413, 'PAYLOAD_TOO_LARGE', 'حجم الطلب أكبر من المسموح', 'Request body too large') : null;
}
