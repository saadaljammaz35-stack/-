'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { computeOrderTotals, normalizeDigits, parseSarToHalalas, uuidv7, type MerchantTaxProfile } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useDashboard } from '@/lib/merchant';
import { dismissRejected, enqueue, loadMenu, pendingOps, rejectedOps, saveMenu, syncQueue, type RejectedOp } from '@/lib/pos-store';
import { useCan, useMe } from '@/lib/session';
import { Alert, Badge, Button, Card, cx, Empty, ErrorState, Field, Input, Loading, Modal, Money, Num, Select } from '@/components/ui';
import { OptionsModal, type MenuProduct, type ModGroup, type Option } from '@/components/menu';
import { GiftCodeInput, SellGiftCardModal, type GiftLookup } from '@/components/gift-cards';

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
  /** بطاقات الهدايا المباعة في الوردية (ليست مبيعات) */
  giftCardSales?: { method: string; amount: number; count: number }[];
  giftCardCashRefunds?: number;
}
type SalePayment = { method: 'CASH' | 'CARD_TERMINAL' | 'GIFT_CARD'; amount: number; tendered?: number | null; reference?: string | null; giftCardCode?: string | null };
interface SaleResult {
  orderId: string;
  orderNo: string;
  dailySeq: number;
  total: number;
  vat: number;
  change: number;
  invoice: { invoiceNo: string } | null;
  giftCard?: { last4: string; balance: number } | null;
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
  // null = ما قرأنا طابور الجهاز بعد؛ لا نعرض «0» قبل ما نعرف (قد تكون فيه مبيعات محفوظة)
  const [pending, setPending] = useState<number | null>(null);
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
  const [sellingGift, setSellingGift] = useState(false);
  const can = useCan();
  // رقم عملية البيع ثابت لنفس السلة حتى تنجح: إعادة المحاولة بعد انقطاع لا تكرر البيع ولا الخصم من بطاقة الهدية
  const [saleId, setSaleId] = useState(() => uuidv7());
  const saleStartedAt = useRef<{ id: string; at: string } | null>(null);
  const newSale = useCallback(() => {
    setSaleId(uuidv7());
    saleStartedAt.current = null;
  }, []);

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

