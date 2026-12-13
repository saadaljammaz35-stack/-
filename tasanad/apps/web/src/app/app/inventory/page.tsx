'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { normalizeDigits, uuidv7 } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/session';
import { BranchFilter, useAllowedBranches } from '@/components/filters';
import { Alert, Badge, Button, Card, Empty, ErrorState, Field, Input, Loading, Modal, Money, Num, PageHeader, Select, Table, Td } from '@/components/ui';

interface StockRow {
  id: string;
  nameAr: string;
  unit: 'g' | 'ml' | 'pcs';
  minLevel: number;
  costPerUnit: number | null;
  onHand: number;
  consumed7d: number;
  value: number;
  low: boolean;
  daysLeft: number | null;
}
interface Capacity {
  productId: string;
  nameAr: string;
  capacity: number;
  limitingItem: { id: string; nameAr: string } | null;
}
interface Movement {
  id: string;
  quantity: number;
  kind: string;
  unitCost: number | null;
  sourceType: string | null;
  note: string | null;
  createdAt: string;
  warehouse: string;
}

const KINDS = ['PURCHASE', 'COUNT', 'WASTE', 'ADJUSTMENT', 'OPENING'] as const;
type Kind = (typeof KINDS)[number];

function unitLabel(u: string, t: (ar: string, en: string) => string) {
  return u === 'g' ? t('غ', 'g') : u === 'ml' ? t('مل', 'ml') : t('حبة', 'pcs');
}

function kindLabel(k: string, t: (ar: string, en: string) => string) {
  const m: Record<string, [string, string]> = {
    PURCHASE: ['شراء / استلام', 'Purchase / receive'],
    COUNT: ['جرد (الكمية الفعلية)', 'Count (actual quantity)'],
    WASTE: ['هدر / تالف', 'Waste'],
    ADJUSTMENT: ['تعديل (+/−)', 'Adjustment (+/−)'],
    OPENING: ['رصيد افتتاحي', 'Opening balance'],
    SALE: ['بيع', 'Sale'],
    REFUND_RETURN: ['إرجاع من مرتجع', 'Refund return'],
  };
  const v = m[k];
  return v ? t(v[0], v[1]) : k;
}

/** «ر.س لكل وحدة» → هللات لكل وحدة (قد تكون كسرية لأن الغرام رخيص). */
function sarPerUnitToHalalas(v: string): number | null {
  const s = normalizeDigits(v.trim());
  if (!s) return null;
  if (!/^\d+(\.\d{1,4})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100 * 100) / 100;
}

