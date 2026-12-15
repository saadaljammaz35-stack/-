'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { computeOrderTotals, normalizeDigits, uuidv7, type ComputedTotals } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { brandStyle } from '@/lib/brand-color';
import { OptionsModal, type MenuProduct, type ModGroup, type Option } from '@/components/menu';
import { Prefs } from '@/components/prefs';
import { Alert, Button, ButtonLink, cx, ErrorState, Field, Input, Loading, Modal, Money, Num, Select, TestBadge } from '@/components/ui';
import { GiftCodeInput } from '@/components/gift-cards';

interface Store {
  nameAr: string;
  nameEn: string | null;
  brand: { primary?: string; secondary?: string } | null;
  businessType: string;
  showPoweredBy: boolean;
  vatRegistered: boolean;
  pricesIncludeVat: boolean;
  /** 1500 = 15% */
  vatRateBp: number;
  slug: string;
  branches: { id: string; nameAr: string; city: string | null; district: string | null; hours: { weekday: number; opensAt: string; closesAt: string; closed: boolean }[] }[];
  /** فيه موظف ظاهر للعملاء يقدّم خدمة قابلة للحجز */
  bookingEnabled: boolean;
}
interface StoreMenu {
  categories: { id: string; nameAr: string; nameEn: string | null }[];
  products: MenuProduct[];
  modifierGroups: ModGroup[];
}
interface Line {
  key: string;
  product: MenuProduct;
  variant: Option | null;
  mods: Option[];
  quantity: number;
}

