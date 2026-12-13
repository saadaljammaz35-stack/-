'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { uuidv7 } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/session';
import { Alert, Badge, Button, Card, ErrorState, Field, Loading, Modal, Money, Num, PageHeader, Select, Stepper, EndHead, Table, Td, Textarea } from '@/components/ui';

interface Item {
  id: string;
  lineNo: number;
  nameAr: string;
  nameEn: string | null;
  variantNameAr: string | null;
  quantity: number;
  unitPrice: number;
  total: number;
  vat: number;
  refundedQty: number;
  notes: string | null;
  modifiers: { nameAr: string; priceDelta: number }[];
}
interface OrderDetail {
  id: string;
  orderNo: string;
  dailySeq: number;
  businessDate: string;
  branchName: string;
  channel: string;
  fulfillment: string;
  status: string;
  paymentStatus: string;
  gross: number;
  discount: number;
  vat: number;
  total: number;
  refundedTotal: number;
  notes: string | null;
  createdAt: string;
  createdOffline: boolean;
  cashierName: string | null;
  customerName: string | null;
  customerPhone: string | null;
  items: Item[];
  payments: { id: string; method: string; amount: number; tendered: number | null; changeDue: number | null; status: string; reference: string | null }[];
  invoices: { id: string; kind: string; invoiceNo: string; total: number; zatcaStatus: string; issuedAt: string }[];
  refunds: { id: string; amount: number; method: string; reason: string; restock: boolean; createdAt: string }[];
  events: { type: string; fromStatus: string | null; toStatus: string | null; createdAt: string }[];
}

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t, locale, date } = useI18n();
  const label = useLabel();
  const can = useCan();
  const [refunding, setRefunding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const q = useQuery<OrderDetail>({ queryKey: ['order', id], queryFn: () => api(`/orders/${id}`) });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data;
  const refundable = can('pos.refund') && o.status !== 'CANCELLED' && (o.paymentStatus === 'PAID' || o.paymentStatus === 'PARTIALLY_REFUNDED') && o.refundedTotal < o.total;

  return (
    <>
      <PageHeader
        title={
          <>
            {t('طلب', 'Order')} <bdi className="num">#{o.dailySeq}</bdi>
          </>
        }
        subtitle={
          <>
            <span className="num">{o.orderNo}</span> · {o.branchName} · {date(o.createdAt, true)}
          </>
        }
        actions={
          <>
            <Link href="/app/orders" className="text-sm font-semibold underline">
              {t('كل الطلبات', 'All orders')}
            </Link>
            {refundable && (
              <Button variant="danger" onClick={() => setRefunding(true)} data-testid="refund-open">
                {t('استرجاع', 'Refund')}
              </Button>
            )}
          </>
        }
      />
      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge tone="info">{label('channel', o.channel)}</Badge>
        <Badge>{label('fulfillment', o.fulfillment)}</Badge>
        <Badge tone={o.status === 'CANCELLED' ? 'danger' : o.status === 'COMPLETED' ? 'success' : 'info'}>{label('orderStatus', o.status)}</Badge>
        <Badge tone={o.paymentStatus === 'PAID' ? 'success' : 'warning'} >
          <span data-testid="payment-status">{label('paymentStatus', o.paymentStatus)}</span>
        </Badge>
        {o.createdOffline && <Badge tone="info">{t('سُجّل بدون اتصال', 'Recorded offline')}</Badge>}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2" title={t('الأصناف', 'Items')}>
          <Table head={[t('الصنف', 'Item'), t('الكمية', 'Qty'), <EndHead key="t">{t('الإجمالي', 'Total')}</EndHead>]}>
            {o.items.map((i) => (
              <tr key={i.id} className="border-t border-border">
                <Td>
                  <p className="font-semibold">{locale === 'ar' ? i.nameAr : i.nameEn ?? i.nameAr}</p>
                  {(i.variantNameAr || i.modifiers.length > 0) && <p className="text-xs text-muted">{[i.variantNameAr, ...i.modifiers.map((m) => m.nameAr)].filter(Boolean).join('، ')}</p>}
                  {i.refundedQty > 0 && (
                    <p className="text-xs text-danger">
                      {t('مسترجع: ', 'Refunded: ')}
                      <Num>{i.refundedQty}</Num>
                    </p>
                  )}
                </Td>
                <Td>
                  <Num>{i.quantity}</Num>
                </Td>
                <Td className="text-end">
                  <Money value={i.total} />
                </Td>
              </tr>
            ))}
          </Table>
          <dl className="mt-4 space-y-1 text-sm">
            {o.discount > 0 && (
              <div className="flex justify-between">
                <dt>{t('الخصم', 'Discount')}</dt>
                <dd>
                  − <Money value={o.discount} />
                </dd>
              </div>
            )}
            <div className="flex justify-between text-muted">
              <dt>{t('ضريبة القيمة المضافة', 'VAT')}</dt>
              <dd>
                <Money value={o.vat} />
              </dd>
            </div>
            <div className="flex justify-between text-base font-bold">
              <dt>{t('الإجمالي', 'Total')}</dt>
              <dd>
                <Money value={o.total} />
              </dd>
            </div>
            {o.refundedTotal > 0 && (
              <div className="flex justify-between font-semibold text-danger">
                <dt>{t('المسترجع', 'Refunded')}</dt>
                <dd>
                  <span data-testid="refunded-total">
                    <Money value={o.refundedTotal} />
                  </span>
                </dd>
              </div>
            )}
          </dl>
        </Card>

        <div className="space-y-4">
          <Card title={t('الدفع', 'Payments')}>
            <ul className="space-y-2 text-sm">
              {o.payments.map((p) => (
                <li key={p.id} className="flex justify-between gap-2">
                  <span>
                    {label('paymentMethod', p.method)}
                    {p.reference && <span className="num ms-1 text-xs text-muted">({p.reference})</span>}
                  </span>
                  <Money value={p.amount} />
                </li>
              ))}
              {o.payments.length === 0 && <li className="text-muted">{t('ما فيه دفعات', 'No payments')}</li>}
            </ul>
          </Card>
          {(o.customerName || o.customerPhone) && (
            <Card title={t('العميل', 'Customer')}>
              <p>{o.customerName}</p>
              {o.customerPhone && <p className="num text-sm text-muted">{o.customerPhone}</p>}
            </Card>
          )}
          <Card title={t('الفواتير', 'Invoices')}>
            <ul className="space-y-2 text-sm">
              {o.invoices.map((inv) => (
                <li key={inv.id} className="flex justify-between gap-2">
                  <span>
                    {inv.kind === 'CREDIT_NOTE' ? t('إشعار دائن', 'Credit note') : t('فاتورة مبسطة', 'Simplified invoice')} <bdi className="num">{inv.invoiceNo}</bdi>
                  </span>
                  <Money value={inv.total} />
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted">{t('الربط مع منصة فاتورة (المرحلة الثانية) غير مفعّل بعد.', 'ZATCA phase-2 integration is not active yet.')}</p>
          </Card>
          {o.refunds.length > 0 && (
            <Card title={t('المرتجعات', 'Refunds')}>
              <ul className="space-y-3 text-sm">
                {o.refunds.map((r) => (
                  <li key={r.id}>
                    <div className="flex justify-between">
                      <span>{label('paymentMethod', r.method)}</span>
                      <Money value={r.amount} />
                    </div>
                    <p className="text-xs text-muted">
                      {r.reason} · {date(r.createdAt, true)}
                      {r.restock && ` · ${t('رجع للمخزون', 'restocked')}`}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      {refunding && (
        <RefundModal
          order={o}
          onClose={() => setRefunding(false)}
          onDone={(gateway) => {
            setRefunding(false);
            setNotice(
              gateway
                ? t('تم تسجيل الاسترجاع. استرجاع المبلغ عبر بوابة الدفع يتم من لوحة البوابة (البوابة الحالية تجريبية).', 'Refund recorded. The gateway refund is done from the gateway dashboard (current gateway is a test one).')
                : t('تم تسجيل الاسترجاع وإصدار إشعار دائن.', 'Refund recorded and a credit note issued.'),
            );
          }}
        />
      )}
    </>
  );
}

function RefundModal({ order, onClose, onDone }: { order: OrderDetail; onClose: () => void; onDone: (gatewayRefundRequired: boolean) => void }) {
  const { t, locale } = useI18n();
  const label = useLabel();
  const qc = useQueryClient();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const [restock, setRestock] = useState(false);
  const methods = Array.from(new Set(order.payments.filter((p) => p.status === 'PAID' || p.status === 'PARTIALLY_REFUNDED').map((p) => p.method)));
  const [method, setMethod] = useState(methods[0] ?? '');
  const [id] = useState(() => uuidv7());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = Object.entries(qty).filter(([, n]) => n > 0);
  const estimate = order.items.reduce((s, i) => s + Math.round((i.total / i.quantity) * (qty[i.id] ?? 0)), 0);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ gatewayRefundRequired: boolean }>(`/orders/${order.id}/refunds`, {
        body: { id, items: items.map(([orderItemId, quantity]) => ({ orderItemId, quantity })), reason: reason.trim(), restock, method: method || null },
      });
      await qc.invalidateQueries({ queryKey: ['order', order.id] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      onDone(r.gatewayRefundRequired);
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('استرجاع أصناف', 'Refund items')}>
      <ul className="space-y-3">
        {order.items.map((i) => {
          const remaining = i.quantity - i.refundedQty;
          return (
            <li key={i.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold">{locale === 'ar' ? i.nameAr : i.nameEn ?? i.nameAr}</p>
                <p className="text-xs text-muted">
                  {t('المتبقي للاسترجاع: ', 'Refundable: ')}
                  <Num>{remaining}</Num>
                </p>
              </div>
              <Stepper value={qty[i.id] ?? 0} min={0} max={remaining} onChange={(n) => setQty((s) => ({ ...s, [i.id]: n }))} label={i.nameAr} testId={`refund-qty-${i.lineNo}`} />
            </li>
          );
        })}
      </ul>
      <div className="mt-4 space-y-3">
        {methods.length > 1 && (
          <Field label={t('طريقة الاسترجاع', 'Refund method')} htmlFor="rm">
            <Select id="rm" value={method} onChange={(e) => setMethod(e.target.value)}>
              {methods.map((m) => (
                <option key={m} value={m}>
                  {label('paymentMethod', m)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('السبب', 'Reason')} htmlFor="reason">
          <Textarea id="reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="refund-reason" />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} className="size-4 accent-[var(--primary)]" />
          {t('أرجع الكميات للمخزون (إذا ما انفتحت أو تلفت)', 'Return quantities to stock (if unused)')}
        </label>
        <p className="text-sm">
          {t('المبلغ التقريبي: ', 'Approximate amount: ')}
          <Money value={estimate} className="font-bold" /> <span className="text-xs text-muted">{t('(يحسبه الخادم بدقة)', '(the server computes it exactly)')}</span>
        </p>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" variant="danger" loading={busy} disabled={items.length === 0 || reason.trim().length < 3} onClick={submit} data-testid="refund-confirm">
          {t('تأكيد الاسترجاع', 'Confirm refund')}
        </Button>
      </div>
    </Modal>
  );
}
