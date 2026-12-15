import { Inject, Injectable } from '@nestjs/common';
import {
  BOOKING_LIMITS,
  DEFAULT_BOOKING_SETTINGS,
  addDaysToDate,
  branchHoursToIntervals,
  checkBookingAction,
  computeSlots,
  dayWindows,
  fitsWindows,
  isAlignedSlot,
  mergeIntervals,
  orderResourceCandidates,
  reminderAt,
  riyadhDateOf,
  riyadhMidnight,
  unionSlots,
  type BookingAction,
  type BookingSettings,
  type BookingStatus,
  type Interval,
  type WeeklyInterval,
} from '@tasanad/domain';
import { CONFIG, type AppConfig } from '../../config.js';
import { DbService, isUniqueViolation, many, maybe, one, type Db } from '../../db/db.service.js';
import { AppError, Errors } from '../../common/errors.js';
import { audit, emitEvent } from '../../common/audit.js';
import { normalizeSaudiPhone, randomToken, sha256Hex, stableStringify } from '../../common/crypto.js';
import { assertBranchAccess, tenantOf, type AuthContext } from '../../common/auth-context.js';
import { searchPatterns } from '../../common/search.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { loadBranch, upsertCustomer } from '../orders/order-engine.js';

const MINUTE = 60_000;

export interface CreateBookingInput {
  /** معرف من الصفحة: إعادة الإرسال ترجع نفس الحجز */
  id: string;
  branchId: string;
  serviceId: string;
  /** null = «أي موظف» */
  resourceId: string | null;
  startsAt: string;
  customer: { name: string; phone?: string | null; marketingConsent?: boolean };
  notes?: string | null;
  internalNote?: string | null;
  /** للموظف فقط: تسجيل موعد خارج أوقات العمل (التداخل يبقى ممنوعًا) */
  allowOutsideHours?: boolean;
}

export interface RescheduleInput {
  startsAt: string;
  resourceId?: string | null;
  allowOutsideHours?: boolean;
}

export interface ResourceInput {
  branchId: string;
  nameAr: string;
  nameEn?: string | null;
  onlineBookable: boolean;
  active: boolean;
  sort?: number;
  serviceIds: string[];
  /** null = أوقات الفرع */
  hours: { weekday: number; startMin: number; endMin: number }[] | null;
}

interface ResourceRow {
  id: string;
  branch_id: string;
  name_ar: string;
  name_en: string | null;
  custom_hours: boolean;
  online_bookable: boolean;
  active: boolean;
  sort: number;
}

interface ServiceRow {
  id: string;
  name_ar: string;
  name_en: string | null;
  duration_minutes: number;
  price: number;
}

interface BookingRow {
  id: string;
  tenant_id: string;
  branch_id: string;
  booking_no: string;
  status: BookingStatus;
  source: 'ONLINE' | 'STAFF';
  product_id: string;
  service_name_ar: string;
  service_name_en: string | null;
  duration_minutes: number;
  resource_id: string;
  customer_name: string;
  customer_phone: string | null;
  starts_at: Date;
  ends_at: Date;
  manage_token: string;
  rescheduled_count: number;
}

type Actor = { kind: 'STAFF'; ctx: AuthContext } | { kind: 'ONLINE' };

const BOOKING_ERRORS = {
  conflict: () =>
    Errors.conflict('BOOKING_CONFLICT', 'هذا الموعد انحجز للتو، اختر وقتًا ثانيًا', 'This time was just booked, please pick another one'),
  outsideHours: () =>
    Errors.conflict('OUTSIDE_HOURS', 'الوقت خارج أوقات عمل الموظف', 'This time is outside the staff member’s working hours'),
  blockConflict: () =>
    Errors.conflict('BLOCK_CONFLICT', 'فيه حجوزات في هذي الفترة، انقلها أو ألغها أول', 'There are bookings in this period; move or cancel them first'),
  disabled: () => Errors.conflict('BOOKING_DISABLED', 'الحجز من المتجر غير متاح حاليًا', 'Online booking is not available right now'),
};

/** قيد منع التداخل في قاعدة البيانات */
function isOverlap(e: unknown): boolean {
  const err = e as { code?: string; constraint?: string };
  return err?.code === '23P01' && err.constraint === 'booking_allocations_no_overlap';
}

function actionError(code: string): AppError {
  switch (code) {
    case 'TOO_EARLY':
      return Errors.conflict('TOO_EARLY', 'بدري، الموعد ما قرب', 'It is too early for this booking');
    case 'NOT_STARTED':
      return Errors.conflict('NOT_STARTED', 'الموعد ما بدأ للحين', 'The appointment has not started yet');
    case 'CANCEL_WINDOW_CLOSED':
      return Errors.conflict('CANCEL_WINDOW_CLOSED', 'فات وقت الإلغاء من الرابط، تواصل مع المحل', 'It is too late to cancel online; please contact the business');
    case 'ALREADY_CHECKED_IN':
      return Errors.conflict('ALREADY_CHECKED_IN', 'العميل حاضر، ما يمكن هذا الإجراء', 'The customer has already checked in');
    default:
      return Errors.conflict('BOOKING_CLOSED', 'الحجز منتهي أو ملغي', 'This booking is closed');
  }
}

/** صيغة الموعد في الرسائل */
function formatWhen(ms: number): { ar: string; en: string } {
  const ar = new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { timeZone: 'Asia/Riyadh', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(ms);
  const en = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ms);
  return { ar, en };
}

const BOOKING_COLUMNS = `bk.id, bk.booking_no AS "bookingNo", bk.status, bk.source, bk.branch_id AS "branchId", b.name_ar AS "branchName",
  bk.product_id AS "serviceId", bk.service_name_ar AS "serviceNameAr", bk.service_name_en AS "serviceNameEn", bk.duration_minutes AS "durationMinutes", bk.price,
  bk.resource_id AS "resourceId", r.name_ar AS "resourceNameAr", r.name_en AS "resourceNameEn", bk.any_resource AS "anyResource",
  bk.customer_name AS "customerName", bk.customer_phone AS "customerPhone", bk.notes, bk.internal_note AS "internalNote",
  bk.starts_at AS "startsAt", bk.ends_at AS "endsAt", bk.outside_hours AS "outsideHours", bk.rescheduled_count AS "rescheduledCount",
  bk.checked_in_at AS "checkedInAt", bk.completed_at AS "completedAt", bk.no_show_at AS "noShowAt",
  bk.cancelled_at AS "cancelledAt", bk.cancelled_by_type AS "cancelledByType", bk.cancel_reason AS "cancelReason", bk.created_at AS "createdAt"`;

/**
 * الحجوزات والمواعيد.
 * منع الحجز المزدوج مفروض في قاعدة البيانات (قيد EXCLUDE على booking_allocations)؛ فحوص الكود هنا
 * لأوقات العمل وسياسة الحجز ورسائل واضحة فقط.
 */
