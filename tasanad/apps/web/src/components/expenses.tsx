'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { inclusiveVat, uuidv7 } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { riyadhDate, useDashboard } from '@/lib/merchant';
import { categoryLabel, EXPENSE_CATEGORY_KEYS, useExpenseAccess, type AdvanceRow, type ExpenseCategory, type ExpenseDetail, type ExpensePaymentMethod, type ExpenseStatus } from '@/lib/expenses';
import { parseSar, PURCHASING_PERMS, sarInput, type SupplierRow } from '@/lib/purchasing';
import { useMe } from '@/lib/session';
import { useAllowedBranches } from './filters';
import { SectionTabs, type SectionTab } from './section-tabs';
import { AttachmentInput, type UploadedFile } from './attachment';
import { apiErrorText, DetailList } from './purchasing';
import { Alert, Badge, Button, ErrorState, Field, Input, Loading, Modal, Money, Select, Textarea } from './ui';

export function ExpensesTabs() {
  const { t } = useI18n();
  const a = useExpenseAccess();
  const tabs: SectionTab[] = [
    { href: '/app/expenses', ar: 'المصروفات', en: 'Expenses', exact: true, testId: 'tab-expenses' },
    { href: '/app/expenses/advances', ar: 'العهد', en: 'Cash advances', testId: 'tab-advances' },
  ];
  if (a.seeAll) {
    tabs.push(
      { href: '/app/expenses/recurring', ar: 'المتكررة', en: 'Recurring', testId: 'tab-recurring' },
      { href: '/app/expenses/budgets', ar: 'الميزانيات', en: 'Budgets', testId: 'tab-budgets' },
      { href: '/app/expenses/reports', ar: 'التقارير', en: 'Reports', testId: 'tab-reports' },
    );
  }
  if (a.settings || a.approve || a.manage || a.purchasingApprove) tabs.push({ href: '/app/expenses/settings', ar: 'حدود الاعتماد', en: 'Approval limits', testId: 'tab-spend-settings' });
  return <SectionTabs label={t('أقسام المصروفات', 'Expense sections')} tabs={tabs} />;
}

const STATUS_TONE: Record<ExpenseStatus, 'warning' | 'success' | 'danger' | 'neutral'> = {
  PENDING_APPROVAL: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};

export function ExpenseStatusBadge({ status }: { status: ExpenseStatus }) {
  const label = useLabel();
  return <Badge tone={STATUS_TONE[status]}>{label('expenseStatus', status)}</Badge>;
}

/** العهد المفتوحة اللي يقدر المستخدم يصرف منها (كل العهد لمن يرى الكل، وعهده هو لغيره). */
export function useOpenAdvances() {
  return useQuery<AdvanceRow[]>({ queryKey: ['advances'], queryFn: () => api('/expenses/advances'), select: (rows) => rows.filter((r) => r.status === 'OPEN') });
}

type DuplicateInfo = { reason: 'SAME_FILE' | 'SIMILAR'; expenseNo: number; id: string };

