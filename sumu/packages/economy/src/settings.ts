/**
 * سجل القيم الاقتصادية. كل قيمة لها مصدر وحالة:
 *   approved = معتمدة نصاً في وثيقة سُمُوّ، ولا تُغيَّر إلا بقرار صريح.
 *   proposed = مقترحة لسد فراغ أو للمعايرة، وتتغير من لوحة الإدارة بإصدار وتاريخ سريان.
 *
 * القيم هنا هي الإصدار الأول الذي يُزرع في جدول economy_settings، ومنه يقرأ الخادم.
 * المبالغ نصوص عشرية صحيحة بالهللات.
 */
export type SettingStatus = 'approved' | 'proposed';

export interface SettingDef<T> {
  readonly value: T;
  readonly status: SettingStatus;
  /** موضع القيمة في docs/spec/SUMU-Claude.txt أو سبب الاقتراح. */
  readonly source: string;
  readonly label: string;
}

export interface TransferFeePolicy {
  readonly flatMinor: string;
  readonly bps: number;
}

export interface TransferLimits {
  readonly minMinor: string;
  readonly perTransferMinor: string;
  readonly perDayMinor: string;
}

function define<T>(value: T, status: SettingStatus, source: string, label: string): SettingDef<T> {
  return { value, status, source, label };
}

export const SETTINGS = {
  'world.time_scale': define(1, 'approved', '§2، qa/rules.json', 'سرعة الزمن'),
  'payroll.time_zone': define('Asia/Riyadh', 'approved', '§2 و§14', 'منطقة الرواتب'),
  'payroll.at': define('21:00', 'approved', '§2 و§14', 'ساعة صرف الرواتب'),
  'player.story_age': define(18, 'approved', '§3', 'العمر داخل القصة'),
  'player.initial_balance_minor': define('0', 'approved', '§2 و§3', 'رصيد البداية'),
  'task.training_reward_minor': define('5000', 'approved', '§3', 'مكافأة مهمة التدريب'),
  'task.training_budget_top_up_minor': define(
    '100000000',
    'proposed',
    '§31 يطلب حساب نظام للمنح؛ المقدار مقترح',
    'دفعة تمويل ميزانية التدريب',
  ),
  'transfer.fee': define<TransferFeePolicy>(
    { flatMinor: '0', bps: 0 },
    'approved',
    '§8: المثال المعتمد بلا رسوم «مجانًا»',
    'رسوم التحويل داخل بنك سُمُوّ',
  ),
  'transfer.quote_ttl_seconds': define(
    120,
    'proposed',
    '§9 يطلب صلاحية للعرض',
    'صلاحية عرض التحويل',
  ),
  'transfer.limits': define<TransferLimits>(
    { minMinor: '1', perTransferMinor: '10000000000', perDayMinor: '50000000000' },
    'proposed',
    '§8 يطلب حدوداً؛ المقادير مقترحة (100 مليون للحوالة و500 مليون لليوم)',
    'حدود التحويل للأفراد',
  ),
  'bank.founding_capital_minor': define('10000000000', 'approved', '§2 و§12', 'رأس مال تأسيس بنك'),
  'bank.founding_credit': define('excellent', 'approved', '§2 و§12', 'ائتمان تأسيس بنك'),
  'bank.deposit_coverage_minor': define(
    '50000000',
    'approved',
    '§12',
    'ضمان الودائع لكل مودع وبنك',
  ),
  'auth.session_days': define(60, 'proposed', '§34 حدود مناسبة للجلسات', 'عمر جلسة اللاعب بالأيام'),
  'auth.admin_session_hours': define(8, 'proposed', '§34', 'عمر جلسة الإدارة بالساعات'),
  'demo.world_hours': define(72, 'proposed', '§29 فصل عالم العرض', 'عمر عالم العرض بالساعات'),
} as const;

export type SettingKey = keyof typeof SETTINGS;
type Widen<T> = T extends string ? string : T extends number ? number : T;
export type SettingValue<K extends SettingKey> = Widen<(typeof SETTINGS)[K]['value']>;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}
