'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { GIFT_CARD_DESIGN_KEYS, GIFT_CARD_DESIGNS, GIFT_CARD_LIMITS, normalizeDigits, parseSarToHalalas, uuidv7, type GiftCardDesign } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useCan, usePublicConfig } from '@/lib/session';
import { Alert, Button, cx, Field, Input, Modal, Money, Select, Textarea } from './ui';

/**
 * تصاميم بطاقات الهدايا: ألوان ثابتة (تشبه بطاقة مطبوعة) ورموز مرسومة بسيطة.
 * لا شعارات رسمية ولا رموز وطنية محمية؛ ألوان وأنماط عامة فقط.
 */
const THEMES: Record<GiftCardDesign, { bg: string; fg: string; accent: string }> = {
  CLASSIC: { bg: 'linear-gradient(135deg,#501D2D 0%,#3A1420 100%)', fg: '#FAF8F4', accent: '#FF692E' },
  RAMADAN: { bg: 'linear-gradient(160deg,#1B2A4E 0%,#0E1630 100%)', fg: '#FAF8F4', accent: '#E9C46A' },
  EID_FITR: { bg: 'linear-gradient(135deg,#FF7A45 0%,#FF692E 100%)', fg: '#211D1B', accent: '#501D2D' },
  EID_ADHA: { bg: 'linear-gradient(135deg,#0F4C4A 0%,#0B3534 100%)', fg: '#FAF8F4', accent: '#EADCC8' },
  NATIONAL_DAY: { bg: 'linear-gradient(135deg,#006C35 0%,#004F27 100%)', fg: '#FFFFFF', accent: '#D8F0E2' },
  FOUNDING_DAY: { bg: 'linear-gradient(135deg,#7A5230 0%,#5B3A1F 100%)', fg: '#F6EADB', accent: '#EADCC8' },
  GRADUATION: { bg: 'linear-gradient(135deg,#211D1B 0%,#3A322E 100%)', fg: '#FAF8F4', accent: '#FF692E' },
  WEDDING: { bg: 'linear-gradient(135deg,#FAF8F4 0%,#EADCC8 100%)', fg: '#501D2D', accent: '#9C7A43' },
  BIRTHDAY: { bg: 'linear-gradient(135deg,#EADCC8 0%,#F6C7A6 100%)', fg: '#211D1B', accent: '#C2410C' },
  PERSONAL: { bg: 'linear-gradient(135deg,#8E3A52 0%,#501D2D 100%)', fg: '#FAF8F4', accent: '#EADCC8' },
};

