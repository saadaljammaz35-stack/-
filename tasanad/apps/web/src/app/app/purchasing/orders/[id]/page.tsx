'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { perUnitText, qtyText, usePurchasingAccess, type PoDetail, type Receipt, type SendVia } from '@/lib/purchasing';
import { PrintArea, whatsappShareUrl } from '@/components/gift-cards';
import { apiErrorText, DetailList, PoStatusBadge, PurchasingTabs, ReceiveModal, ReturnModal } from '@/components/purchasing';
import { PoForm } from '@/components/po-form';
import { Alert, Badge, Button, Card, cx, EndHead, ErrorState, Field, Loading, Modal, Money, Num, PageHeader, Progress, Select, Table, Td, TestBadge, Textarea } from '@/components/ui';

type Dialog = null | 'receive' | 'send' | 'reject' | 'cancel' | 'close' | { returnFor: Receipt };

export default function PurchaseOrderPage() {
  const { id } = useParams<{ id: string }>();
  const { t, locale, date, number } = useI18n();
  const label = useLabel();
  const access = usePurchasingAccess();
  const qc = useQueryClient();
  const q = useQuery<PoDetail>({ queryKey: ['purchase-order', id], queryFn: () => api(`/purchase-orders/${id}`) });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const po = q.data;

  const refresh = (next?: PoDetail) => {
    if (next) qc.setQueryData(['purchase-order', id], next);
    else void qc.invalidateQueries({ queryKey: ['purchase-order', id] });
    void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
  };

  async function act(action: 'submit' | 'approve', okText: string) {
    setBusy(action);
    setError(null);
    setNotice(null);
    try {
      const next = await api<PoDetail>(`/purchase-orders/${id}/${action}`, { method: 'POST' });
      refresh(next);
      setNotice(next.status === 'APPROVED' && action === 'submit' ? t('اعتُمد الأمر مباشرة.', 'The order was approved directly.') : okText);
    } catch (e) {
      setError(apiErrorText(e, locale, t));
    } finally {
      setBusy(null);
    }
  }

  const receivable = ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED'].includes(po.status);
  const receivedValue = po.receipts.reduce((a, r) => a + r.subtotal, 0);
  const receivedPct = po.subtotal > 0 ? Math.min(100, (receivedValue / po.subtotal) * 100) : 0;

  if (editing) {
    return (
      <>
        <PageHeader
          title={`${t('تعديل أمر الشراء', 'Edit purchase order')} #${po.poNo}`}
          actions={
            <Button variant="ghost" onClick={() => setEditing(false)}>
              {t('رجوع بدون حفظ', 'Back without saving')}
            </Button>
          }
        />
        <PoForm
          initial={po}
          onSaved={() => {
            setEditing(false);
            refresh();
            setNotice(t('حُفظ التعديل.', 'Changes saved.'));
          }}
        />
      </>
    );
  }

  const details: [string, React.ReactNode][] = [
    [
      t('المورد', 'Supplier'),
      access.view ? (
        <Link key="s" href={`/app/purchasing/suppliers/${po.supplierId}`} className="font-semibold underline-offset-4 hover:underline">
          {po.supplier.nameAr}
        </Link>
      ) : (
        po.supplier.nameAr
      ),
    ],
    [t('الفرع المستلم', 'Receiving branch'), po.branchName],
    [t('التسليم المتوقع', 'Expected delivery'), po.expectedDate ? date(po.expectedDate) : '—'],
    [
      t('مدة السداد', 'Payment terms'),
      po.supplier.paymentTermsDays ? t(`${po.supplier.paymentTermsDays} يوم من الاستلام`, `${po.supplier.paymentTermsDays} days from receipt`) : t('نقدًا عند الاستلام', 'Cash on delivery'),
    ],
    [t('أنشأه', 'Created by'), `${po.createdByName ?? '—'} · ${date(po.createdAt, true)}`],
    ...(po.approvedAt
      ? [[t('الاعتماد', 'Approval'), `${po.approvedByName ?? '—'} · ${po.approvalMode ? label('approvalMode', po.approvalMode) : ''} · ${date(po.approvedAt, true)}`] as [string, React.ReactNode]]
      : []),
    ...(po.sentAt ? [[t('الإرسال للمورد', 'Sent to supplier'), `${po.sentVia ? label('poSendVia', po.sentVia) : ''} · ${date(po.sentAt, true)}`] as [string, React.ReactNode]] : []),
    ...(po.notes ? [[t('ملاحظات', 'Notes'), po.notes] as [string, React.ReactNode]] : []),
  ];

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {t('أمر شراء', 'Purchase order')} <Num>#{po.poNo}</Num>{' '}
            <span data-testid="po-status" data-status={po.status}>
              <PoStatusBadge status={po.status} />
            </span>
            {po.isDemo && <TestBadge>{t('بيانات تجريبية', 'Demo data')}</TestBadge>}
          </span>
        }
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => window.print()} data-testid="po-print">
              {t('اطبع', 'Print')}
            </Button>
            {po.status === 'DRAFT' && access.manage && (
              <>
                <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                  {t('تعديل', 'Edit')}
                </Button>
                <Button size="sm" loading={busy === 'submit'} onClick={() => act('submit', t('أُرسل الأمر للاعتماد.', 'Sent for approval.'))} data-testid="po-submit">
                  {t('أرسله للاعتماد', 'Send for approval')}
                </Button>
              </>
            )}
            {po.status === 'PENDING_APPROVAL' && access.approve && (
              <>
                <Button size="sm" loading={busy === 'approve'} onClick={() => act('approve', t('اعتُمد الأمر.', 'Order approved.'))} data-testid="po-approve">
                  {t('اعتمد', 'Approve')}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setDialog('reject')} data-testid="po-reject">
                  {t('رجّعه بملاحظة', 'Return with a note')}
                </Button>
              </>
            )}
            {po.status === 'APPROVED' && access.manage && (
              <Button variant="secondary" size="sm" onClick={() => setDialog('send')} data-testid="po-send">
                {t('سجّل الإرسال للمورد', 'Record sending')}
              </Button>
            )}
            {receivable && access.receive && (
              <Button size="sm" onClick={() => setDialog('receive')} data-testid="po-receive">
                {po.status === 'PARTIALLY_RECEIVED' ? t('استلم الباقي', 'Receive the rest') : t('استلام البضاعة', 'Receive goods')}
              </Button>
            )}
            {po.status === 'PARTIALLY_RECEIVED' && access.manage && (
              <Button variant="secondary" size="sm" onClick={() => setDialog('close')} data-testid="po-close">
                {t('أقفل بدون الباقي', 'Close without the rest')}
              </Button>
            )}
            {['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'].includes(po.status) && po.receipts.length === 0 && access.manage && (
              <Button variant="danger" size="sm" onClick={() => setDialog('cancel')} data-testid="po-cancel">
                {t('إلغاء الأمر', 'Cancel order')}
              </Button>
            )}
          </>
        }
      />
      <PurchasingTabs />

      <div className="mb-4 space-y-3">
        {notice && <Alert tone="success">{notice}</Alert>}
        {error && <Alert tone="danger">{error}</Alert>}
        {po.status === 'DRAFT' && po.rejectionNote && (
          <Alert tone="warning" title={t('رجع من المعتمد بملاحظة', 'Returned by the approver')}>
            {po.rejectionNote}
          </Alert>
        )}
        {po.status === 'CANCELLED' && <Alert tone="danger" title={t('أُلغي الأمر', 'Order cancelled')}>{`${po.cancelReason ?? ''} · ${date(po.cancelledAt, true)}`}</Alert>}
        {po.status === 'CLOSED' && <Alert tone="info" title={t('أُقفل الأمر بدون استلام الباقي', 'Closed without receiving the rest')}>{`${po.closeReason ?? ''} · ${date(po.closedAt, true)}`}</Alert>}
        {po.status === 'APPROVED' && (
          <Alert tone="info">
            {t(
              'تسنّد ما ترسل للمورد بنفسها: اطبع الأمر أو شاركه من جوالك، ثم سجّل كيف أرسلته.',
              'TASANAD doesn’t message suppliers itself: print or share the order from your phone, then record how you sent it.',
            )}
          </Alert>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <Card title={t('التفاصيل', 'Details')}>
          <DetailList rows={details} />
        </Card>
        <Card title={t('القيمة', 'Value')}>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t('قبل الضريبة', 'Before VAT')}</dt>
              <dd>
                <Money value={po.subtotal} />
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">
                {po.vatRateBp > 0 ? t(`الضريبة ${po.vatRateBp / 100}%`, `VAT ${po.vatRateBp / 100}%`) : t('بدون ضريبة (المورد غير مسجل)', 'No VAT (supplier not registered)')}
              </dt>
              <dd>
                <Money value={po.vat} />
              </dd>
            </div>
            <div className="flex justify-between gap-3 border-t border-border pt-2 text-base font-bold">
              <dt>{t('الإجمالي', 'Total')}</dt>
              <dd data-testid="po-total">
                <Money value={po.total} />
              </dd>
            </div>
          </dl>
          {po.receipts.length > 0 && (
            <div className="mt-4">
              <p className="mb-1 text-xs text-muted">
                {t('المستلم من قيمة الأمر', 'Received of order value')}: <Num>{Math.round(receivedPct)}%</Num>
              </p>
              <Progress value={receivedPct} label={t('نسبة المستلم', 'Received share')} />
            </div>
          )}
        </Card>
      </div>

      <Card className="mt-4" title={t('الأصناف', 'Items')}>
        <Table
          head={[
            t('الصنف', 'Item'),
            t('العبوة', 'Pack'),
            <EndHead key="q">{t('المطلوب', 'Ordered')}</EndHead>,
            <EndHead key="r">{t('المستلم', 'Received')}</EndHead>,
            <EndHead key="m">{t('المتبقي', 'Remaining')}</EndHead>,
            <EndHead key="p">{t('سعر العبوة', 'Pack price')}</EndHead>,
            <EndHead key="s">{t('القيمة', 'Value')}</EndHead>,
          ]}
        >
          {po.lines.map((l) => (
            <tr key={l.id} data-testid="po-detail-line">
              <Td className="font-semibold">{l.itemNameAr}</Td>
              <Td className="text-muted">{l.packLabel}</Td>
              <Td className="text-end">
                <Num>{qtyText(l.quantity, number)}</Num>
              </Td>
              <Td className="text-end">
                <Num>{qtyText(l.receivedQuantity, number)}</Num>
              </Td>
              <Td className={cx('text-end', l.remainingQuantity > 0 && po.status !== 'CLOSED' && po.status !== 'CANCELLED' && 'font-semibold text-warning')}>
                <Num>{qtyText(l.remainingQuantity, number)}</Num>
              </Td>
              <Td className="text-end">
                <Money value={l.unitPrice} />
              </Td>
              <Td className="text-end">
                <Money value={l.lineSubtotal} />
              </Td>
            </tr>
          ))}
        </Table>
      </Card>

      {po.receipts.length > 0 && (
        <Card className="mt-4" title={t('الاستلامات', 'Receipts')}>
          <div className="space-y-4">
            {po.receipts.map((r) => (
              <ReceiptCard key={r.id} receipt={r} canReturn={access.manage} onReturn={() => setDialog({ returnFor: r })} />
            ))}
          </div>
        </Card>
      )}

      <Card className="mt-4" title={t('سجل الأحداث', 'Activity')}>
        <ol className="space-y-2 text-sm">
          {po.timeline.map((e, i) => (
            <li key={i} className="flex flex-wrap gap-x-2" data-testid="po-event">
              <span className="text-muted">{date(e.at, true)}</span>
              <span className="font-semibold">{eventText(e, t, label)}</span>
              {e.actorName && <span className="text-muted">— {e.actorName}</span>}
            </li>
          ))}
        </ol>
      </Card>

      <PoPrint po={po} />

      {dialog === 'receive' && (
        <ReceiveModal
          po={po}
          onClose={() => setDialog(null)}
          onDone={(r) => {
            setDialog(null);
            refresh();
            void qc.invalidateQueries({ queryKey: ['payables'] });
            setNotice(t(`سُجل الاستلام #${r.receiptNo}: دخلت البضاعة المخزون وانضاف المستحق للمورد.`, `Receipt #${r.receiptNo} recorded: goods are in stock and the amount is owed to the supplier.`));
          }}
        />
      )}
      {typeof dialog === 'object' && dialog && 'returnFor' in dialog && (
        <ReturnModal
          receipt={dialog.returnFor}
          vatRateBp={po.vatRateBp}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            refresh();
            void qc.invalidateQueries({ queryKey: ['payables'] });
            setNotice(t('سُجل المرتجع: خرجت البضاعة من المخزون ونقص المستحق للمورد.', 'Return recorded: goods left stock and the amount owed decreased.'));
          }}
        />
      )}
      {dialog === 'send' && (
        <SendModal
          po={po}
          onClose={() => setDialog(null)}
          onDone={(next) => {
            setDialog(null);
            refresh(next);
            setNotice(t('سُجل إرسال الأمر للمورد.', 'Sending recorded.'));
          }}
        />
      )}
      {(dialog === 'reject' || dialog === 'cancel' || dialog === 'close') && (
        <ReasonModal
          kind={dialog}
          poId={po.id}
          onClose={() => setDialog(null)}
          onDone={(next) => {
            setDialog(null);
            refresh(next);
            setNotice(
              dialog === 'reject'
                ? t('رجع الأمر لصاحبه كمسودة مع ملاحظتك.', 'Returned to its creator as a draft with your note.')
                : dialog === 'cancel'
                  ? t('أُلغي الأمر.', 'Order cancelled.')
                  : t('أُقفل الأمر.', 'Order closed.'),
            );
          }}
        />
      )}
    </>
  );
}

