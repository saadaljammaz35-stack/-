'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { perUnitText, usePurchasingAccess, type Statement, type SupplierDetail, type SupplierItem } from '@/lib/purchasing';
import { Forbidden } from '@/components/shell';
import {
  AgingRow,
  CompareModal,
  DetailList,
  InvoiceModal,
  PaymentModal,
  PoStatusBadge,
  PriceHistoryModal,
  PurchasingTabs,
  ScoreSummary,
  SupplierFormModal,
  SupplierItemModal,
} from '@/components/purchasing';
import { Alert, Badge, Button, ButtonLink, Card, cx, EndHead, Empty, ErrorState, Loading, Money, Num, PageHeader, Stat, Table, Td } from '@/components/ui';

type Dialog = null | 'edit' | 'add-item' | 'invoice' | 'pay' | { item: SupplierItem } | { history: string } | { compare: string };

export default function SupplierPage() {
  const { id } = useParams<{ id: string }>();
  const { t, date, sar, number } = useI18n();
  const label = useLabel();
  const access = usePurchasingAccess();
  const qc = useQueryClient();
  const q = useQuery<SupplierDetail>({ queryKey: ['supplier', id], queryFn: () => api(`/suppliers/${id}`), enabled: access.view });
  const st = useQuery<Statement>({ queryKey: ['supplier-statement', id], queryFn: () => api(`/suppliers/${id}/statement`), enabled: access.view });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!access.view) return <Forbidden />;
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['supplier', id] });
    void qc.invalidateQueries({ queryKey: ['supplier-statement', id] });
    void qc.invalidateQueries({ queryKey: ['suppliers'] });
    void qc.invalidateQueries({ queryKey: ['payables'] });
  };

  const info: [string, React.ReactNode][] = [
    [t('المسؤول', 'Contact'), s.contactName ?? '—'],
    [
      t('الجوال', 'Mobile'),
      s.phone ? (
        <bdi key="p" className="num">
          {s.phone}
        </bdi>
      ) : (
        '—'
      ),
    ],
    [t('الإيميل', 'Email'), s.email ? <bdi key="e">{s.email}</bdi> : '—'],
    [
      t('الرقم الضريبي', 'VAT number'),
      s.vatNumber ? (
        <bdi key="v" className="num">
          {s.vatNumber}
        </bdi>
      ) : (
        t('غير مسجل', 'Not registered')
      ),
    ],
    [
      t('السجل التجاري', 'CR number'),
      s.crNumber ? (
        <bdi key="c" className="num">
          {s.crNumber}
        </bdi>
      ) : (
        '—'
      ),
    ],
    [t('مدة السداد', 'Payment terms'), s.paymentTermsDays ? t(`${s.paymentTermsDays} يوم من الاستلام`, `${s.paymentTermsDays} days from receipt`) : t('نقدًا عند الاستلام', 'Cash on delivery')],
    [t('العنوان', 'Address'), [s.city, s.address].filter(Boolean).join(' — ') || '—'],
    ...(s.notes ? [[t('ملاحظات', 'Notes'), s.notes] as [string, React.ReactNode]] : []),
  ];

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {s.nameAr}
            {s.status === 'INACTIVE' && <Badge tone="neutral">{t('موقوف', 'Inactive')}</Badge>}
            {s.vatRegistered && <Badge tone="info">{t('مسجل في الضريبة', 'VAT registered')}</Badge>}
          </span>
        }
        actions={
          <>
            <Link href="/app/purchasing/suppliers" className="text-sm font-semibold underline">
              {t('كل الموردين', 'All suppliers')}
            </Link>
            {access.manage && (
              <Button variant="secondary" size="sm" onClick={() => setDialog('edit')} data-testid="sup-edit">
                {t('تعديل البيانات', 'Edit details')}
              </Button>
            )}
            {access.pay && (
              <>
                <Button variant="secondary" size="sm" onClick={() => setDialog('invoice')}>
                  {t('سجّل فاتورة', 'Record invoice')}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setDialog('pay')} disabled={s.balance <= 0}>
                  {t('سجّل دفعة', 'Record payment')}
                </Button>
              </>
            )}
            {access.manage && s.status === 'ACTIVE' && (
              <ButtonLink size="sm" href={`/app/purchasing/new?supplierId=${s.id}`} data-testid="sup-order">
                {t('أمر شراء منه', 'Order from them')}
              </ButtonLink>
            )}
          </>
        }
      />
      <PurchasingTabs />
      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={t('المستحق له الحين', 'Currently owed')}
          value={
            <span data-testid="sup-balance">
              <Money value={s.balance} />
            </span>
          }
          hint={s.aging.overdue > 0 ? `${t('منها متأخر', 'Overdue')}: ${sar(s.aging.overdue)}` : undefined}
        />
        <Stat
          label={t('إجمالي المستلم', 'Total received')}
          value={<Money value={s.totals.received} />}
          hint={s.totals.payableExpenses > 0 ? `${t('+ مصروفات آجلة', '+ payable expenses')}: ${sar(s.totals.payableExpenses)}` : undefined}
        />
        <Stat label={t('المرتجع', 'Returned')} value={<Money value={s.totals.returned} />} />
        <Stat label={t('المدفوع', 'Paid')} value={<Money value={s.totals.paid} />} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('بيانات المورد', 'Supplier details')}>
          <DetailList rows={info} />
        </Card>
        <Card title={t('التقييم من الاستلامات', 'Rating from deliveries')}>
          <ScoreSummary score={s.score} />
          <p className="mt-3 text-xs text-muted">
            {t(
              'بالموعد: نسبة الاستلامات اللي وصلت بتاريخ التسليم المتوقع أو قبله. الجودة: متوسط تقييمكم عند الاستلام. المقبول: قيمة المقبول من قيمة الواصل.',
              'On time: deliveries on or before the expected date. Quality: your average rating at receipt. Accepted: accepted value out of delivered value.',
            )}
          </p>
          {s.balance !== 0 && (
            <div className="mt-4">
              <p className="mb-2 text-sm font-semibold">{t('أعمار المستحقات', 'Payables aging')}</p>
              <AgingRow aging={s.aging} />
            </div>
          )}
        </Card>
      </div>

      <Card
        className="mt-4"
        title={t('الأصناف والأسعار', 'Items & prices')}
        actions={
          access.manage && (
            <Button size="sm" variant="secondary" onClick={() => setDialog('add-item')} data-testid="si-add">
              {t('أضف صنف', 'Add item')}
            </Button>
          )
        }
      >
        {s.items.length === 0 ? (
          <Empty title={t('ما سجلت أصناف لهذا المورد', 'No items recorded for this supplier')}>
            {t(
              'سجّل الأصناف وأسعارها عشان تنقترح تلقائيًا في أوامر الشراء وتقدر تقارن بين الموردين.',
              'Record items and prices so they’re suggested in purchase orders and can be compared across suppliers.',
            )}
          </Empty>
        ) : (
          <Table
            head={[
              t('الصنف', 'Item'),
              t('العبوة', 'Pack'),
              <EndHead key="p">{t('سعر العبوة', 'Pack price')}</EndHead>,
              <EndHead key="u">{t('سعر الوحدة', 'Unit price')}</EndHead>,
              t('التوريد', 'Lead time'),
              t('آخر تحديث', 'Updated'),
              '',
            ]}
          >
            {s.items.map((i) => (
              <tr key={i.id} className={cx(!i.active && 'opacity-60')} data-testid="si-row">
                <Td>
                  <span className="font-semibold">{i.itemNameAr}</span>
                  {i.preferred && (
                    <Badge tone="brand" className="ms-2">
                      {t('المفضل', 'Preferred')}
                    </Badge>
                  )}
                  {!i.active && (
                    <Badge tone="neutral" className="ms-2">
                      {t('متوقف', 'Discontinued')}
                    </Badge>
                  )}
                  {i.supplierSku && <span className="block text-xs text-muted">{i.supplierSku}</span>}
                </Td>
                <Td className="text-sm">{i.packLabel}</Td>
                <Td className="text-end">
                  <Money value={i.unitPrice} />
                </Td>
                <Td className="text-end text-xs">
                  <bdi className="num">{perUnitText(i.pricePerUnit, i.unit, sar, t)}</bdi>
                </Td>
                <Td className="text-sm">{i.leadTimeDays != null ? t(`${i.leadTimeDays} يوم`, `${i.leadTimeDays} days`) : '—'}</Td>
                <Td className="text-xs text-muted">{date(i.priceUpdatedAt)}</Td>
                <Td>
                  <div className="flex flex-wrap justify-end gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setDialog({ history: i.id })} data-testid="si-history">
                      {t('سجل الأسعار', 'History')} <Num>({number(i.priceChanges)})</Num>
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDialog({ compare: i.itemId })} data-testid="si-compare">
                      {t('قارن', 'Compare')}
                    </Button>
                    {access.manage && (
                      <Button size="sm" variant="ghost" onClick={() => setDialog({ item: i })} data-testid="si-edit">
                        {t('حدّث السعر', 'Update price')}
                      </Button>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card className="mt-4" title={t('كشف الحساب', 'Statement')}>
        {st.isPending ? (
          <Loading />
        ) : st.isError ? (
          <ErrorState error={st.error} onRetry={() => st.refetch()} />
        ) : st.data.entries.length === 0 ? (
          <Empty title={t('ما فيه حركات على حساب المورد', 'No activity on this supplier’s account')} />
        ) : (
          <Table
            head={[
              t('التاريخ', 'Date'),
              t('الحركة', 'Entry'),
              t('المرجع', 'Reference'),
              <EndHead key="c">{t('له (دائن)', 'Credit')}</EndHead>,
              <EndHead key="d">{t('عليه (مدين)', 'Debit')}</EndHead>,
              <EndHead key="b">{t('الرصيد', 'Balance')}</EndHead>,
            ]}
          >
            {st.data.entries.map((e) => (
              <tr key={`${e.kind}-${e.id}`} data-testid="statement-row">
                <Td className="text-muted">{date(e.date)}</Td>
                <Td>
                  {label('statementKind', e.kind)} <Num>#{e.no}</Num>
                  {e.dueDate && e.credit > 0 && (
                    <span className="block text-xs text-muted">
                      {t('يستحق', 'Due')} {date(e.dueDate)}
                      {e.outstanding != null && e.outstanding > 0 && (
                        <>
                          {' · '}
                          {t('المتبقي منه', 'Outstanding')}: <Money value={e.outstanding} />
                        </>
                      )}
                    </span>
                  )}
                </Td>
                <Td className="text-sm">{e.ref ?? '—'}</Td>
                <Td className="text-end">{e.credit ? <Money value={e.credit} /> : ''}</Td>
                <Td className="text-end">{e.debit ? <Money value={e.debit} /> : ''}</Td>
                <Td className="text-end font-semibold">
                  <Money value={e.balance} />
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {s.recentOrders.length > 0 && (
        <Card className="mt-4" title={t('آخر أوامر الشراء', 'Recent purchase orders')}>
          <Table head={[t('الأمر', 'Order'), t('الفرع', 'Branch'), t('الحالة', 'Status'), <EndHead key="t">{t('الإجمالي', 'Total')}</EndHead>]}>
            {s.recentOrders.map((o) => (
              <tr key={o.id}>
                <Td>
                  <Link href={`/app/purchasing/orders/${o.id}`} className="font-semibold underline-offset-4 hover:underline">
                    <Num>#{o.poNo}</Num>
                  </Link>
                  <span className="ms-2 text-xs text-muted">{date(o.createdAt)}</span>
                </Td>
                <Td>{o.branchName}</Td>
                <Td>
                  <PoStatusBadge status={o.status} />
                </Td>
                <Td className="text-end">
                  <Money value={o.total} />
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {dialog === 'edit' && (
        <SupplierFormModal
          supplier={s}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
            setNotice(t('حُفظت بيانات المورد.', 'Supplier details saved.'));
          }}
        />
      )}
      {dialog === 'add-item' && (
        <SupplierItemModal
          supplierId={s.id}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
            setNotice(t('حُفظ الصنف وسعره.', 'Item and price saved.'));
          }}
        />
      )}
      {typeof dialog === 'object' && dialog && 'item' in dialog && (
        <SupplierItemModal
          supplierId={s.id}
          item={dialog.item}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
            setNotice(t('حُدّث السعر وانحفظ في سجل الأسعار.', 'Price updated and saved to the price history.'));
          }}
        />
      )}
      {typeof dialog === 'object' && dialog && 'history' in dialog && <PriceHistoryModal supplierItemId={dialog.history} onClose={() => setDialog(null)} />}
      {typeof dialog === 'object' && dialog && 'compare' in dialog && <CompareModal itemId={dialog.compare} onClose={() => setDialog(null)} />}
      {dialog === 'invoice' && (
        <InvoiceModal
          supplierId={s.id}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
            setNotice(t('سُجلت الفاتورة وربطت بالاستلامات.', 'Invoice recorded and linked to its receipts.'));
          }}
        />
      )}
      {dialog === 'pay' && (
        <PaymentModal
          supplierId={s.id}
          onClose={() => setDialog(null)}
          onSaved={(r) => {
            setDialog(null);
            refresh();
            setNotice(`${t('سُجلت الدفعة', 'Payment recorded')} #${r.paymentNo}. ${t('المتبقي للمورد', 'Remaining owed')}: ${sar(r.balanceAfter)}`);
          }}
        />
      )}
    </>
  );
}