function Motif({ design, color }: { design: GiftCardDesign; color: string }) {
  const common = { fill: 'none', stroke: color, strokeWidth: 3, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (design) {
    case 'RAMADAN':
      return (
        <svg viewBox="0 0 100 100" aria-hidden className="size-full">
          <path d="M62 18a30 30 0 1 0 20 52A26 26 0 1 1 62 18z" fill={color} />
          <path d="M30 22l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill={color} />
          <path d="M18 52l1.5 3.5 3.5 1.5-3.5 1.5-1.5 3.5-1.5-3.5-3.5-1.5 3.5-1.5z" fill={color} />
        </svg>
      );
    case 'EID_FITR':
    case 'EID_ADHA':
      // نجمة ثمانية (نمط هندسي)
      return (
        <svg viewBox="0 0 100 100" aria-hidden className="size-full">
          <g {...common}>
            <rect x="26" y="26" width="48" height="48" />
            <rect x="26" y="26" width="48" height="48" transform="rotate(45 50 50)" />
            <circle cx="50" cy="50" r="9" />
          </g>
        </svg>
      );
    case 'NATIONAL_DAY':
      return (
        <svg viewBox="0 0 100 100" aria-hidden className="size-full">
          <g {...common}>
            <path d="M15 70h70M15 82h70" />
            <path d="M50 18l8 14 16 2-12 11 3 16-15-8-15 8 3-16-12-11 16-2z" />
          </g>
        </svg>
      );
    case 'FOUNDING_DAY':
      // مثلثات العمارة النجدية
      return (
        <svg viewBox="0 0 100 100" aria-hidden className="size-full">
          <g fill={color}>
            {[10, 32, 54, 76].map((x) => (
              <path key={x} d={`M${x} 40l8-14 8 14z`} />
            ))}
            {[21, 43, 65].map((x) => (
              <path key={x} d={`M${x} 62l8-14 8 14z`} opacity={0.7} />
            ))}
          </g>
          <path d="M8 74h84" stroke={color} strokeWidth={3} />
        </svg>
      );
    case 'GRADUATION':
      return (
        <svg viewBox="0 0 100 100" aria-hidden className="size-full">
          <g {...common}>
            <path d="M10 42l40-18 40 18-40 18z" />
            <path d="M28 51v16c0 6 10 11 22 11s22-5 22-11V51" />
            <path d="M84 45v20" />
          </g>
        </svg>
      );
    case 'WEDDING':
      return (
        <svg viewBox="0 0 100 100" aria-hidden className="size-full">
          <g {...common}>
            <circle cx="40" cy="56" r="20" />
            <circle cx="62" cy="56" r="20" />
            <path d="M54 22l6 8 6-8" />
          </g>
        </svg>
      );
    case 'BIRTHDAY':
      return (
        <svg viewBox="0 0 100 100" aria-hidden className="size-full">
          <g {...common}>
            <ellipse cx="38" cy="38" rx="14" ry="17" />
            <ellipse cx="66" cy="32" rx="13" ry="16" />
            <path d="M38 55c-2 10 4 18 0 30M66 48c2 10-4 18 0 34" />
          </g>
        </svg>
      );
    case 'PERSONAL':
      return (
        <svg viewBox="0 0 100 100" aria-hidden className="size-full">
          <path d="M50 80S18 60 18 38c0-10 8-18 17-18 7 0 12 4 15 9 3-5 8-9 15-9 9 0 17 8 17 18 0 22-32 42-32 42z" fill="none" stroke={color} strokeWidth={3} strokeLinejoin="round" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 100 100" aria-hidden className="size-full">
          <g {...common}>
            <rect x="18" y="38" width="64" height="44" rx="4" />
            <path d="M14 30h72v12H14zM50 30v52" />
            <path d="M50 30c-6-12-22-14-22-4 0 5 10 4 22 4M50 30c6-12 22-14 22-4 0 5-10 4-22 4" />
          </g>
        </svg>
      );
  }
}

/** بطاقة الهدية كما يراها العميل. */
export function GiftCardArt({
  design,
  storeName,
  amount,
  last4,
  recipientName,
  cancelled,
  size = 'md',
}: {
  design: GiftCardDesign;
  storeName: string;
  amount: number | null;
  last4?: string | null;
  recipientName?: string | null;
  cancelled?: boolean;
  size?: 'sm' | 'md';
}) {
  const { t, locale } = useI18n();
  const th = THEMES[design] ?? THEMES.CLASSIC;
  const name = GIFT_CARD_DESIGNS[design] ?? GIFT_CARD_DESIGNS.CLASSIC;
  return (
    <div
      className={cx('relative aspect-[1.586/1] w-full overflow-hidden rounded-2xl shadow-sm', size === 'sm' ? 'p-2.5' : 'p-5', cancelled && 'grayscale')}
      style={{ background: th.bg, color: th.fg }}
      data-testid="gift-art"
    >
      <div className={cx('absolute opacity-90', size === 'sm' ? 'inset-0 m-auto size-8' : 'end-3 top-3 size-20')}>
        <Motif design={design} color={th.accent} />
      </div>
      {size === 'sm' ? null : (
        <div className="flex h-full flex-col justify-between">
          <div className="max-w-[70%]">
            <p className="truncate text-sm font-bold">{storeName}</p>
            <p className="text-xs opacity-80">{t('بطاقة هدية', 'Gift card')} · {locale === 'ar' ? name.ar : name.en}</p>
          </div>
          <div>
            {recipientName && (
              <p className="mb-1 truncate text-sm">
                {t('إلى: ', 'To: ')}
                {recipientName}
              </p>
            )}
            <div className="flex items-end justify-between gap-3">
              <p className="text-3xl font-bold">{amount == null ? '—' : <Money value={amount} />}</p>
              {last4 && (
                <bdi className="num text-sm tracking-widest opacity-90" dir="ltr">
                  •••• {last4}
                </bdi>
              )}
            </div>
          </div>
        </div>
      )}
      {cancelled && (
        <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 -rotate-6 bg-danger py-1 text-center text-sm font-bold text-white">
          {t('ملغاة', 'Cancelled')}
        </span>
      )}
    </div>
  );
}

/** زر نسخ مع تأكيد مرئي. */
export function CopyButton({ value, label, testId }: { value: string; label: ReactNode; testId?: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      setTimeout(() => setDone(false), 2000);
    } catch {
      // المتصفح منع الوصول للحافظة: النص ظاهر ويقدر المستخدم ينسخه يدويًا
      setDone(false);
    }
  }
  return (
    <Button type="button" size="sm" variant="secondary" onClick={copy} data-testid={testId}>
      {done ? t('تم النسخ', 'Copied') : label}
    </Button>
  );
}