export default function StorePage() {
  const { slug } = useParams<{ slug: string }>();
  const { t, locale } = useI18n();
  const router = useRouter();
  const store = useQuery<Store>({ queryKey: ['store', slug], queryFn: () => api(`/store/${slug}`), retry: false });
  const [branchId, setBranchId] = useState('');
  useEffect(() => {
    if (!branchId && store.data?.branches[0]) setBranchId(store.data.branches[0].id);
  }, [store.data, branchId]);
  const menu = useQuery<StoreMenu>({ queryKey: ['store-menu', slug, branchId], queryFn: () => api(`/store/${slug}/menu?branchId=${branchId}`), enabled: !!branchId });
  // الخدمات القابلة للحجز في الفرع: بطاقتها تفتح صفحة الحجز بدل السلة
  const booking = useQuery<{ services: { id: string }[] }>({
    queryKey: ['store-booking', slug, branchId],
    queryFn: () => api(`/store/${slug}/booking?branchId=${branchId}`),
    enabled: !!branchId && !!store.data?.bookingEnabled,
    retry: false,
  });
  const bookable = useMemo(() => new Set((booking.data?.services ?? []).map((x) => x.id)), [booking.data]);

  const [lines, setLines] = useState<Line[]>([]);
  const [picking, setPicking] = useState<MenuProduct | null>(null);
  const [checkout, setCheckout] = useState(false);
  const [category, setCategory] = useState('ALL');

  const name = (o: { nameAr: string; nameEn: string | null }) => (locale === 'ar' ? o.nameAr : o.nameEn ?? o.nameAr);
  const unit = (l: Line) => l.product.price + (l.variant?.priceDelta ?? 0) + l.mods.reduce((s, m) => s + m.priceDelta, 0);
  const subtotal = lines.reduce((s, l) => s + unit(l) * l.quantity, 0);
  const count = lines.reduce((s, l) => s + l.quantity, 0);
  // نفس حساب الخادم (الحزمة المشتركة): الإجمالي هنا هو المبلغ المطلوب بالضبط
  const totals = useMemo<ComputedTotals | null>(() => {
    const st = store.data;
    if (!st || lines.length === 0) return null;
    return computeOrderTotals(
      lines.map((l) => ({
        lineId: l.key,
        productId: l.product.id,
        variantId: l.variant?.id ?? null,
        nameAr: l.product.nameAr,
        unitPrice: l.product.price + (l.variant?.priceDelta ?? 0),
        quantity: l.quantity,
        modifiers: l.mods.map((m) => ({ optionId: m.id, nameAr: m.nameAr, priceDelta: m.priceDelta })),
      })),
      { vatRegistered: st.vatRegistered, pricesIncludeVat: st.pricesIncludeVat, rateBp: st.vatRateBp ?? 0 },
      null,
    );
  }, [lines, store.data]);

  function add(p: MenuProduct, v: Option | null, mods: Option[]) {
    const key = `${p.id}:${v?.id ?? ''}:${mods.map((m) => m.id).sort().join(',')}`;
    setLines((ls) => (ls.some((l) => l.key === key) ? ls.map((l) => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l)) : [...ls, { key, product: p, variant: v, mods, quantity: 1 }]));
  }

  const style = useMemo(() => brandStyle(store.data?.brand), [store.data]);

  if (store.isPending) return <Loading />;
  if (store.isError) return <ErrorState error={store.error} />;
  const s = store.data;
  const products = (menu.data?.products ?? []).filter((p) => category === 'ALL' || p.categoryId === category);

  return (
    <div style={style} className="min-h-dvh bg-bg pb-28">
      <header className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <h1 className="text-lg font-bold">{name(s)}</h1>
          <Prefs compact />
        </div>
      </header>
      <main className="mx-auto max-w-5xl space-y-4 px-4 py-4">
        {s.branches.length > 1 && (
          <Field label={t('اختر الفرع', 'Choose a branch')} htmlFor="branch">
            <Select
              id="branch"
              value={branchId}
              onChange={(e) => {
                setBranchId(e.target.value);
                setLines([]);
              }}
            >
              {s.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nameAr}
                  {b.district ? ` — ${b.district}` : ''}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {s.bookingEnabled && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary bg-primary/5 p-4">
            <div>
              <p className="font-bold">{t('احجز موعدك أونلاين', 'Book your appointment online')}</p>
              <p className="text-sm text-muted">{t('اختر الخدمة والموظف والوقت المناسب لك، والدفع في المحل.', 'Choose the service, staff member and time that suit you; pay at the business.')}</p>
            </div>
            <ButtonLink href={`/store/${s.slug}/book${branchId ? `?branchId=${branchId}` : ''}`} data-testid="store-book">
              {t('احجز موعد', 'Book an appointment')}
            </ButtonLink>
          </div>
        )}
        {menu.isPending ? (
          <Loading />
        ) : menu.isError ? (
          <ErrorState error={menu.error} onRetry={() => menu.refetch()} />
        ) : (
          <>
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
                  {name(c)}
                </button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {products.map((p) =>
                bookable.has(p.id) ? (
                  <Link
                    key={p.id}
                    href={`/store/${s.slug}/book?branchId=${branchId}&serviceId=${p.id}`}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4 text-start hover:border-primary"
                    data-testid="store-service"
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold">{name(p)}</span>
                      <Money value={p.price} className="text-sm text-muted" />
                    </span>
                    <span className="shrink-0 rounded-full bg-primary px-3 py-1.5 text-sm font-semibold text-on-primary">{t('احجز', 'Book')}</span>
                  </Link>
                ) : (
                  <button
                    key={p.id}
                    type="button"
                    className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4 text-start hover:border-primary"
                    onClick={() => (p.variants.length || p.modifierGroupIds.length ? setPicking(p) : add(p, null, []))}
                    data-testid="store-product"
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold">{name(p)}</span>
                      <Money value={p.price} className="text-sm text-muted" />
                    </span>
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-lg text-on-primary" aria-hidden>
                      +
                    </span>
                  </button>
                ),
              )}
            </div>
          </>
        )}
        {s.showPoweredBy && <p className="pt-6 text-center text-xs text-muted">{t('المتجر مقدم من تسنّد', 'Powered by TASANAD')}</p>}
      </main>

      {count > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface p-3">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
            <span className="text-sm">
              <Num>{count}</Num> {t('صنف', 'items')} · <Money value={totals?.total ?? subtotal} className="font-bold" />
            </span>
            <Button size="lg" onClick={() => setCheckout(true)} data-testid="store-checkout">
              {t('أكمل الطلب', 'Checkout')}
            </Button>
          </div>
        </div>
      )}

      {picking && menu.data && (
        <OptionsModal
          product={picking}
          groups={menu.data.modifierGroups.filter((g) => picking.modifierGroupIds.includes(g.id))}
          onClose={() => setPicking(null)}
          onAdd={(v, mods) => {
            add(picking, v, mods);
            setPicking(null);
          }}
        />
      )}
      {checkout && (
        <CheckoutModal
          slug={s.slug}
          branchId={branchId}
          lines={lines}
          unit={unit}
          subtotal={subtotal}
          totals={totals}
          pricesIncludeVat={s.pricesIncludeVat}
          setLines={setLines}
          onClose={() => setCheckout(false)}
          onPlaced={(r) => {
            const track = `/track/${r.trackingToken}`;
            if (r.paymentRedirectUrl) {
              const url = new URL(r.paymentRedirectUrl, window.location.origin);
              if (url.origin === window.location.origin) url.searchParams.set('return', track);
              window.location.assign(url.toString());
            } else router.push(track);
          }}
        />
      )}
    </div>
  );
}