function eventText(e: PoDetail['timeline'][number], t: (ar: string, en: string) => string, label: ReturnType<typeof useLabel>): string {
  const a = e.after ?? {};
  switch (e.action) {
    case 'purchase_order.created':
      return t('أُنشئ الأمر', 'Order created');
    case 'purchase_order.updated':
      return t('عُدّلت الأصناف', 'Items edited');
    case 'purchase_order.submitted':
      return a.autoApproval ? `${t('أُرسل للاعتماد واعتُمد مباشرة', 'Submitted and approved directly')} (${label('approvalMode', String(a.autoApproval))})` : t('أُرسل للاعتماد', 'Sent for approval');
    case 'purchase_order.approved':
      return t('اعتُمد', 'Approved');
    case 'purchase_order.rejected':
      return `${t('رجع بملاحظة', 'Returned with a note')}: ${String(a.note ?? '')}`;
    case 'purchase_order.sent':
      return `${t('سُجل الإرسال للمورد', 'Sending recorded')}: ${label('poSendVia', String(a.via ?? ''))}`;
    case 'purchase_order.received':
      return `${t('استلام', 'Receipt')} #${String(a.receiptNo ?? '')}`;
    case 'purchase_order.returned':
      return `${t('مرتجع للمورد', 'Return to supplier')} #${String(a.returnNo ?? '')}: ${String(a.reason ?? '')}`;
    case 'purchase_order.cancelled':
      return `${t('أُلغي', 'Cancelled')}: ${String(a.reason ?? '')}`;
    case 'purchase_order.closed':
      return `${t('أُقفل', 'Closed')}: ${String(a.reason ?? '')}`;
    default:
      return e.action;
  }
}