/** منطقة طباعة: تُضاف مباشرة تحت body وتظهر في الطباعة فقط (globals.css). */
export function PrintArea({ children }: { children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => setEl(document.body), []);
  if (!el) return null;
  return createPortal(
    <div data-print-area className="hidden bg-white p-6 text-black print:block">
      {children}
    </div>,
    el,
  );
}

/** رابط مشاركة واتساب (يفتح تطبيق المستخدم برسالة جاهزة؛ الإرسال يتم من جواله هو). */
export function whatsappShareUrl(text: string, phone?: string | null): string {
  const digits = phone ? normalizeDigits(phone).replace(/\D/g, '') : '';
  const m = /^(?:966|0)?(5\d{8})$/.exec(digits);
  return `https://wa.me/${m ? `966${m[1]}` : ''}?text=${encodeURIComponent(text)}`;
}

export function giftShareText(o: { sender?: string | null; store: string; amount: string; link: string; locale: 'ar' | 'en' }): string {
  return o.locale === 'ar'
    ? `${o.sender ? `${o.sender} أهداك` : 'وصلتك'} بطاقة هدية من ${o.store} بقيمة ${o.amount}.\nافتح بطاقتك: ${o.link}`
    : `${o.sender ? `${o.sender} sent you` : 'You received'} a ${o.amount} gift card from ${o.store}.\nOpen your card: ${o.link}`;
}

/** صف بطاقة كما يرجعه الخادم (القائمة والتفاصيل). */
export interface GiftCardRow {
  id: string;
  last4: string;
  initialAmount: number;
  balance: number;
  status: 'ACTIVE' | 'CANCELLED';
  source: 'SOLD' | 'COMPLIMENTARY';
  design: GiftCardDesign;
  senderName: string | null;
  recipientName: string | null;
  recipientPhone: string | null;
  message: string | null;
  sendAt: string | null;
  branchId: string | null;
  branchName: string | null;
  issuedBy: string | null;
  codeReplacedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
}
export interface IssuedCard {
  id: string;
  last4: string;
  initialAmount: number;
  balance: number;
  design: GiftCardDesign;
  senderName: string | null;
  recipientName: string | null;
  recipientPhone: string | null;
  sendAt: string | null;
  branchName: string | null;
  createdAt: string;
  code: string | null;
  link: string | null;
  change: number;
  replayed: boolean;
}

function sarInput(v: string): number | null {
  if (!v.trim()) return null;
  try {
    return parseSarToHalalas(v);
  } catch {
    return null;
  }
}

const PHONE = /^(?:\+?966|00966)?0?5\d{8}$/;
function phoneOk(v: string) {
  return PHONE.test(normalizeDigits(v).replace(/[\s\-()]/g, ''));
}