@Injectable()
export class BookingsService {
  constructor(
    private readonly db: DbService,
    private readonly notifications: NotificationsService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  private manageLink(token: string): string {
    return `${this.cfg.webOrigin}/booking/${token}`;
  }

  // ─────────────── الإعدادات ───────────────

  async loadSettings(db: Db, tenantId: string): Promise<BookingSettings> {
    const s = await maybe<BookingSettings>(
      db,
      `SELECT online_enabled AS "onlineEnabled", slot_interval_min AS "slotIntervalMin", min_lead_min AS "minLeadMin", max_days_ahead AS "maxDaysAhead",
              cancel_cutoff_min AS "cancelCutoffMin", reminder_min AS "reminderMin" FROM booking_settings WHERE tenant_id=$1`,
      [tenantId],
    );
    return s ?? DEFAULT_BOOKING_SETTINGS;
  }

  getSettings(ctx: AuthContext) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) => this.loadSettings(db, tenantId));
  }

  async updateSettings(ctx: AuthContext, input: BookingSettings) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const before = await this.loadSettings(db, tenantId);
      await db.query(
        `INSERT INTO booking_settings (tenant_id, online_enabled, slot_interval_min, min_lead_min, max_days_ahead, cancel_cutoff_min, reminder_min, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (tenant_id) DO UPDATE SET online_enabled=EXCLUDED.online_enabled, slot_interval_min=EXCLUDED.slot_interval_min, min_lead_min=EXCLUDED.min_lead_min,
           max_days_ahead=EXCLUDED.max_days_ahead, cancel_cutoff_min=EXCLUDED.cancel_cutoff_min, reminder_min=EXCLUDED.reminder_min, updated_by=EXCLUDED.updated_by`,
        [tenantId, input.onlineEnabled, input.slotIntervalMin, input.minLeadMin, input.maxDaysAhead, input.cancelCutoffMin, input.reminderMin, ctx.userId],
      );
      await audit(db, ctx, { tenantId, action: 'booking.settings', entityType: 'booking_settings', entityId: tenantId, before, after: input });
      return this.loadSettings(db, tenantId);
    });
  }

  // ─────────────── الخدمات والموارد ───────────────

  /** الخدمات القابلة للحجز في الفرع: منتج من نوع خدمة، فعّال، له مدة، ومتاح في الفرع (بسعر الفرع). */
  private async services(db: Db, tenantId: string, branchId: string, ids?: string[]): Promise<ServiceRow[]> {
    return many<ServiceRow>(
      db,
      `SELECT p.id, p.name_ar, p.name_en, p.duration_minutes, coalesce(bp.price_override, p.price) AS price
       FROM products p LEFT JOIN branch_products bp ON bp.product_id=p.id AND bp.branch_id=$2
       WHERE p.tenant_id=$1 AND p.active AND p.kind='SERVICE' AND p.duration_minutes BETWEEN $3 AND $4 AND coalesce(bp.available, true)
         AND ($5::uuid[] IS NULL OR p.id = ANY($5))
       ORDER BY p.sort, p.name_ar`,
      [tenantId, branchId, BOOKING_LIMITS.minDurationMin, BOOKING_LIMITS.maxDurationMin, ids ?? null],
    );
  }

  private async loadService(db: Db, tenantId: string, branchId: string, serviceId: string): Promise<ServiceRow> {
    const s = (await this.services(db, tenantId, branchId, [serviceId]))[0];
    if (!s) throw Errors.badRequest('SERVICE_NOT_BOOKABLE', 'الخدمة غير متاحة للحجز في هذا الفرع', 'This service cannot be booked at this branch');
    return s;
  }

  private async weeklyIntervals(db: Db, r: Pick<ResourceRow, 'id' | 'branch_id' | 'custom_hours'>): Promise<WeeklyInterval[]> {
    if (r.custom_hours) {
      return many<WeeklyInterval>(db, `SELECT weekday, start_min AS "startMin", end_min AS "endMin" FROM booking_resource_hours WHERE resource_id=$1`, [r.id]);
    }
    const hours = await many<{ weekday: number; opensAt: string | null; closesAt: string | null; closed: boolean }>(
      db,
      `SELECT weekday, to_char(opens_at,'HH24:MI') AS "opensAt", to_char(closes_at,'HH24:MI') AS "closesAt", closed FROM branch_hours WHERE branch_id=$1`,
      [r.branch_id],
    );
    return branchHoursToIntervals(hours);
  }

  /** فترات العمل لليوم المحلي، مع امتداد اليوم التالي (لموعد يعبر منتصف الليل في فرع يسهر). */
  private async windowsFor(db: Db, r: Pick<ResourceRow, 'id' | 'branch_id' | 'custom_hours'>, date: string): Promise<Interval[]> {
    const weekly = await this.weeklyIntervals(db, r);
    return mergeIntervals([...dayWindows(date, weekly), ...dayWindows(addDaysToDate(date, 1), weekly)]);
  }

  private async busyFor(db: Db, tenantId: string, resourceIds: string[], from: number, to: number): Promise<Map<string, Interval[]>> {
    const rows = await many<{ resource_id: string; starts_at: Date; ends_at: Date }>(
      db,
      `SELECT resource_id, starts_at, ends_at FROM booking_allocations
       WHERE tenant_id=$1 AND resource_id = ANY($2) AND released_at IS NULL AND starts_at < $4 AND ends_at > $3`,
      [tenantId, resourceIds, new Date(from), new Date(to)],
    );
    const map = new Map<string, Interval[]>();
    for (const r of rows) {
      const list = map.get(r.resource_id) ?? [];
      list.push({ start: r.starts_at.getTime(), end: r.ends_at.getTime() });
      map.set(r.resource_id, list);
    }
    return map;
  }

  /** الموظفون الذين يقدّمون الخدمة في الفرع (المتجر: الظاهرون للعملاء فقط). */
  private async candidates(db: Db, tenantId: string, branchId: string, serviceId: string, opts: { online: boolean; resourceId: string | null }): Promise<ResourceRow[]> {
    return many<ResourceRow>(
      db,
      `SELECT r.id, r.branch_id, r.name_ar, r.name_en, r.custom_hours, r.online_bookable, r.active, r.sort
       FROM booking_resources r JOIN booking_resource_services s ON s.resource_id=r.id AND s.product_id=$3
       WHERE r.tenant_id=$1 AND r.branch_id=$2 AND r.active AND (NOT $4 OR r.online_bookable) AND ($5::uuid IS NULL OR r.id=$5)
       ORDER BY r.sort, r.name_ar`,
      [tenantId, branchId, serviceId, opts.online, opts.resourceId],
    );
  }

  async listResources(ctx: AuthContext, branchId: string | null) {
    const tenantId = tenantOf(ctx);
    if (branchId) assertBranchAccess(ctx, branchId);
    const allowed = ctx.membership?.branchIds ?? null;
    return this.db.tenant(tenantId, async (db) => {
      const resources = await many<Record<string, unknown> & { id: string; branchId: string; customHours: boolean }>(
        db,
        `SELECT r.id, r.branch_id AS "branchId", b.name_ar AS "branchName", r.name_ar AS "nameAr", r.name_en AS "nameEn", r.custom_hours AS "customHours",
                r.online_bookable AS "onlineBookable", r.active, r.sort,
                coalesce((SELECT json_agg(s.product_id) FROM booking_resource_services s WHERE s.resource_id=r.id), '[]') AS "serviceIds",
                coalesce((SELECT json_agg(json_build_object('weekday', h.weekday, 'startMin', h.start_min, 'endMin', h.end_min) ORDER BY h.weekday, h.start_min)
                          FROM booking_resource_hours h WHERE h.resource_id=r.id), '[]') AS hours,
                coalesce((SELECT json_agg(json_build_object('id', k.id, 'startsAt', k.starts_at, 'endsAt', k.ends_at, 'reason', k.reason) ORDER BY k.starts_at)
                          FROM booking_blocks k WHERE k.resource_id=r.id AND k.removed_at IS NULL AND k.ends_at > now()), '[]') AS blocks,
                (SELECT count(*)::int FROM bookings x WHERE x.resource_id=r.id AND x.status IN ('CONFIRMED','CHECKED_IN') AND x.ends_at > now()) AS "upcomingCount"
         FROM booking_resources r JOIN branches b ON b.id=r.branch_id
         WHERE r.tenant_id=$1 AND ($2::uuid IS NULL OR r.branch_id=$2) AND ($3::uuid[] IS NULL OR r.branch_id = ANY($3))
         ORDER BY b.is_main DESC, b.code, r.active DESC, r.sort, r.name_ar`,
        [tenantId, branchId, allowed],
      );
      const branchIds = branchId ? [branchId] : [...new Set(resources.map((r) => r.branchId))];
      // الخدمات القابلة للحجز لكل فرع (لاختيارها في نموذج الموظف)
      const services: Record<string, unknown[]> = {};
      const branches = await many<{ id: string }>(db, `SELECT id FROM branches WHERE tenant_id=$1 AND status='ACTIVE' AND ($2::uuid[] IS NULL OR id = ANY($2))`, [tenantId, branchId ? branchIds : allowed]);
      for (const b of branches) {
        services[b.id] = (await this.services(db, tenantId, b.id)).map((s) => ({ id: s.id, nameAr: s.name_ar, nameEn: s.name_en, durationMinutes: s.duration_minutes, price: s.price }));
      }
      return { resources, services };
    });
  }

  async saveResource(ctx: AuthContext, id: string | null, input: ResourceInput) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    if (input.hours) {
      for (const h of input.hours) {
        if (h.endMin <= h.startMin) throw Errors.badRequest('INVALID_HOURS', 'نهاية الفترة لازم تكون بعد بدايتها', 'Each period must end after it starts');
      }
    }
    return this.db.tenant(tenantId, async (db) => {
      await loadBranch(db, tenantId, input.branchId);
      const serviceIds = [...new Set(input.serviceIds)];
      if (serviceIds.length) {
        const ok = await this.services(db, tenantId, input.branchId, serviceIds);
        if (ok.length !== serviceIds.length) {
          throw Errors.badRequest('SERVICE_NOT_BOOKABLE', 'بعض الخدمات ما تنفع للحجز (لازم تكون خدمة فعّالة لها مدة)', 'Some services cannot be booked (they must be active services with a duration)');
        }
      }
      let before: Record<string, unknown> | null = null;
      let resourceId: string;
      if (id) {
        const cur = await maybe<ResourceRow>(db, `SELECT * FROM booking_resources WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
        if (!cur) throw Errors.notFound('resource');
        assertBranchAccess(ctx, cur.branch_id);
        if (cur.branch_id !== input.branchId) throw Errors.badRequest('BRANCH_IMMUTABLE', 'ما يمكن نقل الموظف لفرع ثاني من هنا', 'A staff member cannot be moved to another branch here');
        if (cur.active && !input.active) {
          const upcoming = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM bookings WHERE resource_id=$1 AND status IN ('CONFIRMED','CHECKED_IN') AND ends_at > now()`, [id]);
          if (upcoming.n > 0) {
            throw Errors.conflict('HAS_UPCOMING_BOOKINGS', `عنده ${upcoming.n} حجز قادم، انقلها أو ألغها قبل الإيقاف`, `There are ${upcoming.n} upcoming bookings; move or cancel them first`, { count: upcoming.n });
          }
        }
        before = { ...cur };
        await db.query(
          `UPDATE booking_resources SET name_ar=$3, name_en=$4, online_bookable=$5, active=$6, sort=$7, custom_hours=$8 WHERE tenant_id=$1 AND id=$2`,
          [tenantId, id, input.nameAr, input.nameEn ?? null, input.onlineBookable, input.active, input.sort ?? cur.sort, !!input.hours],
        );
        resourceId = id;
      } else {
        const row = await one<{ id: string }>(
          db,
          `INSERT INTO booking_resources (tenant_id, branch_id, name_ar, name_en, online_bookable, active, sort, custom_hours)
           VALUES ($1,$2,$3,$4,$5,$6,coalesce($7, (SELECT coalesce(max(sort),0)+1 FROM booking_resources WHERE tenant_id=$1 AND branch_id=$2)),$8) RETURNING id`,
          [tenantId, input.branchId, input.nameAr, input.nameEn ?? null, input.onlineBookable, input.active, input.sort ?? null, !!input.hours],
        );
        resourceId = row.id;
      }
      await db.query(`DELETE FROM booking_resource_services WHERE resource_id=$1`, [resourceId]);
      for (const s of serviceIds) {
        await db.query(`INSERT INTO booking_resource_services (tenant_id, resource_id, product_id) VALUES ($1,$2,$3)`, [tenantId, resourceId, s]);
      }
      await db.query(`DELETE FROM booking_resource_hours WHERE resource_id=$1`, [resourceId]);
      try {
        for (const h of input.hours ?? []) {
          await db.query(`INSERT INTO booking_resource_hours (tenant_id, resource_id, weekday, start_min, end_min) VALUES ($1,$2,$3,$4,$5)`, [tenantId, resourceId, h.weekday, h.startMin, h.endMin]);
        }
      } catch (e) {
        if ((e as { constraint?: string }).constraint === 'booking_resource_hours_no_overlap') {
          throw Errors.badRequest('INVALID_HOURS', 'فيه فترتين متداخلتين في نفس اليوم', 'Two periods overlap on the same day');
        }
        throw e;
      }
      const after = { ...input, serviceIds };
      await audit(db, ctx, { tenantId, action: id ? 'booking.resource.update' : 'booking.resource.create', entityType: 'booking_resource', entityId: resourceId, before, after });
      return { id: resourceId };
    });
  }

  async addBlock(ctx: AuthContext, resourceId: string, input: { startsAt: string; endsAt: string; reason?: string | null }) {
    const tenantId = tenantOf(ctx);
    const start = new Date(input.startsAt);
    const end = new Date(input.endsAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      throw Errors.badRequest('INVALID_PERIOD', 'الفترة غير صحيحة', 'Invalid period');
    }
    if (end.getTime() - start.getTime() > 366 * 86400_000) throw Errors.badRequest('INVALID_PERIOD', 'الفترة أطول من سنة', 'The period is longer than a year');
    if (end.getTime() < Date.now()) throw Errors.badRequest('INVALID_PERIOD', 'الفترة في الماضي', 'The period is in the past');
    return this.db.tenant(tenantId, async (db) => {
      const r = await maybe<ResourceRow>(db, `SELECT * FROM booking_resources WHERE tenant_id=$1 AND id=$2`, [tenantId, resourceId]);
      if (!r) throw Errors.notFound('resource');
      assertBranchAccess(ctx, r.branch_id);
      const block = await one<{ id: string }>(
        db,
        `INSERT INTO booking_blocks (tenant_id, resource_id, starts_at, ends_at, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [tenantId, resourceId, start, end, input.reason?.trim() || null, ctx.userId],
      );
      try {
        await db.query('SAVEPOINT block_alloc');
        await db.query(`INSERT INTO booking_allocations (tenant_id, resource_id, block_id, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5)`, [tenantId, resourceId, block.id, start, end]);
        await db.query('RELEASE SAVEPOINT block_alloc');
      } catch (e) {
        if (!isOverlap(e)) throw e;
        await db.query('ROLLBACK TO SAVEPOINT block_alloc');
        const n = await one<{ n: number }>(
          db,
          `SELECT count(*)::int AS n FROM booking_allocations WHERE resource_id=$1 AND released_at IS NULL AND booking_id IS NOT NULL AND starts_at < $3 AND ends_at > $2`,
          [resourceId, start, end],
        );
        throw n.n > 0
          ? Errors.conflict('BLOCK_CONFLICT', `فيه ${n.n} حجز في هذي الفترة، انقلها أو ألغها أول`, `There are ${n.n} bookings in this period; move or cancel them first`, { count: n.n })
          : Errors.conflict('BLOCK_OVERLAP', 'الفترة تتداخل مع إجازة مسجلة', 'This period overlaps an existing time off');
      }
      await audit(db, ctx, { tenantId, action: 'booking.block.create', entityType: 'booking_block', entityId: block.id, after: { resourceId, startsAt: start, endsAt: end, reason: input.reason ?? null } });
      await emitEvent(db, { tenantId, branchId: r.branch_id, topic: 'booking.updated', payload: { resourceId } });
      return { id: block.id };
    });
  }

  async removeBlock(ctx: AuthContext, blockId: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const k = await maybe<{ id: string; resource_id: string; branch_id: string; removed_at: Date | null }>(
        db,
        `SELECT k.id, k.resource_id, r.branch_id, k.removed_at FROM booking_blocks k JOIN booking_resources r ON r.id=k.resource_id WHERE k.tenant_id=$1 AND k.id=$2 FOR UPDATE OF k`,
        [tenantId, blockId],
      );
      if (!k) throw Errors.notFound('block');
      assertBranchAccess(ctx, k.branch_id);
      if (!k.removed_at) {
        await db.query(`UPDATE booking_blocks SET removed_at=now(), removed_by=$2 WHERE id=$1`, [blockId, ctx.userId]);
        await db.query(`UPDATE booking_allocations SET released_at=now() WHERE block_id=$1 AND released_at IS NULL`, [blockId]);
        await audit(db, ctx, { tenantId, action: 'booking.block.remove', entityType: 'booking_block', entityId: blockId });
        await emitEvent(db, { tenantId, branchId: k.branch_id, topic: 'booking.updated', payload: { resourceId: k.resource_id } });
      }
      return { removed: true };
    });
  }

  // ─────────────── الأوقات المتاحة ───────────────

  private async slotsFor(
    db: Db,
    tenantId: string,
    q: { branchId: string; serviceId: string; resourceId: string | null; date: string },
    mode: 'ONLINE' | 'STAFF',
    settings: BookingSettings,
  ): Promise<{ date: string; slots: string[]; durationMinutes: number }> {
    const now = Date.now();
    const today = riyadhDateOf(now);
    const maxDays = mode === 'ONLINE' ? settings.maxDaysAhead : BOOKING_LIMITS.staffMaxDaysAhead;
    if (q.date < today || q.date > addDaysToDate(today, maxDays)) return { date: q.date, slots: [], durationMinutes: 0 };
    const service = await this.loadService(db, tenantId, q.branchId, q.serviceId);
    const resources = await this.candidates(db, tenantId, q.branchId, service.id, { online: mode === 'ONLINE', resourceId: q.resourceId });
    if (q.resourceId && resources.length === 0) throw Errors.badRequest('RESOURCE_NOT_AVAILABLE', 'الموظف ما يقدّم هذي الخدمة', 'This staff member does not offer this service');
    const origin = riyadhMidnight(q.date);
    const dayEnd = riyadhMidnight(addDaysToDate(q.date, 1));
    const busy = await this.busyFor(db, tenantId, resources.map((r) => r.id), origin, dayEnd + 86400_000);
    const notBefore = mode === 'ONLINE' ? now + settings.minLeadMin * MINUTE : now - BOOKING_LIMITS.staffBackdateMin * MINUTE;
    const step = mode === 'ONLINE' ? settings.slotIntervalMin : Math.min(settings.slotIntervalMin, 15);
    const lists: number[][] = [];
    for (const r of resources) {
      const windows = await this.windowsFor(db, r, q.date);
      lists.push(computeSlots({ windows, busy: busy.get(r.id) ?? [], durationMin: service.duration_minutes, stepMin: step, notBefore, origin }).filter((t) => t < dayEnd));
    }
    return { date: q.date, slots: unionSlots(lists).map((t) => new Date(t).toISOString()), durationMinutes: service.duration_minutes };
  }

  availability(ctx: AuthContext, q: { branchId: string; serviceId: string; resourceId: string | null; date: string }) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, q.branchId);
    return this.db.tenant(tenantId, async (db) => this.slotsFor(db, tenantId, q, 'STAFF', await this.loadSettings(db, tenantId)));
  }

  // ─────────────── الإنشاء ───────────────

  createStaff(ctx: AuthContext, input: CreateBookingInput) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    return this.db.tenant(tenantId, (db) => this.create(db, tenantId, input, { kind: 'STAFF', ctx }));
  }

  async createOnline(tenantId: string, input: CreateBookingInput) {
    return this.db.tenant(tenantId, (db) => this.create(db, tenantId, { ...input, internalNote: null, allowOutsideHours: false }, { kind: 'ONLINE' }));
  }

  private async create(db: Db, tenantId: string, input: CreateBookingInput, actor: Actor) {
    const online = actor.kind === 'ONLINE';
    const ctx = actor.kind === 'STAFF' ? actor.ctx : null;
    const phone = input.customer.phone ? normalizeSaudiPhone(input.customer.phone) : null;
    if (input.customer.phone && !phone) throw Errors.badRequest('INVALID_PHONE', 'رقم الجوال غير صحيح', 'Invalid phone number');
    if (online && !phone) throw Errors.badRequest('PHONE_REQUIRED', 'اكتب رقم جوالك', 'A phone number is required');
    const payloadHash = sha256Hex(stableStringify({ ...input, customer: { ...input.customer, phone } }));

    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 13))`, [input.id]);
    const prior = await maybe<{ payload_hash: string; manage_token: string }>(db, `SELECT payload_hash, manage_token FROM bookings WHERE tenant_id=$1 AND id=$2`, [tenantId, input.id]);
    if (prior) {
      if (prior.payload_hash !== payloadHash) throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'نفس رقم العملية استُخدم لحجز مختلف', 'This operation id was used for a different booking');
      // معرف العملية لا يعرفه إلا من أرسلها: إعادة الإرسال ترجع نفس الحجز ورابطه
      return { ...(await this.summary(db, tenantId, input.id)), manageToken: prior.manage_token, replayed: true };
    }

    const settings = await this.loadSettings(db, tenantId);
    if (online && !settings.onlineEnabled) throw BOOKING_ERRORS.disabled();
    const branch = await loadBranch(db, tenantId, input.branchId);
    const service = await this.loadService(db, tenantId, branch.id, input.serviceId);

    const start = new Date(input.startsAt).getTime();
    if (Number.isNaN(start)) throw Errors.badRequest('INVALID_TIME', 'وقت الموعد غير صحيح', 'Invalid appointment time');
    const date = riyadhDateOf(start);
    const now = Date.now();
    if (online) {
      if (!isAlignedSlot(start, riyadhMidnight(date), settings.slotIntervalMin)) throw Errors.badRequest('INVALID_TIME', 'اختر وقتًا من الأوقات المعروضة', 'Pick one of the listed times');
      if (start < now + settings.minLeadMin * MINUTE || date > addDaysToDate(riyadhDateOf(now), settings.maxDaysAhead)) {
        throw Errors.badRequest('TIME_NOT_ALLOWED', 'هذا الوقت غير متاح للحجز من المتجر', 'This time cannot be booked online');
      }
    } else {
      if (!isAlignedSlot(start, riyadhMidnight(date), 5)) throw Errors.badRequest('INVALID_TIME', 'الوقت لازم يكون على مضاعفات ٥ دقائق', 'Times must be on 5-minute steps');
      if (start < now - BOOKING_LIMITS.staffBackdateMin * MINUTE || start > now + BOOKING_LIMITS.staffMaxDaysAhead * 86400_000) {
        throw Errors.badRequest('TIME_NOT_ALLOWED', 'الوقت خارج المدة المسموحة للحجز', 'This time is outside the allowed booking range');
      }
    }
    const end = start + service.duration_minutes * MINUTE;

    const resources = await this.candidates(db, tenantId, branch.id, service.id, { online, resourceId: input.resourceId });
    if (input.resourceId && resources.length === 0) throw Errors.badRequest('RESOURCE_NOT_AVAILABLE', 'الموظف ما يقدّم هذي الخدمة أو غير متاح', 'This staff member does not offer this service');
    const override = !online && !!input.allowOutsideHours;
    const fits = new Map<string, boolean>();
    for (const r of resources) fits.set(r.id, fitsWindows(start, end, await this.windowsFor(db, r, date)));
    // خارج أوقات العمل: للموظف فقط وبطلب صريح؛ التداخل يبقى ممنوعًا بقيد قاعدة البيانات
    const fitting = resources.filter((r) => override || fits.get(r.id));
    if (fitting.length === 0) throw input.resourceId ? BOOKING_ERRORS.outsideHours() : BOOKING_ERRORS.conflict();

    if (online && phone) {
      const active = await one<{ n: number }>(
        db,
        `SELECT count(*)::int AS n FROM bookings WHERE tenant_id=$1 AND customer_phone=$2 AND source='ONLINE' AND status='CONFIRMED' AND starts_at > now()`,
        [tenantId, phone],
      );
      if (active.n >= BOOKING_LIMITS.maxActiveOnlinePerPhone) {
        throw Errors.conflict('TOO_MANY_BOOKINGS', `عندك ${active.n} حجوزات قادمة، ألغِ واحد منها أو تواصل مع المحل`, `You already have ${active.n} upcoming bookings`, { count: active.n });
      }
    }

    const customerId = await upsertCustomer(db, tenantId, { phone, name: input.customer.name, marketingConsent: input.customer.marketingConsent });
    const seq = await one<{ v: number }>(db, `SELECT next_tenant_counter($1, 'booking') AS v`, [tenantId]);
    const bookingNo = `B${String(seq.v).padStart(4, '0')}`;
    const token = randomToken(16);

    // «أي موظف»: الأقل حجوزات في اليوم أولًا؛ إذا سبقنا أحد على نفس الوقت نجرب الموظف التالي
    let ordered = fitting;
    if (!input.resourceId && fitting.length > 1) {
      const loads = await many<{ resource_id: string; n: number }>(
        db,
        `SELECT resource_id, count(*)::int AS n FROM booking_allocations WHERE resource_id = ANY($1) AND booking_id IS NOT NULL AND released_at IS NULL AND starts_at >= $2 AND starts_at < $3 GROUP BY resource_id`,
        [fitting.map((r) => r.id), new Date(riyadhMidnight(date)), new Date(riyadhMidnight(addDaysToDate(date, 1)))],
      );
      const load = new Map(loads.map((l) => [l.resource_id, l.n]));
      ordered = orderResourceCandidates(fitting.map((r) => ({ ...r, dayLoad: load.get(r.id) ?? 0 })));
    }
    let assigned: ResourceRow | null = null;
    for (const r of ordered) {
      await db.query('SAVEPOINT booking_try');
      try {
        await db.query(
          `INSERT INTO bookings (id, tenant_id, branch_id, booking_no, source, product_id, service_name_ar, service_name_en, duration_minutes, price, resource_id, any_resource,
                                 customer_id, customer_name, customer_phone, notes, internal_note, starts_at, ends_at, manage_token, payload_hash, outside_hours, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
          [
            input.id,
            tenantId,
            branch.id,
            bookingNo,
            online ? 'ONLINE' : 'STAFF',
            service.id,
            service.name_ar,
            service.name_en,
            service.duration_minutes,
            service.price,
            r.id,
            !input.resourceId,
            customerId,
            input.customer.name.trim(),
            phone,
            input.notes?.trim() || null,
            input.internalNote?.trim() || null,
            new Date(start),
            new Date(end),
            token,
            payloadHash,
            !fits.get(r.id),
            ctx?.userId ?? null,
          ],
        );
        await db.query(`INSERT INTO booking_allocations (tenant_id, resource_id, booking_id, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5)`, [tenantId, r.id, input.id, new Date(start), new Date(end)]);
        await db.query('RELEASE SAVEPOINT booking_try');
        assigned = r;
        break;
      } catch (e) {
        await db.query('ROLLBACK TO SAVEPOINT booking_try');
        if (isOverlap(e)) continue;
        if (isUniqueViolation(e, 'bookings_pkey')) throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'نفس رقم العملية مستخدم', 'This operation id is already used');
        throw e;
      }
    }
    if (!assigned) throw BOOKING_ERRORS.conflict();

    if (phone) await this.notifyCreated(db, tenantId, { id: input.id, start, phone, token, serviceAr: service.name_ar, serviceEn: service.name_en, resource: assigned, rescheduled: 0 }, settings);
    await audit(db, ctx, {
      tenantId,
      action: 'booking.create',
      entityType: 'booking',
      entityId: input.id,
      after: { bookingNo, source: online ? 'ONLINE' : 'STAFF', resourceId: assigned.id, serviceId: service.id, startsAt: new Date(start), endsAt: new Date(end), outsideHours: !fits.get(assigned.id) },
    });
    await emitEvent(db, { tenantId, branchId: branch.id, topic: 'booking.created', payload: { bookingId: input.id, resourceId: assigned.id } });
    const summary = await this.summary(db, tenantId, input.id);
    return { ...summary, manageToken: token, replayed: false };
  }

  private async fitsResource(db: Db, r: ResourceRow, start: number, end: number, date: string): Promise<boolean> {
    return fitsWindows(start, end, await this.windowsFor(db, r, date));
  }

  private async notifyCreated(
    db: Db,
    tenantId: string,
    b: { id: string; start: number; phone: string; token: string; serviceAr: string; serviceEn: string | null; resource: { name_ar: string; name_en: string | null }; rescheduled: number },
    settings: BookingSettings,
  ) {
    const store = await one<{ name_ar: string; name_en: string | null }>(db, `SELECT name_ar, name_en FROM tenants WHERE id=$1`, [tenantId]);
    const when = formatWhen(b.start);
    const payload = {
      store: store.name_ar,
      storeEn: store.name_en ?? store.name_ar,
      service: b.serviceAr,
      serviceEn: b.serviceEn ?? b.serviceAr,
      staff: b.resource.name_ar,
      staffEn: b.resource.name_en ?? b.resource.name_ar,
      when: when.ar,
      whenEn: when.en,
      link: this.manageLink(b.token),
    };
    await this.notifications.enqueue(db, {
      tenantId,
      channel: 'SMS',
      recipient: b.phone,
      template: b.rescheduled ? 'BOOKING_RESCHEDULED' : 'BOOKING_CONFIRMED',
      payload,
      containsSecret: true,
      dedupeKey: `booking-confirmed:${b.id}:${b.rescheduled}`,
    });
    const remindAt = reminderAt(b.start, settings.reminderMin, Date.now());
    if (remindAt) {
      await this.notifications.enqueue(db, {
        tenantId,
        channel: 'SMS',
        recipient: b.phone,
        template: 'BOOKING_REMINDER',
        payload,
        containsSecret: true,
        dedupeKey: `booking-reminder:${b.id}:${b.rescheduled}`,
        sendAfter: new Date(remindAt),
      });
    }
  }

  /** يلغي التذكير المجدول ويحذف الرابط منه. */
  private async cancelReminder(db: Db, bookingId: string, rescheduled: number) {
    await db.query(`UPDATE notification_outbox SET status='CANCELLED', payload = payload - 'link' WHERE dedupe_key=$1 AND status='SCHEDULED'`, [`booking-reminder:${bookingId}:${rescheduled}`]);
  }

  // ─────────────── التعديل والإجراءات ───────────────

  private async lockBooking(db: Db, tenantId: string, id: string): Promise<BookingRow> {
    const b = await maybe<BookingRow>(db, `SELECT * FROM bookings WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
    if (!b) throw Errors.notFound('booking');
    return b;
  }

  async reschedule(ctx: AuthContext, id: string, input: RescheduleInput) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const b = await this.lockBooking(db, tenantId, id);
      assertBranchAccess(ctx, b.branch_id);
      const check = checkBookingAction('RESCHEDULE', { status: b.status, startsAt: b.starts_at.getTime() }, Date.now(), { cancelCutoffMin: 0 });
      if (!check.ok) throw actionError(check.code);
      const start = new Date(input.startsAt).getTime();
      if (Number.isNaN(start)) throw Errors.badRequest('INVALID_TIME', 'وقت الموعد غير صحيح', 'Invalid appointment time');
      const date = riyadhDateOf(start);
      if (!isAlignedSlot(start, riyadhMidnight(date), 5)) throw Errors.badRequest('INVALID_TIME', 'الوقت لازم يكون على مضاعفات ٥ دقائق', 'Times must be on 5-minute steps');
      if (start < Date.now() - BOOKING_LIMITS.staffBackdateMin * MINUTE || start > Date.now() + BOOKING_LIMITS.staffMaxDaysAhead * 86400_000) {
        throw Errors.badRequest('TIME_NOT_ALLOWED', 'الوقت خارج المدة المسموحة للحجز', 'This time is outside the allowed booking range');
      }
      const end = start + b.duration_minutes * MINUTE;
      const resourceId = input.resourceId ?? b.resource_id;
      const r = (await this.candidates(db, tenantId, b.branch_id, b.product_id, { online: false, resourceId }))[0];
      if (!r) throw Errors.badRequest('RESOURCE_NOT_AVAILABLE', 'الموظف ما يقدّم هذي الخدمة أو غير متاح', 'This staff member does not offer this service');
      const fits = await this.fitsResource(db, r, start, end, date);
      if (!fits && !input.allowOutsideHours) throw BOOKING_ERRORS.outsideHours();
      try {
        await db.query('SAVEPOINT booking_move');
        await db.query(`UPDATE booking_allocations SET resource_id=$2, starts_at=$3, ends_at=$4 WHERE booking_id=$1 AND released_at IS NULL`, [id, r.id, new Date(start), new Date(end)]);
        await db.query('RELEASE SAVEPOINT booking_move');
      } catch (e) {
        await db.query('ROLLBACK TO SAVEPOINT booking_move');
        if (isOverlap(e)) throw BOOKING_ERRORS.conflict();
        throw e;
      }
      const count = b.rescheduled_count + 1;
      await db.query(
        `UPDATE bookings SET resource_id=$2, starts_at=$3, ends_at=$4, rescheduled_count=$5, outside_hours=$6, any_resource = any_resource AND resource_id=$2 WHERE id=$1`,
        [id, r.id, new Date(start), new Date(end), count, !fits],
      );
      await this.cancelReminder(db, id, b.rescheduled_count);
      if (b.customer_phone) {
        await this.notifyCreated(
          db,
          tenantId,
          { id, start, phone: b.customer_phone, token: b.manage_token, serviceAr: b.service_name_ar, serviceEn: b.service_name_en, resource: r, rescheduled: count },
          await this.loadSettings(db, tenantId),
        );
      }
      await audit(db, ctx, {
        tenantId,
        action: 'booking.reschedule',
        entityType: 'booking',
        entityId: id,
        before: { resourceId: b.resource_id, startsAt: b.starts_at, endsAt: b.ends_at },
        after: { resourceId: r.id, startsAt: new Date(start), endsAt: new Date(end), outsideHours: !fits },
      });
      await emitEvent(db, { tenantId, branchId: b.branch_id, topic: 'booking.updated', payload: { bookingId: id } });
      return this.summary(db, tenantId, id);
    });
  }

  async act(ctx: AuthContext, id: string, action: Exclude<BookingAction, 'RESCHEDULE' | 'CUSTOMER_CANCEL'>, reason?: string | null) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const b = await this.lockBooking(db, tenantId, id);
      assertBranchAccess(ctx, b.branch_id);
      const check = checkBookingAction(action, { status: b.status, startsAt: b.starts_at.getTime() }, Date.now(), { cancelCutoffMin: 0 });
      if (!check.ok) throw actionError(check.code);
      if (action === 'CHECK_IN') {
        await db.query(`UPDATE bookings SET status='CHECKED_IN', checked_in_at=now() WHERE id=$1`, [id]);
      } else if (action === 'COMPLETE') {
        await db.query(`UPDATE bookings SET status='COMPLETED', completed_at=now(), checked_in_at=coalesce(checked_in_at, now()) WHERE id=$1`, [id]);
        await this.cancelReminder(db, id, b.rescheduled_count);
      } else {
        if (action === 'NO_SHOW') {
          await db.query(`UPDATE bookings SET status='NO_SHOW', no_show_at=now() WHERE id=$1`, [id]);
        } else {
          await db.query(`UPDATE bookings SET status='CANCELLED', cancelled_at=now(), cancelled_by_type='STAFF', cancelled_by=$2, cancel_reason=$3 WHERE id=$1`, [id, ctx.userId, reason ?? null]);
        }
        // الوقت يرجع متاحًا لغيره، والسجل يبقى
        await db.query(`UPDATE booking_allocations SET released_at=now() WHERE booking_id=$1 AND released_at IS NULL`, [id]);
        await this.cancelReminder(db, id, b.rescheduled_count);
        if (action === 'CANCEL' && b.customer_phone && b.starts_at.getTime() > Date.now()) await this.notifyCancelled(db, tenantId, b);
      }
      await audit(db, ctx, { tenantId, action: `booking.${action.toLowerCase()}`, entityType: 'booking', entityId: id, before: { status: b.status }, after: { reason: reason ?? null } });
      await emitEvent(db, { tenantId, branchId: b.branch_id, topic: 'booking.updated', payload: { bookingId: id } });
      return this.summary(db, tenantId, id);
    });
  }

  private async notifyCancelled(db: Db, tenantId: string, b: BookingRow) {
    if (!b.customer_phone) return;
    const store = await one<{ name_ar: string; name_en: string | null }>(db, `SELECT name_ar, name_en FROM tenants WHERE id=$1`, [tenantId]);
    const when = formatWhen(b.starts_at.getTime());
    await this.notifications.enqueue(db, {
      tenantId,
      channel: 'SMS',
      recipient: b.customer_phone,
      template: 'BOOKING_CANCELLED',
      payload: { store: store.name_ar, storeEn: store.name_en ?? store.name_ar, service: b.service_name_ar, serviceEn: b.service_name_en ?? b.service_name_ar, when: when.ar, whenEn: when.en },
      dedupeKey: `booking-cancelled:${b.id}`,
    });
  }

  // ─────────────── صفحة العميل (برابط الحجز) ───────────────

  private async byToken(token: string): Promise<{ id: string; tenant_id: string }> {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw Errors.notFound('booking');
    const b = await this.db.platform((db) => maybe<{ id: string; tenant_id: string }>(db, `SELECT id, tenant_id FROM bookings WHERE manage_token=$1`, [token]));
    if (!b) throw Errors.notFound('booking');
    return b;
  }

  private async customerView(db: Db, tenantId: string, id: string) {
    const v = await one<Record<string, unknown> & { status: BookingStatus; startsAt: Date }>(
      db,
      `SELECT bk.booking_no AS "bookingNo", bk.status, bk.service_name_ar AS "serviceNameAr", bk.service_name_en AS "serviceNameEn", bk.duration_minutes AS "durationMinutes", bk.price,
              r.name_ar AS "resourceNameAr", r.name_en AS "resourceNameEn", bk.customer_name AS "customerName", bk.starts_at AS "startsAt", bk.ends_at AS "endsAt",
              bk.cancelled_at AS "cancelledAt", bk.cancelled_by_type AS "cancelledByType",
              b.name_ar AS "branchName", b.address AS "branchAddress", b.district AS "branchDistrict", b.lat, b.lng,
              t.name_ar AS "storeNameAr", t.name_en AS "storeNameEn", t.slug, t.brand, t.show_powered_by AS "showPoweredBy"
       FROM bookings bk JOIN booking_resources r ON r.id=bk.resource_id JOIN branches b ON b.id=bk.branch_id JOIN tenants t ON t.id=bk.tenant_id
       WHERE bk.tenant_id=$1 AND bk.id=$2`,
      [tenantId, id],
    );
    const settings = await this.loadSettings(db, tenantId);
    const canCancel = checkBookingAction('CUSTOMER_CANCEL', { status: v.status, startsAt: new Date(v.startsAt).getTime() }, Date.now(), settings).ok;
    return { ...v, canCancel, cancelCutoffMin: settings.cancelCutoffMin };
  }

  async viewByToken(token: string) {
    const b = await this.byToken(token);
    return this.db.tenant(b.tenant_id, (db) => this.customerView(db, b.tenant_id, b.id));
  }

  async cancelByToken(token: string) {
    const ref = await this.byToken(token);
    return this.db.tenant(ref.tenant_id, async (db) => {
      const b = await this.lockBooking(db, ref.tenant_id, ref.id);
      const settings = await this.loadSettings(db, ref.tenant_id);
      const check = checkBookingAction('CUSTOMER_CANCEL', { status: b.status, startsAt: b.starts_at.getTime() }, Date.now(), settings);
      if (!check.ok) {
        if (b.status === 'CANCELLED') return this.customerView(db, ref.tenant_id, ref.id);
        throw actionError(check.code);
      }
      await db.query(`UPDATE bookings SET status='CANCELLED', cancelled_at=now(), cancelled_by_type='CUSTOMER' WHERE id=$1`, [b.id]);
      await db.query(`UPDATE booking_allocations SET released_at=now() WHERE booking_id=$1 AND released_at IS NULL`, [b.id]);
      await this.cancelReminder(db, b.id, b.rescheduled_count);
      await this.notifyCancelled(db, ref.tenant_id, b);
      await audit(db, null, { tenantId: ref.tenant_id, action: 'booking.customer_cancel', entityType: 'booking', entityId: b.id, before: { status: b.status } });
      await emitEvent(db, { tenantId: ref.tenant_id, branchId: b.branch_id, topic: 'booking.updated', payload: { bookingId: b.id } });
      return this.customerView(db, ref.tenant_id, b.id);
    });
  }

  // ─────────────── العرض في لوحة التاجر ───────────────

  private async summary(db: Db, tenantId: string, id: string) {
    const row = await maybe<Record<string, unknown>>(
      db,
      `SELECT ${BOOKING_COLUMNS} FROM bookings bk JOIN booking_resources r ON r.id=bk.resource_id JOIN branches b ON b.id=bk.branch_id WHERE bk.tenant_id=$1 AND bk.id=$2`,
      [tenantId, id],
    );
    if (!row) throw Errors.notFound('booking');
    return row;
  }

  async get(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const b = await maybe<{ branch_id: string; manage_token: string }>(db, `SELECT branch_id, manage_token FROM bookings WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
      if (!b) throw Errors.notFound('booking');
      assertBranchAccess(ctx, b.branch_id);
      const s = await this.summary(db, tenantId, id);
      // رابط العميل: يرسله الموظف يدويًا ما دام مزود الرسائل غير مربوط
      return { ...s, manageUrl: this.manageLink(b.manage_token) };
    });
  }

  /** جدول اليوم للفرع: الموظفون وأوقات عملهم، والحجوزات والإجازات. */
  async day(ctx: AuthContext, branchId: string, date: string) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, branchId);
    return this.db.tenant(tenantId, async (db) => {
      const branch = await loadBranch(db, tenantId, branchId);
      const from = new Date(riyadhMidnight(date));
      const to = new Date(riyadhMidnight(addDaysToDate(date, 1)));
      const bookings = await many<Record<string, unknown> & { resourceId: string }>(
        db,
        `SELECT ${BOOKING_COLUMNS} FROM bookings bk JOIN booking_resources r ON r.id=bk.resource_id JOIN branches b ON b.id=bk.branch_id
         WHERE bk.tenant_id=$1 AND bk.branch_id=$2 AND bk.starts_at < $4 AND bk.ends_at > $3 ORDER BY bk.starts_at, bk.booking_no`,
        [tenantId, branchId, from, to],
      );
      const used = new Set(bookings.map((b) => b.resourceId));
      const rows = await many<ResourceRow>(db, `SELECT * FROM booking_resources WHERE tenant_id=$1 AND branch_id=$2 ORDER BY sort, name_ar`, [tenantId, branchId]);
      const resources = [];
      for (const r of rows.filter((x) => x.active || used.has(x.id))) {
        const windows = (await this.windowsFor(db, r, date)).filter((w) => w.start < to.getTime() && w.end > from.getTime());
        resources.push({
          id: r.id,
          nameAr: r.name_ar,
          nameEn: r.name_en,
          active: r.active,
          onlineBookable: r.online_bookable,
          windows: windows.map((w) => ({ startsAt: new Date(w.start).toISOString(), endsAt: new Date(w.end).toISOString() })),
        });
      }
      const blocks = await many(
        db,
        `SELECT k.id, k.resource_id AS "resourceId", k.starts_at AS "startsAt", k.ends_at AS "endsAt", k.reason
         FROM booking_blocks k JOIN booking_resources r ON r.id=k.resource_id
         WHERE k.tenant_id=$1 AND r.branch_id=$2 AND k.removed_at IS NULL AND k.starts_at < $4 AND k.ends_at > $3 ORDER BY k.starts_at`,
        [tenantId, branchId, from, to],
      );
      const services = (await this.services(db, tenantId, branchId)).map((s) => ({ id: s.id, nameAr: s.name_ar, nameEn: s.name_en, durationMinutes: s.duration_minutes, price: s.price }));
      const links = await many<{ resource_id: string; product_id: string }>(
        db,
        `SELECT s.resource_id, s.product_id FROM booking_resource_services s JOIN booking_resources r ON r.id=s.resource_id WHERE r.tenant_id=$1 AND r.branch_id=$2`,
        [tenantId, branchId],
      );
      return {
        date,
        branch: { id: branch.id, nameAr: branch.name_ar },
        resources: resources.map((r) => ({ ...r, serviceIds: links.filter((l) => l.resource_id === r.id).map((l) => l.product_id) })),
        bookings,
        blocks,
        services,
      };
    });
  }

  async list(ctx: AuthContext, q: { branchId?: string; status?: BookingStatus; from?: string; to?: string; search?: string; page: number; pageSize: number }) {
    const tenantId = tenantOf(ctx);
    if (q.branchId) assertBranchAccess(ctx, q.branchId);
    const { text, phone } = searchPatterns(q.search);
    const from = q.from ? new Date(riyadhMidnight(q.from)) : null;
    const to = q.to ? new Date(riyadhMidnight(addDaysToDate(q.to, 1))) : null;
    return this.db.tenant(tenantId, async (db) => {
      const params = [tenantId, q.branchId ?? null, ctx.membership?.branchIds ?? null, q.status ?? null, from, to, text, phone];
      const where = `bk.tenant_id=$1 AND ($2::uuid IS NULL OR bk.branch_id=$2) AND ($3::uuid[] IS NULL OR bk.branch_id = ANY($3)) AND ($4::text IS NULL OR bk.status=$4)
        AND ($5::timestamptz IS NULL OR bk.starts_at >= $5) AND ($6::timestamptz IS NULL OR bk.starts_at < $6)
        AND ($7::text IS NULL OR bk.customer_name ILIKE $7 OR bk.booking_no ILIKE $7 OR bk.service_name_ar ILIKE $7 OR ($8::text IS NOT NULL AND bk.customer_phone LIKE $8))`;
      const total = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM bookings bk WHERE ${where}`, params);
      const items = await many(
        db,
        `SELECT ${BOOKING_COLUMNS} FROM bookings bk JOIN booking_resources r ON r.id=bk.resource_id JOIN branches b ON b.id=bk.branch_id
         WHERE ${where} ORDER BY bk.starts_at DESC LIMIT $9 OFFSET $10`,
        [...params, q.pageSize, (q.page - 1) * q.pageSize],
      );
      return { items, total: total.n, page: q.page, pageSize: q.pageSize };
    });
  }

  // ─────────────── المتجر الإلكتروني ───────────────

  /** هل الحجز من المتجر متاح؟ (مفعّل وفيه موظف ظاهر يقدّم خدمة واحدة على الأقل) */
  async storeEnabled(db: Db, tenantId: string): Promise<boolean> {
    const settings = await this.loadSettings(db, tenantId);
    if (!settings.onlineEnabled) return false;
    const r = await maybe(
      db,
      `SELECT 1 FROM booking_resources r JOIN branches b ON b.id=r.branch_id AND b.status='ACTIVE'
       JOIN booking_resource_services s ON s.resource_id=r.id JOIN products p ON p.id=s.product_id
       WHERE r.tenant_id=$1 AND r.active AND r.online_bookable AND p.active AND p.kind='SERVICE' AND p.duration_minutes BETWEEN $2 AND $3 LIMIT 1`,
      [tenantId, BOOKING_LIMITS.minDurationMin, BOOKING_LIMITS.maxDurationMin],
    );
    return !!r;
  }

  async storeOptions(tenantId: string, branchId: string) {
    return this.db.tenant(tenantId, async (db) => {
      if (!(await maybe(db, `SELECT 1 FROM branches WHERE tenant_id=$1 AND id=$2 AND status='ACTIVE'`, [tenantId, branchId]))) throw Errors.notFound('branch');
      const settings = await this.loadSettings(db, tenantId);
      if (!settings.onlineEnabled) throw BOOKING_ERRORS.disabled();
      const resources = await many<{ id: string; nameAr: string; nameEn: string | null }>(
        db,
        `SELECT id, name_ar AS "nameAr", name_en AS "nameEn" FROM booking_resources WHERE tenant_id=$1 AND branch_id=$2 AND active AND online_bookable ORDER BY sort, name_ar`,
        [tenantId, branchId],
      );
      const links = await many<{ resource_id: string; product_id: string }>(
        db,
        `SELECT s.resource_id, s.product_id FROM booking_resource_services s JOIN booking_resources r ON r.id=s.resource_id
         WHERE r.tenant_id=$1 AND r.branch_id=$2 AND r.active AND r.online_bookable`,
        [tenantId, branchId],
      );
      const services = (await this.services(db, tenantId, branchId))
        .map((s) => ({ id: s.id, nameAr: s.name_ar, nameEn: s.name_en, durationMinutes: s.duration_minutes, price: s.price, resourceIds: links.filter((l) => l.product_id === s.id).map((l) => l.resource_id) }))
        .filter((s) => s.resourceIds.length > 0);
      const now = Date.now();
      return {
        today: riyadhDateOf(now),
        lastDate: addDaysToDate(riyadhDateOf(now), settings.maxDaysAhead),
        slotIntervalMin: settings.slotIntervalMin,
        minLeadMin: settings.minLeadMin,
        cancelCutoffMin: settings.cancelCutoffMin,
        services,
        resources: resources.filter((r) => services.some((s) => s.resourceIds.includes(r.id))),
      };
    });
  }

  storeAvailability(tenantId: string, q: { branchId: string; serviceId: string; resourceId: string | null; date: string }) {
    return this.db.tenant(tenantId, async (db) => {
      const settings = await this.loadSettings(db, tenantId);
      if (!settings.onlineEnabled) throw BOOKING_ERRORS.disabled();
      if (!(await maybe(db, `SELECT 1 FROM branches WHERE tenant_id=$1 AND id=$2 AND status='ACTIVE'`, [tenantId, q.branchId]))) throw Errors.notFound('branch');
      return this.slotsFor(db, tenantId, q, 'ONLINE', settings);
    });
  }
}
