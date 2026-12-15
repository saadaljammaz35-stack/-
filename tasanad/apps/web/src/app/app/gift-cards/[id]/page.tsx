'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useDashboard } from '@/lib/merchant';
import { useCan } from '@/lib/session';
import { useAllowedBranches } from '@/components/filters';
import { CopyButton, GiftCardArt, giftShareText, PrintArea, whatsappShareUrl, type GiftCardRow } from '@/components/gift-cards';
import { Alert, Badge, Button, Card, cx, EndHead, ErrorState, Field, Input, Loading, Modal, Money, PageHeader, Select, Table, Td, Textarea } from '@/components/ui';

interface Tx {
  id: string;
  kind: 'ISSUE' | 'REDEEM' | 'REFUND' | 'RELEASE' | 'CANCEL';
  amount: number;
  balanceAfter: number;
  paymentMethod: string | null;
  createdAt: string;
  orderId: string | null;
  orderNo: string | null;
  branchName: string | null;
  byName: string | null;
  note: string | null;
}
interface Detail extends GiftCardRow {
  held: number;
  transactions: Tx[];
}

export default function GiftCardPage() {
  const { id } = useParams<{ id: string }>();
  const { t, date, sar } = useI18n();
  const label = useLabel();
  const can = useCan();
  const dash = useDashboard();
  const q = useQuery<Detail>({ queryKey: ['gift-card', id], queryFn: () => api(`/gift-cards/${id}`) });
  const [cancelling, setCancelling] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const g = q.data;
  const manage = can('giftcards.manage') && g.status === 'ACTIVE';
  const storeName = dash.data?.tenant.nameAr ?? '';

  const rows: [string, React.ReactNode][] = [
    [t('الحالة', 'Status'), <Badge key="s" tone={g.status === 'ACTIVE' ? 'success' : 'danger'}>{label('giftCardStatus', g.status)}</Badge>],
    [t('النوع', 'Type'), label('giftCardSource', g.source)],
    [t('القيمة الأصلية', 'Original amount'), <Money key="a" value={g.initialAmount} />],
    [t('الرصيد', 'Balance'), <span key="b" data-testid="gift-detail-balance"><Money value={g.balance} className="font-bold" /></span>],
    ...(g.held > 0 ? [[t('محجوز لطلب إلكتروني', 'Held for an online order'), <Money key="h" value={g.held} />] as [string, React.ReactNode]] : []),
    [t('من', 'From'), g.senderName ?? '—'],
    [t('إلى', 'To'), g.recipientName ?? '—'],
    [t('جوال المستلم', 'Recipient mobile'), g.recipientPhone ? <bdi key="p" className="num">{g.recipientPhone}</bdi> : '—'],
    ...(g.sendAt ? [[t('موعد الإرسال', 'Send time'), date(g.sendAt, true)] as [string, React.ReactNode]] : []),
    [t('الفرع المُصدِر', 'Issuing branch'), g.branchName ?? '—'],
    [t('أصدرها', 'Issued by'), g.issuedBy ?? '—'],
    [t('تاريخ الإصدار', 'Issued on'), date(g.createdAt, true)],
    ...(g.codeReplacedAt ? [[t('آخر استبدال للرمز', 'Code last replaced'), date(g.codeReplacedAt, true)] as [string, React.ReactNode]] : []),
    ...(g.cancelledAt ? [[t('أُلغيت', 'Cancelled'), `${date(g.cancelledAt, true)} — ${g.cancelReason ?? ''}`] as [string, React.ReactNode]] : []),
  ];

  return (
    <>
      <PageHeader
        title={
          <>
            {t('بطاقة هدية', 'Gift card')} <bdi className="num">•••• {g.last4}</bdi>
          </>
        }
        actions={
          <>
            <Link href="/app/gift-cards" className="text-sm font-semibold underline">
              {t('كل البطاقات', 'All cards')}
            </Link>
            {manage && (
              <>
                <Button variant="secondary" onClick={() => setReplacing(true)} data-testid="gift-replace-open">
                  {t('استبدال الرمز', 'Replace code')}
                </Button>
                <Button variant="danger" onClick={() => setCancelling(true)} data-testid="gift-cancel-open">
                  {t('إلغاء البطاقة', 'Cancel card')}
                </Button>
              </>
            )}
          </>
        }
      />
      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,360px)_1fr]">
        <div className="space-y-4">
          <GiftCardArt design={g.design} storeName={storeName} amount={g.balance} last4={g.last4} recipientName={g.recipientName} cancelled={g.status === 'CANCELLED'} />
          {g.message && (
            <Card title={t('الرسالة', 'Message')}>
              <p className="text-sm whitespace-pre-line">{g.message}</p>
            </Card>
          )}
        </div>
        <Card title={t('التفاصيل', 'Details')}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-xs text-muted">
            {t('رمز البطاقة ما يُحفظ في النظام (نحفظ بصمته فقط)، فما يقدر أحد يعرضه مرة ثانية. إذا ضاع أو انكشف استبدله.', 'The card code isn’t stored (only its fingerprint), so nobody can display it again. If it’s lost or exposed, replace it.')}
          </p>
        </Card>
      </div>

      <Card className="mt-4" title={t('حركات البطاقة', 'Card activity')}>
        <Table head={[t('الوقت', 'Time'), t('الحركة', 'Activity'), t('التفاصيل', 'Details'), <EndHead key="a">{t('المبلغ', 'Amount')}</EndHead>, <EndHead key="b">{t('الرصيد بعدها', 'Balance after')}</EndHead>]}>
          {g.transactions.map((x) => (
            <tr key={x.id} className="border-t border-border" data-testid="gift-tx">
              <Td className="text-muted">{date(x.createdAt, true)}</Td>
              <Td>{label('giftCardTx', x.kind)}</Td>
              <Td className="text-xs">
                {x.orderId && x.orderNo ? (
                  can('orders.view') ? (
                    <Link href={`/app/orders/${x.orderId}`} className="num font-semibold underline">
                      {x.orderNo}
                    </Link>
                  ) : (
                    <span className="num">{x.orderNo}</span>
                  )
                ) : x.paymentMethod ? (
                  label('giftCardFunding', x.paymentMethod)
                ) : null}
                {[x.branchName, x.byName, x.note].filter(Boolean).length > 0 && <span className="ms-1 text-muted">· {[x.branchName, x.byName, x.note].filter(Boolean).join(' · ')}</span>}
              </Td>
              <Td className={cx('text-end font-semibold', x.amount < 0 ? 'text-danger' : 'text-success')}>
                {x.amount < 0 ? '−' : '+'}
                <Money value={Math.abs(x.amount)} />
              </Td>
              <Td className="text-end">
                <Money value={x.balanceAfter} />
              </Td>
            </tr>
          ))}
        </Table>
      </Card>

      {cancelling && (
        <CancelModal
          card={g}
          onClose={() => setCancelling(false)}
          onDone={(r) => {
            setCancelling(false);
            setNotice(
              r.refunded > 0 && r.refundMethod
                ? `${t('أُلغيت البطاقة. المبلغ المردود: ', 'Card cancelled. Amount returned: ')}${sar(r.refunded)} — ${label('giftCardFunding', r.refundMethod)}`
                : t('أُلغيت البطاقة.', 'Card cancelled.'),
            );
          }}
        />
      )}
      {replacing && <ReplaceCodeModal card={g} storeName={storeName} onClose={() => setReplacing(false)} />}
    </>
  );
}

