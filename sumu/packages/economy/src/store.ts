/**
 * المتجر والجواهر والإنجازات (القسم 28).
 * كل المقتنيات شكل بس: ما فيها دخل ولا ترتيب ولا ائتمان. والجواهر تُكسب باللعب وما لها سعر حقيقي.
 */
export type CosmeticKind = 'frame' | 'card' | 'theme' | 'icons';
export type MemberTier = 'silver' | 'gold' | 'diamond';

export interface Cosmetic {
  readonly id: string;
  readonly kind: CosmeticKind;
  readonly name: string;
  readonly about: string;
  /** سعره بالجواهر، أو null لمقتنى يجي مع الباقة وبس. */
  readonly gems: number | null;
  readonly tier: MemberTier | null;
  /** اللون الأساسي ثم الفاتح، والواجهة ترسم منهم المعاينة والشكل نفسه. */
  readonly colours: readonly [string, string];
}

const item = (
  id: string,
  kind: CosmeticKind,
  name: string,
  about: string,
  price: number | MemberTier,
  colours: readonly [string, string],
): Cosmetic => ({
  id,
  kind,
  name,
  about,
  gems: typeof price === 'number' ? price : null,
  tier: typeof price === 'number' ? null : price,
  colours,
});

export const COSMETICS: readonly Cosmetic[] = [
  item('frame_palm', 'frame', 'إطار النخيل', 'أخضر هادي حول صورتك', 60, ['#0B7A5E', '#A9CFB7']),
  item('frame_sand', 'frame', 'إطار الرمال', 'لون كثبان النفود', 60, ['#C08327', '#F1DDB8']),
  item('frame_sea', 'frame', 'إطار البحر', 'أزرق الساحل', 90, ['#3B78C2', '#C5DAF2']),
  item('frame_rose', 'frame', 'إطار الورد الطائفي', 'وردي غامق أنيق', 120, ['#B5485F', '#F2CFD7']),
  item('frame_silver', 'frame', 'الإطار الفضي', 'مع كل الباقات', 'silver', ['#8A9995', '#DDE3E1']),
  item('frame_gold', 'frame', 'الإطار الذهبي', 'مع الذهبية والماسية', 'gold', [
    '#BE914A',
    '#F3E3C4',
  ]),
  item('frame_diamond', 'frame', 'الإطار الماسي', 'مع الماسية', 'diamond', ['#5B7FA6', '#DCE8F5']),

  item('card_night', 'card', 'بطاقة ليل الدرعية', 'كحلي غامق بشمس ذهبية', 80, [
    '#14304A',
    '#8FB4D6',
  ]),
  item('card_coffee', 'card', 'بطاقة القهوة', 'بني دافي بلون الدلة', 80, ['#4A2F20', '#D9B48F']),
  item('card_slate', 'card', 'بطاقة الغيم', 'رمادي هادي', 'silver', ['#34434A', '#B7C6CB']),
  item('card_wine', 'card', 'بطاقة العنابي', 'عنابي رسمي', 'gold', ['#541F2E', '#DDA5B1']),
  item('card_royal', 'card', 'بطاقة الليلك', 'بنفسجي ملكي', 'diamond', ['#35285C', '#BDB0E3']),

  item('theme_sand', 'theme', 'ثيم الرمال', 'خلفية رملية فاتحة', 50, ['#F7F0E1', '#EADCBF']),
  item('theme_mist', 'theme', 'ثيم الضباب', 'خلفية رمادية خفيفة', 50, ['#F1F5F6', '#DCE5E7']),
  item('theme_dawn', 'theme', 'ثيم الفجر', 'خلفية وردية هادية', 'silver', ['#FBF1EC', '#F0DACF']),
  item('theme_sky', 'theme', 'ثيم السماء', 'خلفية سماوية', 'gold', ['#EFF5FB', '#D5E4F3']),

  item('icons_round', 'icons', 'أيقونات دائرية', 'تطبيقاتك بشكل دائري', 70, ['#0B7A5E', '#E5F3EA']),
  item('icons_ring', 'icons', 'أيقونات بحد ذهبي', 'حد رفيع حول كل تطبيق', 'gold', [
    '#BE914A',
    '#F3E3C4',
  ]),
];

const byId = new Map(COSMETICS.map((cosmetic) => [cosmetic.id, cosmetic]));
export const cosmeticOf = (id: string): Cosmetic | undefined => byId.get(id);