export default function InventoryPage() {
  const { t, number } = useI18n();
  const can = useCan();
  const branches = useAllowedBranches();
  const [branchId, setBranchId] = useState('');
  const [adjusting, setAdjusting] = useState<StockRow | null>(null);
  const [history, setHistory] = useState<StockRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [onlyLow, setOnlyLow] = useState(false);

  useEffect(() => {
    if (!branchId && branches[0]) setBranchId(branches[0].id);
  }, [branches, branchId]);

  const stock = useQuery<StockRow[]>({ queryKey: ['stock', branchId], queryFn: () => api(`/reports/inventory?branchId=${branchId}`), enabled: !!branchId });
  const capacity = useQuery<Capacity[]>({ queryKey: ['capacity', branchId], queryFn: () => api(`/catalog/capacity?branchId=${branchId}`), enabled: !!branchId });

  const rows = (stock.data ?? []).filter((r) => !onlyLow || r.low);
  const lowCount = (stock.data ?? []).filter((r) => r.low).length;
  const totalValue = (stock.data ?? []).reduce((s, r) => s + r.value, 0);

  return (
    <>
      <PageHeader
        title={t('المخزون', 'Inventory')}
        subtitle={t('المواد الخام وكمياتها في كل فرع. البيع يخصم حسب الوصفة تلقائيًا.', 'Raw materials per branch. Sales deduct by recipe automatically.')}
        actions={
          can('inventory.manage') && (
            <Button onClick={() => setCreating(true)} data-testid="new-item">
              {t('مادة جديدة', 'New item')}
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <BranchFilter value={branchId} onChange={setBranchId} allowAll={false} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} className="size-4 accent-[var(--primary)]" />
          {t('المنخفض فقط', 'Low only')} {lowCount > 0 && <Badge tone="warning">{number(lowCount)}</Badge>}
        </label>
        {stock.data && (
          <span className="text-sm text-muted">
            {t('قيمة المخزون بالتكلفة: ', 'Stock value at cost: ')}
            <Money value={Math.round(totalValue)} className="font-semibold text-text" />
          </span>
        )}
      </div>

      {!branchId || stock.isPending ? (
        <Loading />
      ) : stock.isError ? (
        <ErrorState error={stock.error} onRetry={() => stock.refetch()} />
      ) : rows.length === 0 ? (
        <Empty title={onlyLow ? t('ما فيه مواد منخفضة', 'Nothing is low') : t('ما فيه مواد مخزون بعد', 'No inventory items yet')} />
      ) : (
        <Table head={[t('المادة', 'Item'), t('المتوفر', 'On hand'), t('الحد الأدنى', 'Minimum'), t('استهلاك ٧ أيام', '7-day use'), t('يكفي', 'Lasts'), t('القيمة', 'Value'), '']}>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-border" data-testid="stock-row">
              <Td>
                <span className="font-semibold">{r.nameAr}</span> {r.low && <Badge tone="warning">{t('منخفض', 'Low')}</Badge>}
              </Td>
              <Td>
                <Num>{number(r.onHand)}</Num> <span className="text-xs text-muted">{unitLabel(r.unit, t)}</span>
              </Td>
              <Td className="text-muted">
                <Num>{number(r.minLevel)}</Num>
              </Td>
              <Td className="text-muted">
                <Num>{number(r.consumed7d)}</Num>
              </Td>
              <Td className="text-muted">{r.daysLeft == null ? '—' : <>{number(r.daysLeft)} {t('يوم', 'days')}</>}</Td>
              <Td>
                <Money value={Math.round(r.value)} />
              </Td>
              <Td className="whitespace-nowrap text-end">
                <button type="button" className="text-xs font-semibold underline" onClick={() => setHistory(r)}>
                  {t('الحركات', 'Movements')}
                </button>
                {can('inventory.manage') && (
                  <Button size="sm" variant="secondary" className="ms-2" onClick={() => setAdjusting(r)} data-testid="adjust">
                    {t('حركة', 'Adjust')}
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}

      {capacity.data && capacity.data.length > 0 && (
        <Card className="mt-6" title={t('كم تقدر تبيع من المخزون الحالي', 'How much you can make from current stock')}>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {capacity.data.map((c) => (
              <li key={c.productId} className="flex items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                <span className="min-w-0 truncate">{c.nameAr}</span>
                <span className="text-end">
                  <Num className="font-bold">{number(c.capacity)}</Num>
                  {c.limitingItem && <span className="block text-xs text-muted">{t('يحدّها: ', 'limited by: ')}{c.limitingItem.nameAr}</span>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {adjusting && <AdjustModal row={adjusting} branchId={branchId} onClose={() => setAdjusting(null)} />}
      {history && <MovementsModal row={history} onClose={() => setHistory(null)} />}
      {creating && <NewItemModal onClose={() => setCreating(false)} />}
    </>
  );
}

function AdjustModal({ row, branchId, onClose }: { row: StockRow; branchId: string; onClose: () => void }) {
  const { t, locale, number } = useI18n();
  const qc = useQueryClient();
  const [kind, setKind] = useState<Kind>('PURCHASE');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [note, setNote] = useState('');
  const [id] = useState(() => uuidv7());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = Number(normalizeDigits(qty.trim()));
  const qtyValid = qty.trim() !== '' && Number.isFinite(q) && (kind === 'ADJUSTMENT' ? q !== 0 : kind === 'COUNT' ? q >= 0 : q > 0);
  const costH = kind === 'PURCHASE' || kind === 'OPENING' ? sarPerUnitToHalalas(cost) : null;
  const costValid = costH === null || Number.isFinite(costH);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api('/catalog/inventory/adjustments', { body: { id, branchId, itemId: row.id, kind, quantity: q, unitCost: costH, note: note.trim() || null } });
      await qc.invalidateQueries({ queryKey: ['stock', branchId] });
      void qc.invalidateQueries({ queryKey: ['capacity', branchId] });
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={`${t('حركة مخزون', 'Stock movement')}: ${row.nameAr}`}>
      <p className="mb-4 text-sm text-muted">
        {t('المتوفر الآن: ', 'On hand now: ')}
        <Num>{number(row.onHand)}</Num> {unitLabel(row.unit, t)}
      </p>
      <div className="space-y-3">
        <Field label={t('نوع الحركة', 'Movement type')} htmlFor="kind">
          <Select id="kind" value={kind} onChange={(e) => setKind(e.target.value as Kind)} data-testid="adjust-kind">
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {kindLabel(k, t)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={`${kind === 'COUNT' ? t('الكمية الفعلية بعد العد', 'Actual counted quantity') : t('الكمية', 'Quantity')} (${unitLabel(row.unit, t)})`}
          htmlFor="qty"
          hint={kind === 'ADJUSTMENT' ? t('استخدم سالب للنقص، مثل ‎-200', 'Use a negative number to reduce, e.g. -200') : undefined}
        >
          <Input id="qty" dir="ltr" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} data-testid="adjust-qty" />
        </Field>
        {(kind === 'PURCHASE' || kind === 'OPENING') && (
          <Field label={`${t('تكلفة الوحدة بالريال (اختياري)', 'Unit cost in SAR (optional)')} / ${unitLabel(row.unit, t)}`} htmlFor="cost" error={!costValid ? t('رقم غير صحيح', 'Invalid number') : undefined}>
            <Input id="cost" dir="ltr" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0.10" />
          </Field>
        )}
        <Field label={t('ملاحظة', 'Note')} htmlFor="note">
          <Input id="note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" loading={busy} disabled={!qtyValid || !costValid} onClick={save} data-testid="adjust-save">
          {t('سجّل الحركة', 'Record movement')}
        </Button>
      </div>
    </Modal>
  );
}

function MovementsModal({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const { t, date, number } = useI18n();
  const q = useQuery<Movement[]>({ queryKey: ['movements', row.id], queryFn: () => api(`/catalog/inventory/${row.id}/movements`) });
  return (
    <Modal open onClose={onClose} title={`${t('حركات', 'Movements')}: ${row.nameAr}`}>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <Empty title={t('ما فيه حركات', 'No movements')} />
      ) : (
        <ul className="divide-y divide-border text-sm">
          {q.data.map((m) => (
            <li key={m.id} className="flex items-start justify-between gap-3 py-2">
              <div>
                <p className="font-semibold">{kindLabel(m.kind, t)}</p>
                <p className="text-xs text-muted">
                  {date(m.createdAt, true)} · {m.warehouse}
                  {m.note && ` · ${m.note}`}
                </p>
              </div>
              <Num className={m.quantity < 0 ? 'text-danger' : 'text-success'}>
                {m.quantity > 0 ? '+' : ''}
                {number(m.quantity)}
              </Num>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function NewItemModal({ onClose }: { onClose: () => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [nameAr, setNameAr] = useState('');
  const [unit, setUnit] = useState<'g' | 'ml' | 'pcs'>('g');
  const [minLevel, setMinLevel] = useState('');
  const [cost, setCost] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const costH = sarPerUnitToHalalas(cost);
  const min = minLevel.trim() ? Number(normalizeDigits(minLevel.trim())) : 0;
  const valid = nameAr.trim().length >= 2 && (costH === null || Number.isFinite(costH)) && Number.isFinite(min) && min >= 0;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api('/catalog/inventory', { body: { nameAr: nameAr.trim(), unit, minLevel: min, costPerUnit: costH } });
      await qc.invalidateQueries({ queryKey: ['stock'] });
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('مادة مخزون جديدة', 'New inventory item')}>
      <div className="space-y-3">
        <Field label={t('الاسم', 'Name')} htmlFor="n">
          <Input id="n" value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <Field label={t('الوحدة', 'Unit')} htmlFor="u">
          <Select id="u" value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)}>
            <option value="g">{t('غرام', 'Gram')}</option>
            <option value="ml">{t('مل', 'Millilitre')}</option>
            <option value="pcs">{t('حبة', 'Piece')}</option>
          </Select>
        </Field>
        <Field label={t('الحد الأدنى للتنبيه', 'Low-stock threshold')} htmlFor="m">
          <Input id="m" dir="ltr" inputMode="decimal" value={minLevel} onChange={(e) => setMinLevel(e.target.value)} />
        </Field>
        <Field label={t('تكلفة الوحدة بالريال (اختياري)', 'Unit cost in SAR (optional)')} htmlFor="c">
          <Input id="c" dir="ltr" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0.10" />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" loading={busy} disabled={!valid} onClick={save}>
          {t('حفظ', 'Save')}
        </Button>
      </div>
    </Modal>
  );
}
