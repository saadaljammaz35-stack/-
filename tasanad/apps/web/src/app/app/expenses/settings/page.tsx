'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { LIMITABLE_ROLES, ROLE_LABELS, ROLE_PERMISSIONS, type MerchantRole } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { pctText, useExpenseAccess, type SpendSettings } from '@/lib/expenses';
import { parseSar, sarInput } from '@/lib/purchasing';
import { Forbidden } from '@/components/shell';
import { ExpensesTabs } from '@/components/expenses';
import { apiErrorText } from '@/components/purchasing';
import { Alert, Badge, Button, Card, ErrorState, Field, Input, Loading, PageHeader } from '@/components/ui';

type Draft = {
  expenseLimits: Record<string, string>;
  purchaseLimits: Record<string, string>;
  expenseAutoApproveMax: string;
  purchaseAutoApproveMax: string;
  warnPct: string;
};

function toDraft(s: SpendSettings): Draft {
  const limits = (m: Partial<Record<string, number>>) => Object.fromEntries(LIMITABLE_ROLES.map((r) => [r, m[r] === undefined ? '' : sarInput(m[r]!)]));
  return {
    expenseLimits: limits(s.expenseLimits),
    purchaseLimits: limits(s.purchaseLimits),
    expenseAutoApproveMax: s.expenseAutoApproveMax === null ? '' : sarInput(s.expenseAutoApproveMax),
    purchaseAutoApproveMax: s.purchaseAutoApproveMax === null ? '' : sarInput(s.purchaseAutoApproveMax),
    warnPct: String(s.budgetWarnBp / 100),
  };
}

/** فاضي = بدون قيمة، وغير ذلك لازم يكون مبلغًا صحيحًا (صفر مسموح للحدود). */
function optionalSar(v: string): { ok: boolean; value: number | null } {
  if (!v.trim()) return { ok: true, value: null };
  const n = parseSar(v);
  return n === null || n < 0 ? { ok: false, value: null } : { ok: true, value: n };
}

/** نسبة التنبيه من ١٠ إلى ٩٩ بخانتين عشريتين كحد أقصى ← نقاط أساس */
function warnBp(v: string): number | null {
  const n = Number(v.trim());
  if (!v.trim() || !Number.isFinite(n) || n < 10 || n > 99) return null;
  const bp = Math.round(n * 100);
  return Math.abs(bp - n * 100) < 1e-6 ? bp : null;
}

