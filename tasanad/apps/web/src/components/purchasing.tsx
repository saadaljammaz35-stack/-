'use client';

import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { addDaysToDate, documentTotals, lineAmounts, uuidv7 } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { riyadhDate } from '@/lib/merchant';
import {
  parseQty,
  parseSar,
  perUnitText,
  qtyText,
  sarInput,
  unitLabel,
  type Aging,
  type CompareResult,
  type InventoryOption,
  type OpenShift,
  type PoDetail,
  type PriceHistory,
  type PurchaseOrderStatus,
  type Receipt,
  type ReceiptListRow,
  type RejectReason,
  type SupplierBase,
  type SupplierItem,
  type SupplierRow,
  type SupplierScore,
} from '@/lib/purchasing';
import { useAllowedBranches } from './filters';
import { SectionTabs } from './section-tabs';
import { AttachmentInput, type UploadedFile } from './attachment';
import { Alert, Badge, Button, cx, EndHead, Empty, ErrorState, Field, Input, Loading, Modal, Money, Num, Select, Table, Td, Textarea } from './ui';

export function PurchasingTabs() {
  const { t } = useI18n();
  return (
    <SectionTabs
      label={t('أقسام المشتريات', 'Purchasing sections')}
      tabs={[
        { href: '/app/purchasing', ar: 'أوامر الشراء', en: 'Purchase orders', exact: true, also: ['/app/purchasing/new', '/app/purchasing/orders'], testId: 'tab-po' },
        { href: '/app/purchasing/suppliers', ar: 'الموردون', en: 'Suppliers', testId: 'tab-suppliers' },
        { href: '/app/purchasing/payables', ar: 'المستحقات والدفعات', en: 'Payables & payments', testId: 'tab-payables' },
      ]}
    />
  );
}

const PO_TONE: Record<PurchaseOrderStatus, 'neutral' | 'warning' | 'info' | 'brand' | 'success' | 'danger'> = {
  DRAFT: 'neutral',
  PENDING_APPROVAL: 'warning',
  APPROVED: 'info',
  SENT: 'info',
  PARTIALLY_RECEIVED: 'brand',
  RECEIVED: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'danger',
};

export function PoStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  const label = useLabel();
  return <Badge tone={PO_TONE[status]}>{label('poStatus', status)}</Badge>;
}

export function apiErrorText(e: unknown, locale: 'ar' | 'en', t: (ar: string, en: string) => string): string {
  return e instanceof ApiError ? e.text(locale) : t('صار خطأ غير متوقع', 'Something went wrong');
}

/** الالتزام بالمواعيد والجودة ونسبة القبول من الاستلامات الفعلية فقط. */
export function ScoreSummary({ score, compact }: { score: SupplierScore; compact?: boolean }) {
  const { t, number } = useI18n();
  if (score.receipts === 0) return <span className="text-xs text-muted">{t('ما فيه استلامات للحين', 'No deliveries yet')}</span>;
  const items: [string, string | null, number][] = [
    [t('بالموعد', 'On time'), score.onTimeBp == null ? null : `${Math.round(score.onTimeBp / 100)}%`, score.onTimeSample],
    [t('الجودة', 'Quality'), score.qualityAvg == null ? null : `${score.qualityAvg.toFixed(1)} / 5`, score.qualitySample],
    [t('المقبول', 'Accepted'), score.acceptanceBp == null ? null : `${Math.round(score.acceptanceBp / 100)}%`, score.receipts],
  ];
  return (
    <div className={cx('flex flex-wrap gap-x-4 gap-y-1', compact ? 'text-xs' : 'text-sm')}>
      {items.map(([k, v, n]) => (
        <span key={k}>
          <span className="text-muted">{k}: </span>
          <bdi className="num font-semibold">{v ?? '—'}</bdi>
          {!compact && <span className="text-xs text-muted"> ({t(`من ${number(n)}`, `of ${number(n)}`)})</span>}
        </span>
      ))}
    </div>
  );
}

/** أعمار الديون: الحالي ثم المتأخر بالأيام. */
export function AgingRow({ aging }: { aging: Aging }) {
  const { t } = useI18n();
  const cells: [string, number, boolean][] = [
    [t('غير مستحق بعد', 'Not due yet'), aging.current, false],
    [t('متأخر ١–٣٠ يوم', '1–30 days late'), aging.d1_30, true],
    [t('٣١–٦٠ يوم', '31–60 days'), aging.d31_60, true],
    [t('٦١–٩٠ يوم', '61–90 days'), aging.d61_90, true],
    [t('أكثر من ٩٠ يوم', 'Over 90 days'), aging.d90plus, true],
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {cells.map(([k, v, late]) => (
        <div key={k} className={cx('rounded-xl border border-border p-3', late && v > 0 && 'border-danger/40 bg-danger-bg')}>
          <p className="text-xs text-muted">{k}</p>
          <p className={cx('mt-1 font-bold', late && v > 0 && 'text-danger')}>
            <Money value={v} />
          </p>
        </div>
      ))}
    </div>
  );
}

// ─────────────── المورد ───────────────

interface SupplierFormState {
  nameAr: string;
  nameEn: string;
  contactName: string;
  phone: string;
  email: string;
  vatNumber: string;
  crNumber: string;
  city: string;
  address: string;
  paymentTermsDays: string;
  status: 'ACTIVE' | 'INACTIVE';
  notes: string;
}