function CheckoutModal({
  slug,
  branchId,
  lines,
  unit,
  subtotal,
  totals,
  pricesIncludeVat,
  setLines,
  onClose,
  onPlaced,
}: {
  slug: string;
  branchId: string;
  lines: Line[];
  unit: (l: Line) => number;
  subtotal: number;
  totals: ComputedTotals | null;
  pricesIncludeVat: boolean;
  setLines: (f: (ls: Line[]) => Line[]) => void;
  onClose: () => void;
  onPlaced: (r: { trackingToken: string; paymentRedirectUrl: string | null }) => void;
}) {
  const { t, locale } = useI18n();
  const [custName, setCustName] = useState('');
  const [phone, setPhone] = useState('');
  const [fulfillment, setFulfillment] = useState<'TAKEAWAY' | 'CAR_PICKUP'>('TAKEAWAY');
  const [car, setCar] = useState({ model: '', color: '', plate: '' });
  const [method, setMethod] = useState<'ONLINE_GATEWAY' | 'PAY_AT_PICKUP'>('ONLINE_GATEWAY');
  const [notes, setNotes] = useState('');
  // بطاقة الهدية: تُفحص قبل الطلب، والخصم الفعلي يتم في الخادم لحظة إرسال الطلب
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftCode, setGiftCode] = useState('');
  const [gift, setGift] = useState<{ last4: string; balance: number } | null>(null);
  const [giftChecking, setGiftChecking] = useState(false);
  const [giftError, setGiftError] = useState<string | null>(null);
  const [id] = useState(() => uuidv7());
  const total = totals?.total ?? subtotal;
  const giftAmount = gift ? Math.min(gift.balance, total) : 0;
  const due = total - giftAmount;
  const giftCovers = !!gift && giftAmount > 0 && due === 0;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const phoneOk = /^0?5\d{8}$/.test(normalizeDigits(phone.replace(/[\s-]/g, '')));
  const carOk = fulfillment !== 'CAR_PICKUP' || car.color.trim() || car.plate.trim();
  const valid = custName.trim().length >= 2 && phoneOk && carOk && lines.length > 0 && (!gift || giftAmount > 0);

  async function checkGift() {
    if (!giftCode.trim()) return;
    setGiftChecking(true);
    setGiftError(null);
    setGift(null);
    try {
      setGift(await api<{ last4: string; balance: number }>(`/store/${slug}/gift-cards/check`, { body: { code: giftCode.trim() } }));
    } catch (e) {
      setGiftError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setGiftChecking(false);
    }
  }

  async function place() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ trackingToken: string; paymentRedirectUrl: string | null }>(`/store/${slug}/orders`, {
        body: {
          id,
          branchId,
          fulfillment,
          lines: lines.map((l) => ({ lineId: uuidv7(), productId: l.product.id, variantId: l.variant?.id ?? null, quantity: l.quantity, modifierOptionIds: l.mods.map((m) => m.id) })),
          customer: { name: custName.trim(), phone: normalizeDigits(phone.replace(/[\s-]/g, '')) },
          carInfo: fulfillment === 'CAR_PICKUP' ? { model: car.model.trim() || undefined, color: car.color.trim() || undefined, plate: car.plate.trim() || undefined } : null,
          notes: notes.trim() || null,
          paymentMethod: giftCovers ? 'GIFT_CARD' : method,
          giftCard: gift && giftAmount > 0 ? { code: giftCode.trim(), amount: giftAmount } : null,
        },
      });
      onPlaced(r);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'GIFT_CARD_INSUFFICIENT') {
        const balance = (e.details as { balance?: number } | undefined)?.balance;
        if (gift && typeof balance === 'number') setGift({ ...gift, balance });
      }
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('طلبك', 'Your order')}>
      <ul className="divide-y divide-border">
        {lines.map((l) => (
          <li key={l.key} className="flex items-center justify-between gap-3 py-2 text-sm">
            <div className="min-w-0">
              <p className="font-semibold">{locale === 'ar' ? l.product.nameAr : l.product.nameEn ?? l.product.nameAr}</p>
              {(l.variant || l.mods.length > 0) && <p className="text-xs text-muted">{[l.variant?.nameAr, ...l.mods.map((m) => m.nameAr)].filter(Boolean).join('، ')}</p>}
            </div>
            <div className="flex items-center gap-2">
              <button type="button" className="size-7 rounded-lg border border-border" aria-label="−" onClick={() => setLines((ls) => ls.flatMap((x) => (x.key === l.key ? (x.quantity > 1 ? [{ ...x, quantity: x.quantity - 1 }] : []) : [x])))}>
                −
              </button>
              <Num className="w-5 text-center">{l.quantity}</Num>
              <button type="button" className="size-7 rounded-lg border border-border" aria-label="+" onClick={() => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, quantity: x.quantity + 1 } : x)))}>
                +
              </button>
              <Money value={unit(l) * l.quantity} className="w-24 text-end" />
            </div>
          </li>
        ))}
      </ul>
      <dl className="mt-2 space-y-1 text-sm">
        {totals && totals.vat > 0 && (
          <div className="flex justify-between text-muted">
            <dt>{pricesIncludeVat ? t('منها ضريبة القيمة المضافة', 'Includes VAT') : t('ضريبة القيمة المضافة', 'VAT')}</dt>
            <dd>
              <Money value={totals.vat} />
            </dd>
          </div>
        )}
        <div className="flex justify-between text-base font-bold">
          <dt>{t('الإجمالي', 'Total')}</dt>
          <dd data-testid="checkout-total">
            <Money value={total} />
          </dd>
        </div>
        {gift && giftAmount > 0 && (
          <>
            <div className="flex justify-between text-success">
              <dt>
                {t('بطاقة الهدية', 'Gift card')} <bdi className="num">•••• {gift.last4}</bdi>
              </dt>
              <dd>
                − <Money value={giftAmount} />
              </dd>
            </div>
            <div className="flex justify-between font-bold">
              <dt>{t('المتبقي عليك', 'Left to pay')}</dt>
              <dd data-testid="checkout-due">
                <Money value={due} />
              </dd>
            </div>
          </>
        )}
      </dl>

      <div className="mt-4 space-y-3">
        <Field label={t('الاسم', 'Name')} htmlFor="cn">
          <Input id="cn" value={custName} onChange={(e) => setCustName(e.target.value)} autoComplete="name" data-testid="cust-name" />
        </Field>
        <Field label={t('رقم الجوال', 'Mobile number')} htmlFor="cp" error={phone && !phoneOk ? t('اكتب رقم جوال سعودي مثل 05xxxxxxxx', 'Enter a Saudi mobile like 05xxxxxxxx') : undefined}>
          <Input id="cp" dir="ltr" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} data-testid="cust-phone" />
        </Field>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('طريقة الاستلام', 'Pickup method')}>
          {(['TAKEAWAY', 'CAR_PICKUP'] as const).map((f) => (
            <button key={f} type="button" role="radio" aria-checked={fulfillment === f} onClick={() => setFulfillment(f)} className={cx('h-11 rounded-xl border text-sm font-semibold', fulfillment === f ? 'border-primary bg-primary text-on-primary' : 'border-border')}>
              {f === 'TAKEAWAY' ? t('استلام من الفرع', 'Pick up in store') : t('استلام بالسيارة', 'Car pickup')}
            </button>
          ))}
        </div>
        {fulfillment === 'CAR_PICKUP' && (
          <div className="grid grid-cols-3 gap-2">
            <Input aria-label={t('نوع السيارة', 'Car model')} placeholder={t('النوع', 'Model')} value={car.model} onChange={(e) => setCar({ ...car, model: e.target.value })} />
            <Input aria-label={t('اللون', 'Color')} placeholder={t('اللون', 'Color')} value={car.color} onChange={(e) => setCar({ ...car, color: e.target.value })} />
            <Input aria-label={t('اللوحة', 'Plate')} placeholder={t('اللوحة', 'Plate')} value={car.plate} onChange={(e) => setCar({ ...car, plate: e.target.value })} />
          </div>
        )}
        <Field label={t('ملاحظات (اختياري)', 'Notes (optional)')} htmlFor="nt">
          <Input id="nt" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} />
        </Field>
        <div className="rounded-xl border border-border p-3">
          {!giftOpen && !gift ? (
            <button type="button" className="text-sm font-semibold underline" onClick={() => setGiftOpen(true)} data-testid="gift-toggle">
              {t('عندك بطاقة هدية؟', 'Have a gift card?')}
            </button>
          ) : gift ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="gift-applied">
              <span>
                {t('بطاقة', 'Card')} <bdi className="num">•••• {gift.last4}</bdi> · {t('الرصيد ', 'Balance ')}
                <Money value={gift.balance} />
              </span>
              <button
                type="button"
                className="text-xs font-semibold underline"
                onClick={() => {
                  setGift(null);
                  setGiftCode('');
                }}
              >
                {t('إزالة البطاقة', 'Remove card')}
              </button>
              {gift.balance === 0 && <p className="w-full text-xs font-semibold text-danger">{t('رصيد البطاقة خلصان.', 'This card has no balance left.')}</p>}
            </div>
          ) : (
            <Field label={t('رمز بطاقة الهدية', 'Gift card code')} htmlFor="gift-code" error={giftError ?? undefined}>
              <div className="flex gap-2">
                <GiftCodeInput id="gift-code" value={giftCode} onChange={setGiftCode} onEnter={checkGift} testId="store-gift-code" />
                <Button variant="secondary" loading={giftChecking} disabled={!giftCode.trim()} onClick={checkGift} data-testid="store-gift-apply">
                  {t('تطبيق', 'Apply')}
                </Button>
              </div>
            </Field>
          )}
        </div>
        {giftCovers ? (
          <Alert tone="success">{t('بطاقة الهدية تغطي الطلب كامل، ما يحتاج تدفع شي ثاني.', 'Your gift card covers the whole order — nothing else to pay.')}</Alert>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('طريقة الدفع', 'Payment method')}>
              {(['ONLINE_GATEWAY', 'PAY_AT_PICKUP'] as const).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)} className={cx('h-11 rounded-xl border text-sm font-semibold', method === m ? 'border-primary bg-primary text-on-primary' : 'border-border')} data-testid={`pay-${m}`}>
                  {m === 'ONLINE_GATEWAY' ? t('ادفع الآن', 'Pay now') : t('ادفع عند الاستلام', 'Pay at pickup')}
                </button>
              ))}
            </div>
            {method === 'ONLINE_GATEWAY' && <TestBadge>{t('الدفع الإلكتروني حاليًا عبر بوابة تجريبية', 'Online payment currently uses a test gateway')}</TestBadge>}
          </>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" size="lg" loading={busy} disabled={!valid} onClick={place} data-testid="place-order">
          {t('أرسل الطلب', 'Place order')}
        </Button>
      </div>
    </Modal>
  );
}