/** قيمة datetime-local الحالية بتوقيت الجهاز (للحد الأدنى في الحقل). */
function localInputValue(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

type Funding = 'CASH' | 'CARD_TERMINAL' | 'BANK_TRANSFER' | 'COMPLIMENTARY';

/**
 * بيع أو إهداء بطاقة هدية (من نقطة البيع أو من لوحة التاجر).
 * رقم العملية ثابت طوال فتح النافذة: إعادة الإرسال بعد انقطاع لا تصدر بطاقة ثانية.
 */
export function SellGiftCardModal({
  branches,
  defaultBranchId,
  storeName,
  allowBankTransfer,
  onClose,
  onIssued,
}: {
  branches: { id: string; nameAr: string }[];
  defaultBranchId: string;
  storeName: string;
  allowBankTransfer?: boolean;
  onClose: () => void;
  onIssued?: (card: IssuedCard) => void;
}) {
  const { t, locale } = useI18n();
  const label = useLabel();
  const can = useCan();
  const cfg = usePublicConfig();
  const [id] = useState(() => uuidv7());
  const [branchId, setBranchId] = useState(defaultBranchId);
  const [amountStr, setAmountStr] = useState('100');
  const [design, setDesign] = useState<GiftCardDesign>('CLASSIC');
  const [senderName, setSenderName] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [message, setMessage] = useState('');
  const [delivery, setDelivery] = useState<'NONE' | 'NOW' | 'LATER'>('NONE');
  const [sendAtLocal, setSendAtLocal] = useState('');
  const [method, setMethod] = useState<Funding>('CASH');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IssuedCard | null>(null);

  const amount = sarInput(amountStr);
  const amountOk = amount !== null && amount >= GIFT_CARD_LIMITS.min && amount <= GIFT_CARD_LIMITS.max;
  const tH = sarInput(tendered);
  const tooLow = method === 'CASH' && amount !== null && tH !== null && tH < amount;
  const needPhone = delivery !== 'NONE';
  const phoneValid = !recipientPhone.trim() || phoneOk(recipientPhone);
  const sendAt = delivery === 'LATER' && sendAtLocal ? new Date(sendAtLocal) : null;
  const sendAtOk = delivery !== 'LATER' || (sendAt !== null && !Number.isNaN(sendAt.getTime()) && sendAt.getTime() > Date.now() && sendAt.getTime() < Date.now() + 365 * 86400_000);
  const valid = amountOk && !tooLow && phoneValid && (!needPhone || recipientPhone.trim()) && sendAtOk && !!branchId;
  const methods: Funding[] = ['CASH', 'CARD_TERMINAL', ...(allowBankTransfer ? (['BANK_TRANSFER'] as const) : []), ...(can('giftcards.manage') ? (['COMPLIMENTARY'] as const) : [])];

  async function issue() {
    if (!valid || amount === null) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<IssuedCard>('/gift-cards', {
        body: {
          id,
          branchId,
          amount,
          design,
          senderName: senderName.trim() || null,
          recipientName: recipientName.trim() || null,
          recipientPhone: recipientPhone.trim() ? normalizeDigits(recipientPhone.trim()) : null,
          message: message.trim() || null,
          sendAt: delivery === 'NOW' ? new Date().toISOString() : delivery === 'LATER' && sendAt ? sendAt.toISOString() : null,
          payment: { method, tendered: method === 'CASH' ? tH ?? amount : null, reference: method === 'CARD_TERMINAL' || method === 'BANK_TRANSFER' ? reference.trim() || null : null },
        },
      });
      setResult(r);
      onIssued?.(r);
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) {
        setError(t('انقطع الاتصال قبل ما يوصلنا الرد. اضغط «أصدر البطاقة» مرة ثانية بنفس البيانات: ما بتنصدر بطاقة مكررة.', 'The connection dropped before we got a reply. Press “Issue card” again with the same details — no duplicate card will be issued.'));
      } else setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setBusy(false);
    }
  }

  if (result) return <IssuedView card={result} storeName={storeName} method={method} onClose={onClose} />;

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('بطاقة هدية جديدة', 'New gift card')} wide>
      <div className="grid gap-5 sm:grid-cols-[1fr_1.1fr]">
        <div className="space-y-3">
          <GiftCardArt design={design} storeName={storeName} amount={amountOk ? amount : null} recipientName={recipientName.trim() || null} />
          <p className="text-xs text-muted">{t('الرصيد يُستخدم في كل فروع المنشأة، ويقبل الاستخدام على أكثر من مرة حتى يخلص.', 'Usable in every branch of the business, across several purchases until the balance runs out.')}</p>
        </div>
        <div className="space-y-4">
          {branches.length > 1 && (
            <Field label={t('الفرع المُصدِر', 'Issuing branch')} htmlFor="gc-branch">
              <Select id="gc-branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field
            label={t('المبلغ (ر.س)', 'Amount (SAR)')}
            htmlFor="gc-amount"
            error={amountStr && !amountOk ? t('المبلغ بين ١ و٥٬٠٠٠ ريال', 'Between 1 and 5,000 SAR') : undefined}
          >
            <div className="flex flex-wrap gap-2">
              {GIFT_CARD_LIMITS.presets.map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={amount === p}
                  onClick={() => setAmountStr(String(p / 100))}
                  className={cx('h-10 rounded-xl border px-3 text-sm font-semibold', amount === p ? 'border-primary bg-primary text-on-primary' : 'border-border')}
                >
                  <Money value={p} compact />
                </button>
              ))}
              <Input id="gc-amount" dir="ltr" inputMode="decimal" className="w-28" value={amountStr} onChange={(e) => setAmountStr(e.target.value)} data-testid="gc-amount" aria-invalid={!!amountStr && !amountOk} />
            </div>
          </Field>
          <fieldset>
            <legend className="mb-1.5 text-sm font-semibold">{t('التصميم والمناسبة', 'Design & occasion')}</legend>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5" role="radiogroup" aria-label={t('التصميم', 'Design')}>
              {GIFT_CARD_DESIGN_KEYS.map((d) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={design === d}
                  onClick={() => setDesign(d)}
                  className={cx('flex flex-col gap-1 rounded-xl p-1 text-center', design === d ? 'bg-primary/5 ring-2 ring-primary' : 'ring-1 ring-border')}
                  data-testid={`gc-design-${d}`}
                >
                  <GiftCardArt design={d} storeName={storeName} amount={null} size="sm" />
                  <span className={cx('text-[11px] leading-tight', design === d ? 'font-bold' : 'text-muted')}>
                    {locale === 'ar' ? GIFT_CARD_DESIGNS[d].ar : GIFT_CARD_DESIGNS[d].en}
                  </span>
                </button>
              ))}
            </div>
          </fieldset>
        </div>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <Field label={t('من (اسم المُهدي)', 'From (sender)')} htmlFor="gc-from">
          <Input id="gc-from" maxLength={60} value={senderName} onChange={(e) => setSenderName(e.target.value)} data-testid="gc-sender" />
        </Field>
        <Field label={t('إلى (اسم المستلم)', 'To (recipient)')} htmlFor="gc-to">
          <Input id="gc-to" maxLength={60} value={recipientName} onChange={(e) => setRecipientName(e.target.value)} data-testid="gc-recipient" />
        </Field>
        <div className="sm:col-span-2">
          <Field label={t('رسالة شخصية (اختياري)', 'Personal message (optional)')} htmlFor="gc-msg" hint={`${message.length}/300`}>
            <Textarea id="gc-msg" rows={2} maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} data-testid="gc-message" />
          </Field>
        </div>
      </div>

      <fieldset className="mt-4">
        <legend className="mb-1.5 text-sm font-semibold">{t('إرسال البطاقة للمستلم', 'Deliver the card')}</legend>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t('إرسال البطاقة للمستلم', 'Deliver the card')}>
          {(['NONE', 'NOW', 'LATER'] as const).map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={delivery === d}
              onClick={() => setDelivery(d)}
              className={cx('min-h-11 rounded-xl border px-2 text-sm font-semibold', delivery === d ? 'border-primary bg-primary text-on-primary' : 'border-border')}
              data-testid={`gc-delivery-${d}`}
            >
              {d === 'NONE' ? t('أسلّمها بنفسي', 'I’ll hand it over') : d === 'NOW' ? t('أرسلها الحين', 'Send now') : t('جدولة الإرسال', 'Schedule')}
            </button>
          ))}
        </div>
        {(needPhone || recipientPhone) && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label={t('جوال المستلم', 'Recipient mobile')} htmlFor="gc-phone" error={!phoneValid ? t('اكتب رقم جوال سعودي مثل 05xxxxxxxx', 'Enter a Saudi mobile like 05xxxxxxxx') : undefined}>
              <Input id="gc-phone" dir="ltr" inputMode="tel" value={recipientPhone} onChange={(e) => setRecipientPhone(e.target.value)} data-testid="gc-phone" aria-invalid={!phoneValid} />
            </Field>
            {delivery === 'LATER' && (
              <Field label={t('موعد الإرسال', 'Send at')} htmlFor="gc-at" error={sendAtLocal && !sendAtOk ? t('اختر موعدًا قادمًا خلال سنة', 'Pick a future time within a year') : undefined}>
                <Input id="gc-at" type="datetime-local" dir="ltr" min={localInputValue(new Date())} value={sendAtLocal} onChange={(e) => setSendAtLocal(e.target.value)} data-testid="gc-send-at" />
              </Field>
            )}
          </div>
        )}
        {needPhone && (
          <p className="mt-2 text-xs text-muted">
            {cfg.data?.messaging?.whatsappConnected
              ? t('بنرسل للمستلم رسالة واتساب فيها رابط البطاقة في الموعد المحدد.', 'The recipient gets a WhatsApp message with the card link at the chosen time.')
              : t(
                  'تنحفظ رسالة واتساب بالرابط وتنرسل في موعدها عند ربط مزود الرسائل. الربط مع واتساب غير مكتمل حاليًا، فتقدر ترسل الرابط بنفسك بعد الإصدار.',
                  'A WhatsApp message with the link is saved and sent on time once a messaging provider is connected. WhatsApp is not connected yet, so you can share the link yourself after issuing.',
                )}
            {cfg.data?.devOutbox && (
              <>
                {' '}
                <Link href="/dev/outbox" target="_blank" className="font-semibold underline">
                  {t('صندوق الرسائل التجريبي', 'Test outbox')}
                </Link>
              </>
            )}
          </p>
        )}
      </fieldset>

      <fieldset className="mt-4">
        <legend className="mb-1.5 text-sm font-semibold">{t('الدفع', 'Payment')}</legend>
        <div className={cx('grid gap-2', methods.length > 3 ? 'grid-cols-2 sm:grid-cols-4' : methods.length === 3 ? 'grid-cols-3' : 'grid-cols-2')} role="radiogroup" aria-label={t('طريقة الدفع', 'Payment method')}>
          {methods.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={method === m}
              onClick={() => setMethod(m)}
              className={cx('min-h-11 rounded-xl border px-2 text-sm font-semibold', method === m ? 'border-primary bg-primary text-on-primary' : 'border-border')}
              data-testid={`gc-method-${m}`}
            >
              {label('giftCardFunding', m)}
            </button>
          ))}
        </div>
        {method === 'CASH' ? (
          <div className="mt-3">
            <Field label={t('المبلغ المستلم (اختياري)', 'Amount received (optional)')} htmlFor="gc-tendered" error={tooLow ? t('المبلغ أقل من قيمة البطاقة', 'Less than the card amount') : undefined}>
              <Input id="gc-tendered" dir="ltr" inputMode="decimal" value={tendered} onChange={(e) => setTendered(e.target.value)} placeholder={amount ? (amount / 100).toFixed(2) : ''} data-testid="gc-tendered" />
            </Field>
            {amount !== null && tH !== null && tH > amount && (
              <p className="mt-2 rounded-xl bg-success-bg p-2 text-center text-sm font-bold text-success">
                {t('الباقي: ', 'Change: ')}
                <Money value={tH - amount} />
              </p>
            )}
            <p className="mt-2 text-xs text-muted">{t('البيع النقدي يدخل في درج ورديتك المفتوحة.', 'Cash goes into the drawer of your open shift.')}</p>
          </div>
        ) : method === 'COMPLIMENTARY' ? (
          <p className="mt-3 text-xs text-muted">{t('إهداء من المنشأة بدون دفع: يُسجّل مصروف تسويق، ويتحول لإيراد عند الاستخدام.', 'Given by the business without payment: recorded as a marketing expense.')}</p>
        ) : (
          <div className="mt-3">
            <Field label={t('رقم العملية (اختياري)', 'Reference (optional)')} htmlFor="gc-ref">
              <Input id="gc-ref" dir="ltr" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} />
            </Field>
          </div>
        )}
      </fieldset>

      {error && (
        <div className="mt-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <Button className="mt-5 w-full" size="lg" loading={busy} disabled={!valid} onClick={issue} data-testid="gc-issue">
        {t('أصدر البطاقة', 'Issue card')} {amountOk && amount !== null && <Money value={amount} />}
      </Button>
    </Modal>
  );
}