const ORDER: Readonly<Record<MemberTier, number>> = { silver: 1, gold: 2, diamond: 3 };
/** الباقة الأعلى تشمل اللي تحتها. */
export const tierCovers = (have: MemberTier | null, need: MemberTier): boolean =>
  have !== null && ORDER[have] >= ORDER[need];

/** أسعار المقتنيات بالجواهر، قابلة للتعديل من الإعدادات. */
export const COSMETIC_PRICES: Readonly<Record<string, number>> = Object.fromEntries(
  COSMETICS.flatMap(({ id, gems }) => (gems === null ? [] : [[id, gems]])),
);
/** مهلة استرجاع المقتنى، ومرة وحدة لكل مقتنى. */
export const GEM_REFUND_HOURS = 24;

/* ---------- الإنجازات ---------- */

export type Metric =
  | 'collected'
  | 'jobs'
  | 'salaries'
  | 'courses'
  | 'companies'
  | 'branches'
  | 'properties'
  | 'sales'
  | 'cities'
  | 'contests'
  | 'topHundred'
  | 'followers'
  | 'clubTitles'
  | 'excellent'
  | 'wealth';

export interface Achievement {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  readonly gems: number;
  readonly metric: Metric;
  readonly goal: number;
}

const goal = (
  id: string,
  name: string,
  about: string,
  metric: Metric,
  target: number,
  gems: number,
): Achievement => ({ id, name, about, gems, metric, goal: target });

export const ACHIEVEMENTS: readonly Achievement[] = [
  goal('first_collect', 'أول أرباح', 'اجمع أرباح العمل الحر أول مرة', 'collected', 1, 10),
  goal('first_job', 'أول وظيفة', 'وقّع أول عقد عمل', 'jobs', 1, 10),
  goal('first_salary', 'أول راتب', 'استلم أول راتب الساعة 9', 'salaries', 1, 10),
  goal('salaries_30', 'موظف ملتزم', 'استلم 30 راتب', 'salaries', 30, 40),
  goal('first_course', 'أول شهادة', 'كمّل أول دورة', 'courses', 1, 15),
  goal('courses_4', 'صاحب علم', 'كمّل أربع دورات', 'courses', 4, 30),
  goal('first_sale', 'أول بيعة', 'بع أول سلعة بسوق اللاعبين', 'sales', 1, 10),
  goal('first_property', 'مالك عقار', 'تملّك أول عقار', 'properties', 1, 25),
  goal('first_company', 'صاحب شركة', 'فعّل أول شركة', 'companies', 1, 25),
  goal('branches_3', 'توسّع', 'افتح ثلاث فروع', 'branches', 3, 40),
  goal('cities_3', 'رحّال', 'وصل لثلاث مدن', 'cities', 3, 20),
  goal('first_contest', 'منافس', 'شارك بفعالية التاسعة', 'contests', 1, 10),
  goal('top_100', 'من أهل المراكز', 'ادخل أول مية بفعالية', 'topHundred', 1, 30),
  goal('followers_10', 'له جمهور', 'وصل 10 متابعين', 'followers', 10, 20),
  goal('club_title', 'بطل الدوري', 'خذ المركز الأول بدوري الأندية', 'clubTitles', 1, 60),
  goal('excellent_credit', 'سجل ممتاز', 'وصّل سجلك الائتماني لممتاز', 'excellent', 1, 40),
  goal('wealth_million', 'أول مليون', 'خل صافي ثروتك مليون ريال', 'wealth', 1_000_000, 60),
];

export type DailyMetric = 'collect' | 'work' | 'contest';
export interface DailyGoal {
  readonly id: DailyMetric;
  readonly name: string;
  readonly about: string;
  readonly gems: number;
}
export const DAILY_GOALS: readonly DailyGoal[] = [
  { id: 'collect', name: 'اجمع أرباحك', about: 'اجمع أرباح العمل الحر اليوم', gems: 2 },
  { id: 'work', name: 'خلّص مهمة شغل', about: 'حل مهمة صحيحة بدوامك اليوم', gems: 3 },
  { id: 'contest', name: 'صفقة الليلة', about: 'العب الفعالية أو تدريبها اليوم', gems: 3 },
];

/* ---------- دعوة الأصدقاء ---------- */

export interface ReferralPolicy {
  readonly rewardMinor: string;
  /** كم يكسب المدعو من شغله قبل ما تنصرف المكافأة للاثنين. */
  readonly needMinor: string;
  readonly max: number;
  /** مدة إدخال الرمز من بداية الحساب. */
  readonly days: number;
}
export const REFERRAL_POLICY: ReferralPolicy = {
  rewardMinor: '250000',
  needMinor: '250000',
  max: 20,
  days: 7,
};