/** تسجيل مصروف: المبلغ شامل الضريبة، والضريبة القابلة للاسترداد تُفصل فقط للمنشأة المسجلة في الضريبة. */
export function NewExpenseModal({ presetAdvance, onClose, onSaved }: { presetAdvance?: AdvanceRow; onClose: () => void; onSaved: (e: ExpenseDetail) => void }) {
  const { t, locale, sar } = useI18n();
  const label = useLabel();
  const access = useExpenseAccess();
  const me = useMe();
  const dash = useDashboard();
  const branches = useAllowedBranches();
  const advances = useOpenAdvances();
  const canListSuppliers = PURCHASING_PERMS.some((p) => me.data?.active?.permissions.includes(p));
  const suppliers = useQuery<{ items: SupplierRow[] }>({
    queryKey: ['suppliers', 'active-options'],
    queryFn: () => api('/suppliers?status=ACTIVE&pageSize=200'),
    enabled: canListSuppliers && access.create,
  });
  const [id] = useState(() => uuidv7());
  const [branchId, setBranchId] = useState(presetAdvance?.branchId ?? '');
  const [category, setCategory] = useState<ExpenseCategory>('OTHER');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [vat, setVat] = useState('');
  const [expenseDate, setExpenseDate] = useState(riyadhDate());
  const [method, setMethod] = useState<ExpensePaymentMethod>(presetAdvance || !access.create ? 'PETTY_CASH' : 'CASH');
  const [advanceId, setAdvanceId] = useState(presetAdvance?.id ?? '');
  const [supplierId, setSupplierId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [payee, setPayee] = useState('');
  const [emergency, setEmergency] = useState(false);
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [duplicate, setDuplicate] = useState<DuplicateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const vatRegistered = !!dash.data?.tenant.vatRegistered;
  const vatRateBp = dash.data?.tenant.vatRateBp ?? 0;
  const myId = me.data?.user.id;
  // من يصرف من عهدته فقط يبدأ بفرع عهدته
  const defaultBranch = presetAdvance?.branchId ?? (!access.create ? advances.data?.find((a) => a.holderId === myId)?.branchId : undefined) ?? branches[0]?.id ?? '';
  const effectiveBranch = branchId || defaultBranch;
  const branchAdvances = (advances.data ?? []).filter((a) => a.branchId === effectiveBranch && (access.create || a.holderId === myId));
  const effectiveAdvanceId = advanceId || (branchAdvances.length === 1 ? branchAdvances[0]!.id : '');
  const methods: ExpensePaymentMethod[] = access.create ? ['CASH', 'BANK', 'PETTY_CASH', ...(canListSuppliers ? (['PAYABLE'] as const) : [])] : ['PETTY_CASH'];
  const value = parseSar(amount);
  const vatValue = vat.trim() ? parseSar(vat) : 0;
  const advance = branchAdvances.find((a) => a.id === effectiveAdvanceId);
  const advanceLeft = advance ? advance.amount - advance.approved - advance.pending : null;
  const valid =
    !!effectiveBranch &&
    description.trim().length >= 2 &&
    value !== null &&
    value > 0 &&
    vatValue !== null &&
    vatValue < (value ?? 0) &&
    /^\d{4}-\d{2}-\d{2}$/.test(expenseDate) &&
    (method !== 'PETTY_CASH' || !!advance) &&
    (method !== 'PAYABLE' || !!supplierId);

  async function save(confirmDuplicate = false) {
    setBusy(true);
    setError(null);
    try {
      const r = await api<ExpenseDetail>('/expenses', {
        body: {
          id,
          branchId: effectiveBranch,
          category,
          description: description.trim(),
          amount: value,
          vat: vatRegistered ? vatValue : 0,
          expenseDate,
          supplierId: supplierId || null,
          payee: payee.trim() || null,
          paymentMethod: method,
          advanceId: method === 'PETTY_CASH' ? effectiveAdvanceId : null,
          dueDate: method === 'PAYABLE' && dueDate ? dueDate : null,
          emergency,
          fileId: file?.fileId ?? null,
          confirmDuplicate,
        },
      });
      onSaved(r);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'POSSIBLE_DUPLICATE') {
        setDuplicate(((e.details as { duplicate?: DuplicateInfo } | undefined)?.duplicate ?? null) || { reason: 'SIMILAR', expenseNo: 0, id: '' });
        setError(e.text(locale));
      } else setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <Modal open wide onClose={busy ? () => undefined : onClose} title={t('مصروف جديد', 'New expense')}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('الفرع', 'Branch')} htmlFor="ex-branch">
            <Select
              id="ex-branch"
              value={effectiveBranch}
              onChange={(e) => {
                setBranchId(e.target.value);
                setAdvanceId('');
              }}
              disabled={!!presetAdvance}
              data-testid="ex-branch"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('الفئة', 'Category')} htmlFor="ex-cat">
            <Select id="ex-cat" value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)} data-testid="ex-category">
              {EXPENSE_CATEGORY_KEYS.map((c) => (
                <option key={c} value={c}>
                  {categoryLabel(c, t)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="sm:col-span-2">
            <Field label={t('الوصف', 'Description')} htmlFor="ex-desc">
              <Input
                id="ex-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={300}
                placeholder={t('مثل: صيانة مكيف الصالة', 'e.g. AC maintenance')}
                data-testid="ex-desc"
              />
            </Field>
          </div>
          <Field
            label={t('المبلغ المدفوع شامل الضريبة (ريال)', 'Amount paid incl. VAT (SAR)')}
            htmlFor="ex-amount"
            error={amount && (value === null || value <= 0) ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}
          >
            <Input id="ex-amount" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="ex-amount" />
          </Field>
          {vatRegistered ? (
            <Field
              label={t('منها ضريبة القيمة المضافة (ريال)', 'Of which VAT (SAR)')}
              htmlFor="ex-vat"
              hint={t('من فاتورة ضريبية فقط. اتركها صفر إذا ما فيه فاتورة ضريبية.', 'Only from a tax invoice. Leave 0 without a tax invoice.')}
              error={vat && (vatValue === null || (value !== null && vatValue >= value)) ? t('الضريبة لازم تكون أقل من المبلغ', 'VAT must be less than the amount') : undefined}
            >
              <div className="flex gap-2">
                <Input id="ex-vat" dir="ltr" inputMode="decimal" value={vat} onChange={(e) => setVat(e.target.value)} placeholder="0" data-testid="ex-vat" />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-11 shrink-0"
                  disabled={value === null || !vatRateBp}
                  data-testid="ex-vat-calc"
                  onClick={() => value !== null && setVat(sarInput(inclusiveVat(value, vatRateBp)))}
                >
                  {t(`احسب ${vatRateBp / 100}٪`, `Calc ${vatRateBp / 100}%`)}
                </Button>
              </div>
            </Field>
          ) : (
            <Field label={t('الضريبة', 'VAT')}>
              <p className="text-sm text-muted">{t('منشأتك غير مسجلة في الضريبة، فالمبلغ كامل يُحسب تكلفة.', 'Your business isn’t VAT-registered, so the full amount is a cost.')}</p>
            </Field>
          )}
          <Field label={t('تاريخ المصروف', 'Expense date')} htmlFor="ex-date">
            <Input id="ex-date" type="date" dir="ltr" value={expenseDate} max={riyadhDate()} onChange={(e) => setExpenseDate(e.target.value)} data-testid="ex-date" />
          </Field>
          <Field label={t('طريقة الدفع', 'Paid by')} htmlFor="ex-method">
            <Select id="ex-method" value={method} onChange={(e) => setMethod(e.target.value as ExpensePaymentMethod)} disabled={!!presetAdvance} data-testid="ex-method">
              {methods.map((m) => (
                <option key={m} value={m}>
                  {label('expenseMethod', m)}
                </option>
              ))}
            </Select>
          </Field>
          {method === 'PETTY_CASH' && (
            <Field
              label={t('العهدة', 'Cash advance')}
              htmlFor="ex-adv"
              hint={advanceLeft !== null ? `${t('المتبقي فيها', 'Left in it')}: ${sar(advanceLeft)}` : undefined}
              error={!advances.isPending && branchAdvances.length === 0 ? t('ما فيه عهدة مفتوحة في هذا الفرع', 'No open advance in this branch') : undefined}
            >
              <Select id="ex-adv" value={effectiveAdvanceId} onChange={(e) => setAdvanceId(e.target.value)} disabled={!!presetAdvance} data-testid="ex-advance">
                <option value="">{t('اختر العهدة', 'Choose the advance')}</option>
                {branchAdvances.map((a) => (
                  <option key={a.id} value={a.id}>
                    {`#${a.advanceNo} · ${a.holderName ?? ''} · ${a.purpose}`}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {method === 'PAYABLE' && (
            <>
              <Field
                label={t('المورد', 'Supplier')}
                htmlFor="ex-sup"
                hint={t('يدخل المبلغ في مستحقات المورد ويُسدد من صفحة المستحقات.', 'The amount is added to the supplier’s balance and paid from Payables.')}
              >
                <Select id="ex-sup" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} data-testid="ex-supplier">
                  <option value="">{t('اختر المورد', 'Choose a supplier')}</option>
                  {suppliers.data?.items.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nameAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('تاريخ الاستحقاق (اختياري)', 'Due date (optional)')} htmlFor="ex-due" hint={t('الافتراضي حسب مدة السداد للمورد', 'Defaults to the supplier’s payment terms')}>
                <Input id="ex-due" type="date" dir="ltr" value={dueDate} min={expenseDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
            </>
          )}
          {method !== 'PAYABLE' && (
            <Field label={t('المدفوع له (اختياري)', 'Paid to (optional)')} htmlFor="ex-payee">
              <Input id="ex-payee" value={payee} onChange={(e) => setPayee(e.target.value)} maxLength={120} placeholder={t('مثل: شركة الكهرباء', 'e.g. electricity company')} data-testid="ex-payee" />
            </Field>
          )}
        </div>
        <AttachmentInput
          endpoint="/expenses/receipt-files"
          maxBytes={5 * 1024 * 1024}
          value={file}
          onChange={setFile}
          label={t('صورة الفاتورة أو الإيصال (اختياري)', 'Invoice or receipt photo (optional)')}
          testId="ex-file"
        />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4" checked={emergency} onChange={(e) => setEmergency(e.target.checked)} data-testid="ex-emergency" />
          <span>
            <span className="font-semibold">{t('مصروف طارئ', 'Emergency expense')}</span>
            <span className="block text-xs text-muted">
              {t('يظهر أول القائمة عند المعتمد ويُفصل في التقارير. الاعتماد يبقى مطلوبًا.', 'Shown first to approvers and reported separately. Approval is still required.')}
            </span>
          </span>
        </label>
        {error && (
          <Alert tone={duplicate ? 'warning' : 'danger'} title={duplicate ? t('يمكن مكرر', 'Possible duplicate') : undefined}>
            {error}
          </Alert>
        )}
        {duplicate ? (
          <div className="flex flex-wrap gap-2">
            <Button loading={busy} onClick={() => save(true)} data-testid="ex-confirm-duplicate">
              {t('متأكد، سجّله', 'I’m sure, record it')}
            </Button>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              {t('لا، ألغِ', 'No, cancel')}
            </Button>
          </div>
        ) : (
          <Button className="w-full" loading={busy} disabled={!valid} onClick={() => save(false)} data-testid="ex-save">
            {t('سجّل المصروف', 'Record expense')}
          </Button>
        )}
      </div>
    </Modal>
  );
}

/** تفاصيل مصروف مع الاعتماد أو الرفض أو الإلغاء حسب الصلاحية. */
export function ExpenseModal({ expenseId, onClose, onChanged }: { expenseId: string; onClose: () => void; onChanged: () => void }) {
  const { t, locale, date } = useI18n();
  const label = useLabel();
  const access = useExpenseAccess();
  const q = useQuery<ExpenseDetail>({ queryKey: ['expense', expenseId], queryFn: () => api(`/expenses/${expenseId}`) });
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function act(action: 'approve' | 'reject' | 'cancel') {
    setBusy(action);
    setError(null);
    try {
      await api(`/expenses/${expenseId}/${action}`, action === 'reject' ? { body: { reason: reason.trim() } } : { method: 'POST' });
      await q.refetch();
      setRejecting(false);
      onChanged();
    } catch (e) {
      setError(apiErrorText(e, locale, t));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open wide onClose={busy ? () => undefined : onClose} title={q.data ? `${t('مصروف', 'Expense')} #${q.data.expenseNo}` : t('مصروف', 'Expense')}>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="space-y-4">
          <DetailList
            rows={[
              [t('الحالة', 'Status'), <ExpenseStatusBadge key="s" status={q.data.status} />],
              [t('الفئة', 'Category'), categoryLabel(q.data.category, t)],
              [t('الوصف', 'Description'), q.data.description],
              [t('المبلغ شامل الضريبة', 'Amount incl. VAT'), <Money key="a" value={q.data.amount} className="font-bold" />],
              ...(q.data.vat > 0 ? [[t('منها ضريبة قابلة للاسترداد', 'Recoverable VAT'), <Money key="v" value={q.data.vat} />] as [string, ReactNode]] : []),
              [t('التكلفة على المنشأة', 'Cost to the business'), <Money key="c" value={q.data.cost} />],
              [t('التاريخ', 'Date'), date(q.data.expenseDate)],
              [t('الفرع', 'Branch'), q.data.branchName],
              [t('طريقة الدفع', 'Paid by'), `${label('expenseMethod', q.data.paymentMethod)}${q.data.advanceNo ? ` #${q.data.advanceNo}` : ''}`],
              ...(q.data.supplierName ? [[t('المورد', 'Supplier'), q.data.supplierName] as [string, ReactNode]] : []),
              ...(q.data.payee ? [[t('المدفوع له', 'Paid to'), q.data.payee] as [string, ReactNode]] : []),
              ...(q.data.dueDate ? [[t('يستحق', 'Due'), date(q.data.dueDate)] as [string, ReactNode]] : []),
              [t('سجّله', 'Recorded by'), `${q.data.createdByName ?? '—'} · ${date(q.data.createdAt, true)}`],
              ...(q.data.decidedAt
                ? [
                    [
                      q.data.status === 'REJECTED' ? t('رفضه', 'Rejected by') : t('القرار', 'Decision'),
                      `${q.data.decidedByName ?? '—'}${q.data.approvalMode && q.data.status === 'APPROVED' ? ` · ${label('approvalMode', q.data.approvalMode)}` : ''} · ${date(q.data.decidedAt, true)}`,
                    ] as [string, ReactNode],
                  ]
                : []),
              ...(q.data.rejectReason ? [[t('سبب الرفض', 'Rejection reason'), q.data.rejectReason] as [string, ReactNode]] : []),
              ...(q.data.recurringPeriod ? [[t('مصروف متكرر', 'Recurring'), `${t('فترة', 'Period')} ${q.data.recurringPeriod}`] as [string, ReactNode]] : []),
            ]}
          />
          {q.data.emergency && <Alert tone="warning">{t('مصروف طارئ', 'Emergency expense')}</Alert>}
          {q.data.duplicateOfNo && (
            <Alert tone="warning">{t(`سُجل مع تأكيد إنه مو مكرر للمصروف رقم ${q.data.duplicateOfNo}.`, `Recorded after confirming it isn’t a duplicate of expense #${q.data.duplicateOfNo}.`)}</Alert>
          )}
          {q.data.fileId && (
            <a href={`/api/expenses/${q.data.id}/file`} target="_blank" rel="noopener noreferrer" className="inline-flex text-sm font-semibold underline" data-testid="ex-file-link">
              📎 {t('اعرض صورة الفاتورة', 'View the receipt')}
            </a>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          {q.data.status === 'PENDING_APPROVAL' && (
            <div className="space-y-3 border-t border-border pt-4">
              {rejecting ? (
                <>
                  <Field label={t('سبب الرفض', 'Rejection reason')} htmlFor="ex-reject">
                    <Textarea id="ex-reject" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="ex-reject-reason" />
                  </Field>
                  <div className="flex gap-2">
                    <Button variant="danger" loading={busy === 'reject'} disabled={reason.trim().length < 3} onClick={() => act('reject')} data-testid="ex-reject-confirm">
                      {t('أكّد الرفض', 'Confirm rejection')}
                    </Button>
                    <Button variant="ghost" onClick={() => setRejecting(false)}>
                      {t('تراجع', 'Back')}
                    </Button>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {access.approve && q.data.createdBy !== access.userId && (
                    <>
                      <Button loading={busy === 'approve'} onClick={() => act('approve')} data-testid="ex-approve">
                        {t('اعتمد', 'Approve')}
                      </Button>
                      <Button variant="secondary" onClick={() => setRejecting(true)} data-testid="ex-reject">
                        {t('ارفض', 'Reject')}
                      </Button>
                    </>
                  )}
                  {q.data.createdBy === access.userId && (
                    <Button variant="ghost" loading={busy === 'cancel'} onClick={() => act('cancel')} data-testid="ex-cancel">
                      {t('ألغِ المصروف', 'Cancel expense')}
                    </Button>
                  )}
                  {q.data.createdBy === access.userId && access.approve && (
                    <p className="w-full text-xs text-muted">{t('ما تقدر تعتمد مصروفًا سجلته بنفسك؛ يعتمده شخص ثاني.', 'You can’t approve an expense you recorded; someone else approves it.')}</p>
                  )}
                </div>
              )}
            </div>
          )}
          {q.data.advanceId && (
            <Link href="/app/expenses/advances" className="text-sm font-semibold underline">
              {t('العهد', 'Cash advances')}
            </Link>
          )}
        </div>
      )}
    </Modal>
  );
}
