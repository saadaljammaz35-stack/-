'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { computeOrderTotals, normalizeDigits, parseSarToHalalas, uuidv7, type MerchantTaxProfile } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useDashboard } from '@/lib/merchant';
import { dismissRejected, enqueue, loadMenu, pendingOps, rejectedOps, saveMenu, syncQueue, type RejectedOp } from '@/lib/pos-store';
import { useCan, useMe } from '@/lib/session';
import { Alert, Badge, Button, Card, cx, Empty, ErrorState, Field, Input, Loading, Modal, Money, Num, Select } from '@/components/ui';

interface Option {
  id: string;
  nameAr: string;
  nameEn: string | null;
  priceDelta: number;
}
interface MenuProduct {
  id: string;
  categoryId: string | null;
  nameAr: string;
  nameEn: string | null;
  kind: string;
  price: number;
  barcode: string | null;
  variants: Option[];
  modifierGroupIds: string[];
}
interface ModGroup {
  id: string;
  nameAr: string;
  nameEn: string | null;
  minSelect: number;
  maxSelect: number;
  options: Option[];
}
interface Menu {
  tenant: { nameAr: string; businessType: string; tax: MerchantTaxProfile };
  branch: { id: string; code: string; nameAr: string };
  categories: { id: string; nameAr: string; nameEn: string | null }[];
  products: MenuProduct[];
  modifierGroups: ModGroup[];
}
interface CartLine {
  lineId: string;
  productId: string;
  variantId: string | null;
  nameAr: string;
  nameEn: string | null;
  variantName: string | null;
  unitPrice: number;
  quantity: number;
  modifiers: { optionId: string; nameAr: string; priceDelta: number }[];
}
interface Shift {
  id: string;
  shiftNo: number;
  branchId: string;
  status: string;
  openedAt: string;
  openingFloat: number;
  expectedCash: number;
  countedCash: number | null;
  variance: number | null;
  totals: { orders: number; total: number; refunds: number; discount: number };
}
interface SaleResult {
  orderId: string;
  orderNo: string;
  dailySeq: number;
  total: number;
  vat: number;
  change: number;
  invoice: { invoiceNo: string } | null;
}
type Receipt = { kind: 'server'; r: SaleResult } | { kind: 'queued'; orderId: string; total: number; change: number };

function useOnline() {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener('online', cb);
      window.addEventListener('offline', cb);
      return () => {
        window.removeEventListener('online', cb);
        window.removeEventListener('offline', cb);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

function sar(v: string): number | null {
  if (!v.trim()) return null;
  try {
    return parseSarToHalalas(v);
  } catch {
    return null;
  }
}

export default function PosPage() {
  const { t } = useI18n();
  const me = useMe();
  const dash = useDashboard();
  const tenantId = me.data?.active?.tenantId ?? '';
  const allowed = me.data?.active?.branchIds ?? null;
  const branches = useMemo(() => (dash.data?.branches ?? []).filter((b) => !allowed || allowed.includes(b.id)), [dash.data, allowed]);
  const [branchId, setBranchId] = useState<string>('');

  useEffect(() => {
    if (!tenantId || branchId || branches.length === 0) return;
    const saved = localStorage.getItem(`tsn-pos-branch:${tenantId}`);
    setBranchId(branches.find((b) => b.id === saved)?.id ?? branches[0]!.id);
  }, [tenantId, branches, branchId]);

  if (me.isPending || dash.isPending) return <Loading />;
  if (dash.isError && !branchId) return <ErrorState error={dash.error} onRetry={() => dash.refetch()} />;
  if (!branchId) return <Empty title={t('ما فيه فروع متاحة لك', 'No branches available to you')} />;

  return (
    <PosTerminal
      key={branchId}
      tenantId={tenantId}
      branchId={branchId}
      branchSelect={
        branches.length > 1 ? (
          <Select
            aria-label={t('الفرع', 'Branch')}
            className="h-9 w-44"
            value={branchId}
            onChange={(e) => {
              localStorage.setItem(`tsn-pos-branch:${tenantId}`, e.target.value);
              setBranchId(e.target.value);
            }}
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.nameAr}
              </option>
            ))}
          </Select>
        ) : (
          <span className="font-bold">{branches[0]?.nameAr}</span>
        )
      }
    />
  );
}

