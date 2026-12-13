/**
 * آلات الحالة: الطلبات، الدفع، التجهيز، المطبخ.
 */
export type OrderStatus = 'DRAFT' | 'PENDING' | 'CONFIRMED' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELLED';
export type OrderPaymentStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
export type PaymentStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'REQUIRES_ACTION'
  | 'PAID'
  | 'FAILED'
  | 'CANCELLED'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED';

const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  DRAFT: ['PENDING', 'CONFIRMED', 'CANCELLED'],
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'READY', 'COMPLETED', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

const PAYMENT_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  PENDING: ['PROCESSING', 'REQUIRES_ACTION', 'PAID', 'FAILED', 'CANCELLED'],
  PROCESSING: ['REQUIRES_ACTION', 'PAID', 'FAILED', 'CANCELLED'],
  REQUIRES_ACTION: ['PROCESSING', 'PAID', 'FAILED', 'CANCELLED'],
  PAID: ['REFUNDED', 'PARTIALLY_REFUNDED'],
  PARTIALLY_REFUNDED: ['REFUNDED', 'PARTIALLY_REFUNDED'],
  FAILED: [],
  CANCELLED: [],
  REFUNDED: [],
};

export function canTransitionPayment(from: PaymentStatus, to: PaymentStatus): boolean {
  return PAYMENT_TRANSITIONS[from].includes(to);
}

export type OnboardingStage =
  | 'PAID_WAITING_DATA'
  | 'DATA_SUBMITTED'
  | 'UNDER_REVIEW'
  | 'MISSING_INFORMATION'
  | 'CONFIGURING'
  | 'IMPORTING_PRODUCTS'
  | 'TESTING'
  | 'READY_FOR_DELIVERY'
  | 'DELIVERED';

export const ONBOARDING_STAGES: readonly OnboardingStage[] = [
  'PAID_WAITING_DATA',
  'DATA_SUBMITTED',
  'UNDER_REVIEW',
  'MISSING_INFORMATION',
  'CONFIGURING',
  'IMPORTING_PRODUCTS',
  'TESTING',
  'READY_FOR_DELIVERY',
  'DELIVERED',
];

const ONBOARDING_TRANSITIONS: Record<OnboardingStage, OnboardingStage[]> = {
  PAID_WAITING_DATA: ['DATA_SUBMITTED'],
  DATA_SUBMITTED: ['UNDER_REVIEW', 'MISSING_INFORMATION'],
  UNDER_REVIEW: ['MISSING_INFORMATION', 'CONFIGURING'],
  MISSING_INFORMATION: ['DATA_SUBMITTED'],
  CONFIGURING: ['IMPORTING_PRODUCTS', 'TESTING', 'MISSING_INFORMATION'],
  IMPORTING_PRODUCTS: ['TESTING', 'CONFIGURING'],
  TESTING: ['READY_FOR_DELIVERY', 'CONFIGURING'],
  READY_FOR_DELIVERY: ['DELIVERED', 'TESTING'],
  DELIVERED: [],
};

export function canTransitionOnboarding(from: OnboardingStage, to: OnboardingStage): boolean {
  return ONBOARDING_TRANSITIONS[from].includes(to);
}

/** المهام القياسية لتجهيز التاجر. نسبة الإنجاز تُحسب من المهام المكتملة فعليًا. */
export const ONBOARDING_TASK_TEMPLATES: readonly { key: string; titleAr: string; titleEn: string; owner: 'MERCHANT' | 'TASANAD' }[] = [
  { key: 'business_profile', titleAr: 'تعبئة بيانات النشاط', titleEn: 'Business profile', owner: 'MERCHANT' },
  { key: 'branches', titleAr: 'إضافة الفروع ومواعيد العمل', titleEn: 'Branches and hours', owner: 'MERCHANT' },
  { key: 'brand_assets', titleAr: 'رفع الشعار والألوان', titleEn: 'Logo and colors', owner: 'MERCHANT' },
  { key: 'products_file', titleAr: 'رفع المنتجات والأسعار', titleEn: 'Products and prices', owner: 'MERCHANT' },
  { key: 'review', titleAr: 'مراجعة البيانات من فريق تسنّد', titleEn: 'Data review by Tasanad', owner: 'TASANAD' },
  { key: 'configure', titleAr: 'تهيئة النظام والفروع والصلاحيات', titleEn: 'System configuration', owner: 'TASANAD' },
  { key: 'import_products', titleAr: 'استيراد المنتجات', titleEn: 'Product import', owner: 'TASANAD' },
  { key: 'testing', titleAr: 'اختبار الكاشير والطلبات', titleEn: 'POS and order testing', owner: 'TASANAD' },
  { key: 'delivery', titleAr: 'تسليم النظام', titleEn: 'Delivery', owner: 'TASANAD' },
];

export function onboardingProgress(tasks: readonly { done: boolean }[]): number {
  if (tasks.length === 0) return 0;
  return Math.round((tasks.filter((t) => t.done).length * 100) / tasks.length);
}

export function addBusinessDays(from: Date, days: number): Date {
  // أيام العمل في السعودية: الأحد إلى الخميس (الجمعة والسبت إجازة)
  const d = new Date(from.getTime());
  let added = 0;
  while (added < days) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 5 && dow !== 6) added++;
  }
  return d;
}

export type KitchenTicketStatus = 'NEW' | 'PREPARING' | 'READY' | 'SERVED' | 'CANCELLED';

const KITCHEN_TRANSITIONS: Record<KitchenTicketStatus, KitchenTicketStatus[]> = {
  NEW: ['PREPARING', 'READY', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED'],
  SERVED: [],
  CANCELLED: [],
};

export function canTransitionKitchen(from: KitchenTicketStatus, to: KitchenTicketStatus): boolean {
  return KITCHEN_TRANSITIONS[from].includes(to);
}