export function SupplierFormModal({ supplier, onClose, onSaved }: { supplier?: SupplierBase; onClose: () => void; onSaved: (s: { id: string }) => void }) {
  const { t, locale } = useI18n();
  const [f, setF] = useState<SupplierFormState>(() => ({
    nameAr: supplier?.nameAr ?? '',
    nameEn: supplier?.nameEn ?? '',
    contactName: supplier?.contactName ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    vatNumber: supplier?.vatNumber ?? '',
    crNumber: supplier?.crNumber ?? '',
    city: supplier?.city ?? '',
    address: supplier?.address ?? '',
    paymentTermsDays: String(supplier?.paymentTermsDays ?? 0),
    status: supplier?.status ?? 'ACTIVE',
    notes: supplier?.notes ?? '',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof SupplierFormState) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const terms = parseQty(f.paymentTermsDays, true);
  const termsOk = terms !== null && Number.isInteger(terms) && terms <= 365;

  async function save() {
    setBusy(true);
    setError(null);
    const body = {
      nameAr: f.nameAr.trim(),
      nameEn: f.nameEn.trim() || null,
      contactName: f.contactName.trim() || null,
      phone: f.phone.trim() || null,
      email: f.email.trim() || null,
      vatNumber: f.vatNumber.trim() || null,
      crNumber: f.crNumber.trim() || null,
      city: f.city.trim() || null,
      address: f.address.trim() || null,
      paymentTermsDays: terms ?? 0,
      status: f.status,
      notes: f.notes.trim() || null,
    };
    try {
      const r = supplier ? await api<{ id: string }>(`/suppliers/${supplier.id}`, { method: 'PUT', body }) : await api<{ id: string }>('/suppliers', { body });
      onSaved(r);
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <Modal open wide onClose={busy ? () => undefined : onClose} title={supplier ? t('تعديل بيانات المورد', 'Edit supplier') : t('مورد جديد', 'New supplier')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('اسم المورد', 'Supplier name')} htmlFor="sup-name">
          <Input id="sup-name" value={f.nameAr} onChange={set('nameAr')} maxLength={120} data-testid="sup-name" />
        </Field>
        <Field label={t('الاسم بالإنجليزي (اختياري)', 'English name (optional)')} htmlFor="sup-name-en">
          <Input id="sup-name-en" dir="ltr" value={f.nameEn} onChange={set('nameEn')} maxLength={120} />
        </Field>
        <Field label={t('اسم المسؤول (اختياري)', 'Contact person (optional)')} htmlFor="sup-contact">
          <Input id="sup-contact" value={f.contactName} onChange={set('contactName')} maxLength={80} />
        </Field>
        <Field
          label={t('جوال المورد (اختياري)', 'Supplier mobile (optional)')}
          htmlFor="sup-phone"
          hint={t('جوال سعودي، يُستخدم لمشاركة أمر الشراء من جوالك.', 'Saudi mobile, used to share purchase orders from your phone.')}
        >
          <Input id="sup-phone" dir="ltr" inputMode="tel" value={f.phone} onChange={set('phone')} maxLength={25} placeholder="05XXXXXXXX" data-testid="sup-phone" />
        </Field>
        <Field label={t('الإيميل (اختياري)', 'Email (optional)')} htmlFor="sup-email">
          <Input id="sup-email" dir="ltr" type="email" value={f.email} onChange={set('email')} maxLength={160} />
        </Field>
        <Field
          label={t('الرقم الضريبي (اختياري)', 'VAT number (optional)')}
          htmlFor="sup-vat"
          hint={t('١٥ رقم. إذا المورد مسجل تُحسب الضريبة على مشترياتك منه.', '15 digits. If registered, VAT is charged on purchases from them.')}
        >
          <Input id="sup-vat" dir="ltr" inputMode="numeric" value={f.vatNumber} onChange={set('vatNumber')} maxLength={20} data-testid="sup-vat" />
        </Field>
        <Field label={t('السجل التجاري (اختياري)', 'CR number (optional)')} htmlFor="sup-cr">
          <Input id="sup-cr" dir="ltr" inputMode="numeric" value={f.crNumber} onChange={set('crNumber')} maxLength={20} />
        </Field>
        <Field
          label={t('مدة السداد بالأيام', 'Payment terms (days)')}
          htmlFor="sup-terms"
          hint={t('٠ = نقدًا عند الاستلام', '0 = cash on delivery')}
          error={termsOk ? undefined : t('رقم صحيح من ٠ إلى ٣٦٥', 'Whole number 0–365')}
        >
          <Input id="sup-terms" dir="ltr" inputMode="numeric" value={f.paymentTermsDays} onChange={set('paymentTermsDays')} data-testid="sup-terms" />
        </Field>
        <Field label={t('المدينة (اختياري)', 'City (optional)')} htmlFor="sup-city">
          <Input id="sup-city" value={f.city} onChange={set('city')} maxLength={60} />
        </Field>
        <Field label={t('العنوان (اختياري)', 'Address (optional)')} htmlFor="sup-address">
          <Input id="sup-address" value={f.address} onChange={set('address')} maxLength={300} />
        </Field>
        {supplier && (
          <Field label={t('الحالة', 'Status')} htmlFor="sup-status" hint={t('المورد الموقوف ما ينطلب منه أوامر جديدة، وسجله يبقى.', 'Inactive suppliers get no new orders; their history stays.')}>
            <Select id="sup-status" value={f.status} onChange={(e) => setF((x) => ({ ...x, status: e.target.value as 'ACTIVE' | 'INACTIVE' }))}>
              <option value="ACTIVE">{t('نشط', 'Active')}</option>
              <option value="INACTIVE">{t('موقوف', 'Inactive')}</option>
            </Select>
          </Field>
        )}
        <div className="sm:col-span-2">
          <Field label={t('ملاحظات (اختياري)', 'Notes (optional)')} htmlFor="sup-notes">
            <Textarea id="sup-notes" rows={2} value={f.notes} onChange={set('notes')} maxLength={1000} />
          </Field>
        </div>
      </div>
      {error && (
        <div className="mt-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <Button className="mt-4 w-full" loading={busy} disabled={f.nameAr.trim().length < 2 || !termsOk} onClick={save} data-testid="sup-save">
        {supplier ? t('احفظ التعديل', 'Save changes') : t('أضف المورد', 'Add supplier')}
      </Button>
    </Modal>
  );
}

/** إضافة صنف يورده المورد أو تحديث سعره (كل تغيير سعر يُحفظ في سجل الأسعار). */
export function SupplierItemModal({ supplierId, item, onClose, onSaved }: { supplierId: string; item?: SupplierItem; onClose: () => void; onSaved: () => void }) {
  const { t, locale, sar } = useI18n();
  const inv = useQuery<InventoryOption[]>({ queryKey: ['inventory-options'], queryFn: () => api('/catalog/inventory') });
  const [itemId, setItemId] = useState(item?.itemId ?? '');
  const [packLabel, setPackLabel] = useState(item?.packLabel ?? '');
  const [packSize, setPackSize] = useState(item ? String(item.packSize) : '');
  const [price, setPrice] = useState(item ? sarInput(item.unitPrice) : '');
  const [lead, setLead] = useState(item?.leadTimeDays != null ? String(item.leadTimeDays) : '');
  const [sku, setSku] = useState(item?.supplierSku ?? '');
  const [preferred, setPreferred] = useState(item?.preferred ?? false);
  const [active, setActive] = useState(item?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected = inv.data?.find((i) => i.id === itemId);
  const unit = item?.unit ?? selected?.unit ?? 'g';
  const size = parseQty(packSize);
  const unitPrice = parseSar(price);
  const leadDays = lead.trim() ? parseQty(lead, true) : null;
  const leadOk = !lead.trim() || (leadDays !== null && Number.isInteger(leadDays) && leadDays <= 365);
  const valid = !!itemId && packLabel.trim().length > 0 && size !== null && unitPrice !== null && leadOk;

  async function save() {
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/suppliers/${supplierId}/items`, {
        method: 'PUT',
        body: { itemId, packLabel: packLabel.trim(), packSize: size, unitPrice, leadTimeDays: leadDays, supplierSku: sku.trim() || null, preferred, active },
      });
      onSaved();
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={item ? `${t('سعر', 'Price')}: ${item.itemNameAr}` : t('صنف يورده المورد', 'Item from this supplier')}>
      <div className="space-y-4">
        {!item && (
          <Field label={t('الصنف من المخزون', 'Inventory item')} htmlFor="si-item">
            {inv.isPending ? (
              <Loading />
            ) : inv.isError ? (
              <ErrorState error={inv.error} onRetry={() => inv.refetch()} />
            ) : (
              <Select id="si-item" value={itemId} onChange={(e) => setItemId(e.target.value)} data-testid="si-item">
                <option value="">{t('اختر الصنف', 'Choose an item')}</option>
                {inv.data
                  .filter((i) => i.active)
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.nameAr} ({unitLabel(i.unit, t)})
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('اسم العبوة', 'Pack name')} htmlFor="si-pack" hint={t('مثل: كيس ١ كجم، كرتون ١٢ لتر', 'e.g. 1 kg bag, 12 L carton')}>
            <Input id="si-pack" value={packLabel} onChange={(e) => setPackLabel(e.target.value)} maxLength={60} data-testid="si-pack" />
          </Field>
          <Field label={`${t('كم في العبوة', 'Units per pack')} (${unitLabel(unit, t)})`} htmlFor="si-size" error={packSize && size === null ? t('رقم غير صحيح', 'Invalid number') : undefined}>
            <Input id="si-size" dir="ltr" inputMode="decimal" value={packSize} onChange={(e) => setPackSize(e.target.value)} placeholder="1000" data-testid="si-size" />
          </Field>
          <Field label={t('سعر العبوة قبل الضريبة (ريال)', 'Pack price before VAT (SAR)')} htmlFor="si-price" error={price && unitPrice === null ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}>
            <Input id="si-price" dir="ltr" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} data-testid="si-price" />
          </Field>
          <Field label={t('مدة التوريد بالأيام (اختياري)', 'Lead time in days (optional)')} htmlFor="si-lead" error={leadOk ? undefined : t('رقم صحيح من ٠ إلى ٣٦٥', 'Whole number 0–365')}>
            <Input id="si-lead" dir="ltr" inputMode="numeric" value={lead} onChange={(e) => setLead(e.target.value)} />
          </Field>
          <Field label={t('رمز الصنف عند المورد (اختياري)', 'Supplier SKU (optional)')} htmlFor="si-sku">
            <Input id="si-sku" dir="ltr" value={sku} onChange={(e) => setSku(e.target.value)} maxLength={60} />
          </Field>
        </div>
        {size !== null && unitPrice !== null && (
          <p className="text-sm text-muted">
            {t('سعر وحدة المخزون: ', 'Price per stock unit: ')}
            <bdi className="num font-semibold text-text">{perUnitText(unitPrice / size, unit, sar, t)}</bdi>
          </p>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={preferred} onChange={(e) => setPreferred(e.target.checked)} />
          {t('المورد المفضل لهذا الصنف', 'Preferred supplier for this item')}
        </label>
        {item && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={active} onChange={(e) => setActive(e.target.checked)} />
            {t('المورد ما زال يورد هذا الصنف', 'Supplier still supplies this item')}
          </label>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" loading={busy} disabled={!valid} onClick={save} data-testid="si-save">
          {t('احفظ', 'Save')}
        </Button>
      </div>
    </Modal>
  );
}

export function PriceHistoryModal({ supplierItemId, onClose }: { supplierItemId: string; onClose: () => void }) {
  const { t, date, sar } = useI18n();
  const q = useQuery<PriceHistory>({ queryKey: ['supplier-item-prices', supplierItemId], queryFn: () => api(`/suppliers/items/${supplierItemId}/prices`) });
  return (
    <Modal open wide onClose={onClose} title={q.data ? `${t('سجل الأسعار', 'Price history')}: ${q.data.itemNameAr}` : t('سجل الأسعار', 'Price history')}>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <p className="mb-3 text-sm text-muted">
            {q.data.supplierName} · {q.data.packLabel}
          </p>
          <Table
            head={[
              t('التاريخ', 'Date'),
              t('المصدر', 'Source'),
              <EndHead key="p">{t('سعر العبوة', 'Pack price')}</EndHead>,
              <EndHead key="u">{t('سعر الوحدة', 'Unit price')}</EndHead>,
              t('بواسطة', 'By'),
            ]}
          >
            {q.data.history.map((h, i) => (
              <tr key={i} data-testid="price-row">
                <Td className="text-muted">{date(h.recordedAt, true)}</Td>
                <Td>{h.source === 'RECEIPT' ? t('سعر فعلي عند الاستلام', 'Actual price at delivery') : t('تحديث يدوي', 'Manual update')}</Td>
                <Td className="text-end">
                  <Money value={h.unitPrice} />
                </Td>
                <Td className="text-end text-xs">
                  <bdi className="num">{perUnitText(h.pricePerUnit, q.data.unit, sar, t)}</bdi>
                </Td>
                <Td className="text-xs text-muted">{h.recordedBy ?? '—'}</Td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </Modal>
  );
}

/** مقارنة عروض الموردين لصنف واحد بسعر وحدة المخزون (العبوات المختلفة تصير قابلة للمقارنة). */
export function CompareModal({ itemId, onClose }: { itemId: string; onClose: () => void }) {
  const { t, date, sar } = useI18n();
  const q = useQuery<CompareResult>({ queryKey: ['supplier-compare', itemId], queryFn: () => api(`/suppliers/compare/${itemId}`) });
  return (
    <Modal open wide onClose={onClose} title={q.data ? `${t('مقارنة الموردين', 'Compare suppliers')}: ${q.data.item.nameAr}` : t('مقارنة الموردين', 'Compare suppliers')}>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.offers.length === 0 ? (
        <Empty title={t('ما فيه موردين نشطين لهذا الصنف', 'No active suppliers for this item')} />
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted">
            {t('مرتبة من الأرخص لكل وحدة مخزون. الالتزام والجودة من الاستلامات الفعلية.', 'Ranked by price per stock unit. Punctuality and quality come from actual deliveries.')}
          </p>
          {q.data.offers.map((o) => (
            <div key={o.supplierItemId} className={cx('rounded-xl border p-3', o.rank === 1 ? 'border-success/50 bg-success-bg/40' : 'border-border')} data-testid="compare-offer">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="num font-bold">#{o.rank}</span>
                  <Link href={`/app/purchasing/suppliers/${o.supplierId}`} className="font-semibold underline-offset-4 hover:underline">
                    {o.supplierName}
                  </Link>
                  {o.preferred && <Badge tone="brand">{t('المفضل', 'Preferred')}</Badge>}
                  {o.rank === 1 ? <Badge tone="success">{t('الأرخص', 'Cheapest')}</Badge> : <Badge tone="warning">{`+${Math.round(o.aboveBestBp / 100)}%`}</Badge>}
                </div>
                <bdi className="num text-sm font-bold">{perUnitText(o.pricePerUnit, q.data.item.unit, sar, t)}</bdi>
              </div>
              <p className="mt-1 text-xs text-muted">
                {o.packLabel} · <Money value={o.unitPrice} /> {t('قبل الضريبة', 'before VAT')}
                {o.leadTimeDays != null && ` · ${t(`التوريد خلال ${o.leadTimeDays} يوم`, `${o.leadTimeDays}-day lead time`)}`}
                {o.lastPurchase && (
                  <>
                    {' · '}
                    {t('آخر شراء فعلي: ', 'Last actual purchase: ')}
                    <Money value={o.lastPurchase.unitPrice} /> ({date(o.lastPurchase.receivedOn)})
                  </>
                )}
              </p>
              <div className="mt-2">
                <ScoreSummary score={o.score} compact />
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ─────────────── الاستلام والمرتجع ───────────────

interface ReceiveLineState {
  quantity: string;
  rejected: string;
  reason: RejectReason | '';
  price: string;
}

/** استلام بضاعة أمر شراء (جزئي أو كامل): يحدّث المخزون ومتوسط التكلفة والمستحقات والقيد بمعاملة وحدة. */
export function ReceiveModal({ po, onClose, onDone }: { po: PoDetail; onClose: () => void; onDone: (r: Receipt & { poStatus: PurchaseOrderStatus }) => void }) {
  const { t, locale, number } = useI18n();
  const label = useLabel();
  const open = po.lines.filter((l) => l.remainingQuantity > 0);
  const [id] = useState(() => uuidv7());
  const [lines, setLines] = useState<Record<string, ReceiveLineState>>(() =>
    Object.fromEntries(open.map((l) => [l.id, { quantity: String(l.remainingQuantity), rejected: '', reason: '', price: '' }])),
  );
  const [deliveryRef, setDeliveryRef] = useState('');
  const [rating, setRating] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = open.map((l) => {
    const s = lines[l.id]!;
    const q = s.quantity.trim() ? parseQty(s.quantity, true) : 0;
    const r = s.rejected.trim() ? parseQty(s.rejected, true) : 0;
    const p = s.price.trim() ? parseSar(s.price) : null;
    const priceOk = !s.price.trim() || p !== null;
    const over = q !== null && r !== null && q + r > l.remainingQuantity + 1e-9;
    return { line: l, q, r, p, priceOk, over, reasonMissing: (r ?? 0) > 0 && !s.reason };
  });
  const invalid = parsed.some((x) => x.q === null || x.r === null || !x.priceOk || x.over || x.reasonMissing);
  const any = parsed.some((x) => (x.q ?? 0) > 0 || (x.r ?? 0) > 0);
  let totals: ReturnType<typeof documentTotals> | null = null;
  try {
    totals = documentTotals(
      parsed.filter((x) => (x.q ?? 0) > 0).map((x) => lineAmounts({ quantity: x.q!, packSize: x.line.packSize, unitPrice: x.p ?? x.line.unitPrice, vatRateBp: po.vatRateBp, vatRecoverable: true })),
    );
  } catch {
    totals = null;
  }

  const setLine = (lineId: string, patch: Partial<ReceiveLineState>) => setLines((x) => ({ ...x, [lineId]: { ...x[lineId]!, ...patch } }));

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<Receipt & { poStatus: PurchaseOrderStatus }>(`/purchase-orders/${po.id}/receipts`, {
        body: {
          id,
          deliveryRef: deliveryRef.trim() || null,
          qualityRating: rating ? Number(rating) : null,
          note: note.trim() || null,
          lines: parsed
            .filter((x) => (x.q ?? 0) > 0 || (x.r ?? 0) > 0)
            .map((x) => ({ poLineId: x.line.id, quantity: x.q ?? 0, rejectedQuantity: x.r ?? 0, rejectReason: (x.r ?? 0) > 0 ? lines[x.line.id]!.reason || null : null, unitPrice: x.p })),
        },
      });
      onDone(r);
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <Modal open wide onClose={busy ? () => undefined : onClose} title={`${t('استلام بضاعة', 'Receive goods')} — ${t('أمر شراء', 'PO')} #${po.poNo}`}>
      <div className="space-y-4">
        <p className="text-sm text-muted">
          {t(
            'اكتب اللي وصل فعلًا. المرفوض (تالف أو غلط) ما يدخل المخزون ولا يُحسب على المنشأة. السعر الفعلي اختياري إذا اختلف عن سعر الأمر.',
            'Enter what actually arrived. Rejected goods don’t enter stock and aren’t owed. Actual price is optional if it differs from the PO.',
          )}
        </p>
        <div className="space-y-3">
          {parsed.map(({ line: l, over, reasonMissing, priceOk }) => {
            const s = lines[l.id]!;
            return (
              <div key={l.id} className="rounded-xl border border-border p-3" data-testid="receive-line">
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-semibold">{l.itemNameAr}</span>
                  <span className="text-xs text-muted">
                    {l.packLabel} · {t('المتبقي', 'Remaining')}: <Num>{qtyText(l.remainingQuantity, number)}</Num> · <Money value={l.unitPrice} />
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-4">
                  <Field label={t('المستلم', 'Received')} htmlFor={`rq-${l.id}`}>
                    <Input id={`rq-${l.id}`} dir="ltr" inputMode="decimal" value={s.quantity} onChange={(e) => setLine(l.id, { quantity: e.target.value })} data-testid="receive-qty" />
                  </Field>
                  <Field label={t('المرفوض', 'Rejected')} htmlFor={`rr-${l.id}`}>
                    <Input id={`rr-${l.id}`} dir="ltr" inputMode="decimal" value={s.rejected} onChange={(e) => setLine(l.id, { rejected: e.target.value })} placeholder="0" />
                  </Field>
                  <Field label={t('سبب الرفض', 'Reason')} htmlFor={`rs-${l.id}`}>
                    <Select
                      id={`rs-${l.id}`}
                      value={s.reason}
                      onChange={(e) => setLine(l.id, { reason: e.target.value as RejectReason | '' })}
                      disabled={!s.rejected.trim() || s.rejected.trim() === '0'}
                    >
                      <option value="">—</option>
                      {(['DAMAGED', 'WRONG_ITEM', 'EXPIRED', 'OTHER'] as const).map((r) => (
                        <option key={r} value={r}>
                          {label('rejectReason', r)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t('السعر الفعلي (اختياري)', 'Actual price (optional)')} htmlFor={`rp-${l.id}`}>
                    <Input id={`rp-${l.id}`} dir="ltr" inputMode="decimal" value={s.price} onChange={(e) => setLine(l.id, { price: e.target.value })} placeholder={sarInput(l.unitPrice)} />
                  </Field>
                </div>
                {over && <p className="mt-2 text-xs font-semibold text-danger">{t('المستلم والمرفوض أكثر من المتبقي في الأمر', 'Received plus rejected exceeds what remains')}</p>}
                {reasonMissing && <p className="mt-2 text-xs font-semibold text-danger">{t('اختر سبب الرفض', 'Choose a rejection reason')}</p>}
                {!priceOk && <p className="mt-2 text-xs font-semibold text-danger">{t('السعر غير صحيح', 'Invalid price')}</p>}
              </div>
            );
          })}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('رقم سند التسليم (اختياري)', 'Delivery note no. (optional)')} htmlFor="rc-ref">
            <Input id="rc-ref" dir="ltr" value={deliveryRef} onChange={(e) => setDeliveryRef(e.target.value)} maxLength={60} />
          </Field>
          <Field label={t('تقييم الجودة (اختياري)', 'Quality rating (optional)')} htmlFor="rc-rating">
            <Select id="rc-rating" value={rating} onChange={(e) => setRating(e.target.value)} data-testid="receive-rating">
              <option value="">—</option>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {'★'.repeat(n)} ({n})
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('ملاحظة (اختياري)', 'Note (optional)')} htmlFor="rc-note">
            <Input id="rc-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </Field>
        </div>
        {totals && totals.total > 0 && (
          <div className="flex flex-wrap justify-between gap-2 rounded-xl bg-surface-2 px-4 py-3 text-sm">
            <span>
              {t('قيمة المستلم', 'Received value')}: <Money value={totals.subtotal} />
            </span>
            <span>
              {t('الضريبة', 'VAT')}: <Money value={totals.vat} />
            </span>
            <span className="font-bold">
              {t('الإجمالي على المنشأة', 'Total owed')}: <Money value={totals.total} />
            </span>
          </div>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" loading={busy} disabled={invalid || !any} onClick={submit} data-testid="receive-submit">
          {t('سجّل الاستلام', 'Record receipt')}
        </Button>
      </div>
    </Modal>
  );
}

/** إرجاع بضاعة من استلام سابق: تخرج من المخزون بتكلفة الشراء وتنقص المستحق للمورد. */
export function ReturnModal({ receipt, vatRateBp, onClose, onDone }: { receipt: Receipt; vatRateBp: number; onClose: () => void; onDone: () => void }) {
  const { t, locale, number } = useI18n();
  const returnable = receipt.lines.filter((l) => l.quantity - l.returnedQuantity > 1e-9);
  const [id] = useState(() => uuidv7());
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = returnable.map((l) => {
    const raw = qty[l.id] ?? '';
    const q = raw.trim() ? parseQty(raw) : 0;
    return { line: l, q, over: q !== null && q > l.quantity - l.returnedQuantity + 1e-9 };
  });
  const invalid = parsed.some((x) => x.q === null || x.over);
  const chosen = parsed.filter((x) => (x.q ?? 0) > 0);
  let total = 0;
  try {
    total = documentTotals(chosen.map((x) => lineAmounts({ quantity: x.q!, packSize: x.line.packSize, unitPrice: x.line.unitPrice, vatRateBp, vatRecoverable: true }))).total;
  } catch {
    total = 0;
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api(`/purchase-receipts/${receipt.id}/returns`, { body: { id, reason: reason.trim(), lines: chosen.map((x) => ({ receiptLineId: x.line.id, quantity: x.q })) } });
      onDone();
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={`${t('مرتجع للمورد من الاستلام', 'Return from receipt')} #${receipt.receiptNo}`}>
      <div className="space-y-4">
        {returnable.length === 0 ? (
          <Empty title={t('كل بضاعة هذا الاستلام مرتجعة', 'Everything from this receipt was returned')} />
        ) : (
          parsed.map(({ line: l, over }) => (
            <Field
              key={l.id}
              label={`${l.itemNameAr} — ${t('المتاح للإرجاع', 'Returnable')}: ${qtyText(l.quantity - l.returnedQuantity, number)}`}
              htmlFor={`ret-${l.id}`}
              error={over ? t('أكثر من المستلم', 'More than received') : undefined}
            >
              <Input
                id={`ret-${l.id}`}
                dir="ltr"
                inputMode="decimal"
                value={qty[l.id] ?? ''}
                onChange={(e) => setQty((x) => ({ ...x, [l.id]: e.target.value }))}
                placeholder="0"
                data-testid="return-qty"
              />
            </Field>
          ))
        )}
        <Field label={t('سبب الإرجاع', 'Return reason')} htmlFor="ret-reason">
          <Input id="ret-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} data-testid="return-reason" />
        </Field>
        {total > 0 && (
          <p className="text-sm">
            {t('ينقص من المستحق للمورد: ', 'Reduces the amount owed by: ')}
            <Money value={total} className="font-bold" />
          </p>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" variant="danger" loading={busy} disabled={invalid || chosen.length === 0 || reason.trim().length < 3} onClick={submit} data-testid="return-submit">
          {t('سجّل المرتجع', 'Record return')}
        </Button>
      </div>
    </Modal>
  );
}

// ─────────────── الفواتير والدفعات ───────────────

function useSupplierOptions() {
  return useQuery<{ items: SupplierRow[] }>({ queryKey: ['suppliers', 'options'], queryFn: () => api('/suppliers?pageSize=200') });
}

/** تسجيل فاتورة المورد وربطها باستلاماتها: يُثبت رقم الفاتورة والاستحقاق والفرق بين الفاتورة والاستلام. */
export function InvoiceModal({ supplierId: initialSupplier, onClose, onSaved }: { supplierId?: string; onClose: () => void; onSaved: () => void }) {
  const { t, locale, date } = useI18n();
  const suppliers = useSupplierOptions();
  const [id] = useState(() => uuidv7());
  const [supplierId, setSupplierId] = useState(initialSupplier ?? '');
  const receipts = useQuery<ReceiptListRow[]>({
    queryKey: ['receipts-uninvoiced', supplierId],
    queryFn: () => api(`/purchase-receipts?supplierId=${supplierId}&uninvoiced=1`),
    enabled: !!supplierId,
  });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(riyadhDate());
  const [dueDate, setDueDate] = useState('');
  const [supplierTotal, setSupplierTotal] = useState('');
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const supplier = suppliers.data?.items.find((s) => s.id === supplierId);
  const receiptsTotal = (receipts.data ?? []).filter((r) => picked.has(r.id)).reduce((a, r) => a + r.total, 0);
  const total = supplierTotal.trim() ? parseSar(supplierTotal) : receiptsTotal;
  const variance = total !== null ? total - receiptsTotal : 0;
  const defaultDue = supplier ? addDaysToDate(invoiceDate || riyadhDate(), supplier.paymentTermsDays) : null;
  const valid = !!supplierId && picked.size > 0 && invoiceNo.trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(invoiceDate) && total !== null;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api('/payables/invoices', {
        body: {
          id,
          supplierId,
          invoiceNo: invoiceNo.trim(),
          invoiceDate,
          dueDate: dueDate || null,
          supplierTotal: total,
          receiptIds: [...picked],
          fileId: file?.fileId ?? null,
          note: note.trim() || null,
        },
      });
      onSaved();
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <Modal open wide onClose={busy ? () => undefined : onClose} title={t('تسجيل فاتورة مورد', 'Record a supplier invoice')}>
      <div className="space-y-4">
        <Field label={t('المورد', 'Supplier')} htmlFor="inv-sup">
          <Select
            id="inv-sup"
            value={supplierId}
            onChange={(e) => {
              setSupplierId(e.target.value);
              setPicked(new Set());
            }}
            disabled={!!initialSupplier}
            data-testid="inv-supplier"
          >
            <option value="">{t('اختر المورد', 'Choose a supplier')}</option>
            {suppliers.data?.items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        {supplierId && (
          <div>
            <p className="mb-2 text-sm font-semibold">{t('الاستلامات اللي تغطيها الفاتورة', 'Receipts covered by this invoice')}</p>
            {receipts.isPending ? (
              <Loading />
            ) : receipts.isError ? (
              <ErrorState error={receipts.error} onRetry={() => receipts.refetch()} />
            ) : receipts.data.length === 0 ? (
              <Empty title={t('ما فيه استلامات بدون فاتورة لهذا المورد', 'No uninvoiced receipts for this supplier')}>
                {t('الفاتورة تُربط باستلام مسجل؛ سجّل الاستلام من أمر الشراء أول.', 'An invoice links to recorded receipts; record the receipt from the PO first.')}
              </Empty>
            ) : (
              <div className="space-y-2">
                {receipts.data.map((r) => (
                  <label key={r.id} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm hover:bg-surface-2" data-testid="inv-receipt">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={picked.has(r.id)}
                        onChange={(e) =>
                          setPicked((p) => {
                            const n = new Set(p);
                            if (e.target.checked) n.add(r.id);
                            else n.delete(r.id);
                            return n;
                          })
                        }
                      />
                      <span>
                        {t('استلام', 'Receipt')} <Num>#{r.receiptNo}</Num> · {t('أمر', 'PO')} <Num>#{r.poNo}</Num> · {date(r.receivedOn)} · {r.branchName}
                        {r.deliveryRef && <span className="text-muted"> · {r.deliveryRef}</span>}
                      </span>
                    </span>
                    <Money value={r.total} className="font-semibold" />
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('رقم الفاتورة', 'Invoice number')} htmlFor="inv-no" hint={t('يُمنع تسجيل نفس الرقم للمورد مرتين', 'The same number can’t be recorded twice for a supplier')}>
            <Input id="inv-no" dir="ltr" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} maxLength={60} data-testid="inv-no" />
          </Field>
          <Field label={t('تاريخ الفاتورة', 'Invoice date')} htmlFor="inv-date">
            <Input id="inv-date" type="date" dir="ltr" value={invoiceDate} max={riyadhDate()} onChange={(e) => setInvoiceDate(e.target.value)} />
          </Field>
          <Field
            label={t('تاريخ الاستحقاق (اختياري)', 'Due date (optional)')}
            htmlFor="inv-due"
            hint={defaultDue ? `${t('الافتراضي حسب مدة السداد', 'Default from payment terms')}: ${date(defaultDue)}` : undefined}
          >
            <Input id="inv-due" type="date" dir="ltr" value={dueDate} min={invoiceDate || undefined} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <Field
            label={t('إجمالي الفاتورة كما كتبه المورد (ريال)', 'Invoice total as written by the supplier (SAR)')}
            htmlFor="inv-total"
            hint={t('اتركه فاضي إذا يطابق الاستلامات', 'Leave empty if it matches the receipts')}
            error={supplierTotal.trim() && total === null ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}
          >
            <Input
              id="inv-total"
              dir="ltr"
              inputMode="decimal"
              value={supplierTotal}
              onChange={(e) => setSupplierTotal(e.target.value)}
              placeholder={receiptsTotal ? sarInput(receiptsTotal) : ''}
              data-testid="inv-total"
            />
          </Field>
        </div>
        {picked.size > 0 && (
          <div className="flex flex-wrap justify-between gap-2 rounded-xl bg-surface-2 px-4 py-3 text-sm">
            <span>
              {t('مجموع الاستلامات', 'Receipts total')}: <Money value={receiptsTotal} />
            </span>
            <span className={cx('font-semibold', variance !== 0 && 'text-warning')}>
              {t('الفرق', 'Variance')}: <Money value={variance} />
            </span>
          </div>
        )}
        {variance !== 0 && picked.size > 0 && (
          <Alert tone="warning">
            {t(
              'فيه فرق بين الفاتورة والاستلام. المستحق يُحسب من الاستلام الفعلي، والفرق يظهر للمراجعة مع المورد.',
              'The invoice differs from what was received. The balance follows actual receipts; the variance is shown for review with the supplier.',
            )}
          </Alert>
        )}
        <AttachmentInput
          endpoint="/payables/invoice-files"
          maxBytes={8 * 1024 * 1024}
          value={file}
          onChange={setFile}
          label={t('صورة الفاتورة (اختياري)', 'Invoice image (optional)')}
          testId="inv-file"
        />
        <Field label={t('ملاحظة (اختياري)', 'Note (optional)')} htmlFor="inv-note">
          <Input id="inv-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" loading={busy} disabled={!valid} onClick={save} data-testid="inv-save">
          {t('سجّل الفاتورة', 'Record invoice')}
        </Button>
      </div>
    </Modal>
  );
}

type PayFrom = 'BANK' | 'DRAWER' | 'SAFE';

/** دفعة لمورد: من البنك، أو كاش من درج وردية مفتوحة، أو كاش من خزنة الفرع. ما تتجاوز المستحق. */
export function PaymentModal({ supplierId: initialSupplier, onClose, onSaved }: { supplierId?: string; onClose: () => void; onSaved: (r: { paymentNo: number; balanceAfter: number }) => void }) {
  const { t, locale, date } = useI18n();
  const suppliers = useSupplierOptions();
  const branches = useAllowedBranches();
  const shifts = useQuery<OpenShift[]>({ queryKey: ['open-shifts'], queryFn: () => api('/payables/open-shifts') });
  const [id] = useState(() => uuidv7());
  const [supplierId, setSupplierId] = useState(initialSupplier ?? '');
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState<PayFrom>('BANK');
  const [branchId, setBranchId] = useState(branches[0]?.id ?? '');
  const [shiftId, setShiftId] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const supplier = suppliers.data?.items.find((s) => s.id === supplierId);
  const value = parseSar(amount);
  const shift = shifts.data?.find((s) => s.id === shiftId);
  const effectiveBranch = from === 'DRAWER' ? shift?.branchId : branchId || branches[0]?.id;
  const overBalance = !!supplier && value !== null && value > supplier.balance;
  const overDrawer = from === 'DRAWER' && !!shift && value !== null && value > shift.expectedCash;
  const valid = !!supplierId && value !== null && value > 0 && !!effectiveBranch && (from !== 'DRAWER' || !!shift) && !overBalance && !overDrawer;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ paymentNo: number; balanceAfter: number }>('/payables/payments', {
        body: {
          id,
          supplierId,
          amount: value,
          method: from === 'BANK' ? 'BANK_TRANSFER' : 'CASH',
          branchId: from === 'DRAWER' ? null : effectiveBranch,
          shiftId: from === 'DRAWER' ? shiftId : null,
          reference: reference.trim() || null,
          note: note.trim() || null,
        },
      });
      onSaved(r);
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('دفعة لمورد', 'Pay a supplier')}>
      <div className="space-y-4">
        <Field label={t('المورد', 'Supplier')} htmlFor="pay-sup">
          <Select id="pay-sup" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} disabled={!!initialSupplier} data-testid="pay-supplier">
            <option value="">{t('اختر المورد', 'Choose a supplier')}</option>
            {suppliers.data?.items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        {supplier && (
          <p className="text-sm">
            {t('المستحق له الحين: ', 'Currently owed: ')}
            <Money value={supplier.balance} className="font-bold" />
          </p>
        )}
        <Field
          label={t('المبلغ (ريال)', 'Amount (SAR)')}
          htmlFor="pay-amount"
          error={overBalance ? t('أكبر من المستحق للمورد', 'More than the amount owed') : overDrawer ? t('أكبر من النقد المتوقع في الدرج', 'More than the expected cash in the drawer') : undefined}
        >
          <Input id="pay-amount" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="pay-amount" />
        </Field>
        <Field label={t('من وين تنصرف الدفعة؟', 'Paid from')} htmlFor="pay-from">
          <Select id="pay-from" value={from} onChange={(e) => setFrom(e.target.value as PayFrom)} data-testid="pay-from">
            <option value="BANK">{t('تحويل بنكي', 'Bank transfer')}</option>
            <option value="DRAWER">{t('كاش من درج وردية مفتوحة', 'Cash from an open shift drawer')}</option>
            <option value="SAFE">{t('كاش من خزنة الفرع', 'Cash from the branch safe')}</option>
          </Select>
        </Field>
        {from === 'DRAWER' ? (
          shifts.isPending ? (
            <Loading />
          ) : shifts.isError ? (
            <ErrorState error={shifts.error} onRetry={() => shifts.refetch()} />
          ) : shifts.data.length === 0 ? (
            <Alert tone="warning">{t('ما فيه وردية مفتوحة في فروعك.', 'There is no open shift in your branches.')}</Alert>
          ) : (
            <Field
              label={t('الوردية', 'Shift')}
              htmlFor="pay-shift"
              hint={t('المبلغ يُخصم من النقد المتوقع في الدرج ويظهر في إقفال الوردية.', 'Deducted from the drawer’s expected cash and shown at shift close.')}
            >
              <Select id="pay-shift" value={shiftId} onChange={(e) => setShiftId(e.target.value)} data-testid="pay-shift">
                <option value="">{t('اختر الوردية', 'Choose a shift')}</option>
                {shifts.data.map((s) => (
                  <option key={s.id} value={s.id}>
                    {`${s.branchName} · #${s.shiftNo} · ${s.openedBy} · ${date(s.openedAt, true)}`}
                  </option>
                ))}
              </Select>
            </Field>
          )
        ) : (
          <Field label={t('الفرع اللي يُقيد عليه الدفع', 'Branch for this payment')} htmlFor="pay-branch">
            <Select id="pay-branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {shift && from === 'DRAWER' && (
          <p className="text-sm text-muted">
            {t('النقد المتوقع في الدرج: ', 'Expected cash in drawer: ')}
            <Money value={shift.expectedCash} className="font-semibold text-text" />
          </p>
        )}
        <Field label={t('مرجع العملية (اختياري)', 'Reference (optional)')} htmlFor="pay-ref">
          <Input id="pay-ref" dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />
        </Field>
        <Field label={t('ملاحظة (اختياري)', 'Note (optional)')} htmlFor="pay-note">
          <Input id="pay-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </Field>
        <p className="text-xs text-muted">
          {t('تسنّد تسجل الدفعة في الدفاتر فقط؛ التحويل نفسه يتم من بنكك.', 'TASANAD records the payment in your books only; the transfer itself is made from your bank.')}
        </p>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" loading={busy} disabled={!valid} onClick={save} data-testid="pay-save">
          {t('سجّل الدفعة', 'Record payment')}
        </Button>
      </div>
    </Modal>
  );
}

/** تفاصيل سطرية (مفتاح: قيمة) */
export function DetailList({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