function PosTerminal({ tenantId, branchId, branchSelect }: { tenantId: string; branchId: string; branchSelect: React.ReactNode }) {
  const { t, locale } = useI18n();
  const label = useLabel();
  const online = useOnline();
  const qc = useQueryClient();
  const [menuSource, setMenuSource] = useState<'live' | 'cache' | null>(null);
  const [menuSavedAt, setMenuSavedAt] = useState<string | null>(null);

  const menu = useQuery<Menu>({
    queryKey: ['pos-menu', tenantId, branchId],
    queryFn: async () => {
      try {
        const m = await api<Menu>(`/pos/menu?branchId=${branchId}`);
        await saveMenu(tenantId, branchId, m);
        setMenuSource('live');
        return m;
      } catch (e) {
        const cached = await loadMenu<Menu>(tenantId, branchId);
        if (cached && e instanceof ApiError && (e.status === 0 || e.status >= 500)) {
          setMenuSource('cache');
          setMenuSavedAt(cached.savedAt);
          return cached.menu;
        }
        throw e;
      }
    },
    retry: false,
    staleTime: 5 * 60_000,
  });

  const shiftKey = `tsn-pos-shift:${tenantId}:${branchId}`;
  const shift = useQuery<Shift | null>({
    queryKey: ['pos-shift', tenantId, branchId],
    queryFn: async () => {
      const s = await api<Shift | null>(`/pos/shifts/current?branchId=${branchId}`);
      if (s) localStorage.setItem(shiftKey, s.id);
      else localStorage.removeItem(shiftKey);
      return s;
    },
    retry: false,
  });
  // بدون اتصال: نستخدم آخر وردية معروفة على هذا الجهاز (الخادم يقبل المبيعات المتأخرة على ورديتها الأصلية)
  const shiftId = shift.data?.id ?? (shift.isError ? localStorage.getItem(shiftKey) : null);

  // ── الطابور والمزامنة ──
  const [pending, setPending] = useState(0);
  const [rejected, setRejected] = useState<RejectedOp[]>([]);
  const [syncing, setSyncing] = useState(false);
  const refreshCounts = useCallback(async () => {
    setPending((await pendingOps(tenantId)).length);
    setRejected(await rejectedOps(tenantId));
  }, [tenantId]);
  const runSync = useCallback(async () => {
    if (!navigator.onLine) return;
    setSyncing(true);
    try {
      const s = await syncQueue(tenantId);
      if (s.applied > 0) {
        void qc.invalidateQueries({ queryKey: ['pos-shift'] });
        void qc.invalidateQueries({ queryKey: ['dashboard'] });
      }
    } finally {
      setSyncing(false);
      await refreshCounts();
    }
  }, [tenantId, qc, refreshCounts]);
  useEffect(() => {
    void refreshCounts().then(runSync);
    const id = setInterval(runSync, 20_000);
    window.addEventListener('online', runSync);
    return () => {
      clearInterval(id);
      window.removeEventListener('online', runSync);
    };
  }, [refreshCounts, runSync]);

  // ── السلة ──
  const [cart, setCart] = useState<CartLine[]>([]);
  const [fulfillment, setFulfillment] = useState<'TAKEAWAY' | 'DINE_IN' | 'CAR_PICKUP'>('TAKEAWAY');
  const [category, setCategory] = useState<string | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState<MenuProduct | null>(null);
  const [paying, setPaying] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [closing, setClosing] = useState(false);
  const [showRejected, setShowRejected] = useState(false);

  const totals = useMemo(() => {
    if (!menu.data || cart.length === 0) return null;
    return computeOrderTotals(
      cart.map((l) => ({ lineId: l.lineId, productId: l.productId, variantId: l.variantId, nameAr: l.nameAr, unitPrice: l.unitPrice, quantity: l.quantity, modifiers: l.modifiers })),
      menu.data.tenant.tax,
      null,
    );
  }, [cart, menu.data]);

  function addLine(p: MenuProduct, variant: Option | null, mods: Option[]) {
    setReceipt(null);
    setCart((c) => {
      const same = c.find((l) => l.productId === p.id && l.variantId === (variant?.id ?? null) && l.modifiers.map((m) => m.optionId).sort().join() === mods.map((m) => m.id).sort().join());
      if (same) return c.map((l) => (l === same ? { ...l, quantity: l.quantity + 1 } : l));
      return [
        ...c,
        {
          lineId: uuidv7(),
          productId: p.id,
          variantId: variant?.id ?? null,
          nameAr: p.nameAr,
          nameEn: p.nameEn,
          variantName: variant ? (locale === 'ar' ? variant.nameAr : variant.nameEn ?? variant.nameAr) : null,
          unitPrice: p.price + (variant?.priceDelta ?? 0),
          quantity: 1,
          modifiers: mods.map((m) => ({ optionId: m.id, nameAr: locale === 'ar' ? m.nameAr : m.nameEn ?? m.nameAr, priceDelta: m.priceDelta })),
        },
      ];
    });
  }

  function onProduct(p: MenuProduct) {
    if (p.variants.length > 0 || p.modifierGroupIds.length > 0) setPicking(p);
    else addLine(p, null, []);
  }

  const products = useMemo(() => {
    const s = normalizeDigits(search.trim().toLowerCase());
    return (menu.data?.products ?? []).filter(
      (p) => (category === 'ALL' || p.categoryId === category) && (!s || p.nameAr.toLowerCase().includes(s) || (p.nameEn ?? '').toLowerCase().includes(s) || p.barcode === s),
    );
  }, [menu.data, category, search]);

  async function completeSale(payment: { method: 'CASH' | 'CARD_TERMINAL'; tendered: number | null; reference: string | null }) {
    if (!totals || !menu.data) return;
    const id = uuidv7();
    const payload = {
      id,
      branchId,
      shiftId,
      fulfillment,
      lines: cart.map((l) => ({ lineId: l.lineId, productId: l.productId, variantId: l.variantId, quantity: l.quantity, modifierOptionIds: l.modifiers.map((m) => m.optionId) })),
      payments: [{ method: payment.method, amount: totals.total, tendered: payment.method === 'CASH' ? payment.tendered ?? totals.total : null, reference: payment.reference }],
      clientCreatedAt: new Date().toISOString(),
    };
    const change = payment.method === 'CASH' && payment.tendered ? payment.tendered - totals.total : 0;
    const queue = async () => {
      await enqueue({ opId: id, tenantId, kind: 'order.create', payload });
      await refreshCounts();
      setReceipt({ kind: 'queued', orderId: id, total: totals.total, change });
      setCart([]);
      setPaying(false);
    };
    if (!navigator.onLine) return queue();
    try {
      const r = await api<SaleResult>('/orders', { body: payload });
      setReceipt({ kind: 'server', r });
      setCart([]);
      setPaying(false);
      void qc.invalidateQueries({ queryKey: ['pos-shift'] });
    } catch (e) {
      // انقطاع أو خطأ مؤقت: نحفظ العملية بنفس المعرف، والخادم يمنع التكرار لو كانت وصلت فعلًا
      if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) return queue();
      throw e;
    }
  }

  const needShift = !shiftId && !shift.isPending;

  return (
    <div className="space-y-4" data-testid="pos">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          {branchSelect}
          {shift.data && (
            <span className="text-sm">
              {t('وردية', 'Shift')} <Num>#{shift.data.shiftNo}</Num>
              <button type="button" className="ms-2 text-xs font-semibold underline" onClick={() => setClosing(true)}>
                {t('إغلاق الوردية', 'Close shift')}
              </button>
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={online ? 'success' : 'danger'}>
            <span aria-hidden className={cx('size-2 rounded-full', online ? 'bg-success' : 'bg-danger')} />
            {online ? t('متصل', 'Online') : t('بدون اتصال', 'Offline')}
          </Badge>
          {menuSource === 'cache' && <Badge tone="warning">{t('منيو محفوظ على الجهاز', 'Cached menu')}</Badge>}
          <Badge tone={pending > 0 ? 'warning' : 'neutral'}>
            <span data-testid="pending-count">{pending}</span> {t('بانتظار المزامنة', 'pending sync')}
          </Badge>
          {pending > 0 && online && (
            <Button size="sm" variant="secondary" loading={syncing} onClick={runSync} data-testid="sync-now">
              {t('زامن الحين', 'Sync now')}
            </Button>
          )}
          {rejected.length > 0 && (
            <Button size="sm" variant="danger" onClick={() => setShowRejected(true)}>
              <Num>{rejected.length}</Num> {t('مرفوضة', 'rejected')}
            </Button>
          )}
        </div>
      </div>

      {menuSource === 'cache' && menuSavedAt && (
        <Alert tone="warning">
          {t('تبيع من آخر منيو محفوظ. الأسعار تُعتمد من الخادم عند المزامنة.', 'Selling from the last saved menu. Prices are confirmed by the server on sync.')}
        </Alert>
      )}

      {needShift && online ? (
        <OpenShift branchId={branchId} onOpened={() => qc.invalidateQueries({ queryKey: ['pos-shift', tenantId, branchId] })} />
      ) : needShift ? (
        <Alert tone="danger">{t('ما فيه وردية مفتوحة على هذا الجهاز، والجهاز غير متصل.', 'No open shift on this device and the device is offline.')}</Alert>
      ) : menu.isPending ? (
        <Loading />
      ) : menu.isError ? (
        <ErrorState error={menu.error} onRetry={() => menu.refetch()} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Input placeholder={t('ابحث أو امسح الباركود', 'Search or scan barcode')} value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" aria-label={t('بحث', 'Search')} />
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1" role="tablist">
              {[{ id: 'ALL', nameAr: 'الكل', nameEn: 'All' }, ...menu.data.categories].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={category === c.id}
                  onClick={() => setCategory(c.id)}
                  className={cx('h-9 shrink-0 rounded-full px-4 text-sm font-semibold whitespace-nowrap', category === c.id ? 'bg-primary text-on-primary' : 'bg-surface-2')}
                >
                  {locale === 'ar' ? c.nameAr : c.nameEn ?? c.nameAr}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {products.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onProduct(p)}
                  className="flex min-h-24 flex-col justify-between rounded-2xl border border-border bg-surface p-3 text-start transition hover:border-primary active:scale-[0.98]"
                  data-testid="pos-product"
                >
                  <span className="font-semibold leading-snug">{locale === 'ar' ? p.nameAr : p.nameEn ?? p.nameAr}</span>
                  <Money value={p.price} className="mt-2 text-sm text-muted" />
                </button>
              ))}
            </div>
          </div>

          <Card className="h-fit lg:sticky lg:top-20" title={t('الطلب', 'Order')}>
            {receipt ? (
              <ReceiptView receipt={receipt} onNew={() => setReceipt(null)} />
            ) : cart.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted">{t('اختر الأصناف', 'Pick items')}</p>
            ) : (
              <div className="space-y-3">
                <ul className="divide-y divide-border" data-testid="cart">
                  {cart.map((l) => (
                    <li key={l.lineId} className="flex items-start justify-between gap-2 py-2">
                      <div className="min-w-0">
                        <p className="font-semibold">{locale === 'ar' ? l.nameAr : l.nameEn ?? l.nameAr}</p>
                        {(l.variantName || l.modifiers.length > 0) && (
                          <p className="text-xs text-muted">{[l.variantName, ...l.modifiers.map((m) => m.nameAr)].filter(Boolean).join('، ')}</p>
                        )}
                        <div className="mt-1 flex items-center gap-2">
                          <button type="button" className="size-7 rounded-lg border border-border" aria-label="−" onClick={() => setCart((c) => c.flatMap((x) => (x.lineId === l.lineId ? (x.quantity > 1 ? [{ ...x, quantity: x.quantity - 1 }] : []) : [x])))}>
                            −
                          </button>
                          <Num className="w-6 text-center">{l.quantity}</Num>
                          <button type="button" className="size-7 rounded-lg border border-border" aria-label="+" onClick={() => setCart((c) => c.map((x) => (x.lineId === l.lineId ? { ...x, quantity: x.quantity + 1 } : x)))}>
                            +
                          </button>
                        </div>
                      </div>
                      <Money value={totals?.lines.find((x) => x.lineId === l.lineId)?.total ?? 0} className="font-semibold" />
                    </li>
                  ))}
                </ul>
                <Select aria-label={t('نوع الطلب', 'Order type')} value={fulfillment} onChange={(e) => setFulfillment(e.target.value as typeof fulfillment)}>
                  {(['TAKEAWAY', 'DINE_IN', 'CAR_PICKUP'] as const).map((f) => (
                    <option key={f} value={f}>
                      {label('fulfillment', f)}
                    </option>
                  ))}
                </Select>
                {totals && (
                  <div className="space-y-1 border-t border-border pt-3 text-sm">
                    {totals.vat > 0 && (
                      <div className="flex justify-between text-muted">
                        <span>{menu.data.tenant.tax.pricesIncludeVat ? t('منها ضريبة القيمة المضافة', 'Includes VAT') : t('ضريبة القيمة المضافة', 'VAT')}</span>
                        <Money value={totals.vat} />
                      </div>
                    )}
                    <div className="flex items-center justify-between text-lg font-bold">
                      <span>{t('الإجمالي', 'Total')}</span>
                      <span data-testid="cart-total"><Money value={totals.total} /></span>
                    </div>
                  </div>
                )}
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => setCart([])}>
                    {t('إفراغ', 'Clear')}
                  </Button>
                  <Button className="flex-1" size="lg" onClick={() => setPaying(true)} data-testid="pay-open">
                    {t('الدفع', 'Pay')}
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {picking && menu.data && (
        <OptionsModal
          product={picking}
          groups={menu.data.modifierGroups.filter((g) => picking.modifierGroupIds.includes(g.id))}
          onClose={() => setPicking(null)}
          onAdd={(v, mods) => {
            addLine(picking, v, mods);
            setPicking(null);
          }}
        />
      )}
      {paying && totals && <PayModal total={totals.total} onClose={() => setPaying(false)} onPay={completeSale} />}
      {closing && shift.data && <CloseShift shift={shift.data} onClose={() => setClosing(false)} onDone={() => qc.invalidateQueries({ queryKey: ['pos-shift', tenantId, branchId] })} />}
      {showRejected && <RejectedList ops={rejected} onClose={() => setShowRejected(false)} onDismiss={async (id) => { await dismissRejected(id); await refreshCounts(); }} />}
    </div>
  );
}

function ReceiptView({ receipt, onNew }: { receipt: Receipt; onNew: () => void }) {
  const { t } = useI18n();
  const can = useCan();
  return (
    <div className="space-y-3 text-center" data-testid="receipt">
      {receipt.kind === 'server' ? (
        <>
          <p className="text-sm text-muted">{t('رقم الطلب', 'Order number')}</p>
          <p className="num text-4xl font-bold">{receipt.r.dailySeq}</p>
          <p className="num text-xs text-muted">{receipt.r.orderNo}</p>
          {receipt.r.invoice && (
            <p className="text-xs text-muted">
              {t('فاتورة', 'Invoice')} <bdi className="num">{receipt.r.invoice.invoiceNo}</bdi>
            </p>
          )}
          <p className="text-lg font-bold">
            <Money value={receipt.r.total} />
          </p>
          {receipt.r.change > 0 && (
            <p className="rounded-xl bg-success-bg p-2 font-bold text-success">
              {t('الباقي للعميل: ', 'Change: ')}
              <Money value={receipt.r.change} />
            </p>
          )}
          {can('orders.view') && (
            <Link href={`/app/orders/${receipt.r.orderId}`} className="block text-sm font-semibold underline" data-testid="receipt-order-link">
              {t('عرض الطلب', 'View order')}
            </Link>
          )}
        </>
      ) : (
        <>
          <Badge tone="warning">{t('محفوظ على الجهاز', 'Saved on device')}</Badge>
          <p className="text-sm">{t('بيتسجل في النظام أول ما يرجع الاتصال، بدون تكرار.', 'It will be recorded once back online, without duplicates.')}</p>
          <p className="text-lg font-bold">
            <Money value={receipt.total} />
          </p>
          {receipt.change > 0 && (
            <p className="rounded-xl bg-success-bg p-2 font-bold text-success">
              {t('الباقي للعميل: ', 'Change: ')}
              <Money value={receipt.change} />
            </p>
          )}
        </>
      )}
      <Button className="w-full" onClick={onNew} data-testid="new-order">
        {t('طلب جديد', 'New order')}
      </Button>
    </div>
  );
}

function OptionsModal({ product, groups, onClose, onAdd }: { product: MenuProduct; groups: ModGroup[]; onClose: () => void; onAdd: (v: Option | null, mods: Option[]) => void }) {
  const { t, locale } = useI18n();
  const [variant, setVariant] = useState<Option | null>(product.variants[0] ?? null);
  const [sel, setSel] = useState<Record<string, string[]>>({});
  const name = (o: { nameAr: string; nameEn: string | null }) => (locale === 'ar' ? o.nameAr : o.nameEn ?? o.nameAr);
  const invalid = groups.find((g) => (sel[g.id]?.length ?? 0) < g.minSelect);
  function toggle(g: ModGroup, id: string) {
    setSel((s) => {
      const cur = s[g.id] ?? [];
      if (cur.includes(id)) return { ...s, [g.id]: cur.filter((x) => x !== id) };
      if (g.maxSelect === 1) return { ...s, [g.id]: [id] };
      if (cur.length >= g.maxSelect) return s;
      return { ...s, [g.id]: [...cur, id] };
    });
  }
  return (
    <Modal open onClose={onClose} title={name(product)}>
      <div className="space-y-5">
        {product.variants.length > 0 && (
          <fieldset>
            <legend className="mb-2 text-sm font-bold">{t('الحجم', 'Size')}</legend>
            <div className="flex flex-wrap gap-2">
              {product.variants.map((v) => (
                <button key={v.id} type="button" onClick={() => setVariant(v)} className={cx('rounded-xl border px-4 py-2 text-sm font-semibold', variant?.id === v.id ? 'border-primary bg-primary text-on-primary' : 'border-border')}>
                  {name(v)} {v.priceDelta !== 0 && <span className="num opacity-80">(+<Money value={v.priceDelta} />)</span>}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {groups.map((g) => (
          <fieldset key={g.id}>
            <legend className="mb-2 text-sm font-bold">
              {name(g)} {g.minSelect > 0 && <span className="text-xs text-danger">({t('مطلوب', 'required')})</span>}
            </legend>
            <div className="flex flex-wrap gap-2">
              {g.options.map((o) => {
                const on = sel[g.id]?.includes(o.id);
                return (
                  <button key={o.id} type="button" aria-pressed={on} onClick={() => toggle(g, o.id)} className={cx('rounded-xl border px-4 py-2 text-sm font-semibold', on ? 'border-primary bg-primary text-on-primary' : 'border-border')}>
                    {name(o)} {o.priceDelta !== 0 && <span className="opacity-80">(+<Money value={o.priceDelta} />)</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
        <Button
          className="w-full"
          size="lg"
          disabled={!!invalid}
          onClick={() => onAdd(variant, groups.flatMap((g) => g.options.filter((o) => sel[g.id]?.includes(o.id))))}
          data-testid="options-add"
        >
          {t('أضف للطلب', 'Add to order')}
        </Button>
      </div>
    </Modal>
  );
}

function PayModal({ total, onClose, onPay }: { total: number; onClose: () => void; onPay: (p: { method: 'CASH' | 'CARD_TERMINAL'; tendered: number | null; reference: string | null }) => Promise<void> }) {
  const { t, locale } = useI18n();
  const [method, setMethod] = useState<'CASH' | 'CARD_TERMINAL'>('CASH');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tH = sar(tendered);
  const quick = Array.from(new Set([total, Math.ceil(total / 500) * 500, Math.ceil(total / 1000) * 1000, Math.ceil(total / 5000) * 5000, Math.ceil(total / 10000) * 10000])).slice(0, 4);
  const tooLow = method === 'CASH' && tH !== null && tH < total;
  async function pay() {
    setBusy(true);
    setError(null);
    try {
      await onPay({ method, tendered: method === 'CASH' ? tH ?? total : null, reference: method === 'CARD_TERMINAL' ? reference.trim() || null : null });
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('الدفع', 'Payment')}>
      <p className="text-center text-3xl font-bold">
        <Money value={total} />
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2" role="radiogroup">
        {(['CASH', 'CARD_TERMINAL'] as const).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)} className={cx('h-12 rounded-xl border font-bold', method === m ? 'border-primary bg-primary text-on-primary' : 'border-border')} data-testid={`method-${m}`}>
            {m === 'CASH' ? t('كاش', 'Cash') : t('شبكة', 'Card')}
          </button>
        ))}
      </div>
      {method === 'CASH' ? (
        <div className="mt-4 space-y-3">
          <Field label={t('المبلغ المستلم', 'Amount received')} htmlFor="tendered" error={tooLow ? t('المبلغ أقل من الإجمالي', 'Less than total') : undefined}>
            <Input id="tendered" dir="ltr" inputMode="decimal" value={tendered} onChange={(e) => setTendered(e.target.value)} placeholder={(total / 100).toFixed(2)} data-testid="tendered" />
          </Field>
          <div className="flex flex-wrap gap-2">
            {quick.map((q) => (
              <button key={q} type="button" className="rounded-lg border border-border px-3 py-1.5 text-sm font-semibold" onClick={() => setTendered((q / 100).toFixed(2))}>
                <Money value={q} compact />
              </button>
            ))}
          </div>
          {tH !== null && tH >= total && (
            <p className="rounded-xl bg-success-bg p-2 text-center font-bold text-success">
              {t('الباقي: ', 'Change: ')}
              <Money value={tH - total} />
            </p>
          )}
        </div>
      ) : (
        <div className="mt-4">
          <Field label={t('رقم العملية من جهاز الشبكة (اختياري)', 'Terminal reference (optional)')} htmlFor="ref">
            <Input id="ref" dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <Button className="mt-5 w-full" size="lg" loading={busy} disabled={tooLow} onClick={pay} data-testid="pay-confirm">
        {t('تأكيد الدفع', 'Confirm payment')}
      </Button>
    </Modal>
  );
}

function OpenShift({ branchId, onOpened }: { branchId: string; onOpened: () => void }) {
  const { t, locale } = useI18n();
  const [float, setFloat] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [id] = useState(() => uuidv7());
  const fh = sar(float);
  async function open() {
    if (fh === null) return;
    setBusy(true);
    setError(null);
    try {
      await api('/pos/shifts', { body: { id, branchId, openingFloat: fh } });
      onOpened();
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }
  return (
    <Card title={t('افتح الوردية', 'Open a shift')} className="max-w-md">
      <Field label={t('النقد في الدرج عند البداية (ر.س)', 'Opening cash in drawer (SAR)')} htmlFor="float">
        <Input id="float" dir="ltr" inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} data-testid="opening-float" />
      </Field>
      {error && (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <Button className="mt-4" loading={busy} disabled={fh === null} onClick={open} data-testid="open-shift">
        {t('افتح الوردية', 'Open shift')}
      </Button>
    </Card>
  );
}

function CloseShift({ shift, onClose, onDone }: { shift: Shift; onClose: () => void; onDone: () => void }) {
  const { t, locale } = useI18n();
  const [counted, setCounted] = useState('');
  const [result, setResult] = useState<Shift | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ch = sar(counted);
  async function close() {
    if (ch === null) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<Shift>(`/pos/shifts/${shift.id}/close`, { body: { countedCash: ch } });
      setResult(r);
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={t('إغلاق الوردية', 'Close shift')}>
      {result ? (
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between">
            <dt>{t('النقد المتوقع', 'Expected cash')}</dt>
            <dd><Money value={result.expectedCash} /></dd>
          </div>
          <div className="flex justify-between">
            <dt>{t('النقد المعدود', 'Counted cash')}</dt>
            <dd><Money value={result.countedCash} /></dd>
          </div>
          <div className="flex justify-between font-bold">
            <dt>{t('الفرق', 'Variance')}</dt>
            <dd className={result.variance && result.variance < 0 ? 'text-danger' : ''}><Money value={result.variance} /></dd>
          </div>
          <Button className="mt-4 w-full" onClick={onClose}>
            {t('تم', 'Done')}
          </Button>
        </dl>
      ) : (
        <>
          <p className="text-sm text-muted">
            {t('طلبات الوردية: ', 'Shift orders: ')}
            <Num>{shift.totals.orders}</Num> · <Money value={shift.totals.total} />
          </p>
          <div className="mt-4">
            <Field label={t('عدّ النقد في الدرج (ر.س)', 'Count the cash in the drawer (SAR)')} htmlFor="counted">
              <Input id="counted" dir="ltr" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} />
            </Field>
          </div>
          {error && (
            <div className="mt-3">
              <Alert tone="danger">{error}</Alert>
            </div>
          )}
          <Button className="mt-4 w-full" loading={busy} disabled={ch === null} onClick={close}>
            {t('أغلق الوردية', 'Close shift')}
          </Button>
        </>
      )}
    </Modal>
  );
}

function RejectedList({ ops, onClose, onDismiss }: { ops: RejectedOp[]; onClose: () => void; onDismiss: (id: string) => void }) {
  const { t, date } = useI18n();
  return (
    <Modal open onClose={onClose} title={t('عمليات رفضها الخادم', 'Operations rejected by the server')}>
      <p className="mb-3 text-sm text-muted">{t('هذي العمليات ما انحسبت. راجعها مع المدير وسجّلها من جديد إذا لزم.', 'These were not recorded. Review with a manager and re-enter if needed.')}</p>
      <ul className="space-y-3">
        {ops.map((o) => (
          <li key={o.opId} className="rounded-xl border border-border p-3 text-sm">
            <p className="font-semibold">{o.error.message || o.error.code}</p>
            <p className="text-xs text-muted">
              {date(o.createdAt, true)} · <span className="num">{o.opId.slice(0, 8)}</span>
            </p>
            <button type="button" className="mt-2 text-xs font-semibold underline" onClick={() => onDismiss(o.opId)}>
              {t('تمت المراجعة، أخفها', 'Reviewed — hide')}
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