function ReceiptCard({ receipt: r, canReturn, onReturn }: { receipt: Receipt; canReturn: boolean; onReturn: () => void }) {
  const { t, date, number, sar } = useI18n();
  const label = useLabel();
  const returnable = r.lines.some((l) => l.quantity - l.returnedQuantity > 1e-9);
  return (
    <div className="rounded-xl border border-border p-4" data-testid="receipt-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-bold">
            {t('استلام', 'Receipt')} <Num>#{r.receiptNo}</Num>
          </span>
          <span className="text-muted">
            {date(r.receivedOn)} · {r.receivedByName ?? '—'}
          </span>
          {r.onTime === true && <Badge tone="success">{t('بالموعد', 'On time')}</Badge>}
          {r.onTime === false && <Badge tone="warning">{t('متأخر عن الموعد', 'Late')}</Badge>}
          {r.qualityRating && <Badge tone="neutral">{'★'.repeat(r.qualityRating)}</Badge>}
          {r.invoiceNo ? <Badge tone="info">{`${t('فاتورة', 'Invoice')} ${r.invoiceNo}`}</Badge> : r.total > 0 && <Badge tone="warning">{t('بدون فاتورة للحين', 'No invoice yet')}</Badge>}
        </div>
        <div className="flex items-center gap-3">
          <Money value={r.total} className="font-bold" />
          {canReturn && returnable && (
            <Button size="sm" variant="secondary" onClick={onReturn} data-testid="receipt-return">
              {t('مرتجع للمورد', 'Return to supplier')}
            </Button>
          )}
        </div>
      </div>
      <Table
        head={[
          t('الصنف', 'Item'),
          <EndHead key="q">{t('المقبول', 'Accepted')}</EndHead>,
          t('المرفوض', 'Rejected'),
          <EndHead key="p">{t('السعر', 'Price')}</EndHead>,
          <EndHead key="c">{t('تكلفة الوحدة', 'Unit cost')}</EndHead>,
        ]}
      >
        {r.lines.map((l) => (
          <tr key={l.id}>
            <Td>
              {l.itemNameAr}
              {l.returnedQuantity > 0 && <span className="ms-2 text-xs text-danger">{t(`مرتجع ${qtyText(l.returnedQuantity, number)}`, `${qtyText(l.returnedQuantity, number)} returned`)}</span>}
            </Td>
            <Td className="text-end">
              <Num>{qtyText(l.quantity, number)}</Num>
            </Td>
            <Td className="text-sm">{l.rejectedQuantity > 0 ? `${qtyText(l.rejectedQuantity, number)} · ${label('rejectReason', l.rejectReason)}` : '—'}</Td>
            <Td className="text-end">
              <Money value={l.unitPrice} className={cx(l.unitPrice !== l.orderedUnitPrice && 'font-semibold text-warning')} />
              {l.unitPrice !== l.orderedUnitPrice && (
                <span className="block text-xs text-muted">
                  {t('بالأمر', 'Ordered')}: <Money value={l.orderedUnitPrice} />
                </span>
              )}
            </Td>
            <Td className="text-end text-xs">{l.unitCost != null ? <bdi className="num">{perUnitText(l.unitCost, l.unit, sar, t)}</bdi> : '—'}</Td>
          </tr>
        ))}
      </Table>
      {(r.deliveryRef || r.note || r.dueDate) && (
        <p className="mt-2 text-xs text-muted">
          {[r.deliveryRef && `${t('سند التسليم', 'Delivery note')}: ${r.deliveryRef}`, r.dueDate && r.total > 0 && `${t('يستحق', 'Due')}: ${date(r.dueDate)}`, r.note].filter(Boolean).join(' · ')}
        </p>
      )}
      {r.returns.map((x) => (
        <div key={x.id} className="mt-3 rounded-lg bg-danger-bg px-3 py-2 text-sm" data-testid="return-row">
          <span className="font-semibold text-danger">
            {t('مرتجع', 'Return')} <Num>#{x.returnNo}</Num>
          </span>{' '}
          · {date(x.returnedOn)} · {x.reason} · {x.lines.map((l) => `${l.itemNameAr} × ${qtyText(l.quantity, number)}`).join('، ')} · <Money value={x.total} className="font-semibold" />
        </div>
      ))}
    </div>
  );
}

