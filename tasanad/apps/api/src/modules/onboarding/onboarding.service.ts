import { Injectable } from '@nestjs/common';
import {
  addBusinessDays,
  canTransitionOnboarding,
  DEFAULT_CHART,
  onboardingProgress,
  termFromDelivery,
  graceEndsAt,
  retentionEndsAt,
  validateProductCsv,
  isValidSaudiVatNumber,
  type OnboardingStage,
  type ImportedProductRow,
} from '@tasanad/domain';
import { DbService, maybe, many, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import { tenantOf, type AuthContext } from '../../common/auth-context.js';
import { StorageService, type FilePurpose } from '../storage/storage.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';

const EDITABLE: OnboardingStage[] = ['PAID_WAITING_DATA', 'MISSING_INFORMATION'];

export interface BusinessData {
  nameAr: string;
  nameEn?: string | null;
  businessTypeCode: string;
  contactPhone: string;
  contactEmail: string;
  whatsapp?: string | null;
  city: string;
  vatRegistered: boolean;
  vatNumber?: string | null;
  pricesIncludeVat: boolean;
  commercialRegistration?: string | null;
  brandPrimary?: string | null;
  brandSecondary?: string | null;
  desiredDomain?: string | null;
  notes?: string | null;
}

export interface BranchInput {
  code?: string;
  nameAr: string;
  nameEn?: string | null;
  city: string;
  district?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  phone?: string | null;
  hours: { weekday: number; opensAt: string | null; closesAt: string | null; closed: boolean }[];
}

@Injectable()
export class OnboardingService {
  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ─────────────── جهة التاجر ───────────────

  async state(ctx: AuthContext) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) => this.loadState(db, tenantId, false));
  }

  private async loadState(db: Db, tenantId: string, internal: boolean) {
    const req = await maybe<Record<string, unknown> & { id: string; stage: OnboardingStage }>(
      db,
      `SELECT o.id, o.stage, o.business_data AS "businessData", o.submitted_at AS "submittedAt", o.eta_from AS "etaFrom", o.eta_to AS "etaTo",
              o.missing_info_note AS "missingInfoNote", o.delivered_at AS "deliveredAt", o.created_at AS "createdAt"
              ${internal ? ', o.internal_notes AS "internalNotes", o.assigned_to AS "assignedTo"' : ''}
       FROM onboarding_requests o WHERE o.tenant_id = $1`,
      [tenantId],
    );
    if (!req) throw Errors.notFound('onboarding');
    const tasks = await many<{ key: string; titleAr: string; titleEn: string; owner: string; doneAt: Date | null }>(
      db,
      `SELECT key, title_ar AS "titleAr", title_en AS "titleEn", owner, done_at AS "doneAt" FROM onboarding_tasks WHERE request_id=$1 ORDER BY sort`,
      [req.id],
    );
    const branches = await many(
      db,
      `SELECT b.id, b.code, b.name_ar AS "nameAr", b.name_en AS "nameEn", b.city, b.district, b.address, b.lat, b.lng, b.phone, b.is_main AS "isMain",
              coalesce((SELECT json_agg(json_build_object('weekday', h.weekday, 'opensAt', to_char(h.opens_at,'HH24:MI'), 'closesAt', to_char(h.closes_at,'HH24:MI'), 'closed', h.closed) ORDER BY h.weekday)
                        FROM branch_hours h WHERE h.branch_id = b.id), '[]') AS hours
       FROM branches b WHERE b.tenant_id=$1 ORDER BY b.is_main DESC, b.code`,
      [tenantId],
    );
    const files = await many(
      db,
      `SELECT id, purpose, original_name AS "originalName", mime, size_bytes AS "sizeBytes", created_at AS "createdAt" FROM stored_files WHERE tenant_id=$1 ORDER BY created_at`,
      [tenantId],
    );
    const imports = await many(
      db,
      `SELECT id, file_id AS "fileId", status, total_rows AS "totalRows", jsonb_array_length(valid_rows) AS "validCount", errors, imported_count AS "importedCount", created_at AS "createdAt"
       FROM product_import_batches WHERE tenant_id=$1 ORDER BY created_at DESC`,
      [tenantId],
    );
    const sub = await one<{ branch_count: number; plan_code: string; camera_count: number; with_application: boolean }>(
      db,
      `SELECT s.branch_count, pv.plan_code, s.camera_count, s.with_application FROM subscriptions s JOIN plan_versions pv ON pv.id=s.plan_version_id
       WHERE s.tenant_id=$1 AND s.status NOT IN ('CANCELLED','RETENTION_EXPIRED')`,
      [tenantId],
    );
    const history = internal
      ? await many(db, `SELECT from_stage AS "fromStage", to_stage AS "toStage", note, created_at AS "createdAt", actor_user_id AS "actorUserId" FROM onboarding_history WHERE request_id=$1 ORDER BY created_at`, [req.id])
      : undefined;
    return {
      ...req,
      editable: EDITABLE.includes(req.stage),
      progress: onboardingProgress(tasks.map((t) => ({ done: !!t.doneAt }))),
      tasks,
      branches,
      files,
      imports,
      subscription: { planCode: sub.plan_code, branchCount: sub.branch_count, cameraCount: sub.camera_count, withApplication: sub.with_application },
      history,
    };
  }

  private async lockEditable(db: Db, tenantId: string) {
    const r = await maybe<{ id: string; stage: OnboardingStage }>(db, `SELECT id, stage FROM onboarding_requests WHERE tenant_id=$1 FOR UPDATE`, [tenantId]);
    if (!r) throw Errors.notFound('onboarding');
    if (!EDITABLE.includes(r.stage)) {
      throw Errors.conflict('ONBOARDING_LOCKED', 'بياناتك عند فريق تسنّد للمراجعة، تواصل معنا لو تبي تعدّل شي', 'Your data is under review; contact us to change it');
    }
    return r;
  }

  private async markTask(db: Db, requestId: string, key: string, done: boolean, userId: string | null) {
    await db.query(`UPDATE onboarding_tasks SET done_at = CASE WHEN $3 THEN coalesce(done_at, now()) ELSE NULL END, done_by = CASE WHEN $3 THEN $4::uuid ELSE NULL END WHERE request_id=$1 AND key=$2`, [requestId, key, done, userId]);
  }

  async saveBusiness(ctx: AuthContext, data: BusinessData) {
    const tenantId = tenantOf(ctx);
    if (data.vatRegistered && (!data.vatNumber || !isValidSaudiVatNumber(data.vatNumber))) {
      throw Errors.badRequest('INVALID_VAT_NUMBER', 'الرقم الضريبي لازم يكون ١٥ رقم ويبدأ وينتهي بـ ٣', 'VAT number must be 15 digits starting and ending with 3');
    }
    return this.db.tenant(tenantId, async (db) => {
      const r = await this.lockEditable(db, tenantId);
      const bt = await maybe(db, `SELECT 1 FROM business_types WHERE code=$1 AND active`, [data.businessTypeCode]);
      if (!bt) throw Errors.badRequest('INVALID_BUSINESS_TYPE', 'نوع النشاط غير معروف', 'Unknown business type');
      await db.query(`UPDATE onboarding_requests SET business_data=$2 WHERE id=$1`, [r.id, JSON.stringify(data)]);
      await db.query(
        `UPDATE tenants SET name_ar=$2, name_en=$3, business_type_code=$4, vat_registered=$5, vat_number=$6, prices_include_vat=$7,
           commercial_registration=$8, contact=$9, brand = brand || $10::jsonb WHERE id=$1`,
        [
          tenantId,
          data.nameAr,
          data.nameEn ?? null,
          data.businessTypeCode,
          data.vatRegistered,
          data.vatRegistered ? data.vatNumber : null,
          data.pricesIncludeVat,
          data.commercialRegistration ?? null,
          JSON.stringify({ phone: data.contactPhone, email: data.contactEmail, whatsapp: data.whatsapp ?? null, city: data.city }),
          JSON.stringify({ primary: data.brandPrimary ?? null, secondary: data.brandSecondary ?? null }),
        ],
      );
      await this.markTask(db, r.id, 'business_profile', true, ctx.userId);
      return this.loadState(db, tenantId, false);
    });
  }

  async saveBranches(ctx: AuthContext, branches: BranchInput[]) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const r = await this.lockEditable(db, tenantId);
      const sub = await one<{ branch_count: number }>(db, `SELECT branch_count FROM subscriptions WHERE tenant_id=$1 AND status NOT IN ('CANCELLED','RETENTION_EXPIRED')`, [tenantId]);
      if (branches.length > sub.branch_count) {
        throw Errors.badRequest('BRANCH_LIMIT', `اشتراكك يشمل ${sub.branch_count} فرع. تقدر تضيف فروع من إدارة الاشتراك`, `Your subscription includes ${sub.branch_count} branch(es)`);
      }
      if (branches.length === 0) throw Errors.badRequest('BRANCH_REQUIRED', 'أضف فرع واحد على الأقل', 'Add at least one branch');
      const existing = await many<{ id: string; code: string }>(db, `SELECT id, code FROM branches WHERE tenant_id=$1`, [tenantId]);
      const keep = new Set<string>();
      for (let i = 0; i < branches.length; i++) {
        const b = branches[i]!;
        const code = b.code ?? `B${i + 1}`;
        keep.add(code);
        const row = await one<{ id: string }>(
          db,
          `INSERT INTO branches (tenant_id, code, name_ar, name_en, city, district, address, lat, lng, phone, is_main)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false)
           ON CONFLICT (tenant_id, code) DO UPDATE SET name_ar=EXCLUDED.name_ar, name_en=EXCLUDED.name_en, city=EXCLUDED.city,
             district=EXCLUDED.district, address=EXCLUDED.address, lat=EXCLUDED.lat, lng=EXCLUDED.lng, phone=EXCLUDED.phone
           RETURNING id`,
          [tenantId, code, b.nameAr, b.nameEn ?? null, b.city, b.district ?? null, b.address ?? null, b.lat ?? null, b.lng ?? null, b.phone ?? null],
        );
        await db.query(`DELETE FROM branch_hours WHERE branch_id=$1`, [row.id]);
        for (const h of b.hours) {
          await db.query(`INSERT INTO branch_hours (tenant_id, branch_id, weekday, opens_at, closes_at, closed) VALUES ($1,$2,$3,$4,$5,$6)`, [
            tenantId,
            row.id,
            h.weekday,
            h.closed ? null : h.opensAt,
            h.closed ? null : h.closesAt,
            h.closed,
          ]);
        }
        await db.query(
          `INSERT INTO warehouses (tenant_id, branch_id, name_ar, is_default) SELECT $1,$2,$3,true
           WHERE NOT EXISTS (SELECT 1 FROM warehouses WHERE branch_id=$2 AND is_default)`,
          [tenantId, row.id, `مستودع ${b.nameAr}`],
        );
      }
      // حذف الفروع التي أزالها التاجر (قبل التشغيل فقط: لا توجد عليها حركات)
      for (const e of existing) {
        if (!keep.has(e.code)) {
          await db.query(`DELETE FROM warehouses WHERE branch_id=$1`, [e.id]);
          await db.query(`DELETE FROM branches WHERE id=$1`, [e.id]);
        }
      }
      await db.query(`UPDATE branches SET is_main=false WHERE tenant_id=$1`, [tenantId]);
      await db.query(`UPDATE branches SET is_main=true WHERE tenant_id=$1 AND code=$2`, [tenantId, branches[0]!.code ?? 'B1']);
      await this.markTask(db, r.id, 'branches', true, ctx.userId);
      return this.loadState(db, tenantId, false);
    });
  }

  async uploadFile(ctx: AuthContext, input: { purpose: FilePurpose; fileName: string; contentBase64: string }) {
    const tenantId = tenantOf(ctx);
    const buf = Buffer.from(input.contentBase64, 'base64');
    const meta = this.storage.validate(input.purpose, input.fileName, buf);
    return this.db.tenant(tenantId, async (db) => {
      const r = await this.lockEditable(db, tenantId);
      const dup = await maybe<{ id: string }>(db, `SELECT id FROM stored_files WHERE tenant_id=$1 AND purpose=$2 AND sha256=$3`, [tenantId, input.purpose, meta.sha256]);
      if (dup) throw Errors.conflict('DUPLICATE_FILE', 'هذا الملف مرفوع مسبقًا', 'This file was already uploaded', { fileId: dup.id });
      const key = await this.storage.put(tenantId, input.purpose, meta.ext, buf);
      const file = await one<{ id: string }>(
        db,
        `INSERT INTO stored_files (tenant_id, purpose, storage_key, original_name, mime, size_bytes, sha256, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [tenantId, input.purpose, key, input.fileName.slice(0, 200), meta.mime, buf.length, meta.sha256, ctx.userId],
      );
      let preview: unknown = null;
      if (input.purpose === 'PRODUCTS' && meta.ext === 'csv') {
        const result = validateProductCsv(buf.toString('utf8'));
        const batch = await one<{ id: string }>(
          db,
          `INSERT INTO product_import_batches (tenant_id, file_id, status, total_rows, valid_rows, errors) VALUES ($1,$2,'VALIDATED',$3,$4,$5) RETURNING id`,
          [tenantId, file.id, result.totalRows, JSON.stringify(result.valid), JSON.stringify(result.errors)],
        );
        preview = { batchId: batch.id, totalRows: result.totalRows, validCount: result.valid.length, errors: result.errors, sample: result.valid.slice(0, 20) };
        if (result.valid.length > 0) await this.markTask(db, r.id, 'products_file', true, ctx.userId);
      } else if (input.purpose === 'PRODUCTS' || input.purpose === 'MENU') {
        // ملفات Excel وPDF يراجعها فريق التجهيز يدويًا
        await this.markTask(db, r.id, 'products_file', true, ctx.userId);
        preview = { manualReview: true };
      }
      if (input.purpose === 'LOGO') {
        await db.query(`UPDATE tenants SET brand = brand || jsonb_build_object('logoFileId', $2::text) WHERE id=$1`, [tenantId, file.id]);
        await this.markTask(db, r.id, 'brand_assets', true, ctx.userId);
      }
      return { fileId: file.id, preview };
    });
  }

  async submit(ctx: AuthContext) {
    const tenantId = tenantOf(ctx);
    const sla = await this.settings.get('onboarding.sla');
    return this.db.tenant(tenantId, async (db) => {
      const r = await this.lockEditable(db, tenantId);
      const missing = await many<{ key: string; title_ar: string }>(
        db,
        `SELECT key, title_ar FROM onboarding_tasks WHERE request_id=$1 AND owner='MERCHANT' AND done_at IS NULL AND key IN ('business_profile','branches','products_file')`,
        [r.id],
      );
      if (missing.length) {
        throw Errors.badRequest('ONBOARDING_INCOMPLETE', `باقي عليك: ${missing.map((m) => m.title_ar).join('، ')}`, 'Some required steps are not complete', { missing: missing.map((m) => m.key) });
      }
      const now = new Date();
      await db.query(
        `UPDATE onboarding_requests SET stage='DATA_SUBMITTED', submitted_at=now(), missing_info_note=NULL, eta_from=$2, eta_to=$3 WHERE id=$1`,
        [r.id, addBusinessDays(now, sla.minBusinessDays).toISOString().slice(0, 10), addBusinessDays(now, sla.maxBusinessDays).toISOString().slice(0, 10)],
      );
      await db.query(`INSERT INTO onboarding_history (tenant_id, request_id, from_stage, to_stage, actor_user_id) VALUES ($1,$2,$3,'DATA_SUBMITTED',$4)`, [tenantId, r.id, r.stage, ctx.userId]);
      await audit(db, ctx, { tenantId, action: 'onboarding.submitted', entityType: 'onboarding_request', entityId: r.id });
      return this.loadState(db, tenantId, false);
    });
  }

  // ─────────────── جهة فريق تسنّد (TASANAD OS) ───────────────

  async osList(stage?: string) {
    return this.db.platform((db) =>
      many(
        db,
        `SELECT o.id, o.stage, o.created_at AS "createdAt", o.submitted_at AS "submittedAt", o.eta_to AS "etaTo", o.delivered_at AS "deliveredAt",
                t.id AS "tenantId", t.name_ar AS "tenantName", t.business_type_code AS "businessType",
                pv.plan_code AS "planCode", i.total AS "paidAmount",
                (SELECT round(100.0 * count(*) FILTER (WHERE done_at IS NOT NULL) / greatest(count(*),1)) FROM onboarding_tasks k WHERE k.request_id=o.id)::int AS progress,
                (o.stage <> 'DELIVERED' AND o.eta_to IS NOT NULL AND o.eta_to < current_date) AS late
         FROM onboarding_requests o
         JOIN tenants t ON t.id=o.tenant_id
         JOIN subscriptions s ON s.id=o.subscription_id
         JOIN plan_versions pv ON pv.id=s.plan_version_id
         LEFT JOIN platform_invoices i ON i.subscription_id=s.id AND i.kind='INITIAL'
         WHERE ($1::text IS NULL OR o.stage=$1)
         ORDER BY (o.stage='DELIVERED'), o.eta_to NULLS LAST, o.created_at`,
        [stage ?? null],
      ),
    );
  }

  async osDetail(id: string) {
    return this.db.platform(async (db) => {
      const r = await maybe<{ tenant_id: string }>(db, `SELECT tenant_id FROM onboarding_requests WHERE id=$1`, [id]);
      if (!r) throw Errors.notFound('onboarding');
      const tenant = await one(db, `SELECT t.id, t.name_ar AS "nameAr", t.slug, t.status, t.contact, t.brand, u.full_name AS "ownerName", u.phone AS "ownerPhone", u.email AS "ownerEmail"
                                    FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=$1`, [r.tenant_id]);
      const invoice = await maybe(db, `SELECT invoice_no AS "invoiceNo", total, status, paid_at AS "paidAt" FROM platform_invoices WHERE tenant_id=$1 AND kind='INITIAL'`, [r.tenant_id]);
      const batches = await many(db, `SELECT id, status, total_rows AS "totalRows", valid_rows AS "validRows", errors, imported_count AS "importedCount" FROM product_import_batches WHERE tenant_id=$1 ORDER BY created_at DESC`, [r.tenant_id]);
      const state = await this.loadState(db, r.tenant_id, true);
      return { ...state, tenant, invoice, batches };
    });
  }

  async osTransition(ctx: AuthContext, id: string, to: OnboardingStage, note?: string | null) {
    if (to === 'DELIVERED') throw Errors.badRequest('USE_DELIVER', 'استخدم زر اعتماد التسليم', 'Use the deliver action');
    return this.db.platform(async (db) => {
      const r = await maybe<{ id: string; tenant_id: string; stage: OnboardingStage }>(db, `SELECT id, tenant_id, stage FROM onboarding_requests WHERE id=$1 FOR UPDATE`, [id]);
      if (!r) throw Errors.notFound('onboarding');
      if (!canTransitionOnboarding(r.stage, to)) {
        throw Errors.conflict('INVALID_TRANSITION', `ما يصير ننقل الطلب من ${r.stage} إلى ${to}`, `Cannot move from ${r.stage} to ${to}`);
      }
      if (to === 'MISSING_INFORMATION' && !note?.trim()) {
        throw Errors.badRequest('NOTE_REQUIRED', 'وضّح للتاجر وش البيانات الناقصة', 'Explain what is missing');
      }
      await db.query(`UPDATE onboarding_requests SET stage=$2, missing_info_note = CASE WHEN $2='MISSING_INFORMATION' THEN $3 ELSE missing_info_note END WHERE id=$1`, [id, to, note ?? null]);
      await db.query(`INSERT INTO onboarding_history (tenant_id, request_id, from_stage, to_stage, actor_user_id, note) VALUES ($1,$2,$3,$4,$5,$6)`, [r.tenant_id, id, r.stage, to, ctx.userId, note ?? null]);
      const taskFor: Partial<Record<OnboardingStage, string>> = { CONFIGURING: 'review', IMPORTING_PRODUCTS: 'configure', TESTING: 'configure', READY_FOR_DELIVERY: 'testing' };
      if (taskFor[to]) await this.markTask(db, id, taskFor[to]!, true, ctx.userId);
      if (to === 'MISSING_INFORMATION') {
        const owner = await one<{ phone: string }>(db, `SELECT u.phone FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=$1`, [r.tenant_id]);
        await this.notifications.enqueue(db, { tenantId: r.tenant_id, channel: 'WHATSAPP', recipient: owner.phone, template: 'ONBOARDING_MISSING_INFO', payload: { note } });
      }
      await audit(db, ctx, { tenantId: r.tenant_id, action: 'onboarding.transition', entityType: 'onboarding_request', entityId: id, before: { stage: r.stage }, after: { stage: to } });
      return this.loadState(db, r.tenant_id, true);
    });
  }

  async osSetTask(ctx: AuthContext, id: string, key: string, done: boolean) {
    return this.db.platform(async (db) => {
      const r = await maybe<{ tenant_id: string }>(db, `SELECT tenant_id FROM onboarding_requests WHERE id=$1`, [id]);
      if (!r) throw Errors.notFound('onboarding');
      if (key === 'delivery') throw Errors.badRequest('USE_DELIVER', 'مهمة التسليم تكتمل عند اعتماد التسليم', 'Delivery completes on deliver');
      await this.markTask(db, id, key, done, ctx.userId);
      await audit(db, ctx, { tenantId: r.tenant_id, action: 'onboarding.task', entityType: 'onboarding_task', entityId: key, after: { done } });
      return this.loadState(db, r.tenant_id, true);
    });
  }

  async osSaveNotes(ctx: AuthContext, id: string, notes: string) {
    return this.db.platform(async (db) => {
      const r = await maybe<{ tenant_id: string }>(db, `UPDATE onboarding_requests SET internal_notes=$2 WHERE id=$1 RETURNING tenant_id`, [id, notes]);
      if (!r) throw Errors.notFound('onboarding');
      await audit(db, ctx, { tenantId: r.tenant_id, action: 'onboarding.notes', entityType: 'onboarding_request', entityId: id });
      return { ok: true };
    });
  }

  /** استيراد المنتجات المعتمدة من دفعة تحقق. لا يُستورد نفس الملف مرتين. */
  async osImportProducts(ctx: AuthContext, id: string, batchId: string) {
    return this.db.platform(async (db) => {
      const r = await maybe<{ tenant_id: string }>(db, `SELECT tenant_id FROM onboarding_requests WHERE id=$1`, [id]);
      if (!r) throw Errors.notFound('onboarding');
      const result = await importProductBatch(db, r.tenant_id, batchId, ctx.userId);
      await this.markTask(db, id, 'import_products', true, ctx.userId);
      await audit(db, ctx, { tenantId: r.tenant_id, action: 'products.imported', entityType: 'product_import_batch', entityId: batchId, after: result });
      return result;
    });
  }

  /**
   * اعتماد التسليم: الاشتراك السنوي يبدأ من هذه اللحظة (لا من تاريخ الدفع).
   */
  async osDeliver(ctx: AuthContext, id: string, now = new Date()) {
    return this.db.platform(async (db) => {
      const r = await maybe<{ id: string; tenant_id: string; stage: OnboardingStage; subscription_id: string }>(
        db,
        `SELECT id, tenant_id, stage, subscription_id FROM onboarding_requests WHERE id=$1 FOR UPDATE`,
        [id],
      );
      if (!r) throw Errors.notFound('onboarding');
      if (r.stage !== 'READY_FOR_DELIVERY') {
        throw Errors.conflict('NOT_READY', 'الطلب لازم يكون في مرحلة "جاهز للتسليم"', 'Request must be READY_FOR_DELIVERY');
      }
      const branches = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM branches WHERE tenant_id=$1`, [r.tenant_id]);
      if (branches.n === 0) throw Errors.conflict('NO_BRANCHES', 'ما فيه فروع للمنشأة', 'Tenant has no branches');
      await provisionTenant(db, r.tenant_id);
      const term = termFromDelivery(now);
      const sub = await one<{ ends_at: Date }>(
        db,
        `UPDATE subscriptions SET status='ACTIVE', starts_at=$2, ends_at=$3, grace_ends_at=$4, retention_ends_at=$5
         WHERE id=$1 AND status='AWAITING_DELIVERY' RETURNING ends_at`,
        [r.subscription_id, term.startsAt, term.endsAt, graceEndsAt(term.endsAt), retentionEndsAt(term.endsAt)],
      ).catch(() => {
        throw Errors.conflict('SUBSCRIPTION_NOT_PAID', 'الاشتراك غير مدفوع أو مفعّل مسبقًا', 'Subscription is not awaiting delivery');
      });
      await db.query(`UPDATE tenants SET status='ACTIVE' WHERE id=$1`, [r.tenant_id]);
      await db.query(`UPDATE onboarding_requests SET stage='DELIVERED', delivered_at=$2, delivered_by=$3 WHERE id=$1`, [id, now, ctx.userId]);
      await this.markTask(db, id, 'delivery', true, ctx.userId);
      await db.query(`INSERT INTO onboarding_history (tenant_id, request_id, from_stage, to_stage, actor_user_id) VALUES ($1,$2,'READY_FOR_DELIVERY','DELIVERED',$3)`, [r.tenant_id, id, ctx.userId]);
      const owner = await one<{ phone: string }>(db, `SELECT u.phone FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=$1`, [r.tenant_id]);
      await this.notifications.enqueue(db, {
        tenantId: r.tenant_id,
        channel: 'WHATSAPP',
        recipient: owner.phone,
        template: 'ONBOARDING_DELIVERED',
        payload: { endsAt: new Date(sub.ends_at).toISOString().slice(0, 10) },
        dedupeKey: `delivered:${id}`,
      });
      await audit(db, ctx, { tenantId: r.tenant_id, action: 'onboarding.delivered', entityType: 'subscription', entityId: r.subscription_id, after: { startsAt: term.startsAt, endsAt: term.endsAt } });
      return { delivered: true, startsAt: term.startsAt.toISOString(), endsAt: term.endsAt.toISOString() };
    });
  }
}