/** نتيجة الإصدار: الرمز يظهر هنا مرة واحدة فقط. */
function IssuedView({ card, storeName, method, onClose }: { card: IssuedCard; storeName: string; method: Funding; onClose: () => void }) {
  const { t, locale, date } = useI18n();
  const label = useLabel();
  const can = useCan();
  const amountText = new Intl.NumberFormat(locale === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(card.initialAmount / 100);
  const share = card.link ? giftShareText({ sender: card.senderName, store: storeName, amount: locale === 'ar' ? `${amountText} ريال` : `SAR ${amountText}`, link: card.link, locale }) : '';
  return (
    <Modal open onClose={onClose} title={t('تم إصدار البطاقة', 'Gift card issued')} wide>
      <div className="grid gap-5 sm:grid-cols-2">
        <GiftCardArt design={card.design} storeName={storeName} amount={card.initialAmount} last4={card.last4} recipientName={card.recipientName} />
        <div className="space-y-3">
          {card.code ? (
            <>
              <Alert tone="warning" title={t('الرمز يظهر مرة وحدة فقط', 'The code is shown only once')}>
                {t('انسخه أو اطبعه أو أرسله الحين. ما نحفظ الرمز نفسه، ولو ضاع يستبدله المدير برمز جديد.', 'Copy, print or send it now. We don’t store the code itself; a manager can replace a lost code.')}
              </Alert>
              <div className="rounded-xl border border-border bg-surface-2 p-3 text-center">
                <p className="text-xs text-muted">{t('رمز البطاقة', 'Card code')}</p>
                <bdi dir="ltr" className="num mt-1 block font-mono text-xl font-bold tracking-wider break-all" data-testid="gc-code">
                  {card.code}
                </bdi>
              </div>
              <div className="flex flex-wrap gap-2">
                <CopyButton value={card.code} label={t('انسخ الرمز', 'Copy code')} />
                {card.link && <CopyButton value={card.link} label={t('انسخ الرابط', 'Copy link')} testId="gc-copy-link" />}
                {card.link && (
                  <a
                    href={whatsappShareUrl(share, card.recipientPhone)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-9 items-center rounded-xl bg-[#1f7a4d] px-3 text-sm font-semibold text-white"
                  >
                    {t('شاركها بواتساب', 'Share on WhatsApp')}
                  </a>
                )}
                <Button size="sm" variant="secondary" onClick={() => window.print()}>
                  {t('اطبع', 'Print')}
                </Button>
              </div>
              {card.link && (
                <div className="text-xs text-muted">
                  <p>{t('رابط البطاقة للمستلم:', 'Recipient link:')}</p>
                  <p dir="ltr" className="mt-0.5 font-mono break-all text-start" data-testid="gc-link">
                    {card.link}
                  </p>
                </div>
              )}
            </>
          ) : (
            <Alert tone="info" title={t('البطاقة انصدرت قبل بنفس العملية', 'This card was already issued by this operation')}>
              {t('ما انصدرت بطاقة ثانية. الرمز ما يظهر مرة ثانية؛ إذا ضاع يقدر المدير يستبدله من صفحة البطاقة.', 'No second card was issued. The code isn’t shown again; a manager can replace it from the card page.')}
            </Alert>
          )}
          {card.change > 0 && (
            <p className="rounded-xl bg-success-bg p-2 text-center font-bold text-success">
              {t('الباقي للعميل: ', 'Change: ')}
              <Money value={card.change} />
            </p>
          )}
          {card.sendAt && card.recipientPhone && (
            <p className="text-sm">
              {t('رسالة الإرسال محفوظة لـ ', 'Delivery message saved for ')}
              <bdi className="num">{card.recipientPhone}</bdi> · {date(card.sendAt, true)}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {(can('giftcards.view') || can('giftcards.manage')) && (
              <Link href={`/app/gift-cards/${card.id}`} className="inline-flex h-11 items-center px-2 text-sm font-semibold underline" data-testid="gc-open-card">
                {t('صفحة البطاقة', 'Card page')}
              </Link>
            )}
            <Button className="flex-1" onClick={onClose} data-testid="gc-done">
              {t('تم', 'Done')}
            </Button>
          </div>
        </div>
      </div>
      {card.code && (
        <PrintArea>
          <div className="mx-auto max-w-sm space-y-2 text-center text-sm">
            <p className="text-lg font-bold">{storeName}</p>
            <p>{t('بطاقة هدية', 'Gift card')}</p>
            <p className="text-2xl font-bold">
              <Money value={card.initialAmount} />
            </p>
            {card.recipientName && (
              <p>
                {t('إلى: ', 'To: ')}
                {card.recipientName}
              </p>
            )}
            {card.senderName && (
              <p>
                {t('من: ', 'From: ')}
                {card.senderName}
              </p>
            )}
            <p className="pt-2 text-xs">{t('رمز البطاقة', 'Card code')}</p>
            <p dir="ltr" className="font-mono text-xl font-bold tracking-wider">
              {card.code}
            </p>
            {card.link && (
              <p dir="ltr" className="text-xs break-all">
                {card.link}
              </p>
            )}
            <p className="pt-2 text-xs">
              {date(card.createdAt, true)} · {label('giftCardFunding', method)}
              {card.branchName ? ` · ${card.branchName}` : ''}
            </p>
            <p className="text-xs">{t('تُستخدم في كل فروع المنشأة حتى ينتهي الرصيد.', 'Valid in all branches until the balance is used.')}</p>
            <p className="border-t border-black pt-2 text-xs font-bold">{t('إيصال بطاقة هدية — ليس فاتورة ضريبية', 'Gift card receipt — not a tax invoice')}</p>
          </div>
        </PrintArea>
      )}
    </Modal>
  );
}

export interface GiftLookup {
  id: string;
  last4: string;
  balance: number;
  initialAmount: number;
  status: 'ACTIVE' | 'CANCELLED';
  design: GiftCardDesign;
  recipientName: string | null;
  held: number;
}

/** حقل رمز البطاقة: يقبل أي شكل (بشرطات أو بدون، أحرف صغيرة) والخادم يطابقه. */
export function GiftCodeInput({ id, value, onChange, testId, onEnter }: { id: string; value: string; onChange: (v: string) => void; testId?: string; onEnter?: () => void }) {
  return (
    <Input
      id={id}
      dir="ltr"
      autoComplete="off"
      autoCapitalize="characters"
      spellCheck={false}
      maxLength={40}
      placeholder="XXXX-XXXX-XXXX-XXXX"
      className="font-mono tracking-wider uppercase"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && onEnter) {
          e.preventDefault();
          onEnter();
        }
      }}
      data-testid={testId}
    />
  );
}