function CancelModal({ card, onClose, onDone }: { card: Detail; onClose: () => void; onDone: (r: { refunded: number; refundMethod: string | null }) => void }) {
  const { t, locale } = useI18n();
  const label = useLabel();
  const qc = useQueryClient();
  const branches = useAllowedBranches();
  const needRefund = card.source === 'SOLD' && card.balance > 0;
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState<'CASH' | 'CARD_TERMINAL' | 'BANK_TRANSFER'>('CASH');
  const [branchId, setBranchId] = useState(() => branches.find((b) => b.id === card.branchId)?.id ?? branches[0]?.id ?? '');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ refunded: number; refundMethod: string | null }>(`/gift-cards/${card.id}/cancel`, {
        body: {
          reason: reason.trim(),
          refundMethod: needRefund ? method : null,
          branchId: needRefund && method === 'CASH' ? branchId : null,
          reference: needRefund && method !== 'CASH' ? reference.trim() || null : null,
        },
      });
      await qc.invalidateQueries({ queryKey: ['gift-card', card.id] });
      void qc.invalidateQueries({ queryKey: ['gift-cards'] });
      onDone(r);
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('إلغاء البطاقة', 'Cancel card')}>
      <div className="space-y-4">
        <Alert tone="warning">
          {t('الإلغاء نهائي: الرمز يتوقف فورًا في كل الفروع والمتجر، والرصيد المتبقي ', 'Cancelling is final: the code stops working everywhere, and the remaining balance ')}
          <Money value={card.balance} className="font-bold" />
          {needRefund ? t(' يُرد للمشتري.', ' is returned to the buyer.') : t(' يُصفّر.', ' is cleared.')}
        </Alert>
        <Field label={t('السبب', 'Reason')} htmlFor="gc-reason">
          <Textarea id="gc-reason" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="gift-cancel-reason" />
        </Field>
        {needRefund && (
          <>
            <Field label={t('طريقة رد المبلغ', 'Refund method')} htmlFor="gc-rm">
              <Select id="gc-rm" value={method} onChange={(e) => setMethod(e.target.value as typeof method)} data-testid="gift-cancel-method">
                {(['CASH', 'CARD_TERMINAL', 'BANK_TRANSFER'] as const).map((m) => (
                  <option key={m} value={m}>
                    {label('giftCardFunding', m)}
                  </option>
                ))}
              </Select>
            </Field>
            {method === 'CASH' ? (
              <Field label={t('الفرع اللي يرد المبلغ نقدًا', 'Branch paying the cash')} htmlFor="gc-rb" hint={t('يخرج المبلغ من درج ورديتك المفتوحة في هذا الفرع.', 'Paid from your open shift drawer in this branch.')}>
                <Select id="gc-rb" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.nameAr}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              <Field label={t('رقم العملية (اختياري)', 'Reference (optional)')} htmlFor="gc-rr">
                <Input id="gc-rr" dir="ltr" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} />
              </Field>
            )}
          </>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" variant="danger" loading={busy} disabled={reason.trim().length < 3 || (needRefund && method === 'CASH' && !branchId)} onClick={submit} data-testid="gift-cancel-confirm">
          {t('أكّد الإلغاء', 'Confirm cancellation')}
        </Button>
      </div>
    </Modal>
  );
}

