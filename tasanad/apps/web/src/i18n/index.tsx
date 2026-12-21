'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { formatSar } from '@tasanad/domain';

import { LOCALE_COOKIE, THEME_COOKIE, type Locale, type ThemePref } from './constants';
export type { Locale, ThemePref } from './constants';

interface I18nValue {
  locale: Locale;
  dir: 'rtl' | 'ltr';
  /** نص بلغتين: العربية (نجدية مهذبة) أولًا والإنجليزية ثانيًا. */
  t: (ar: string, en: string) => string;
  sar: (halalas: number, compact?: boolean) => string;
  date: (v: string | Date | null | undefined, withTime?: boolean) => string;
  number: (n: number) => string;
  setLocale: (l: Locale) => void;
  theme: ThemePref;
  setTheme: (t: ThemePref) => void;
}

const Ctx = createContext<I18nValue | null>(null);

function writeCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}

export function I18nProvider({ initialLocale, initialTheme, children }: { initialLocale: Locale; initialTheme: ThemePref; children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [theme, setThemeState] = useState<ThemePref>(initialTheme);

  const setLocale = useCallback((l: Locale) => {
    writeCookie(LOCALE_COOKIE, l);
    document.documentElement.lang = l;
    document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
    setLocaleState(l);
  }, []);

  const setTheme = useCallback((t: ThemePref) => {
    writeCookie(THEME_COOKIE, t);
    if (t === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    setThemeState(t);
  }, []);

  const value = useMemo<I18nValue>(() => {
    const intlLocale = locale === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB';
    return {
      locale,
      dir: locale === 'ar' ? 'rtl' : 'ltr',
      t: (ar, en) => (locale === 'ar' ? ar : en),
      sar: (h, compact) => formatSar(h, locale, { compact }),
      date: (v, withTime) => {
        if (!v) return '—';
        const d = typeof v === 'string' ? new Date(v) : v;
        if (Number.isNaN(d.getTime())) return '—';
        return new Intl.DateTimeFormat(intlLocale, {
          dateStyle: 'medium',
          ...(withTime ? { timeStyle: 'short' } : {}),
          timeZone: 'Asia/Riyadh',
        }).format(d);
      },
      number: (n) => new Intl.NumberFormat(locale === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US').format(n),
      setLocale,
      theme,
      setTheme,
    };
  }, [locale, theme, setLocale, setTheme]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside I18nProvider');
  return v;
}

/** تسميات الحالات المشتركة بين الشاشات — مصدر واحد للنص. */
export const LABELS = {
  orderStatus: {
    DRAFT: ['مسودة', 'Draft'],
    PENDING: ['بانتظار الدفع', 'Awaiting payment'],
    CONFIRMED: ['مؤكد', 'Confirmed'],
    PREPARING: ['قيد التحضير', 'Preparing'],
    READY: ['جاهز', 'Ready'],
    COMPLETED: ['مكتمل', 'Completed'],
    CANCELLED: ['ملغي', 'Cancelled'],
  },
  paymentStatus: {
    UNPAID: ['غير مدفوع', 'Unpaid'],
    PARTIALLY_PAID: ['مدفوع جزئيًا', 'Partially paid'],
    PAID: ['مدفوع', 'Paid'],
    PARTIALLY_REFUNDED: ['مسترجع جزئيًا', 'Partially refunded'],
    REFUNDED: ['مسترجع', 'Refunded'],
  },
  channel: {
    POS: ['نقطة البيع', 'POS'],
    ONLINE_STORE: ['المتجر الإلكتروني', 'Online store'],
    KIOSK: ['الكشك', 'Kiosk'],
    TABLE_QR: ['طاولة', 'Table QR'],
    APP: ['التطبيق', 'App'],
  },
  fulfillment: {
    TAKEAWAY: ['سفري', 'Takeaway'],
    DINE_IN: ['محلي', 'Dine-in'],
    CAR_PICKUP: ['استلام بالسيارة', 'Car pickup'],
    SCHEDULED_PICKUP: ['استلام مجدول', 'Scheduled pickup'],
    SERVICE: ['خدمة', 'Service'],
  },
  paymentMethod: {
    CASH: ['كاش', 'Cash'],
    CARD_TERMINAL: ['شبكة (مدى/بطاقة)', 'Card terminal'],
    BANK_TRANSFER: ['تحويل بنكي', 'Bank transfer'],
    ONLINE_GATEWAY: ['دفع إلكتروني', 'Online payment'],
    PAY_AT_PICKUP: ['الدفع عند الاستلام', 'Pay at pickup'],
    GIFT_CARD: ['بطاقة هدية', 'Gift card'],
  },
  paymentRowStatus: {
    PENDING: ['بانتظار الدفع', 'Pending'],
    PROCESSING: ['قيد المعالجة', 'Processing'],
    REQUIRES_ACTION: ['بانتظار إجراء', 'Action required'],
    PAID: ['مدفوع', 'Paid'],
    FAILED: ['فشل', 'Failed'],
    CANCELLED: ['ملغي', 'Cancelled'],
    REFUNDED: ['مسترجع', 'Refunded'],
    PARTIALLY_REFUNDED: ['مسترجع جزئيًا', 'Partially refunded'],
  },
  giftCardStatus: {
    ACTIVE: ['فعّالة', 'Active'],
    CANCELLED: ['ملغاة', 'Cancelled'],
  },
  giftCardTx: {
    ISSUE: ['إصدار', 'Issued'],
    REDEEM: ['استخدام', 'Redeemed'],
    REFUND: ['مرتجع للبطاقة', 'Refunded to card'],
    RELEASE: ['فك حجز', 'Hold released'],
    CANCEL: ['إلغاء', 'Cancelled'],
  },
  giftCardFunding: {
    CASH: ['كاش', 'Cash'],
    CARD_TERMINAL: ['شبكة (مدى/بطاقة)', 'Card terminal'],
    BANK_TRANSFER: ['تحويل بنكي', 'Bank transfer'],
    COMPLIMENTARY: ['إهداء من المنشأة', 'Complimentary'],
  },
  giftCardSource: {
    SOLD: ['مباعة', 'Sold'],
    COMPLIMENTARY: ['إهداء من المنشأة', 'Complimentary'],
  },
  bookingStatus: {
    CONFIRMED: ['مؤكد', 'Confirmed'],
    CHECKED_IN: ['حاضر', 'Checked in'],
    COMPLETED: ['مكتمل', 'Completed'],
    CANCELLED: ['ملغي', 'Cancelled'],
    NO_SHOW: ['لم يحضر', 'No-show'],
  },
  bookingSource: {
    ONLINE: ['من المتجر', 'Online'],
    STAFF: ['من اللوحة', 'By staff'],
  },
  tenantStatus: {
    ONBOARDING: ['قيد التجهيز', 'Onboarding'],
    ACTIVE: ['نشط', 'Active'],
    GRACE: ['مهلة سماح', 'Grace period'],
    SUSPENDED: ['موقوف', 'Suspended'],
    RETENTION_EXPIRED: ['انتهت مدة الحفظ', 'Retention expired'],
    CLOSED: ['مغلق', 'Closed'],
  },
  onboardingStage: {
    PAID_WAITING_DATA: ['بانتظار بياناتك', 'Waiting for your data'],
    DATA_SUBMITTED: ['استلمنا البيانات', 'Data submitted'],
    UNDER_REVIEW: ['قيد المراجعة', 'Under review'],
    MISSING_INFORMATION: ['ناقصنا معلومات', 'Missing information'],
    CONFIGURING: ['نجهّز نظامك', 'Configuring'],
    IMPORTING_PRODUCTS: ['نستورد المنتجات', 'Importing products'],
    TESTING: ['نختبر كل شي', 'Testing'],
    READY_FOR_DELIVERY: ['جاهز للتسليم', 'Ready for delivery'],
    DELIVERED: ['تم التسليم', 'Delivered'],
  },
  deviceKind: {
    POS: ['نقطة بيع', 'POS'],
    KDS: ['شاشة المطبخ', 'Kitchen display'],
    PICKUP_DISPLAY: ['شاشة الاستلام', 'Pickup display'],
    CUSTOMER_DISPLAY: ['شاشة العميل', 'Customer display'],
    MENU_SCREEN: ['شاشة المنيو', 'Menu screen'],
    KIOSK: ['كشك الطلب الذاتي', 'Self-order kiosk'],
  },
  invoiceStatus: {
    ISSUED: ['بانتظار الدفع', 'Awaiting payment'],
    PAID: ['مدفوعة', 'Paid'],
    VOID: ['ملغاة', 'Void'],
    PARTIALLY_REFUNDED: ['مستردة جزئيًا', 'Partially refunded'],
    REFUNDED: ['مستردة', 'Refunded'],
  },
  partnerStatus: {
    ACTIVE: ['فعّال', 'Active'],
    SUSPENDED: ['موقوف', 'Suspended'],
  },
  referralStatus: {
    SIGNED_UP: ['سجّل وما دفع للحين', 'Signed up, not paid yet'],
    QUALIFIED: ['مشترك (مؤهلة)', 'Subscribed (qualified)'],
    REJECTED: ['غير مؤهلة', 'Not eligible'],
  },
  referralReject: {
    SELF_REFERRAL: ['إحالة ذاتية', 'Self-referral'],
    EXISTING_CUSTOMER: ['عميل قائم', 'Existing customer'],
  },
  referralSource: {
    LINK: ['الرابط', 'Link'],
    CODE: ['الكود', 'Code'],
  },
  payoutStatus: {
    REQUESTED: ['بانتظار الاعتماد', 'Awaiting approval'],
    APPROVED: ['معتمد، بانتظار التحويل', 'Approved, awaiting transfer'],
    PAID: ['حُوّل', 'Transferred'],
    REJECTED: ['مرفوض', 'Rejected'],
  },
  partnerLedger: {
    EARNED: ['عمولة', 'Commission'],
    REVERSED: ['عكس عمولة (استرداد)', 'Reversal (refund)'],
    PAYOUT: ['طلب سحب', 'Payout request'],
  },
  poStatus: {
    DRAFT: ['مسودة', 'Draft'],
    PENDING_APPROVAL: ['بانتظار الاعتماد', 'Awaiting approval'],
    APPROVED: ['معتمد', 'Approved'],
    SENT: ['أُرسل للمورد', 'Sent to supplier'],
    PARTIALLY_RECEIVED: ['استلام جزئي', 'Partially received'],
    RECEIVED: ['مستلم بالكامل', 'Fully received'],
    CLOSED: ['مقفل', 'Closed'],
    CANCELLED: ['ملغي', 'Cancelled'],
  },
  poSendVia: {
    PRINT: ['مطبوع', 'Printed'],
    WHATSAPP: ['واتساب', 'WhatsApp'],
    EMAIL: ['إيميل', 'Email'],
    PHONE: ['اتصال', 'Phone call'],
    OTHER: ['طريقة أخرى', 'Other'],
  },
  rejectReason: {
    DAMAGED: ['تالف', 'Damaged'],
    WRONG_ITEM: ['صنف غلط', 'Wrong item'],
    EXPIRED: ['منتهي الصلاحية', 'Expired'],
    OTHER: ['سبب آخر', 'Other'],
  },
  approvalMode: {
    APPROVER: ['اعتمده معتمد', 'Approved by an approver'],
    OWNER_SELF: ['صاحب المنشأة', 'Business owner'],
    AUTO_LIMIT: ['تلقائي (تحت الحد)', 'Automatic (under the limit)'],
  },
  invoiceState: {
    OPEN: ['مستحقة', 'Open'],
    OVERDUE: ['متأخرة', 'Overdue'],
    PAID: ['مسددة', 'Paid'],
  },
  supplierPayMethod: {
    CASH: ['كاش', 'Cash'],
    BANK_TRANSFER: ['تحويل بنكي', 'Bank transfer'],
  },
  statementKind: {
    RECEIPT: ['استلام بضاعة', 'Goods received'],
    EXPENSE: ['مصروف آجل', 'Payable expense'],
    RETURN: ['مرتجع للمورد', 'Return to supplier'],
    PAYMENT: ['دفعة', 'Payment'],
  },
  expenseStatus: {
    PENDING_APPROVAL: ['بانتظار الاعتماد', 'Awaiting approval'],
    APPROVED: ['معتمد', 'Approved'],
    REJECTED: ['مرفوض', 'Rejected'],
    CANCELLED: ['ملغي', 'Cancelled'],
  },
  expenseMethod: {
    CASH: ['كاش من الصندوق', 'Cash'],
    BANK: ['تحويل أو بطاقة من البنك', 'Bank'],
    PETTY_CASH: ['من عهدة', 'Cash advance'],
    PAYABLE: ['آجل على المورد', 'On credit (supplier)'],
  },
  advanceStatus: {
    OPEN: ['مفتوحة', 'Open'],
    SETTLED: ['مسوّاة', 'Settled'],
  },
  fundedFrom: {
    CASH: ['كاش', 'Cash'],
    BANK: ['البنك', 'Bank'],
  },
  frequency: {
    WEEKLY: ['أسبوعي', 'Weekly'],
    MONTHLY: ['شهري', 'Monthly'],
    QUARTERLY: ['كل ٣ شهور', 'Quarterly'],
    YEARLY: ['سنوي', 'Yearly'],
  },
  budgetLevel: {
    OK: ['ضمن الميزانية', 'Within budget'],
    WARN: ['قرّب يتجاوز', 'Close to the limit'],
    OVER: ['تجاوز الميزانية', 'Over budget'],
  },
} as const satisfies Record<string, Record<string, readonly [string, string]>>;

export function useLabel() {
  const { locale } = useI18n();
  return <K extends keyof typeof LABELS>(group: K, key: string | null | undefined): string => {
    if (!key) return '—';
    const pair = (LABELS[group] as Record<string, readonly [string, string]>)[key];
    return pair ? pair[locale === 'ar' ? 0 : 1] : key;
  };
}
