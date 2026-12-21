'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ROLE_LABELS, uuidv7, type MerchantRole } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { categoryLabel, useExpenseAccess, type AdvanceDetail, type AdvanceRow } from '@/lib/expenses';
import { parseSar } from '@/lib/purchasing';
import { Forbidden } from '@/components/shell';
import { useAllowedBranches } from '@/components/filters';
import { ExpenseModal, ExpensesTabs, ExpenseStatusBadge, NewExpenseModal } from '@/components/expenses';
import { apiErrorText, DetailList } from '@/components/purchasing';
import { Alert, Badge, Button, EndHead, Empty, ErrorState, Field, Input, Loading, Modal, Money, Num, PageHeader, Select, Table, Td } from '@/components/ui';

type Holder = { userId: string; fullName: string; role: MerchantRole };

export default function AdvancesPage() {
  const { t, date } = useI18n();
  const label = useLabel();
  const access = useExpenseAccess();
  const qc = useQueryClient();
  const q = useQuery<AdvanceRow[]>({ queryKey: ['advances'], queryFn: () => api('/expenses/advances') });
  const [status, setStatus] = useState<'' | 'OPEN' | 'SETTLED'>('OPEN');
  const [issuing, setIssuing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['advances'] });
    qc.invalidateQueries({ queryKey: ['advance'] });
    qc.invalidateQueries({ queryKey: ['expenses'] });
  };

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const holder = q.data.some((a) => a.holderId === access.userId);
  if (!access.any && !holder) return <Forbidden />;
  const rows = q.data.filter((a) => !status || a.status === status);

  return (
    <>
      <PageHeader
        title={t('العهد', 'Cash advances')}
        subtitle={t(
          'مبلغ يُسلَّم لموظف يصرف منه ويسجل كل صرفة بفاتورتها، ثم تُسوّى العهدة: المعتمد يُخصم والباقي يرجع.',
          'Cash given to a team member who records each spend with its receipt; on settlement the approved spend is deducted and the rest comes back.',
        )}
        actions={
          access.manage && (
            <Button onClick={() => setIssuing(true)} data-testid="adv-new">
              {t('عهدة جديدة', 'New cash advance')}
            </Button>
          )
        }
      />
      <ExpensesTabs />

      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select aria-label={t('الحالة', 'Status')} className="h-10 w-44" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} data-testid="adv-status-filter">
          <option value="OPEN">{label('advanceStatus', 'OPEN')}</option>
          <option value="SETTLED">{label('advanceStatus', 'SETTLED')}</option>
          <option value="">{t('الكل', 'All')}</option>
        </Select>
        {!access.seeAll && <span className="text-sm text-muted">{t('تشوف عهدك أنت فقط.', 'You see only your own advances.')}</span>}
      </div>

      {rows.length === 0 ? (
        <Empty title={status === 'OPEN' ? t('ما فيه عهد مفتوحة', 'No open advances') : t('ما فيه عهد', 'No advances')}>
          {access.manage && t('اصرف عهدة لموظف يشتري منها احتياجات يومية صغيرة.', 'Issue an advance to a team member for small daily purchases.')}
        </Empty>
      ) : (
        <Table
          head={[
            t('العهدة', 'Advance'),
            t('صاحبها', 'Holder'),
            t('الغرض', 'Purpose'),
            t('الحالة', 'Status'),
            <EndHead key="a">{t('المبلغ', 'Amount')}</EndHead>,
            <EndHead key="s">{t('المصروف المعتمد', 'Approved spend')}</EndHead>,
            <EndHead key="r">{t('المتبقي', 'Left')}</EndHead>,
          ]}
        >
          {rows.map((a) => {
            const left = a.amount - a.approved - a.pending;
            return (
              <tr key={a.id} className="cursor-pointer hover:bg-surface-2/60" onClick={() => setOpenId(a.id)} data-testid="adv-row">
                <Td>
                  <button type="button" className="font-semibold underline-offset-4 hover:underline" onClick={() => setOpenId(a.id)}>
                    <Num>#{a.advanceNo}</Num>
                  </button>
                  <span className="block text-xs text-muted">{date(a.issuedAt)}</span>
                </Td>
                <Td>
                  {a.holderName}
                  <span className="block text-xs text-muted">{a.branchName}</span>
                </Td>
                <Td className="max-w-xs truncate">{a.purpose}</Td>
                <Td>
                  <Badge tone={a.status === 'OPEN' ? 'info' : 'neutral'}>{label('advanceStatus', a.status)}</Badge>
                  {a.pending > 0 && (
                    <span className="mt-1 block text-xs text-warning">
                      {t('بانتظار الاعتماد', 'Pending')} <Money value={a.pending} />
                    </span>
                  )}
                </Td>
                <Td className="text-end">
                  <Money value={a.amount} />
                </Td>
                <Td className="text-end">
                  <Money value={a.status === 'SETTLED' ? a.spentAmount : a.approved} />
                </Td>
                <Td className="text-end font-semibold">{a.status === 'OPEN' ? <Money value={left} className={left < 0 ? 'text-danger' : undefined} /> : <span className="text-muted">—</span>}</Td>
              </tr>
            );
          })}
        </Table>
      )}

      {issuing && (
        <IssueAdvanceModal
          onClose={() => setIssuing(false)}
          onSaved={(a) => {
            setIssuing(false);
            setNotice(t(`صُرفت العهدة #${a.advanceNo} لـ ${a.holderName ?? ''}.`, `Advance #${a.advanceNo} issued to ${a.holderName ?? ''}.`));
            refresh();
          }}
        />
      )}
      {openId && <AdvanceModal advanceId={openId} onClose={() => setOpenId(null)} onChanged={refresh} />}
    </>
  );
}

