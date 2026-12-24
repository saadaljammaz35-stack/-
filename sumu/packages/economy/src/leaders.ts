/** الصدارة (القسم 26): فئات منفصلة من لقطة وحدة، وألقاب من صافي الثروة، ومزايا شكلية للثلاثة الأوائل. */

export const LEADER_CATEGORIES = [
  'wealth',
  'trade',
  'companies',
  'property',
  'clubs',
  'events',
] as const;
export type LeaderCategory = (typeof LEADER_CATEGORIES)[number];

export interface LeaderCategoryDef {
  readonly name: string;
  /** وش ينحسب بالضبط، يظهر فوق القائمة. */
  readonly about: string;
  /** مبلغ بالريال أو نقاط. */
  readonly unit: 'money' | 'points';
}
export const LEADERS: Readonly<Record<LeaderCategory, LeaderCategoryDef>> = {
  wealth: {
    name: 'الثروة',
    about: 'صافي ما تملكه ناقص ما عليك، بتقييم السوق وصرف موحد. ودائع عملاء بنكك ما تدخل',
    unit: 'money',
  },
  trade: {
    name: 'التجارة',
    about:
      'مبيعات فروعك لزباين المدينة آخر 7 أيام حسب حصتك. البيع بين اللاعبين والتحويلات ما تنحسب',
    unit: 'money',
  },
  companies: {
    name: 'الشركات',
    about: 'قيمة حصصك في الشركات من أصولها ناقص التزاماتها',
    unit: 'money',
  },
  property: { name: 'العقار', about: 'قيمة عقاراتك بتقييم السوق الحين', unit: 'money' },
  clubs: { name: 'الأندية', about: 'نقاط ناديك من نتائج البطولات الرسمية', unit: 'points' },
  events: {
    name: 'الفعاليات',
    about: 'نقاط مراكزك في فعاليات آخر 90 يوم',
    unit: 'points',
  },
};

/** ألقاب الثروة بالريال، من الصفر إلى القمّة. */
export const WEALTH_TITLES: readonly { readonly from: number; readonly name: string }[] = [
  { from: 0, name: 'بادي الدرب' },
  { from: 10_000, name: 'كادّ على نفسه' },
  { from: 50_000, name: 'مستور الحال' },
  { from: 250_000, name: 'ميسور' },
  { from: 1_000_000, name: 'مليونير' },
  { from: 10_000_000, name: 'راعي حلال' },
  { from: 50_000_000, name: 'وجيه السوق' },
  { from: 250_000_000, name: 'كبير التجار' },
  { from: 1_000_000_000, name: 'ملياردير' },
  { from: 10_000_000_000, name: 'ركن الاقتصاد' },
  { from: 100_000_000_000, name: 'أسطورة سُمُوّ' },
];

export function wealthTitle(netMinor: bigint): {
  name: string;
  next: { name: string; fromMinor: bigint } | null;
} {
  let index = 0;
  for (const [at, title] of WEALTH_TITLES.entries()) {
    if (netMinor >= BigInt(title.from) * 100n) index = at;
  }
  const next = WEALTH_TITLES[index + 1];
  return {
    name: WEALTH_TITLES[index]?.name ?? '',
    next: next === undefined ? null : { name: next.name, fromMinor: BigInt(next.from) * 100n },
  };
}

/** مزايا الثلاثة الأوائل عالمياً في الثروة. شكلية فقط وترجع مع تغير الترتيب. */
export const LEADER_HONOURS: Readonly<Record<1 | 2 | 3, { name: string; perks: string }>> = {
  1: { name: 'صقر سُمُوّ الذهبي', perks: 'إطار ذهبي وتاج حول صورتك في كل مكان' },
  2: { name: 'صقر سُمُوّ الفضي', perks: 'إطار فضي وشارة بجنب اسمك' },
  3: { name: 'صقر سُمُوّ البرونزي', perks: 'إطار برونزي وشارة بجنب اسمك' },
};