export default function SpendSettingsPage() {
  const { t, locale, sar } = useI18n();
  const access = useExpenseAccess();
  const qc = useQueryClient();
  const allowed = access.settings || access.approve || access.manage || access.purchasingApprove;
  const q = useQuery<SpendSettings>({ queryKey: ['spend-settings'], queryFn: () => api('/expenses/settings'), enabled: allowed });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (q.data) setDraft(toDraft(q.data));
  }, [q.data]);

  if (!allowed) return <Forbidden />;
  const editable = access.settings;

  const check = (d: Draft) => {
    const limits = (m: Record<string, string>) => {
      const out: Partial<Record<MerchantRole, number>> = {};
      for (const r of LIMITABLE_ROLES) {
        const x = optionalSar(m[r] ?? '');
        if (!x.ok) return null;
        if (x.value !== null) out[r] = x.value;
      }
      return out;
    };
    const expenseLimits = limits(d.expenseLimits);
    const purchaseLimits = limits(d.purchaseLimits);
    const ea = optionalSar(d.expenseAutoApproveMax);
    const pa = optionalSar(d.purchaseAutoApproveMax);
    const warn = warnBp(d.warnPct);
    if (!expenseLimits || !purchaseLimits || !ea.ok || !pa.ok || warn === null) return null;
    return { expenseLimits, purchaseLimits, expenseAutoApproveMax: ea.value, purchaseAutoApproveMax: pa.value, budgetWarnBp: warn };
  };

  async function save(d: Draft) {
    const body = check(d);
    if (!body) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const r = await api<SpendSettings>('/expenses/settings', { method: 'PUT', body });
      qc.setQueryData(['spend-settings'], r);
      setDraft(toDraft(r));
      setSaved(true);
    } catch (e) {
      setError(apiErrorText(e, locale, t));
    } finally {
      setBusy(false);
    }
  }

  const roleLabel = (r: MerchantRole) => t(ROLE_LABELS[r].ar, ROLE_LABELS[r].en);
  const limitRows = (kind: 'expenseLimits' | 'purchaseLimits', perm: 'expenses.approve' | 'purchasing.approve', d: Draft) =>
    LIMITABLE_ROLES.map((r) => {
      const v = d[kind][r] ?? '';
      const bad = !optionalSar(v).ok;
      return (
        <Field
          key={r}
          htmlFor={`${kind}-${r}`}
          label={
            <span className="flex flex-wrap items-center gap-2">
              {roleLabel(r)}
              {ROLE_PERMISSIONS[r].includes(perm) && <Badge tone="info">{t('يعتمد افتراضيًا', 'Approves by default')}</Badge>}
            </span>
          }
          error={bad ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}
        >
          <Input
            id={`${kind}-${r}`}
            dir="ltr"
            inputMode="decimal"
            placeholder={t('بدون حد', 'No limit')}
            value={v}
            disabled={!editable}
            onChange={(e) => setDraft({ ...d, [kind]: { ...d[kind], [r]: e.target.value } })}
            data-testid={`${kind}-${r}`}
          />
        </Field>
      );
    });

  return (
    <>
      <PageHeader
        title={t('حدود الاعتماد', 'Approval limits')}
        subtitle={t(
          'من يعتمد المصروفات وأوامر الشراء وإلى أي مبلغ. ما أحد يعتمد شي أنشأه بنفسه، وصاحب المنشأة بلا حد.',
          'Who approves expenses and purchase orders, and up to what amount. Nobody approves what they created; the owner has no limit.',
        )}
      />
      <ExpensesTabs />
      {!editable && (
        <div className="mb-4">
          <Alert tone="info">{t('تقدر تشوف الحدود فقط؛ تعديلها لمن عنده صلاحية إدارة الإعدادات.', 'You can view the limits only; changing them needs settings permission.')}</Alert>
        </div>
      )}
      {q.isPending || (!draft && !q.isError) ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        draft && (
          <div className="space-y-5">
            <div className="grid gap-5 lg:grid-cols-2">
              <Card title={t('اعتماد المصروفات', 'Expense approval')}>
                <p className="mb-4 text-sm text-muted">
                  {t(
                    'أعلى مبلغ يعتمده كل دور. فاضي = بدون حد، وصلاحية «اعتماد المصروفات» هي اللي تحدد من يعتمد أصلًا.',
                    'The most each role can approve. Empty = no limit; the “approve expenses” permission decides who can approve at all.',
                  )}
                </p>
                <div className="grid gap-3 sm:grid-cols-2">{limitRows('expenseLimits', 'expenses.approve', draft)}</div>
                <div className="mt-4 border-t border-border pt-4">
                  <Field
                    htmlFor="expense-auto"
                    label={t('اعتماد تلقائي حتى (ريال)', 'Auto-approve up to (SAR)')}
                    hint={
                      draft.expenseAutoApproveMax.trim()
                        ? t('أي مصروف بهذا المبلغ أو أقل يُعتمد لحظة تسجيله.', 'Any expense at or below this is approved when recorded.')
                        : t('فاضي = كل مصروف يحتاج معتمدًا (إلا ما يسجله صاحب المنشأة).', 'Empty = every expense needs an approver (except the owner’s own).')
                    }
                    error={!optionalSar(draft.expenseAutoApproveMax).ok ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}
                  >
                    <Input
                      id="expense-auto"
                      dir="ltr"
                      inputMode="decimal"
                      placeholder={t('بدون', 'None')}
                      value={draft.expenseAutoApproveMax}
                      disabled={!editable}
                      onChange={(e) => setDraft({ ...draft, expenseAutoApproveMax: e.target.value })}
                      data-testid="expense-auto"
                    />
                  </Field>
                </div>
              </Card>

              <Card title={t('اعتماد أوامر الشراء', 'Purchase order approval')}>
                <p className="mb-4 text-sm text-muted">{t('نفس الفكرة لأوامر الشراء قبل إرسالها للمورد.', 'The same for purchase orders before they are sent to the supplier.')}</p>
                <div className="grid gap-3 sm:grid-cols-2">{limitRows('purchaseLimits', 'purchasing.approve', draft)}</div>
                <div className="mt-4 border-t border-border pt-4">
                  <Field
                    htmlFor="purchase-auto"
                    label={t('اعتماد تلقائي حتى (ريال)', 'Auto-approve up to (SAR)')}
                    hint={t('أمر الشراء بهذا الإجمالي أو أقل يُعتمد عند رفعه.', 'Orders at or below this total are approved on submission.')}
                    error={!optionalSar(draft.purchaseAutoApproveMax).ok ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}
                  >
                    <Input
                      id="purchase-auto"
                      dir="ltr"
                      inputMode="decimal"
                      placeholder={t('بدون', 'None')}
                      value={draft.purchaseAutoApproveMax}
                      disabled={!editable}
                      onChange={(e) => setDraft({ ...draft, purchaseAutoApproveMax: e.target.value })}
                      data-testid="purchase-auto"
                    />
                  </Field>
                </div>
              </Card>
            </div>

            <Card title={t('تنبيه الميزانية', 'Budget alert')}>
              <div className="max-w-xs">
                <Field
                  htmlFor="warn-pct"
                  label={t('نبّهني عند (٪ من الميزانية)', 'Alert me at (% of budget)')}
                  hint={t('من ١٠ إلى ٩٩. وعند التجاوز يوصل تنبيه ثاني.', 'Between 10 and 99. A second alert comes when it is exceeded.')}
                  error={warnBp(draft.warnPct) === null ? t('أدخل رقمًا من ١٠ إلى ٩٩', 'Enter 10 to 99') : undefined}
                >
                  <Input
                    id="warn-pct"
                    dir="ltr"
                    inputMode="decimal"
                    value={draft.warnPct}
                    disabled={!editable}
                    onChange={(e) => setDraft({ ...draft, warnPct: e.target.value })}
                    data-testid="warn-pct"
                  />
                </Field>
              </div>
              {q.data && <p className="mt-2 text-xs text-muted">{t(`المحفوظ حاليًا: ${pctText(q.data.budgetWarnBp)}`, `Currently saved: ${pctText(q.data.budgetWarnBp)}`)}</p>}
            </Card>

            {error && <Alert tone="danger">{error}</Alert>}
            {saved && <Alert tone="success">{t('حُفظت الحدود.', 'Limits saved.')}</Alert>}
            {editable && (
              <Button loading={busy} disabled={!check(draft)} onClick={() => save(draft)} data-testid="limits-save">
                {t('احفظ الحدود', 'Save limits')}
              </Button>
            )}
            {q.data?.expenseAutoApproveMax != null && (
              <p className="text-xs text-muted">
                {t(`المصروف حتى ${sar(q.data.expenseAutoApproveMax)} يُعتمد تلقائيًا حاليًا.`, `Expenses up to ${sar(q.data.expenseAutoApproveMax)} are auto-approved now.`)}
              </p>
            )}
          </div>
        )
      )}
    </>
  );
}
