/**
 * سجل القيم الاقتصادية. كل قيمة لها مصدر وحالة:
 *   approved = معتمدة نصاً في وثيقة سُمُوّ، ولا تُغيَّر إلا بقرار صريح.
 *   proposed = مقترحة لسد فراغ أو للمعايرة، وتتغير من لوحة الإدارة بإصدار وتاريخ سريان.
 *
 * القيم هنا هي الإصدار الأول الذي يُزرع في جدول economy_settings، ومنه يقرأ الخادم.
 * المبالغ نصوص عشرية صحيحة بالهللات.
 */
import { AIRLINE_POLICY, type AirlinePolicy } from './airline.ts';
import { BANK_POLICY, type BankPolicy } from './banking.ts';
import {
  BUILD_ANCHORS,
  type BuildAnchors,
  CONSTRUCTION_POLICY,
  type ConstructionPolicy,
} from './construction.ts';
import { CLUB_POLICY, type ClubPolicy } from './clubs.ts';
import {
  CONTEST_POLICY,
  CONTEST_PRIZES,
  type ContestCycle,
  type ContestPolicy,
  type ContestPrize,
} from './contests.ts';
import { CREDIT_POLICY, type CreditPolicy } from './credit.ts';
import { EXCHANGE_POLICY, type ExchangePolicy } from './exchange.ts';
import type { UpgradePrices } from './freelance.ts';
import { JUSTICE_POLICY, type JusticePolicy } from './justice.ts';
import { LOAN_POLICY, type LoanPolicy } from './lending.ts';
import { SOCIAL_POLICY, type SocialPolicy } from './social.ts';
import {
  COSMETIC_PRICES,
  GEM_REFUND_HOURS,
  REFERRAL_POLICY,
  type ReferralPolicy,
} from './store.ts';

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

export interface CardProduct {
  readonly name: string;
  readonly feeMinor: string;
  readonly maxDailyMinor: string;
  readonly cashbackBps: number;
  /** أقل مجموع أموال عند الإصدار. */
  readonly minWealthMinor: string;
}

export interface DepositProduct {
  readonly name: string;
  readonly days: number;
  /** ربح كامل المدة بنقاط الأساس من الأصل، وليس نسبة سنوية. */
  readonly profitBps: number;
}

/** قواعد الراتب عند عجز الشركة (القسم 15). */
export interface WagesPolicy {
  /** مهلة الشركة قبل تدخل الخزانة. */
  readonly graceHours: number;
  /** نسبة ما تغطيه الخزانة من الباقي وسقفها لكل شركة وفترة. */
  readonly coverBps: number;
  readonly coverCapMinor: string;
  readonly fineBps: number;
  readonly restructureDays: number;
  readonly bankruptcyDays: number;
}

export interface CompanyPolicy {
  readonly minCapitalMinor: string;
  readonly draftHours: number;
  readonly proposalHours: number;
  readonly prepareMinutes: number;
  /** ما يرجع من قيمة التجهيزات عند إغلاق فرع. */
  readonly equipmentResaleBps: number;
}

export interface MarketPolicy {
  /** رسوم المنصة على بيع اللاعب للاعب. */
  readonly feeBps: number;
  readonly offerHours: number;
  readonly deliveryMinor: string;
  readonly deliveryMinutes: number;
  /** سعر البيع الفوري للمقتنيات من سعر السوق. */
  readonly resaleBps: number;
}

export interface PropertyPolicy {
  /** رسوم نقل الملكية على المشتري. */
  readonly registryBps: number;
  readonly leaseDays: number;
}

/** الصرف: هامش الصرف بين حساباتك، وهامش أعلى للدفع المباشر بعملة ثانية. */
export interface FxPolicy {
  readonly accountBps: number;
  readonly autoBps: number;
  readonly quoteSeconds: number;
}