function IssueAdvanceModal({ onClose, onSaved }: { onClose: () => void; onSaved: (a: AdvanceDetail) => void }) {
  const { t, locale } = useI18n();
  const label = useLabel();
  const branches = useAllowedBranches();
  const [id] = useState(() => uuidv7());
  const [branchId, setBranchId] = useState('');
  const [holderId, setHolderId] = useState('');
  const [amount, setAmount] = useState('');
  const [fundedFrom, setFundedFrom] = useState<'CASH' | 'BANK'>('CASH');
  const [purpose, setPurpose] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const effectiveBranch = branchId || branches[0]?.id || '';
  const holders = useQuery<Holder[]>({ queryKey: ['advance-holders', effectiveBranch], queryFn: () => api(`/expenses/advance-holders?branchId=${effectiveBranch}`), enabled: !!effectiveBranch });
  const value = parseSar(amount);
  const valid = !!effectiveBranch && !!holderId && value !== null && value > 0 && purpose.trim().length >= 3;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<AdvanceDetail>('/expenses/advances', { body: { id, branchId: effectiveBranch, holderId, amount: value, fundedFrom, purpose: purpose.trim() } });
      onSaved(r);
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('عهدة جديدة', 'New cash advance')}>
      <div className="space-y-4">
        <Field label={t('الفرع', 'Branch')} htmlFor="adv-branch">
          <Select
            id="adv-branch"
            data-testid="adv-branch"
            value={effectiveBranch}
            onChange={(e) => {
              setBranchId(e.target.value);
              setHolderId('');
            }}
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('صاحب العهدة', 'Holder')} htmlFor="adv-holder" hint={t('موظف نشط يعمل في هذا الفرع.', 'An active team member at this branch.')}>
          <Select id="adv-holder" value={holderId} onChange={(e) => setHolderId(e.target.value)} disabled={holders.isPending} data-testid="adv-holder">
            <option value="">{holders.isPending ? t('يحمّل…', 'Loading…') : t('اختر الموظف', 'Choose a team member')}</option>
            {holders.data?.map((h) => (
              <option key={h.userId} value={h.userId}>
                {`${h.fullName} · ${t(ROLE_LABELS[h.role]?.ar ?? h.role, ROLE_LABELS[h.role]?.en ?? h.role)}`}
              </option>
            ))}
          </Select>
        </Field>
        {holders.isError && <Alert tone="danger">{apiErrorText(holders.error, locale, t)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('المبلغ (ريال)', 'Amount (SAR)')} htmlFor="adv-amount" error={amount && (value === null || value <= 0) ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}>
            <Input id="adv-amount" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="adv-amount" />
          </Field>
          <Field label={t('صُرفت من', 'Paid out from')} htmlFor="adv-from">
            <Select id="adv-from" value={fundedFrom} onChange={(e) => setFundedFrom(e.target.value as 'CASH' | 'BANK')}>
              <option value="CASH">{label('fundedFrom', 'CASH')}</option>
              <option value="BANK">{label('fundedFrom', 'BANK')}</option>
            </Select>
          </Field>
        </div>
        <Field label={t('الغرض', 'Purpose')} htmlFor="adv-purpose">
          <Input
            id="adv-purpose"
            value={purpose}
            maxLength={200}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder={t('مثل: مشتريات يومية صغيرة', 'e.g. small daily purchases')}
            data-testid="adv-purpose"
          />
        </Field>
        <p className="text-xs text-muted">
          {t(
            'يُسجل قيد: من حساب العهد إلى الصندوق أو البنك. صاحب العهدة يسجل صرفاته من صفحة المصروفات.',
            'Posts a journal entry from cash or bank to the advances account. The holder records spending from the Expenses page.',
          )}
        </p>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" loading={busy} disabled={!valid} onClick={save} data-testid="adv-save">
          {t('اصرف العهدة', 'Issue advance')}
        </Button>
      </div>
    </Modal>
  );
}

