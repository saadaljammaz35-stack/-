import { Injectable } from '@nestjs/common';
import { computeQuote, normalizePartnerCode, type PlanCode, type PlanVersion, type Quote } from '@tasanad/domain';
import { DbService, maybe, many, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { SettingsService } from '../settings/settings.service.js';

interface PlanVersionRow {
  id: string;
  plan_code: PlanCode;
  version: number;
  name_ar: string;
  name_en: string;
  annual_price: number;
  additional_branch_discount_bp: number;
  additional_branch_price: number;
  application_fee: number;
  camera_annual_price: number;
  features: Record<string, unknown>;
  is_highlighted: boolean;
  effective_from: Date;
}

export function toPlanVersion(r: PlanVersionRow): PlanVersion {
  return {
    id: r.id,
    planCode: r.plan_code,
    nameAr: r.name_ar,
    nameEn: r.name_en,
    annualPrice: r.annual_price,
    additionalBranchDiscountBp: r.additional_branch_discount_bp,
    applicationFee: r.application_fee,
    cameraAnnualPrice: r.camera_annual_price,
    isHighlighted: r.is_highlighted,
  };
}

const CURRENT_SQL = `
  SELECT DISTINCT ON (pv.plan_code) pv.*, p.name_ar, p.name_en, p.sort
  FROM plan_versions pv JOIN plans p ON p.code = pv.plan_code
  WHERE p.active AND pv.effective_from <= now()
  ORDER BY pv.plan_code, pv.effective_from DESC, pv.version DESC`;

@Injectable()
export class PlansService {
  constructor(
    private readonly db: DbService,
    private readonly settings: SettingsService,
  ) {}

  async current(db?: Db): Promise<(PlanVersionRow & { sort: number })[]> {
    const run = async (c: Db) => (await many<PlanVersionRow & { sort: number }>(c, CURRENT_SQL)).sort((a, b) => a.sort - b.sort);
    return db ? run(db) : this.db.platform(run);
  }

  async publicPlans() {
    const [rows, vat] = await Promise.all([this.current(), this.settings.get('platform.vat')]);
    return {
      currency: 'SAR',
      billing: 'ANNUAL_ONLY',
      vat,
      plans: rows.map((r) => ({
        planVersionId: r.id,
        code: r.plan_code,
        version: r.version,
        nameAr: r.name_ar,
        nameEn: r.name_en,
        annualPrice: r.annual_price,
        additionalBranchPrice: r.additional_branch_price,
        additionalBranchDiscountBp: r.additional_branch_discount_bp,
        applicationFee: r.application_fee,
        cameraAnnualPrice: r.camera_annual_price,
        features: r.features,
        isHighlighted: r.is_highlighted,
      })),
    };
  }

  /** سعر التجديد: الرسوم السنوية فقط (بدون رسوم التطبيق لمرة وحدة) من نسخة السعر الحالية للباقة. */
  async renewalPricing(db: Db, input: { planCode: PlanCode; branchCount: number; cameraCount: number }) {
    const row = (await this.current(db)).find((r) => r.plan_code === input.planCode);
    if (!row) throw Errors.notFound('plan');
    const vat = await this.settings.get('platform.vat', db);
    const q = computeQuote(toPlanVersion(row), { ...input, withApplication: false }, vat);
    const lines = q.lines.filter((l) => l.recurring);
    return { planVersionId: row.id, quote: q, lines };
  }

  /** يحسب العرض في الخادم من نسخة السعر الحالية ويحفظه. لا يثق بأي مبلغ من الواجهة. */
  async createQuote(input: { planCode: PlanCode; branchCount: number; cameraCount: number; withApplication: boolean; referralCode?: string | null }, userId: string | null) {
    return this.db.platform(async (db) => {
      const row = (await this.current(db)).find((r) => r.plan_code === input.planCode);
      if (!row) throw Errors.notFound('plan');
      const vat = await this.settings.get('platform.vat', db);
      const q = computeQuote(toPlanVersion(row), input, vat);
      // كود شريك مكتوب: يُتحقق منه الآن (لا يُحفظ كود غير صالح ويضيع على التاجر بصمت)
      let referralCode: string | null = null;
      if (input.referralCode) {
        referralCode = normalizePartnerCode(input.referralCode);
        const ok = referralCode && (await maybe(db, `SELECT 1 FROM partners WHERE code=$1 AND status='ACTIVE'`, [referralCode]));
        if (!ok) throw Errors.badRequest('INVALID_REFERRAL_CODE', 'كود الإحالة غير صحيح أو غير فعّال', 'This referral code is not valid');
      }
      const saved = await one<{ id: string; expires_at: Date }>(
        db,
        `INSERT INTO pricing_quotes (user_id, plan_version_id, branch_count, camera_count, with_application, lines, subtotal,
            recurring_subtotal, one_time_subtotal, vat_mode, vat_rate_bp, vat, total, referral_code, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now() + interval '30 minutes') RETURNING id, expires_at`,
        [
          userId,
          row.id,
          input.branchCount,
          input.cameraCount,
          input.withApplication,
          JSON.stringify(q.lines),
          q.subtotal,
          q.recurringSubtotal,
          q.oneTimeSubtotal,
          q.vatMode,
          q.vatRateBp,
          q.vat,
          q.total,
          referralCode,
        ],
      );
      return { quoteId: saved.id, expiresAt: saved.expires_at, planNameAr: row.name_ar, planNameEn: row.name_en, ...q };
    });
  }

  async getQuote(db: Db, quoteId: string) {
    return maybe<{
      id: string;
      user_id: string | null;
      plan_version_id: string;
      branch_count: number;
      camera_count: number;
      with_application: boolean;
      lines: Quote['lines'];
      subtotal: number;
      recurring_subtotal: number;
      one_time_subtotal: number;
      vat_mode: string;
      vat_rate_bp: number;
      vat: number;
      total: number;
      referral_code: string | null;
      expires_at: Date;
    }>(db, `SELECT * FROM pricing_quotes WHERE id = $1`, [quoteId]);
  }
}