function ReplaceCodeModal({ card, storeName, onClose }: { card: Detail; storeName: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ code: string; link: string; last4: string } | null>(null);

  async function replace() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ code: string; link: string; last4: string }>(`/gift-cards/${card.id}/replace-code`, { method: 'POST' });
      setResult(r);
      void qc.invalidateQueries({ queryKey: ['gift-card', card.id] });
      void qc.invalidateQueries({ queryKey: ['gift-cards'] });
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setBusy(false);
    }
  }

  const amountText = new Intl.NumberFormat(locale === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US', { maximumFractionDigits: 2 }).format(card.balance / 100);
  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('استبدال رمز البطاقة', 'Replace card code')}>
      {result ? (
        <div className="space-y-3">
          <Alert tone="warning" title={t('الرمز الجديد يظهر مرة وحدة فقط', 'The new code is shown only once')}>
            {t('الرمز القديم توقف. سلّم الرمز الجديد لصاحب البطاقة.', 'The old code no longer works. Give the new code to the card holder.')}
          </Alert>
          <div className="rounded-xl border border-border bg-surface-2 p-3 text-center">
            <bdi dir="ltr" className="num block font-mono text-xl font-bold tracking-wider break-all" data-testid="gift-new-code">
              {result.code}
            </bdi>
          </div>
          <div className="flex flex-wrap gap-2">
            <CopyButton value={result.code} label={t('انسخ الرمز', 'Copy code')} />
            <CopyButton value={result.link} label={t('انسخ الرابط', 'Copy link')} />
            <a
              href={whatsappShareUrl(giftShareText({ sender: card.senderName, store: storeName, amount: locale === 'ar' ? `${amountText} ريال` : `SAR ${amountText}`, link: result.link, locale }), card.recipientPhone)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center rounded-xl bg-[#1f7a4d] px-3 text-sm font-semibold text-white"
            >
              {t('شاركها بواتساب', 'Share on WhatsApp')}
            </a>
            <Button size="sm" variant="secondary" onClick={() => window.print()}>
              {t('اطبع', 'Print')}
            </Button>
          </div>
          <Button className="w-full" onClick={onClose}>
            {t('تم', 'Done')}
          </Button>
          <PrintArea>
            <div className="mx-auto max-w-sm space-y-2 text-center text-sm">
              <p className="text-lg font-bold">{storeName}</p>
              <p>{t('بطاقة هدية — رمز جديد', 'Gift card — new code')}</p>
              <p className="text-2xl font-bold">
                <Money value={card.balance} />
              </p>
              <p dir="ltr" className="font-mono text-xl font-bold tracking-wider">
                {result.code}
              </p>
              <p dir="ltr" className="text-xs break-all">
                {result.link}
              </p>
              <p className="border-t border-black pt-2 text-xs font-bold">{t('ليس فاتورة ضريبية', 'Not a tax invoice')}</p>
            </div>
          </PrintArea>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm">
            {t('بنصدر رمزًا جديدًا بنفس الرصيد ', 'We’ll issue a new code with the same balance ')}
            (<Money value={card.balance} />)
            {t('، والرمز الحالي يتوقف فورًا. أي رسالة مجدولة لم تُرسل بعد بتحمل الرابط الجديد.', ' and the current code stops working immediately. Any scheduled message not yet sent will carry the new link.')}
          </p>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button className="w-full" loading={busy} onClick={replace} data-testid="gift-replace-confirm">
            {t('استبدل الرمز', 'Replace code')}
          </Button>
        </div>
      )}
    </Modal>
  );
}
