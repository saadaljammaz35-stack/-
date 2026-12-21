'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { lineAmounts, uuidv7 } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { riyadhDate } from '@/lib/merchant';
import { parseQty, parseSar, perUnitText, sarInput, unitLabel, type InventoryOption, type PoDetail, type SupplierDetail, type SupplierRow } from '@/lib/purchasing';
import { useAllowedBranches } from './filters';
import { apiErrorText } from './purchasing';
import { Alert, Button, Card, Empty, ErrorState, Field, Input, Loading, Money, Select, Textarea } from './ui';

interface LineState {
  key: string;
  itemId: string;
  quantity: string;
  price: string;
  packLabel: string;
  packSize: string;
}

const blankLine = (): LineState => ({ key: uuidv7(), itemId: '', quantity: '1', price: '', packLabel: '', packSize: '' });

/** إنشاء أمر شراء أو تعديل مسودته. السعر والعبوة يُقترحان من أسعار المورد ويمكن تعديلهما. */
export function PoForm({ initial, defaultSupplierId, onSaved }: { initial?: PoDetail; defaultSupplierId?: string; onSaved: (po: { id: string }) => void }) {
  const { t, locale, sar } = useI18n();
  const branches = useAllowedBranches();
  const [id] = useState(() => uuidv7());
  const [branchId, setBranchId] = useState(initial?.branchId ?? '');
  const [supplierId, setSupplierId] = useState(initial?.supplierId ?? defaultSupplierId ?? '');
  const [expectedDate, setExpectedDate] = useState(initial?.expectedDate ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [lines, setLines] = useState<LineState[]>(() =>
    initial
      ? initial.lines.map((l) => ({ key: l.id, itemId: l.itemId, quantity: String(l.quantity), price: sarInput(l.unitPrice), packLabel: l.packLabel, packSize: String(l.packSize) }))
      : [blankLine()],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const suppliers = useQuery<{ items: SupplierRow[] }>({ queryKey: ['suppliers', 'active-options'], queryFn: () => api('/suppliers?status=ACTIVE&pageSize=200'), enabled: !initial });
  const supplier = useQuery<SupplierDetail>({ queryKey: ['supplier', supplierId], queryFn: () => api(`/suppliers/${supplierId}`), enabled: !!supplierId });
  const inventory = useQuery<InventoryOption[]>({ queryKey: ['inventory-options'], queryFn: () => api('/catalog/inventory') });

  const effectiveBranch = branchId || branches[0]?.id || '';
  const offers = (supplier.data?.items ?? []).filter((i) => i.active);
  const offerIds = new Set(offers.map((o) => o.itemId));
  const others = (inventory.data ?? []).filter((i) => i.active && !offerIds.has(i.id));
  const unitOf = (itemId: string) => inventory.data?.find((i) => i.id === itemId)?.unit ?? offers.find((o) => o.itemId === itemId)?.unit ?? 'g';

  const parsed = lines.map((l) => ({ l, q: parseQty(l.quantity), p: parseSar(l.price), s: parseQty(l.packSize) }));
  const duplicate = new Set(lines.map((l) => l.itemId).filter(Boolean)).size !== lines.filter((l) => l.itemId).length;
  const lineOk = (x: (typeof parsed)[number]) => !!x.l.itemId && x.q !== null && x.p !== null && x.s !== null && x.l.packLabel.trim().length > 0;
  const valid = !!effectiveBranch && !!supplierId && parsed.length > 0 && parsed.every(lineOk) && !duplicate;
  let subtotal = 0;
  for (const x of parsed) if (lineOk(x)) subtotal += lineAmounts({ quantity: x.q!, packSize: x.s!, unitPrice: x.p!, vatRateBp: 0, vatRecoverable: true }).subtotal;

  const setLine = (key: string, patch: Partial<LineState>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  function pickItem(key: string, itemId: string) {
    const offer = offers.find((o) => o.itemId === itemId);
    if (offer) setLine(key, { itemId, packLabel: offer.packLabel, packSize: String(offer.packSize), price: sarInput(offer.unitPrice) });
    else setLine(key, { itemId, packLabel: unitLabel(unitOf(itemId), t), packSize: '1', price: '' });
  }

  async function save() {
    setBusy(true);
    setError(null);
    const body = {
      expectedDate: expectedDate || null,
      notes: notes.trim() || null,
      lines: parsed.map((x) => ({ itemId: x.l.itemId, quantity: x.q, unitPrice: x.p, packLabel: x.l.packLabel.trim(), packSize: x.s })),
    };
    try {
      const r = initial
        ? await api<{ id: string }>(`/purchase-orders/${initial.id}`, { method: 'PUT', body })
        : await api<{ id: string }>('/purchase-orders', { body: { id, branchId: effectiveBranch, supplierId, ...body } });
      onSaved(r);
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card title={t('بيانات الأمر', 'Order details')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {initial ? (
            <>
              <Field label={t('الفرع', 'Branch')}>
                <p className="text-sm font-semibold">{initial.branchName}</p>
              </Field>
              <Field label={t('المورد', 'Supplier')}>
                <p className="text-sm font-semibold">{initial.supplier.nameAr}</p>
              </Field>
            </>
          ) : (
            <>
              <Field label={t('الفرع المستلم', 'Receiving branch')} htmlFor="po-branch">
                <Select id="po-branch" value={effectiveBranch} onChange={(e) => setBranchId(e.target.value)} data-testid="po-branch">
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.nameAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('المورد', 'Supplier')} htmlFor="po-supplier">
                {suppliers.isPending ? (
                  <Loading />
                ) : suppliers.isError ? (
                  <ErrorState error={suppliers.error} onRetry={() => suppliers.refetch()} />
                ) : (
                  <Select
                    id="po-supplier"
                    value={supplierId}
                    onChange={(e) => {
                      setSupplierId(e.target.value);
                      setLines([blankLine()]);
                    }}
                    data-testid="po-supplier"
                  >
                    <option value="">{t('اختر المورد', 'Choose a supplier')}</option>
                    {suppliers.data.items.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nameAr}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </>
          )}
          <Field label={t('التسليم المتوقع (اختياري)', 'Expected delivery (optional)')} htmlFor="po-date" hint={t('يُستخدم لحساب التزام المورد بالمواعيد', 'Used to measure supplier punctuality')}>
            <Input id="po-date" type="date" dir="ltr" value={expectedDate} min={riyadhDate()} onChange={(e) => setExpectedDate(e.target.value)} data-testid="po-date" />
          </Field>
          <Field label={t('ملاحظات للمورد (اختياري)', 'Notes for the supplier (optional)')} htmlFor="po-notes">
            <Textarea id="po-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          </Field>
        </div>
      </Card>

      <Card
        title={t('الأصناف', 'Items')}
        actions={
          supplierId && (
            <Button size="sm" variant="secondary" onClick={() => setLines((ls) => [...ls, blankLine()])} disabled={lines.length >= 200} data-testid="po-add-line">
              {t('أضف صنف', 'Add item')}
            </Button>
          )
        }
      >
        {!supplierId ? (
          <Empty title={t('اختر المورد أول', 'Choose a supplier first')}>{t('الأسعار المقترحة تجي من أسعار المورد المسجلة.', 'Suggested prices come from the supplier’s recorded prices.')}</Empty>
        ) : supplier.isPending || inventory.isPending ? (
          <Loading />
        ) : supplier.isError ? (
          <ErrorState error={supplier.error} onRetry={() => supplier.refetch()} />
        ) : inventory.isError ? (
          <ErrorState error={inventory.error} onRetry={() => inventory.refetch()} />
        ) : (
          <div className="space-y-3">
            {offers.length === 0 && (
              <Alert tone="info">{t('ما سجلت أسعار لهذا المورد للحين؛ اكتب السعر والعبوة لكل صنف.', 'No prices recorded for this supplier yet; enter price and pack for each item.')}</Alert>
            )}
            {parsed.map(({ l, q, p, s }, idx) => {
              const unit = unitOf(l.itemId);
              return (
                <div key={l.key} className="rounded-xl border border-border p-3" data-testid="po-line">
                  <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_1fr_1fr_auto] sm:items-end">
                    <Field label={t('الصنف', 'Item')} htmlFor={`pl-item-${l.key}`}>
                      <Select id={`pl-item-${l.key}`} value={l.itemId} onChange={(e) => pickItem(l.key, e.target.value)} data-testid="po-line-item">
                        <option value="">{t('اختر', 'Choose')}</option>
                        {offers.length > 0 && (
                          <optgroup label={t('من أسعار المورد', 'From supplier prices')}>
                            {offers.map((o) => (
                              <option key={o.itemId} value={o.itemId}>
                                {o.itemNameAr} — {o.packLabel}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {others.length > 0 && (
                          <optgroup label={t('أصناف أخرى من المخزون', 'Other inventory items')}>
                            {others.map((i) => (
                              <option key={i.id} value={i.id}>
                                {i.nameAr}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </Select>
                    </Field>
                    <Field label={t('الكمية (عبوات)', 'Qty (packs)')} htmlFor={`pl-q-${l.key}`}>
                      <Input
                        id={`pl-q-${l.key}`}
                        dir="ltr"
                        inputMode="decimal"
                        value={l.quantity}
                        onChange={(e) => setLine(l.key, { quantity: e.target.value })}
                        aria-invalid={q === null}
                        data-testid="po-line-qty"
                      />
                    </Field>
                    <Field label={t('العبوة', 'Pack')} htmlFor={`pl-pack-${l.key}`}>
                      <Input id={`pl-pack-${l.key}`} value={l.packLabel} onChange={(e) => setLine(l.key, { packLabel: e.target.value })} maxLength={60} />
                    </Field>
                    <Field label={`${t('في العبوة', 'Per pack')} (${unitLabel(unit, t)})`} htmlFor={`pl-size-${l.key}`}>
                      <Input
                        id={`pl-size-${l.key}`}
                        dir="ltr"
                        inputMode="decimal"
                        value={l.packSize}
                        onChange={(e) => setLine(l.key, { packSize: e.target.value })}
                        aria-invalid={!!l.packSize && s === null}
                      />
                    </Field>
                    <Field label={t('سعر العبوة (ريال)', 'Pack price (SAR)')} htmlFor={`pl-p-${l.key}`}>
                      <Input
                        id={`pl-p-${l.key}`}
                        dir="ltr"
                        inputMode="decimal"
                        value={l.price}
                        onChange={(e) => setLine(l.key, { price: e.target.value })}
                        aria-invalid={!!l.price && p === null}
                        data-testid="po-line-price"
                      />
                    </Field>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                      disabled={lines.length === 1}
                      aria-label={t(`احذف السطر ${idx + 1}`, `Remove line ${idx + 1}`)}
                    >
                      ✕
                    </Button>
                  </div>
                  {q !== null && p !== null && s !== null && (
                    <p className="mt-2 text-xs text-muted">
                      {t('قيمة السطر', 'Line value')}: <Money value={lineAmounts({ quantity: q, packSize: s, unitPrice: p, vatRateBp: 0, vatRecoverable: true }).subtotal} /> ·{' '}
                      <bdi className="num">{perUnitText(p / s, unit, sar, t)}</bdi>
                    </p>
                  )}
                </div>
              );
            })}
            {duplicate && <Alert tone="danger">{t('نفس الصنف مكرر في أكثر من سطر؛ اجمع الكمية في سطر واحد.', 'The same item appears on more than one line; combine the quantity.')}</Alert>}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-2 px-4 py-3 text-sm">
              <span className="font-bold">
                {t('المجموع قبل الضريبة', 'Subtotal before VAT')}: <Money value={subtotal} />
              </span>
              <span className="text-xs text-muted">
                {supplier.data?.vatRegistered
                  ? t('تُضاف ضريبة القيمة المضافة لأن المورد مسجل فيها.', 'VAT is added because the supplier is VAT-registered.')
                  : t('المورد غير مسجل في الضريبة، فما تُضاف ضريبة.', 'The supplier isn’t VAT-registered, so no VAT is added.')}
              </span>
            </div>
          </div>
        )}
      </Card>

      {error && <Alert tone="danger">{error}</Alert>}
      <Button className="w-full sm:w-auto" loading={busy} disabled={!valid} onClick={save} data-testid="po-save">
        {initial ? t('احفظ التعديل', 'Save changes') : t('احفظ كمسودة', 'Save as draft')}
      </Button>
    </div>
  );
}
