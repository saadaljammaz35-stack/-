/**
 * نظام الصلاحيات المركزي (RBAC + صلاحيات مخصصة لكل موظف).
 * التحقق يتم في الخادم دائمًا؛ إخفاء الأزرار في الواجهة للتجربة فقط وليس للحماية.
 */
export const PERMISSIONS = {
  'pos.sell': { ar: 'البيع', en: 'Sell' },
  'pos.refund': { ar: 'الاسترجاع', en: 'Refund' },
  'pos.discount': { ar: 'تطبيق الخصومات', en: 'Apply discounts' },
  'pos.cancel_order': { ar: 'إلغاء الطلب', en: 'Cancel order' },
  'pos.shift_manage': { ar: 'فتح وإغلاق الصندوق', en: 'Open/close cash drawer' },
  'pos.shift_approve': { ar: 'اعتماد إغلاق الوردية', en: 'Approve shift close' },
  'orders.view': { ar: 'عرض الطلبات', en: 'View orders' },
  'orders.manage': { ar: 'إدارة حالات الطلبات', en: 'Manage order status' },
  'kitchen.operate': { ar: 'تشغيل شاشة التحضير', en: 'Operate kitchen display' },
  'catalog.view': { ar: 'عرض المنتجات', en: 'View catalog' },
  'catalog.manage': { ar: 'إدارة المنتجات والأسعار', en: 'Manage catalog' },
  'inventory.view': { ar: 'عرض المخزون', en: 'View inventory' },
  'inventory.manage': { ar: 'إدارة المخزون', en: 'Manage inventory' },
  'reports.sales': { ar: 'تقارير المبيعات', en: 'Sales reports' },
  'reports.profit': { ar: 'الاطلاع على الأرباح', en: 'View profit' },
  'reports.cost': { ar: 'الاطلاع على تكلفة المنتجات', en: 'View product cost' },
  'accounting.view': { ar: 'عرض المحاسبة', en: 'View accounting' },
  'accounting.manage': { ar: 'إدارة القيود والحسابات', en: 'Manage accounting' },
  'expenses.view': { ar: 'عرض كل المصروفات والميزانيات والتقارير', en: 'View all expenses, budgets and reports' },
  'expenses.create': { ar: 'تسجيل المصروفات', en: 'Record expenses' },
  'expenses.approve': { ar: 'اعتماد المصروفات', en: 'Approve expenses' },
  'expenses.manage': { ar: 'الميزانيات والمصروفات المتكررة والعهد', en: 'Budgets, recurring expenses and cash advances' },
  'purchasing.view': { ar: 'عرض الموردين وأوامر الشراء', en: 'View suppliers and purchase orders' },
  'purchasing.manage': { ar: 'إدارة الموردين وإنشاء أوامر الشراء', en: 'Manage suppliers and create purchase orders' },
  'purchasing.approve': { ar: 'اعتماد أوامر الشراء', en: 'Approve purchase orders' },
  'purchasing.receive': { ar: 'استلام البضاعة وإرجاعها للمورد', en: 'Receive goods and return them to suppliers' },
  'purchasing.pay': { ar: 'فواتير الموردين ودفعاتهم', en: 'Supplier invoices and payments' },
  'customers.view': { ar: 'عرض العملاء', en: 'View customers' },
  'customers.manage': { ar: 'إدارة العملاء', en: 'Manage customers' },
  'giftcards.view': { ar: 'عرض بطاقات الهدايا', en: 'View gift cards' },
  'giftcards.sell': { ar: 'بيع بطاقات الهدايا', en: 'Sell gift cards' },
  'giftcards.manage': { ar: 'إهداء البطاقات وإلغاؤها واستبدال رموزها', en: 'Give, cancel and re-code gift cards' },
  'marketing.manage': { ar: 'إدارة التسويق', en: 'Manage marketing' },
  'staff.view': { ar: 'عرض الموظفين', en: 'View staff' },
  'staff.manage': { ar: 'إدارة الموظفين', en: 'Manage staff' },
  'branches.manage': { ar: 'إدارة الفروع', en: 'Manage branches' },
  'devices.manage': { ar: 'إدارة الأجهزة والشاشات', en: 'Manage devices' },
  'cameras.view': { ar: 'مشاهدة الكاميرات', en: 'View cameras' },
  'cameras.manage': { ar: 'إضافة الكاميرات وإيقاف تحليلها وفك ربطها', en: 'Add, pause and unlink cameras' },
  'bookings.manage': { ar: 'إدارة الحجوزات', en: 'Manage bookings' },
  'data.export': { ar: 'تصدير البيانات', en: 'Export data' },
  'settings.manage': { ar: 'إعدادات المنشأة', en: 'Business settings' },
  'billing.manage': { ar: 'إدارة الاشتراك والفواتير', en: 'Manage subscription' },
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export type MerchantRole =
  | 'OWNER'
  | 'GENERAL_MANAGER'
  | 'BRANCH_MANAGER'
  | 'ACCOUNTANT'
  | 'INVENTORY_MANAGER'
  | 'MARKETING_MANAGER'
  | 'CASHIER'
  | 'KITCHEN'
  | 'EMPLOYEE'
  | 'RECEPTIONIST'
  | 'CUSTOM';

export const ROLE_LABELS: Record<MerchantRole, { ar: string; en: string }> = {
  OWNER: { ar: 'صاحب المنشأة', en: 'Business owner' },
  GENERAL_MANAGER: { ar: 'مدير عام', en: 'General manager' },
  BRANCH_MANAGER: { ar: 'مدير فرع', en: 'Branch manager' },
  ACCOUNTANT: { ar: 'محاسب', en: 'Accountant' },
  INVENTORY_MANAGER: { ar: 'مسؤول مخزون', en: 'Inventory manager' },
  MARKETING_MANAGER: { ar: 'مسؤول تسويق', en: 'Marketing manager' },
  CASHIER: { ar: 'كاشير', en: 'Cashier' },
  KITCHEN: { ar: 'موظف تحضير', en: 'Kitchen staff' },
  EMPLOYEE: { ar: 'موظف', en: 'Employee' },
  RECEPTIONIST: { ar: 'استقبال', en: 'Receptionist' },
  CUSTOM: { ar: 'دور مخصص', en: 'Custom role' },
};

const p = (...k: Permission[]) => k;

export const ROLE_PERMISSIONS: Record<MerchantRole, Permission[]> = {
  OWNER: ALL_PERMISSIONS,
  GENERAL_MANAGER: ALL_PERMISSIONS.filter((x) => x !== 'billing.manage'),
  BRANCH_MANAGER: p(
    'pos.sell', 'pos.refund', 'pos.discount', 'pos.cancel_order', 'pos.shift_manage', 'pos.shift_approve',
    'orders.view', 'orders.manage', 'kitchen.operate', 'catalog.view', 'inventory.view', 'inventory.manage',
    'reports.sales', 'customers.view', 'customers.manage', 'staff.view', 'expenses.view', 'expenses.create', 'bookings.manage', 'devices.manage', 'cameras.view',
    'giftcards.view', 'giftcards.sell', 'purchasing.view', 'purchasing.manage', 'purchasing.receive',
  ),
  ACCOUNTANT: p(
    'accounting.view', 'accounting.manage', 'reports.sales', 'reports.profit', 'reports.cost', 'expenses.view', 'expenses.create', 'expenses.approve', 'expenses.manage',
    'data.export', 'orders.view', 'inventory.view', 'giftcards.view', 'purchasing.view', 'purchasing.pay',
  ),
  INVENTORY_MANAGER: p('inventory.view', 'inventory.manage', 'catalog.view', 'catalog.manage', 'reports.cost', 'purchasing.view', 'purchasing.manage', 'purchasing.receive'),
  MARKETING_MANAGER: p('marketing.manage', 'customers.view', 'reports.sales', 'catalog.view', 'giftcards.view'),
  CASHIER: p('pos.sell', 'pos.discount', 'pos.shift_manage', 'orders.view', 'catalog.view', 'customers.view', 'giftcards.sell'),
  KITCHEN: p('kitchen.operate', 'orders.view'),
  EMPLOYEE: p('orders.view'),
  RECEPTIONIST: p('bookings.manage', 'customers.view', 'customers.manage', 'orders.view'),
  CUSTOM: [],
};

/** الحد الأعلى الافتراضي للخصم بنقاط الأساس لكل دور (قابل للتخصيص لكل موظف). */
export const DEFAULT_MAX_DISCOUNT_BP: Record<MerchantRole, number> = {
  OWNER: 10000,
  GENERAL_MANAGER: 10000,
  BRANCH_MANAGER: 5000,
  ACCOUNTANT: 0,
  INVENTORY_MANAGER: 0,
  MARKETING_MANAGER: 0,
  CASHIER: 1000,
  KITCHEN: 0,
  EMPLOYEE: 0,
  RECEPTIONIST: 0,
  CUSTOM: 0,
};

export interface MembershipGrants {
  role: MerchantRole;
  granted?: string[];
  revoked?: string[];
}

export function effectivePermissions(m: MembershipGrants): Set<Permission> {
  const set = new Set<Permission>(ROLE_PERMISSIONS[m.role]);
  for (const g of m.granted ?? []) if (g in PERMISSIONS) set.add(g as Permission);
  for (const r of m.revoked ?? []) set.delete(r as Permission);
  return set;
}

export type PlatformRole =
  | 'FOUNDER'
  | 'SUPER_ADMIN'
  | 'OPERATIONS_MANAGER'
  | 'FINANCE_MANAGER'
  | 'SUPPORT_AGENT'
  | 'ONBOARDING_SPECIALIST'
  | 'TECHNICAL_ADMIN';

export const PLATFORM_PERMISSIONS = {
  'os.overview': ['FOUNDER', 'SUPER_ADMIN', 'OPERATIONS_MANAGER', 'FINANCE_MANAGER'],
  'os.merchants.view': ['FOUNDER', 'SUPER_ADMIN', 'OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'ONBOARDING_SPECIALIST', 'FINANCE_MANAGER'],
  'os.merchants.manage': ['FOUNDER', 'SUPER_ADMIN', 'OPERATIONS_MANAGER'],
  'os.onboarding.manage': ['FOUNDER', 'SUPER_ADMIN', 'OPERATIONS_MANAGER', 'ONBOARDING_SPECIALIST'],
  'os.onboarding.deliver': ['FOUNDER', 'SUPER_ADMIN', 'OPERATIONS_MANAGER'],
  'os.pricing.manage': ['FOUNDER'],
  'os.finance.view': ['FOUNDER', 'SUPER_ADMIN', 'FINANCE_MANAGER'],
  'os.finance.manage': ['FOUNDER', 'FINANCE_MANAGER'],
  'os.settings.manage': ['FOUNDER', 'SUPER_ADMIN'],
  'os.system.view': ['FOUNDER', 'SUPER_ADMIN', 'TECHNICAL_ADMIN'],
  'os.staff.manage': ['FOUNDER'],
  // برنامج الشركاء: العرض للإدارة والمالية، والاعتماد والصرف والإيقاف للمالية فقط
  'os.partners.view': ['FOUNDER', 'SUPER_ADMIN', 'OPERATIONS_MANAGER', 'FINANCE_MANAGER'],
  'os.partners.manage': ['FOUNDER', 'FINANCE_MANAGER'],
  // استرداد دفعة اشتراك (يعكس عمولة الشريك المرتبطة بها)
  'os.payments.refund': ['FOUNDER', 'FINANCE_MANAGER'],
} as const satisfies Record<string, readonly PlatformRole[]>;

export type PlatformPermission = keyof typeof PLATFORM_PERMISSIONS;

export function platformCan(role: PlatformRole | null | undefined, perm: PlatformPermission): boolean {
  if (!role) return false;
  return (PLATFORM_PERMISSIONS[perm] as readonly PlatformRole[]).includes(role);
}