function poText(po: PoDetail, locale: 'ar' | 'en', sar: (h: number) => string, date: (d: string) => string, number: (n: number) => string): string {
  const lines = po.lines.map((l) => `- ${l.itemNameAr}: ${qtyText(l.quantity, number)} × ${l.packLabel}`).join('\n');
  return locale === 'ar'
    ? `أمر شراء رقم ${po.poNo} من ${po.tenantNameAr}\nالفرع: ${po.branchName}\n${lines}\nالإجمالي: ${sar(po.total)}${po.expectedDate ? `\nالتسليم المتوقع: ${date(po.expectedDate)}` : ''}${po.notes ? `\nملاحظات: ${po.notes}` : ''}`
    : `Purchase order #${po.poNo} from ${po.tenantNameEn ?? po.tenantNameAr}\nBranch: ${po.branchName}\n${lines}\nTotal: ${sar(po.total)}${po.expectedDate ? `\nExpected delivery: ${date(po.expectedDate)}` : ''}${po.notes ? `\nNotes: ${po.notes}` : ''}`;
}

function SendModal({ po, onClose, onDone }: { po: PoDetail; onClose: () => void; onDone: (next: PoDetail) => void }) {
  const { t, locale, sar, date, number } = useI18n();
  const label = useLabel();
  const [via, setVia] = useState<SendVia>(po.supplier.phone ? 'WHATSAPP' : 'PRINT');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = poText(po, locale, sar, (d) => date(d), number);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      onDone(await api<PoDetail>(`/purchase-orders/${po.id}/send`, { body: { via } }));
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('إرسال الأمر للمورد', 'Send the order to the supplier')}>
      <div className="space-y-4">
        <p className="text-sm">
          {t('أرسل الأمر بنفسك بإحدى الطرق، وبعدها أكّد هنا كيف أرسلته عشان يظهر في سجل الأمر.', 'Send the order yourself, then confirm here how you sent it so it shows in the order history.')}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => window.print()}>
            {t('اطبع الأمر', 'Print the order')}
          </Button>
          {po.supplier.phone && (
            <a
              href={whatsappShareUrl(text, po.supplier.phone)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center rounded-xl bg-[#1f7a4d] px-3 text-sm font-semibold text-white"
            >
              {t('افتح واتساب برسالة جاهزة', 'Open WhatsApp with the message')}
            </a>
          )}
          {po.supplier.email && (
            <a
              href={`mailto:${po.supplier.email}?subject=${encodeURIComponent(`${t('أمر شراء', 'Purchase order')} #${po.poNo}`)}&body=${encodeURIComponent(text)}`}
              className="inline-flex h-9 items-center rounded-xl border border-border px-3 text-sm font-semibold"
            >
              {t('افتح الإيميل', 'Open email')}
            </a>
          )}
        </div>
        {!po.supplier.phone && (
          <p className="text-xs text-muted">
            {t('ما فيه جوال مسجل للمورد، فزر واتساب ما يظهر. أضفه من صفحة المورد.', 'No mobile is recorded for this supplier, so there’s no WhatsApp button. Add it on the supplier page.')}
          </p>
        )}
        <Field label={t('كيف أرسلته؟', 'How did you send it?')} htmlFor="send-via">
          <Select id="send-via" value={via} onChange={(e) => setVia(e.target.value as SendVia)} data-testid="send-via">
            {(['PRINT', 'WHATSAPP', 'EMAIL', 'PHONE', 'OTHER'] as const).map((v) => (
              <option key={v} value={v}>
                {label('poSendVia', v)}
              </option>
            ))}
          </Select>
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" loading={busy} onClick={confirm} data-testid="send-confirm">
          {t('أكّد إن الأمر وصل للمورد', 'Confirm the order was sent')}
        </Button>
      </div>
    </Modal>
  );
}

function ReasonModal({ kind, poId, onClose, onDone }: { kind: 'reject' | 'cancel' | 'close'; poId: string; onClose: () => void; onDone: (next: PoDetail) => void }) {
  const { t, locale } = useI18n();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titles = {
    reject: t('رجّع الأمر بملاحظة', 'Return the order with a note'),
    cancel: t('إلغاء أمر الشراء', 'Cancel the purchase order'),
    close: t('إقفال الأمر بدون الباقي', 'Close without the rest'),
  };
  const hints = {
    reject: t('يرجع لصاحبه كمسودة يعدلها ويرسلها من جديد.', 'It returns to its creator as a draft to edit and resubmit.'),
    cancel: t('الإلغاء نهائي، ويبقى الأمر في السجل.', 'Cancelling is final; the order stays in the history.'),
    close: t('الكمية الباقية ما تُنتظر بعدها، والمستلم يبقى كما هو.', 'The remaining quantity is no longer expected; what was received stays.'),
  };

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      onDone(await api<PoDetail>(`/purchase-orders/${poId}/${kind}`, { body: kind === 'reject' ? { note: text.trim() } : { reason: text.trim() } }));
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={titles[kind]}>
      <div className="space-y-4">
        <p className="text-sm text-muted">{hints[kind]}</p>
        <Field label={kind === 'reject' ? t('الملاحظة', 'Note') : t('السبب', 'Reason')} htmlFor="po-reason">
          <Textarea id="po-reason" rows={2} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} data-testid="po-reason" />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" variant={kind === 'reject' ? 'primary' : 'danger'} loading={busy} disabled={text.trim().length < 3} onClick={submit} data-testid="po-reason-confirm">
          {t('أكّد', 'Confirm')}
        </Button>
      </div>
    </Modal>
  );
}

