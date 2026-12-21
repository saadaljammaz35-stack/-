'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { inclusiveVat } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { riyadhDate, useDashboard } from '@/lib/merchant';
import { categoryLabel, EXPENSE_CATEGORY_KEYS, useExpenseAccess, type ExpenseCategory, type RecurringFrequency, type RecurringRow } from '@/lib/expenses';
import { parseSar, PURCHASING_PERMS, sarInput, type SupplierRow } from '@/lib/purchasing';
import { useMe } from '@/lib/session';
import { Forbidden } from '@/components/shell';
import { useAllowedBranches } from '@/components/filters';
import { ExpensesTabs } from '@/components/expenses';
import { apiErrorText } from '@/components/purchasing';
import { Alert, Badge, Button, EndHead, Empty, ErrorState, Field, Input, Loading, Modal, Money, PageHeader, Select, Table, Td } from '@/components/ui';

const FREQUENCIES: RecurringFrequency[] = ['MONTHLY', 'WEEKLY', 'QUARTERLY', 'YEARLY'];

export default function RecurringExpensesPage() {
  const { t, date, number, locale } = useI18n();
  const label = useLabel();
  const access = useExpenseAccess();
  const qc = useQueryClient();
  const q = useQuery<RecurringRow[]>({ queryKey: ['recurring-expenses'], queryFn: () => api('/expenses/recurring'), enabled: access.seeAll });
  const [editing, setEditing] = useState<RecurringRow | 'new' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!access.seeAll) return <Forbidden />;

  async function toggle(r: RecurringRow) {
    setBusyId(r.id);
    setError(null);
    try {
      await api(`/expenses/recurring/${r.id}`, { method: 'PUT', body: { active: !r.active } });
      await qc.invalidateQueries({ queryKey: ['recurring-expenses'] });
    } catch (e) {
      setError(apiErrorText(e, locale, t));
    } finally {
      setBusyId(null);
    }
  }

  const ended = (r: RecurringRow) => !r.active && !!r.endDate && r.nextDate > r.endDate;

  return (
    <>
      <PageHeader
        title={t('المصروفات المتكررة', 'Recurring expenses')}
        subtitle={t(
          'الإيجار والرواتب والاشتراكات: يتولد المصروف تلقائيًا في يوم استحقاقه مرة وحدة لكل فترة، ويمر بنفس قواعد الاعتماد.',
          'Rent, salaries and subscriptions: the expense is generated on its due day, once per period, and follows the same approval rules.',
        )}
        actions={
          access.manage && (
            <Button onClick={() => setEditing('new')} data-testid="rec-new">
              {t('مصروف متكرر جديد', 'New recurring expense')}
            </Button>
          )
        }
      />
      <ExpensesTabs />
      <p className="mb-4 text-sm text-muted">
        {t(
          'يتولد باسم من أنشأه: إذا كان صاحب المنشأة أو المبلغ تحت حد الاعتماد التلقائي يُعتمد مباشرة، وغير ذلك ينتظر الاعتماد في صفحة المصروفات.',
          'Generated in the creator’s name: auto-approved if the creator is the owner or the amount is under the auto-approval limit; otherwise it waits for approval on the Expenses page.',
        )}
      </p>
      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <Empty title={t('ما فيه مصروفات متكررة', 'No recurring expenses')}>
          {access.manage && t('أضف الإيجار أو الاشتراكات الشهرية عشان تتسجل لحالها.', 'Add rent or monthly subscriptions so they are recorded automatically.')}
        </Empty>
      ) : (
        <Table
          head={[
            t('المصروف', 'Expense'),
            t('التكرار', 'Repeats'),
            t('القادم', 'Next'),
            t('الدفع', 'Paid by'),
            <EndHead key="a">{t('المبلغ', 'Amount')}</EndHead>,
            ...(access.manage ? [<EndHead key="x">{t('إجراءات', 'Actions')}</EndHead>] : []),
          ]}
        >
          {q.data.map((r) => (
            <tr key={r.id} className={r.active ? undefined : 'opacity-70'} data-testid="rec-row">
              <Td>
                <span className="font-semibold">{r.description}</span>
                <span className="block text-xs text-muted">
                  {categoryLabel(r.category, t)} · {r.branchName}
                </span>
              </Td>
              <Td>
                {label('frequency', r.frequency)}
                <span className="block text-xs text-muted">{t(`تولّد ${number(r.generated)} مرة`, `Generated ${number(r.generated)} time(s)`)}</span>
              </Td>
              <Td>
                {ended(r) ? <Badge tone="neutral">{t('انتهى', 'Ended')}</Badge> : r.active ? date(r.nextDate) : <Badge tone="warning">{t('موقوف', 'Paused')}</Badge>}
                {r.endDate && !ended(r) && <span className="block text-xs text-muted">{t(`حتى ${date(r.endDate)}`, `Until ${date(r.endDate)}`)}</span>}
              </Td>
              <Td className="text-sm">
                {label('expenseMethod', r.paymentMethod)}
                {(r.supplierName || r.payee) && <span className="block text-xs text-muted">{r.supplierName ?? r.payee}</span>}
              </Td>
              <Td className="text-end">
                <Money value={r.amount} className="font-semibold" />
              </Td>
              {access.manage && (
                <Td className="text-end">
                  <div className="flex justify-end gap-2">
                    {!ended(r) && (
                      <Button size="sm" variant="ghost" loading={busyId === r.id} onClick={() => toggle(r)} data-testid="rec-toggle">
                        {r.active ? t('أوقف', 'Pause') : t('شغّل', 'Resume')}
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" onClick={() => setEditing(r)} data-testid="rec-edit">
                      {t('عدّل', 'Edit')}
                    </Button>
                  </div>
                </Td>
              )}
            </tr>
          ))}
        </Table>
      )}

      {editing && (
        <RecurringModal
          initial={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            qc.invalidateQueries({ queryKey: ['recurring-expenses'] });
          }}
        />
      )}
    </>
  );
}