  async function completeSale(payments: SalePayment[]) {
    if (!totals || !menu.data) return;
    const id = saleId;
    // وقت أول محاولة لنفس العملية: إعادة الإرسال تطابق المحتوى نفسه حرفيًا
    if (saleStartedAt.current?.id !== id) saleStartedAt.current = { id, at: new Date().toISOString() };
    const gift = payments.some((p) => p.method === 'GIFT_CARD');
    const payload = {
      id,
      branchId,
      shiftId,
      fulfillment,
      lines: cart.map((l) => ({ lineId: l.lineId, productId: l.productId, variantId: l.variantId, quantity: l.quantity, modifierOptionIds: l.modifiers.map((m) => m.optionId) })),
      payments: payments.map((p) => ({
        method: p.method,
        amount: p.amount,
        tendered: p.method === 'CASH' ? p.tendered ?? p.amount : null,
        reference: p.reference ?? null,
        ...(p.method === 'GIFT_CARD' ? { giftCardCode: p.giftCardCode } : {}),
      })),
      clientCreatedAt: saleStartedAt.current.at,
    };
    const change = payments.reduce((s, p) => s + (p.method === 'CASH' && p.tendered ? p.tendered - p.amount : 0), 0);
    const done = () => {
      setCart([]);
      setPaying(false);
      newSale();
    };
    const queue = async () => {
      await enqueue({ opId: id, tenantId, kind: 'order.create', payload });
      await refreshCounts();
      setReceipt({ kind: 'queued', orderId: id, total: totals.total, change });
      done();
    };
    // بطاقة الهدية لا تُحفظ على الجهاز: رصيدها يُتحقق منه في الخادم لحظة البيع
    if (!navigator.onLine && !gift) return queue();
    try {
      const r = await api<SaleResult>('/orders', { body: payload });
      setReceipt({ kind: 'server', r });
      done();
      void qc.invalidateQueries({ queryKey: ['pos-shift'] });
    } catch (e) {
      // انقطاع أو خطأ مؤقت: نحفظ العملية بنفس المعرف، والخادم يمنع التكرار لو كانت وصلت فعلًا
      if (!gift && e instanceof ApiError && (e.status === 0 || e.status >= 500)) return queue();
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
          <Badge tone={(pending ?? 0) > 0 ? 'warning' : 'neutral'}>
            <span data-testid="pending-count">{pending ?? '…'}</span> {t('بانتظار المزامنة', 'pending sync')}
          </Badge>
          {(pending ?? 0) > 0 && online && (
            <Button size="sm" variant="secondary" loading={syncing} onClick={runSync} data-testid="sync-now">
              {t('زامن الحين', 'Sync now')}
            </Button>
          )}
          {(can('giftcards.sell') || can('giftcards.manage')) && menu.data && (
            <Button size="sm" variant="secondary" disabled={!online} title={online ? undefined : t('بيع بطاقات الهدايا يحتاج اتصال', 'Selling gift cards needs a connection')} onClick={() => setSellingGift(true)} data-testid="pos-sell-gift">
              {t('بيع بطاقة هدية', 'Sell gift card')}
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
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setCart([]);
                      newSale();
                    }}
                  >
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
      {paying && totals && <PayModal total={totals.total} online={online} onClose={() => setPaying(false)} onPay={completeSale} />}
      {sellingGift && menu.data && (
        <SellGiftCardModal
          branches={[{ id: branchId, nameAr: menu.data.branch.nameAr }]}
          defaultBranchId={branchId}
          storeName={menu.data.tenant.nameAr}
          onClose={() => setSellingGift(false)}
          onIssued={() => void qc.invalidateQueries({ queryKey: ['pos-shift', tenantId, branchId] })}
        />
      )}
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
          {receipt.r.giftCard && (
            <p className="rounded-xl bg-surface-2 p-2 text-sm" data-testid="receipt-gift">
              {t('بطاقة الهدية', 'Gift card')} <bdi className="num">•••• {receipt.r.giftCard.last4}</bdi> · {t('الرصيد المتبقي: ', 'Remaining balance: ')}
              <Money value={receipt.r.giftCard.balance} className="font-bold" />
            </p>
          )}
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

function PayModal({ total, online, onClose, onPay }: { total: number; online: boolean; onClose: () => void; onPay: (payments: SalePayment[]) => Promise<void> }) {
  const { t, locale } = useI18n();
  const [method, setMethod] = useState<'CASH' | 'CARD_TERMINAL' | 'GIFT_CARD'>('CASH');
  // طريقة دفع الباقي إذا كان رصيد البطاقة أقل من الإجمالي
  const [rest, setRest] = useState<'CASH' | 'CARD_TERMINAL'>('CASH');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [code, setCode] = useState('');
  const [card, setCard] = useState<GiftLookup | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);

  const gift = method === 'GIFT_CARD';
  const giftAmount = gift && card && card.status === 'ACTIVE' ? Math.min(card.balance, total) : 0;
  const due = gift ? total - giftAmount : total;
  const cashDue = (gift ? rest : method) === 'CASH' ? due : 0;
  const tH = sar(tendered);
  const quick = Array.from(new Set([due, Math.ceil(due / 500) * 500, Math.ceil(due / 1000) * 1000, Math.ceil(due / 5000) * 5000, Math.ceil(due / 10000) * 10000])).slice(0, 4);
  const tooLow = cashDue > 0 && tH !== null && tH < cashDue;
  const ready = gift ? !!card && card.status === 'ACTIVE' && giftAmount > 0 && online : true;

  async function lookup() {
    if (!code.trim()) return;
    setChecking(true);
    setError(null);
    setCard(null);
    try {
      setCard(await api<GiftLookup>('/gift-cards/lookup', { body: { code: code.trim() } }));
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setChecking(false);
    }
  }

  async function pay() {
    setBusy(true);
    setError(null);
    const restMethod = gift ? rest : (method as 'CASH' | 'CARD_TERMINAL');
    const payments: SalePayment[] = [];
    if (gift) payments.push({ method: 'GIFT_CARD', amount: giftAmount, giftCardCode: code.trim() });
    if (due > 0) {
      payments.push(
        restMethod === 'CASH'
          ? { method: 'CASH', amount: due, tendered: tH ?? due }
          : { method: 'CARD_TERMINAL', amount: due, reference: reference.trim() || null },
      );
    }
    try {
      await onPay(payments);
    } catch (e) {
      // ما ندري هل وصلت العملية: إعادة المحاولة بنفس البيانات ترجع نفس النتيجة بدون خصم ثاني
      const unknownOutcome = gift && e instanceof ApiError && (e.status === 0 || e.status >= 500);
      setUncertain(unknownOutcome);
      if (unknownOutcome) {
        setError(t('ما وصلنا رد الخادم، فما ندري هل انخصم من البطاقة. اضغط «أعد المحاولة» بدون ما تغيّر شي: لو كانت العملية تمت بيرجع نفس الإيصال بدون خصم ثاني.', 'No reply from the server, so we can’t tell if the card was charged. Press “Retry” without changing anything: if it went through you’ll get the same receipt, with no second charge.'));
      } else if (e instanceof ApiError && e.code === 'GIFT_CARD_INSUFFICIENT') {
        const balance = (e.details as { balance?: number } | undefined)?.balance;
        if (card && typeof balance === 'number') setCard({ ...card, balance });
        setError(t('رصيد البطاقة تغيّر (يمكن استُخدمت من جهاز ثاني). راجع المبلغ الجديد وأكّد مرة ثانية.', 'The card balance changed (maybe used on another device). Check the new amount and confirm again.'));
      } else if (e instanceof ApiError && e.code === 'IDEMPOTENCY_MISMATCH') {
        setError(t('فيه عملية سابقة لهذي السلة انحفظت بمحتوى مختلف. راجع آخر الطلبات، وإذا تأكدت اضغط «إفراغ» وابدأ من جديد.', 'An earlier attempt for this cart was saved with different content. Check the latest orders; if needed press “Clear” and start again.'));
      } else {
        setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      }
      setBusy(false);
    }
  }

  const methodBtn = (m: 'CASH' | 'CARD_TERMINAL' | 'GIFT_CARD', text: string, disabled = false) => (
    <button
      key={m}
      type="button"
      role="radio"
      aria-checked={method === m}
      disabled={disabled || uncertain}
      onClick={() => {
        setMethod(m);
        setError(null);
      }}
      className={cx('h-12 rounded-xl border px-2 font-bold disabled:opacity-50', method === m ? 'border-primary bg-primary text-on-primary' : 'border-border')}
      data-testid={`method-${m}`}
    >
      {text}
    </button>
  );

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('الدفع', 'Payment')}>
      <p className="text-center text-3xl font-bold">
        <Money value={total} />
      </p>
      <div className="mt-4 grid grid-cols-3 gap-2" role="radiogroup" aria-label={t('طريقة الدفع', 'Payment method')}>
        {methodBtn('CASH', t('كاش', 'Cash'))}
        {methodBtn('CARD_TERMINAL', t('شبكة', 'Card'))}
        {methodBtn('GIFT_CARD', t('بطاقة هدية', 'Gift card'), !online)}
      </div>
      {!online && <p className="mt-2 text-xs font-semibold text-danger">{t('بطاقة الهدية تحتاج اتصال بالإنترنت للتحقق من الرصيد، فما تنقبل والجهاز بدون اتصال.', 'Gift cards need a connection to verify the balance, so they can’t be used offline.')}</p>}

      {gift && (
        <div className="mt-4 space-y-3">
          <Field label={t('رمز بطاقة الهدية', 'Gift card code')} htmlFor="gift-code">
            <div className="flex gap-2">
              <GiftCodeInput
                id="gift-code"
                value={code}
                onChange={(v) => {
                  setCode(v);
                  setCard(null);
                }}
                onEnter={lookup}
                testId="gift-code"
              />
              <Button variant="secondary" loading={checking} disabled={!code.trim() || uncertain || !online} onClick={lookup} data-testid="gift-check">
                {t('تحقق', 'Check')}
              </Button>
            </div>
          </Field>
          {card && (
            <div className="rounded-xl border border-border p-3 text-sm" data-testid="gift-card-info">
              <div className="flex items-center justify-between">
                <span>
                  {t('بطاقة', 'Card')} <bdi className="num">•••• {card.last4}</bdi>
                </span>
                {card.status === 'ACTIVE' ? <Badge tone="success">{t('فعّالة', 'Active')}</Badge> : <Badge tone="danger">{t('ملغاة', 'Cancelled')}</Badge>}
              </div>
              <div className="mt-1 flex justify-between">
                <span className="text-muted">{t('الرصيد', 'Balance')}</span>
                <span data-testid="gift-balance">
                  <Money value={card.balance} />
                </span>
              </div>
              {card.status === 'ACTIVE' && card.balance > 0 && (
                <div className="mt-1 flex justify-between font-bold">
                  <span>{t('يُخصم من البطاقة', 'Charged to card')}</span>
                  <Money value={giftAmount} />
                </div>
              )}
              {card.status === 'ACTIVE' && card.balance === 0 && <p className="mt-1 font-semibold text-danger">{t('رصيد البطاقة خلصان', 'The card balance is used up')}</p>}
            </div>
          )}
          {card && giftAmount > 0 && due > 0 && (
            <div>
              <p className="text-sm font-semibold">
                {t('الباقي على العميل: ', 'Remaining to pay: ')}
                <Money value={due} />
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('طريقة دفع الباقي', 'Pay the rest by')}>
                {(['CASH', 'CARD_TERMINAL'] as const).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={rest === m} disabled={uncertain} onClick={() => setRest(m)} className={cx('h-10 rounded-xl border text-sm font-bold', rest === m ? 'border-primary bg-primary text-on-primary' : 'border-border')} data-testid={`rest-${m}`}>
                    {m === 'CASH' ? t('كاش', 'Cash') : t('شبكة', 'Card')}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {due > 0 && (!gift || (card && giftAmount > 0)) &&
        (cashDue > 0 ? (
          <div className="mt-4 space-y-3">
            <Field label={t('المبلغ المستلم', 'Amount received')} htmlFor="tendered" error={tooLow ? t('المبلغ أقل من المطلوب', 'Less than due') : undefined}>
              <Input id="tendered" dir="ltr" inputMode="decimal" disabled={uncertain} value={tendered} onChange={(e) => setTendered(e.target.value)} placeholder={(due / 100).toFixed(2)} data-testid="tendered" />
            </Field>
            <div className="flex flex-wrap gap-2">
              {quick.map((q) => (
                <button key={q} type="button" disabled={uncertain} className="rounded-lg border border-border px-3 py-1.5 text-sm font-semibold" onClick={() => setTendered((q / 100).toFixed(2))}>
                  <Money value={q} compact />
                </button>
              ))}
            </div>
            {tH !== null && tH >= due && (
              <p className="rounded-xl bg-success-bg p-2 text-center font-bold text-success">
                {t('الباقي: ', 'Change: ')}
                <Money value={tH - due} />
              </p>
            )}
          </div>
        ) : (
          <div className="mt-4">
            <Field label={t('رقم العملية من جهاز الشبكة (اختياري)', 'Terminal reference (optional)')} htmlFor="ref">
              <Input id="ref" dir="ltr" disabled={uncertain} value={reference} onChange={(e) => setReference(e.target.value)} />
            </Field>
          </div>
        ))}
      {error && (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <Button className="mt-5 w-full" size="lg" loading={busy} disabled={tooLow || !ready} onClick={pay} data-testid="pay-confirm">
        {uncertain ? t('أعد المحاولة', 'Retry') : t('تأكيد الدفع', 'Confirm payment')}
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
          <GiftShiftLines shift={result} />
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
          <dl className="mt-2 space-y-1 text-sm">
            <GiftShiftLines shift={shift} />
          </dl>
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

/** بطاقات الهدايا في الوردية: البيع يدخل الدرج (إن كان نقدًا) لكنه ليس مبيعات؛ والرد النقدي لبطاقة ملغاة يخرج منه. */
function GiftShiftLines({ shift }: { shift: Shift }) {
  const { t } = useI18n();
  const label = useLabel();
  const sales = shift.giftCardSales ?? [];
  if (sales.length === 0 && !shift.giftCardCashRefunds) return null;
  return (
    <>
      {sales.map((g) => (
        <div key={g.method} className="flex justify-between text-muted" data-testid="shift-gift-sales">
          <dt>
            {t('بطاقات هدايا مباعة', 'Gift cards sold')} ({label('giftCardFunding', g.method)} × <Num>{g.count}</Num>)
          </dt>
          <dd>
            <Money value={g.amount} />
          </dd>
        </div>
      ))}
      {!!shift.giftCardCashRefunds && (
        <div className="flex justify-between text-muted">
          <dt>{t('رد نقدي لبطاقات ملغاة', 'Cash refunds for cancelled cards')}</dt>
          <dd>
            − <Money value={shift.giftCardCashRefunds} />
          </dd>
        </div>
      )}
    </>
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
