import { checkApproval, parseApprovalLimits, type MerchantRole } from '@tasanad/domain';
import { maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { hasPerm, type AuthContext } from '../../common/auth-context.js';

/**
 * سياسة الصرف المشتركة بين المشتريات والمصروفات: حدود الاعتماد لكل دور، الاعتماد التلقائي، وتنبيه الميزانية.
 */
export interface SpendSettings {
  expenseLimits: Partial<Record<MerchantRole, number>>;
  purchaseLimits: Partial<Record<MerchantRole, number>>;
  expenseAutoApproveMax: number | null;
  purchaseAutoApproveMax: number | null;
  budgetWarnBp: number;
}

export const DEFAULT_SPEND_SETTINGS: SpendSettings = {
  expenseLimits: {},
  purchaseLimits: {},
  expenseAutoApproveMax: null,
  purchaseAutoApproveMax: null,
  budgetWarnBp: 8000,
};

export async function loadSpendSettings(db: Db, tenantId: string): Promise<SpendSettings> {
  const r = await maybe<{ expense_limits: unknown; purchase_limits: unknown; expense_auto_approve_max: number | null; purchase_auto_approve_max: number | null; budget_warn_bp: number }>(
    db,
    `SELECT expense_limits, purchase_limits, expense_auto_approve_max, purchase_auto_approve_max, budget_warn_bp FROM spend_settings WHERE tenant_id=$1`,
    [tenantId],
  );
  if (!r) return DEFAULT_SPEND_SETTINGS;
  const safe = (v: unknown) => {
    try {
      return parseApprovalLimits(v);
    } catch {
      // قيمة غير صالحة ما توقف الاعتماد: نتجاهلها (الحفظ من الواجهة يتحقق دائمًا)
      return {};
    }
  };
  return {
    expenseLimits: safe(r.expense_limits),
    purchaseLimits: safe(r.purchase_limits),
    expenseAutoApproveMax: r.expense_auto_approve_max,
    purchaseAutoApproveMax: r.purchase_auto_approve_max,
    budgetWarnBp: r.budget_warn_bp,
  };
}

/** هل المنشأة مسجلة في الضريبة (تسترد ضريبة المدخلات) ونسبتها. */
export async function tenantVat(db: Db, tenantId: string): Promise<{ vatRegistered: boolean; vatRateBp: number }> {
  const t = await one<{ vat_registered: boolean; vat_rate_bp: number }>(db, `SELECT vat_registered, vat_rate_bp FROM tenants WHERE id=$1`, [tenantId]);
  return { vatRegistered: t.vat_registered, vatRateBp: t.vat_rate_bp };
}

/** الفروع المسموحة للمستخدم (فارغ = كل الفروع). */
export function branchScope(ctx: AuthContext): string[] | null {
  return ctx.membership?.branchIds ?? null;
}

export function roleOf(ctx: AuthContext): MerchantRole {
  if (!ctx.membership) throw Errors.forbidden();
  return ctx.membership.role;
}

/** يرمي خطأ واضحًا إذا المعتمد هو المنشئ أو المبلغ فوق حد دوره. */
export function assertCanApprove(ctx: AuthContext, input: { amount: number; creatorId: string; limits: Partial<Record<MerchantRole, number>> }): void {
  const r = checkApproval({ amount: input.amount, creatorId: input.creatorId, approverId: ctx.userId ?? '', approverRole: roleOf(ctx), limits: input.limits });
  if (r.ok) return;
  if (r.reason === 'SELF_APPROVAL') {
    throw Errors.conflict('SELF_APPROVAL', 'ما تقدر تعتمد طلبًا أنشأته أنت. يعتمده شخص ثاني عنده الصلاحية.', 'You cannot approve something you created. Another approver must do it.');
  }
  throw Errors.conflict('APPROVAL_LIMIT', 'المبلغ أعلى من حد الاعتماد لدورك. يعتمده صاحب المنشأة أو دور حده أعلى.', 'The amount is above your role approval limit.', { limit: r.limit });
}

/** جوال صاحب المنشأة لتنبيهات الميزانية (تُلتقط في التطوير ولا تُرسل حتى يُربط مزود الرسائل). */
export async function ownerPhone(db: Db, tenantId: string): Promise<string | null> {
  const r = await maybe<{ phone: string | null }>(db, `SELECT u.phone FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=$1`, [tenantId]);
  return r?.phone ?? null;
}

/** يوحّد جوال أو هاتف المورد إلى صيغة دولية (+…)، أو null إذا غير مفهوم. */
export function normalizeSupplierPhone(input: string): string | null {
  const digits = input.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[\s\-()]/g, '');
  const mobile = /^(?:\+?966|00966)?0?(5\d{8})$/.exec(digits);
  if (mobile) return `+966${mobile[1]}`;
  // هاتف ثابت سعودي (011…، 012…) والرقم الموحد 920…
  const landline = /^(?:\+?966|00966|0)([1-7]\d{7})$/.exec(digits);
  if (landline) return `+966${landline[1]}`;
  const unified = /^(?:\+?966|00966)?(9200\d{5})$/.exec(digits);
  if (unified) return `+966${unified[1]}`;
  const intl = /^(?:\+|00)([1-9]\d{7,14})$/.exec(digits);
  if (intl) return `+${intl[1]}`;
  return null;
}

/** أي صلاحية مشتريات تكفي للعرض (المستلم يحتاج يشوف الأمر اللي يستلمه، والمحاسب يشوف الموردين اللي يدفع لهم). */
export function canViewPurchasing(ctx: AuthContext): boolean {
  return (['purchasing.view', 'purchasing.manage', 'purchasing.approve', 'purchasing.receive', 'purchasing.pay'] as const).some((p) => hasPerm(ctx, p));
}