/** نسخة الطباعة: تظهر عند الطباعة فقط. */
function PoPrint({ po }: { po: PoDetail }) {
  const { t, date, number } = useI18n();
  return (
    <PrintArea>
      <div className="mx-auto max-w-3xl space-y-4 text-sm">
        <div className="flex items-start justify-between gap-4 border-b border-black pb-3">
          <div>
            <p className="text-xl font-bold">{po.tenantNameAr}</p>
            {po.tenantVatNumber && (
              <p>
                {t('الرقم الضريبي', 'VAT no.')}: <span dir="ltr">{po.tenantVatNumber}</span>
              </p>
            )}
            <p>{po.branchName}</p>
          </div>
          <div className="text-end">
            <p className="text-xl font-bold">
              {t('أمر شراء', 'Purchase order')} #{po.poNo}
            </p>
            <p>{date(po.createdAt)}</p>
            {po.expectedDate && (
              <p>
                {t('التسليم المتوقع', 'Expected delivery')}: {date(po.expectedDate)}
              </p>
            )}
          </div>
        </div>
        {po.isDemo && <p className="border border-black p-2 text-center font-bold">{t('نسخة تجريبية من بيانات العرض — ليست أمر شراء فعلي', 'Demo data — not a real purchase order')}</p>}
        <div>
          <p className="font-bold">
            {t('إلى المورد', 'To supplier')}: {po.supplier.nameAr}
          </p>
          {po.supplier.vatNumber && (
            <p>
              {t('الرقم الضريبي', 'VAT no.')}: <span dir="ltr">{po.supplier.vatNumber}</span>
            </p>
          )}
          {po.supplier.phone && (
            <p>
              {t('الجوال', 'Mobile')}: <span dir="ltr">{po.supplier.phone}</span>
            </p>
          )}
        </div>
        <table className="w-full border-collapse text-start">
          <thead>
            <tr className="border-b border-black">
              <th className="py-1 text-start">{t('الصنف', 'Item')}</th>
              <th className="py-1 text-start">{t('العبوة', 'Pack')}</th>
              <th className="py-1 text-end">{t('الكمية', 'Qty')}</th>
              <th className="py-1 text-end">{t('السعر', 'Price')}</th>
              <th className="py-1 text-end">{t('القيمة', 'Value')}</th>
            </tr>
          </thead>
          <tbody>
            {po.lines.map((l) => (
              <tr key={l.id} className="border-b border-black/30">
                <td className="py-1">{l.itemNameAr}</td>
                <td className="py-1">{l.packLabel}</td>
                <td className="py-1 text-end">{qtyText(l.quantity, number)}</td>
                <td className="py-1 text-end">
                  <Money value={l.unitPrice} />
                </td>
                <td className="py-1 text-end">
                  <Money value={l.lineSubtotal} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="ms-auto w-64 space-y-1">
          <p className="flex justify-between">
            <span>{t('قبل الضريبة', 'Before VAT')}</span> <Money value={po.subtotal} />
          </p>
          <p className="flex justify-between">
            <span>{t('الضريبة', 'VAT')}</span> <Money value={po.vat} />
          </p>
          <p className="flex justify-between border-t border-black pt-1 font-bold">
            <span>{t('الإجمالي', 'Total')}</span> <Money value={po.total} />
          </p>
        </div>
        {po.notes && (
          <p>
            {t('ملاحظات', 'Notes')}: {po.notes}
          </p>
        )}
        {po.approvedByName && (
          <p className="text-xs">
            {t('اعتمده', 'Approved by')}: {po.approvedByName} · {date(po.approvedAt)}
          </p>
        )}
        <p className="border-t border-black pt-2 text-xs">{t('هذا أمر شراء وليس فاتورة ضريبية.', 'This is a purchase order, not a tax invoice.')}</p>
      </div>
    </PrintArea>
  );
}