/** تهيئة المنشأة: دليل الحسابات، المستودعات الافتراضية. آمنة للتكرار. */
export async function provisionTenant(db: Db, tenantId: string): Promise<void> {
  for (const a of DEFAULT_CHART) {
    await db.query(
      `INSERT INTO accounts (tenant_id, code, name_ar, name_en, type, system) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id, code) DO NOTHING`,
      [tenantId, a.code, a.nameAr, a.nameEn, a.type, a.system],
    );
  }
  await db.query(
    `INSERT INTO warehouses (tenant_id, branch_id, name_ar, is_default)
     SELECT b.tenant_id, b.id, 'مستودع ' || b.name_ar, true FROM branches b
     WHERE b.tenant_id=$1 AND NOT EXISTS (SELECT 1 FROM warehouses w WHERE w.branch_id=b.id AND w.is_default)`,
    [tenantId],
  );
}

export async function importProductBatch(db: Db, tenantId: string, batchId: string, userId: string | null) {
  const batch = await maybe<{ status: string; valid_rows: ImportedProductRow[] }>(
    db,
    `SELECT status, valid_rows FROM product_import_batches WHERE id=$1 AND tenant_id=$2 FOR UPDATE`,
    [batchId, tenantId],
  );
  if (!batch) throw Errors.notFound('import batch');
  if (batch.status === 'IMPORTED') throw Errors.conflict('ALREADY_IMPORTED', 'هذا الملف مستورد مسبقًا', 'Batch already imported');
  let created = 0;
  let skipped = 0;
  for (const row of batch.valid_rows) {
    let categoryId: string | null = null;
    if (row.category) {
      const c = await one<{ id: string }>(
        db,
        `INSERT INTO categories (tenant_id, name_ar) VALUES ($1,$2) ON CONFLICT (tenant_id, name_ar) DO UPDATE SET name_ar=EXCLUDED.name_ar RETURNING id`,
        [tenantId, row.category],
      );
      categoryId = c.id;
    }
    const exists = await maybe(
      db,
      `SELECT 1 FROM products WHERE tenant_id=$1 AND (name_ar=$2 OR ($3::text IS NOT NULL AND sku=$3) OR ($4::text IS NOT NULL AND barcode=$4))`,
      [tenantId, row.nameAr, row.sku, row.barcode],
    );
    if (exists) {
      skipped++;
      continue;
    }
    const ins = await db.query(
      `INSERT INTO products (tenant_id, category_id, name_ar, name_en, kind, price, cost, sku, barcode) VALUES ($1,$2,$3,$4,'SIMPLE',$5,$6,$7,$8)
       ON CONFLICT DO NOTHING`,
      [tenantId, categoryId, row.nameAr, row.nameEn, row.price, row.cost, row.sku, row.barcode],
    );
    if (ins.rowCount) created++;
    else skipped++;
  }
  await db.query(`UPDATE product_import_batches SET status='IMPORTED', imported_count=$2, imported_at=now(), imported_by=$3 WHERE id=$1`, [batchId, created, userId]);
  return { created, skipped };
}