function RecurringModal({ initial, onClose, onSaved }: { initial?: RecurringRow; onClose: () => void; onSaved: () => void }) {
  const { t, locale } = useI18n();
  const label = useLabel();
  const me = useMe();
  const dash = useDashboard();
  const branches = useAllowedBranches();
  const canListSuppliers = PURCHASING_PERMS.some((p) => me.data?.active?.permissions.includes(p));
  const [branchId, setBranchId] = useState(initial?.branchId ?? '');
  const [category, setCategory] = useState<ExpenseCategory>(initial?.category ?? 'RENT');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [amount, setAmount] = useState(initial ? sarInput(initial.amount) : '');
  const [vat, setVat] = useState(initial && initial.vat > 0 ? sarInput(initial.vat) : '');
  const [method, setMethod] = useState<'CASH' | 'BANK' | 'PAYABLE'>(initial?.paymentMethod ?? 'BANK');
  const [supplierId, setSupplierId] = useState(initial?.supplierId ?? '');
  const [dueDays, setDueDays] = useState(initial?.dueDays != null ? String(initial.dueDays) : '0');
  const [payee, setPayee] = useState(initial?.payee ?? '');
  const [frequency, setFrequency] = useState<RecurringFrequency>(initial?.frequency ?? 'MONTHLY');
  const [nextDate, setNextDate] = useState(initial?.nextDate ?? '');
  const [endDate, setEndDate] = useState(initial?.endDate ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const suppliers = useQuery<{ items: SupplierRow[] }>({
    queryKey: ['suppliers', 'active-options'],
    queryFn: () => api('/suppliers?status=ACTIVE&pageSize=200'),
    enabled: canListSuppliers && !initial,
  });

  const vatRegistered = !!dash.data?.tenant.vatRegistered;
  const vatRateBp = dash.data?.tenant.vatRateBp ?? 0;
  const effectiveBranch = branchId || branches[0]?.id || '';
  const value = parseSar(amount);
  const vatValue = vat.trim() ? parseSar(vat) : 0;
  const today = riyadhDate();
  const dayTooLate = frequency !== 'WEEKLY' && /^\d{4}-\d{2}-(29|30|31)$/.test(nextDate);
  const nextChanged = !initial || nextDate !== initial.nextDate;
  const due = Number(dueDays);
  const valid =
    !!effectiveBranch &&
    description.trim().length >= 2 &&
    value !== null &&
    value > 0 &&
    vatValue !== null &&
    vatValue < value &&
    /^\d{4}-\d{2}-\d{2}$/.test(nextDate) &&
    (!nextChanged || nextDate >= today) &&
    !dayTooLate &&
    (!endDate || endDate >= nextDate) &&
    (initial || method !== 'PAYABLE' || (!!supplierId && Number.isInteger(due) && due >= 0 && due <= 365));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      if (initial) {
        const body: Record<string, unknown> = {};
        if (description.trim() !== initial.description) body.description = description.trim();
        if (value !== initial.amount) body.amount = value;
        if ((vatRegistered ? vatValue : 0) !== initial.vat) body.vat = vatRegistered ? vatValue : 0;
        if (nextDate !== initial.nextDate) body.nextDate = nextDate;
        if ((endDate || null) !== initial.endDate) body.endDate = endDate || null;
        if ((payee.trim() || null) !== initial.payee) body.payee = payee.trim() || null;
        await api(`/expenses/recurring/${initial.id}`, { method: 'PUT', body });
      } else {
        await api('/expenses/recurring', {
          body: {
            branchId: effectiveBranch,
            category,
            description: description.trim(),
            amount: value,
            vat: vatRegistered ? vatValue : 0,
            supplierId: method === 'PAYABLE' ? supplierId : null,
            payee: method === 'PAYABLE' ? null : payee.trim() || null,
            paymentMethod: method,
            dueDays: method === 'PAYABLE' ? due : null,
            frequency,
            nextDate,
            endDate: endDate || null,
          },
        });
      }
      onSaved();
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  const methods: ('CASH' | 'BANK' | 'PAYABLE')[] = canListSuppliers ? ['BANK', 'CASH', 'PAYABLE'] : ['BANK', 'CASH'];
  return (
    <Modal open wide onClose={busy ? () => undefined : onClose} title={initial ? t('تعديل مصروف متكرر', 'Edit recurring expense') : t('مصروف متكرر جديد', 'New recurring expense')}>
      <div className="space-y-4">
        {initial ? (
          <p className="rounded-xl bg-surface-2 p-3 text-sm">
            {categoryLabel(initial.category, t)} · {initial.branchName} · {label('frequency', initial.frequency)} · {label('expenseMethod', initial.paymentMethod)}
            {initial.supplierName ? ` · ${initial.supplierName}` : ''}
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('الفرع', 'Branch')} htmlFor="rec-branch">
              <Select id="rec-branch" value={effectiveBranch} onChange={(e) => setBranchId(e.target.value)}>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('الفئة', 'Category')} htmlFor="rec-cat">
              <Select id="rec-cat" value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)} data-testid="rec-category">
                {EXPENSE_CATEGORY_KEYS.map((c) => (
                  <option key={c} value={c}>
                    {categoryLabel(c, t)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('يتكرر', 'Repeats')} htmlFor="rec-freq">
              <Select id="rec-freq" value={frequency} onChange={(e) => setFrequency(e.target.value as RecurringFrequency)} data-testid="rec-frequency">
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {label('frequency', f)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('طريقة الدفع', 'Paid by')} htmlFor="rec-method">
              <Select id="rec-method" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                {methods.map((m) => (
                  <option key={m} value={m}>
                    {label('expenseMethod', m)}
                  </option>
                ))}
              </Select>
            </Field>
            {method === 'PAYABLE' && (
              <>
                <Field label={t('المورد', 'Supplier')} htmlFor="rec-sup">
                  <Select id="rec-sup" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                    <option value="">{t('اختر المورد', 'Choose a supplier')}</option>
                    {suppliers.data?.items.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nameAr}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('يستحق بعد (يوم)', 'Due after (days)')} htmlFor="rec-due">
                  <Input id="rec-due" dir="ltr" inputMode="numeric" value={dueDays} onChange={(e) => setDueDays(e.target.value)} />
                </Field>
              </>
            )}
          </div>
        )}
        <Field label={t('الوصف', 'Description')} htmlFor="rec-desc">
          <Input id="rec-desc" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} placeholder={t('مثل: إيجار المحل', 'e.g. shop rent')} data-testid="rec-desc" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('المبلغ شامل الضريبة (ريال)', 'Amount incl. VAT (SAR)')}
            htmlFor="rec-amount"
            error={amount && (value === null || value <= 0) ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}
          >
            <Input id="rec-amount" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="rec-amount" />
          </Field>
          {vatRegistered && (
            <Field label={t('منها ضريبة (ريال)', 'Of which VAT (SAR)')} htmlFor="rec-vat" hint={t('إذا يجيك عليه فاتورة ضريبية فقط.', 'Only if you receive a tax invoice for it.')}>
              <div className="flex gap-2">
                <Input id="rec-vat" dir="ltr" inputMode="decimal" value={vat} onChange={(e) => setVat(e.target.value)} placeholder="0" />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-11 shrink-0"
                  disabled={value === null || !vatRateBp}
                  onClick={() => value !== null && setVat(sarInput(inclusiveVat(value, vatRateBp)))}
                >
                  {t(`احسب ${vatRateBp / 100}٪`, `Calc ${vatRateBp / 100}%`)}
                </Button>
              </div>
            </Field>
          )}
          <Field
            label={t('تاريخ الاستحقاق القادم', 'Next due date')}
            htmlFor="rec-next"
            hint={frequency === 'WEEKLY' ? undefined : t('من ١ إلى ٢٨ عشان يتكرر بنفس اليوم كل شهر.', 'Day 1–28 so it repeats on the same day.')}
            error={
              dayTooLate ? t('اختر يومًا من ١ إلى ٢٨', 'Pick a day from 1 to 28') : nextChanged && nextDate && nextDate < today ? t('لازم يكون اليوم أو بعده', 'Must be today or later') : undefined
            }
          >
            <Input id="rec-next" type="date" dir="ltr" value={nextDate} min={today} onChange={(e) => setNextDate(e.target.value)} data-testid="rec-next" />
          </Field>
          <Field
            label={t('ينتهي في (اختياري)', 'Ends on (optional)')}
            htmlFor="rec-end"
            error={endDate && nextDate && endDate < nextDate ? t('قبل التاريخ القادم', 'Before the next date') : undefined}
          >
            <Input id="rec-end" type="date" dir="ltr" value={endDate} min={nextDate || today} onChange={(e) => setEndDate(e.target.value)} />
          </Field>
          {method !== 'PAYABLE' && (
            <Field label={t('المدفوع له (اختياري)', 'Paid to (optional)')} htmlFor="rec-payee">
              <Input id="rec-payee" value={payee} maxLength={120} onChange={(e) => setPayee(e.target.value)} placeholder={t('مثل: مالك العقار', 'e.g. the landlord')} />
            </Field>
          )}
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" loading={busy} disabled={!valid} onClick={save} data-testid="rec-save">
          {initial ? t('احفظ التعديل', 'Save changes') : t('أضف المصروف المتكرر', 'Add recurring expense')}
        </Button>
      </div>
    </Modal>
  );
}