function AdvanceModal({ advanceId, onClose, onChanged }: { advanceId: string; onClose: () => void; onChanged: () => void }) {
  const { t, locale, date, sar } = useI18n();
  const label = useLabel();
  const access = useExpenseAccess();
  const q = useQuery<AdvanceDetail>({ queryKey: ['advance', advanceId], queryFn: () => api(`/expenses/advances/${advanceId}`) });
  const [method, setMethod] = useState<'CASH' | 'BANK'>('CASH');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [spending, setSpending] = useState(false);
  const [expenseId, setExpenseId] = useState<string | null>(null);

  async function settle(settlement: number) {
    setBusy(true);
    setError(null);
    try {
      await api(`/expenses/advances/${advanceId}/settle`, { body: settlement === 0 ? {} : { method } });
      await q.refetch();
      onChanged();
    } catch (e) {
      setError(apiErrorText(e, locale, t));
    } finally {
      setBusy(false);
    }
  }

  const a = q.data;
  const settlement = a ? a.amount - a.approved : 0;
  return (
    <>
      <Modal open={!spending && !expenseId} wide onClose={busy ? () => undefined : onClose} title={a ? `${t('العهدة', 'Advance')} #${a.advanceNo}` : t('العهدة', 'Advance')}>
        {q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          a && (
            <div className="space-y-4">
              <DetailList
                rows={[
                  [
                    t('الحالة', 'Status'),
                    <Badge key="s" tone={a.status === 'OPEN' ? 'info' : 'neutral'}>
                      {label('advanceStatus', a.status)}
                    </Badge>,
                  ],
                  [t('صاحبها', 'Holder'), `${a.holderName ?? '—'} · ${a.branchName}`],
                  [t('الغرض', 'Purpose'), a.purpose],
                  [t('المبلغ', 'Amount'), `${sar(a.amount)} · ${label('fundedFrom', a.fundedFrom)}`],
                  [t('صرفها', 'Issued by'), `${a.issuedByName ?? '—'} · ${date(a.issuedAt, true)}`],
                  [t('المصروف المعتمد', 'Approved spend'), <Money key="ap" value={a.approved} />],
                  ...(a.pending > 0 ? [[t('بانتظار الاعتماد', 'Awaiting approval'), <Money key="p" value={a.pending} className="text-warning" />] as [string, ReactNode]] : []),
                  ...(a.status === 'OPEN'
                    ? [[t('المتبقي', 'Left'), <Money key="r" value={a.remaining} className="font-bold" />] as [string, ReactNode]]
                    : [
                        [t('سوّاها', 'Settled by'), `${a.settledByName ?? '—'} · ${a.settledAt ? date(a.settledAt, true) : ''}`] as [string, ReactNode],
                        [
                          t('التسوية', 'Settlement'),
                          a.settlementAmount === 0
                            ? t('صُرفت كاملة', 'Fully spent')
                            : (a.settlementAmount ?? 0) > 0
                              ? `${t('رجع', 'Returned')} ${sar(a.settlementAmount ?? 0)}${a.settleMethod ? ` · ${label('fundedFrom', a.settleMethod)}` : ''}`
                              : `${t('عُوّض صاحبها', 'Holder reimbursed')} ${sar(-(a.settlementAmount ?? 0))}${a.settleMethod ? ` · ${label('fundedFrom', a.settleMethod)}` : ''}`,
                        ] as [string, ReactNode],
                      ]),
                ]}
              />

              <div>
                <h3 className="mb-2 text-sm font-bold">{t('صرفات العهدة', 'Spending from this advance')}</h3>
                {a.expenses.length === 0 ? (
                  <p className="text-sm text-muted">{t('ما سُجل عليها شي للحين.', 'Nothing recorded yet.')}</p>
                ) : (
                  <ul className="divide-y divide-border rounded-xl border border-border">
                    {a.expenses.map((e) => (
                      <li key={e.id}>
                        <button
                          type="button"
                          className="flex w-full items-center justify-between gap-3 px-3 py-2 text-start text-sm hover:bg-surface-2/60"
                          onClick={() => setExpenseId(e.id)}
                          data-testid="adv-expense"
                        >
                          <span className="min-w-0">
                            <Num>#{e.expenseNo}</Num> · {categoryLabel(e.category, t)}
                            <span className="block truncate text-xs text-muted">
                              {e.description} · {date(e.expenseDate)}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            <ExpenseStatusBadge status={e.status} />
                            <Money value={e.amount} className="font-semibold" />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {error && <Alert tone="danger">{error}</Alert>}

              {a.status === 'OPEN' && (
                <div className="space-y-3 border-t border-border pt-4">
                  {a.holderId === access.userId && (
                    <Button variant="secondary" onClick={() => setSpending(true)} data-testid="adv-spend">
                      {t('سجّل صرفة من العهدة', 'Record a spend from this advance')}
                    </Button>
                  )}
                  {access.manage &&
                    (a.pending > 0 ? (
                      <Alert tone="warning">{t('فيه صرفات بانتظار الاعتماد. اعتمدها أو ارفضها قبل التسوية.', 'Some spending awaits approval. Approve or reject it before settling.')}</Alert>
                    ) : (
                      <div className="space-y-3 rounded-xl bg-surface-2 p-3">
                        <p className="text-sm">
                          {settlement > 0
                            ? t(`يرجّع صاحب العهدة ${sar(settlement)} (المبلغ ناقص المصروف المعتمد).`, `The holder returns ${sar(settlement)} (amount minus approved spend).`)
                            : settlement < 0
                              ? t(`صرف أكثر من العهدة: تعوّضه المنشأة ${sar(-settlement)}.`, `Spent more than the advance: the business reimburses ${sar(-settlement)}.`)
                              : t('صُرفت العهدة كاملة، ما فيه فرق.', 'The advance was fully spent; no difference.')}
                        </p>
                        {settlement !== 0 && (
                          <Field label={settlement > 0 ? t('يرجع إلى', 'Returned to') : t('يُدفع من', 'Paid from')} htmlFor="adv-settle-method">
                            <Select id="adv-settle-method" value={method} onChange={(e) => setMethod(e.target.value as 'CASH' | 'BANK')} data-testid="adv-settle-method">
                              <option value="CASH">{label('fundedFrom', 'CASH')}</option>
                              <option value="BANK">{label('fundedFrom', 'BANK')}</option>
                            </Select>
                          </Field>
                        )}
                        <Button loading={busy} onClick={() => settle(settlement)} data-testid="adv-settle">
                          {t('سوِّ العهدة', 'Settle advance')}
                        </Button>
                        <p className="text-xs text-muted">{t('التسوية مرة وحدة وتقفل العهدة؛ ما ينصرف منها بعدها.', 'Settlement is final and closes the advance.')}</p>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )
        )}
      </Modal>
      {spending && a && (
        <NewExpenseModal
          presetAdvance={a}
          onClose={() => setSpending(false)}
          onSaved={() => {
            setSpending(false);
            q.refetch();
            onChanged();
          }}
        />
      )}
      {expenseId && (
        <ExpenseModal
          expenseId={expenseId}
          onClose={() => setExpenseId(null)}
          onChanged={() => {
            q.refetch();
            onChanged();
          }}
        />
      )}
    </>
  );
}