export interface AuctionPolicy {
  readonly feeBps: number;
  readonly incrementBps: number;
  /** مزايدة قبل النهاية بهذه الثواني تمدد المزاد بقدرها. */
  readonly extendSeconds: number;
  readonly weeklyLots: number;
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
  'company.transfer_limits': define(
    {
      perTransferMinor: '10000000000',
      perDayMinor: '50000000000',
      /** حد المسؤول المعيّن إذا ما حدد له المالك شي. */
      officerDayMinor: '10000000',
      officerMaxMinor: '10000000000',
    },
    'proposed',
    '§9 يفصل حدود الحساب الشخصي عن تفويضات الشركات؛ المقادير مقترحة',
    'حدود تحويلات خزينة الشركة وتفويض المسؤولين',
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
  'freelance.prices': define<UpgradePrices>(
    { speed: [100, 250], storage: [10, 3], skill: [430, 75], equipment: [100, 130] },
    'proposed',
    '§18 يطلب منحنى سعر متدرجاً؛ عايرناه بالمحاكاة في scripts/simulate.ts',
    'أسعار ترقيات العمل الحر: أ×المستوى + ب×مربعه',
  ),
  'membership.trial_days': define(3, 'proposed', '§28 و§37: اشتراك تجريبي', 'أيام تجربة العضوية'),
  'membership.prices': define<Readonly<Record<'silver' | 'gold' | 'diamond', [string, string]>>>(
    { silver: ['999', '9900'], gold: ['1999', '19900'], diamond: ['3999', '39900'] },
    'approved',
    '§28',
    'أسعار الباقات المستهدفة: شهري ثم سنوي بالهللة الحقيقية، والشراء مقفل',
  ),
  'careers.review_seconds': define(20, 'proposed', '§13: مرحلة مراجعة', 'مدة مراجعة طلب الوظيفة'),
  'careers.offer_hours': define(
    24,
    'proposed',
    '§13: العرض ينتهي بوقت معلوم',
    'صلاحية عرض الوظيفة',
  ),
  'careers.retry_minutes': define(30, 'proposed', '§13', 'مهلة إعادة التقديم بعد الرفض'),
  'cards.products': define<Readonly<Record<'basic' | 'gold' | 'signature', CardProduct>>>(
    {
      basic: {
        name: 'العادية',
        feeMinor: '0',
        maxDailyMinor: '10000000',
        cashbackBps: 0,
        minWealthMinor: '0',
      },
      gold: {
        name: 'الذهبية',
        feeMinor: '150000',
        maxDailyMinor: '100000000',
        cashbackBps: 50,
        minWealthMinor: '5000000',
      },
      signature: {
        name: 'سيغنتشر',
        feeMinor: '2500000',
        maxDailyMinor: '5000000000',
        cashbackBps: 100,
        minWealthMinor: '100000000',
      },
    },
    'proposed',
    '§10: لكل بنك بطاقاته وشروطه؛ المقادير مقترحة لبنك سُمُوّ',
    'بطاقات بنك سُمُوّ',
  ),
  'deposits.products': define<Readonly<Record<'week' | 'month' | 'quarter', DepositProduct>>>(
    {
      week: { name: 'وديعة أسبوع', days: 7, profitBps: 50 },
      month: { name: 'وديعة شهر', days: 30, profitBps: 300 },
      quarter: { name: 'وديعة ثلاث شهور', days: 90, profitBps: 1_100 },
    },
    'proposed',
    '§10',
    'منتجات الودائع',
  ),
  'deposits.min_minor': define('100000', 'proposed', '§10', 'أقل مبلغ للوديعة'),
  'wages.policy': define<WagesPolicy>(
    {
      graceHours: 6,
      coverBps: 10_000,
      coverCapMinor: '200000000',
      fineBps: 500,
      restructureDays: 5,
      bankruptcyDays: 12,
    },
    'proposed',
    '§15 يطلب إعدادات للمهلة والغرامة وسقف التغطية؛ المقادير مقترحة',
    'تعثر رواتب الشركات',
  ),
  'company.policy': define<CompanyPolicy>(
    {
      minCapitalMinor: '500000',
      draftHours: 48,
      proposalHours: 24,
      prepareMinutes: 10,
      equipmentResaleBps: 5_000,
    },
    'proposed',
    '§18 و§19',
    'تأسيس الشركات وتصويتها وفروعها',
  ),
  'market.policy': define<MarketPolicy>(
    {
      feeBps: 200,
      offerHours: 24,
      deliveryMinor: '1500',
      deliveryMinutes: 20,
      resaleBps: 6_000,
    },
    'proposed',
    '§20',
    'سوق المدينة وسوق اللاعبين',
  ),
  'property.policy': define<PropertyPolicy>(
    { registryBps: 250, leaseDays: 7 },
    'proposed',
    '§22',
    'رسوم نقل العقار ومدة الإيجار',
  ),
  'auction.policy': define<AuctionPolicy>(
    { feeBps: 500, incrementBps: 200, extendSeconds: 60, weeklyLots: 6 },
    'proposed',
    '§22: الموعد الأسبوعي الجمعة 21:00 معتمد، والرسوم وأقل زيادة مقترحة',
    'المزادات',
  ),
  'fx.policy': define<FxPolicy>(
    { accountBps: 40, autoBps: 150, quoteSeconds: 60 },
    'proposed',
    '§10 و§31: سعر مؤرخ وتقريب معلن؛ الهوامش مقترحة',
    'الصرف بين العملات',
  ),
  'credit.policy': define<CreditPolicy>(
    CREDIT_POLICY,
    'proposed',
    '§11: درجات الائتمان إعداد مركزي بنسخة؛ المقادير مقترحة',
    'درجات السجل الائتماني',
  ),
  'loans.policy': define<LoanPolicy>(
    LOAN_POLICY,
    'proposed',
    '§11',
    'شروط التمويل والأقساط والتعثر',
  ),
  'bank.policy': define<BankPolicy>(
    BANK_POLICY,
    'proposed',
    '§12: حدود البنك المركزي',
    'رقابة البنوك وحدود أسعارها',
  ),
  'exchange.policy': define<ExchangePolicy>(
    EXCHANGE_POLICY,
    'proposed',
    '§21: الجلسات والرسوم وحدود السعر والانزلاق والطرح',
    'سوق الأسهم',
  ),
  'airline.policy': define<AirlinePolicy>(
    AIRLINE_POLICY,
    'proposed',
    '§23: أسطول ومسارات وسعة وتسعير وطاقم؛ المقادير مقترحة',
    'شركات الطيران',
  ),
  'construction.anchors': define<BuildAnchors>(
    BUILD_ANCHORS,
    'approved',
    '§22: 6 ساعات للمحل و30 يوماً للحي السكني',
    'مدة بناء المحل والحي بالساعات',
  ),
  'construction.policy': define<ConstructionPolicy>(
    CONSTRUCTION_POLICY,
    'proposed',
    '§22: مدد الأبنية الوسطى في إعدادات قابلة للاختبار',
    'مشاريع البناء',
  ),
  'justice.policy': define<JusticePolicy>(
    JUSTICE_POLICY,
    'proposed',
    '§24: مهلة رد وجلسة وطعن وتنفيذ؛ المدد والنسب مقترحة',
    'المحاكم والبلاغات',
  ),
  'contest.prizes': define<Readonly<Record<ContestCycle, ContestPrize>>>(
    CONTEST_PRIZES,
    'approved',
    '§25: المجموع وعدد الفائزين وحصة الأول',
    'جوائز الفعاليات',
  ),
  'contest.policy': define<ContestPolicy>(
    CONTEST_POLICY,
    'proposed',
    '§25: اليومية 21:00 معتمدة؛ أيام الدورات الأطول والتسجيل والمدد معلنة وقابلة للضبط',
    'مواعيد الفعاليات وجولاتها',
  ),
  'leaders.every_minutes': define(5, 'approved', '§26', 'كل كم دقيقة تتحدث الصدارة'),
  'club.policy': define<ClubPolicy>(
    CLUB_POLICY,
    'proposed',
    'القسم 27',
    'الأندية: الرخصة ورأس المال والملعب والتدريب والجوائز وحدود الدرجات',
  ),
  'social.policy': define<SocialPolicy>(
    SOCIAL_POLICY,
    'proposed',
    '§27: إعلان موسوم وأرباح موثقة عند الأهلية وما ترتبط بالنقرات',
    'حدود المجتمع وتسعير الإعلان وأهلية صناع المحتوى',
  ),
  'store.prices': define<Readonly<Record<string, number>>>(
    COSMETIC_PRICES,
    'proposed',
    '§28: المقتنيات بالجواهر، والجواهر تُكسب باللعب وما لها سعر حقيقي',
    'أسعار المقتنيات بالجواهر',
  ),
  'store.refund_hours': define(
    GEM_REFUND_HOURS,
    'proposed',
    '§28: سجل اكتساب وإنفاق واسترجاع',
    'كم ساعة يقدر اللاعب يسترجع المقتنى',
  ),
  'referral.policy': define<ReferralPolicy>(
    REFERRAL_POLICY,
    'proposed',
    'أسلوب اللعب المرجعي: مكافأة للاثنين بعد شغل فعلي، بسقف وبمهلة',
    'دعوة الأصدقاء',
  ),
  'demo.world_hours': define(72, 'proposed', '§29 فصل عالم العرض', 'عمر عالم العرض بالساعات'),
} as const;

export type SettingKey = keyof typeof SETTINGS;
type Widen<T> = T extends string ? string : T extends number ? number : T;
export type SettingValue<K extends SettingKey> = Widen<(typeof SETTINGS)[K]['value']>;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}
