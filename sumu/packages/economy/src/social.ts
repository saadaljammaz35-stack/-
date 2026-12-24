/**
 * قواعد المجتمع (القسم 27): حدود النشر، وتسعير الإعلان بالوصول الفعلي، وأرباح صناع المحتوى من
 * رسوم مصروفة فعلاً بعدد أشخاص مختلفين، فالنقر المتكرر ما يزيد شي.
 */

export interface SocialPolicy {
  readonly postMax: number;
  readonly bioMax: number;
  readonly messageMax: number;
  readonly images: number;
  readonly tags: number;
  readonly pollHours: readonly number[];
  readonly groupMembers: number;
  readonly trendHours: number;
  readonly ad: {
    /** سعر الوصول لشخص واحد، بالريال. */
    readonly reachMinor: string;
    readonly minBudgetMinor: string;
    readonly maxBudgetMinor: string;
    readonly days: readonly number[];
    /** إعلان واحد بعد كل هذا العدد من المنشورات. */
    readonly everyPosts: number;
    /** الحساب الجديد ما ينحسب وصولاً، فما ينفع فتح حسابات للإعلان. */
    readonly viewerHours: number;
    /** نصيب صاحب المنشور المرعي، أو صناع المحتوى من الإعلان العادي. */
    readonly creatorBps: number;
  };
  readonly creator: {
    readonly followers: number;
    readonly posts: number;
    readonly days: number;
    readonly payTime: string;
    /** المتفاعل ينحسب إذا كان حسابه أقدم من كذا يوم. */
    readonly engagerDays: number;
  };
}

export const SOCIAL_POLICY: SocialPolicy = {
  postMax: 500,
  bioMax: 160,
  messageMax: 1_000,
  images: 4,
  tags: 5,
  pollHours: [6, 24, 72],
  groupMembers: 50,
  trendHours: 24,
  ad: {
    reachMinor: '200',
    minBudgetMinor: '20000',
    maxBudgetMinor: '100000000',
    days: [1, 3, 7, 14],
    everyPosts: 6,
    viewerHours: 24,
    creatorBps: 6_000,
  },
  creator: { followers: 10, posts: 5, days: 7, payTime: '21:20', engagerDays: 3 },
};

export const MESSAGE_POLICIES = {
  open: { name: 'الكل', about: 'أي لاعب يراسلك مباشرة' },
  requests: { name: 'بطلب', about: 'اللي ما تتابعه تجيك رسالته كطلب تقبله أو ترفضه' },
  closed: { name: 'اللي أتابعهم بس', about: 'ما أحد يراسلك إلا اللي تتابعه' },
} as const;
export type MessagePolicy = keyof typeof MESSAGE_POLICIES;

/** الوسوم من النص نفسه، بترتيبها وبدون تكرار. */
export function extractTags(text: string, max: number): string[] {
  const found = new Map<string, string>();
  for (const match of text.matchAll(/(?<![\p{L}\p{N}_])#([\p{L}\p{N}\p{M}_]{2,30})/gu)) {
    const label = match[1]!;
    const key = label.toLowerCase();
    if (!found.has(key)) found.set(key, label);
  }
  return [...found.values()].slice(0, max);
}

const latinDigits = (text: string) =>
  text.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 0xf));

/**
 * معلومات شخصية حقيقية ما تنشر: رقم اتصال أو بريد أو رابط موقع على الخريطة.
 * أرقام اللعبة (رقم اللاعب والحساب والمبالغ) مسموحة.
 */
export function privateInfo(text: string): 'phone' | 'email' | 'place' | null {
  const plain = latinDigits(text);
  if (/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}]{2,})+/u.test(plain)) return 'email';
  if (
    /(?:maps\.app\.goo\.gl|goo\.gl\/maps|google\.[a-z.]+\/maps|maps\.apple\.com|geo:)/i.test(plain)
  )
    return 'place';
  if (/(?<!\d)-?\d{1,2}\.\d{4,}\s*[,،]\s*-?\d{1,3}\.\d{4,}(?!\d)/.test(plain)) return 'place';
  const gap = '[\\s.\\-()_]*';
  const digits = (count: string) => `(?:${gap}\\d)${count}`;
  const phones = [
    // جوال سعودي محلي.
    new RegExp(`(?<![\\d,.])0${gap}5${digits('{8}')}(?![\\d,])`),
    // دولي بعلامته.
    new RegExp(`(?:\\+|(?<![\\d,.])00)${digits('{9,14}')}(?!\\d)`),
    new RegExp(`(?<![\\d,.])9${gap}6${gap}6${gap}5${digits('{8}')}(?![\\d,])`),
  ];
  return phones.some((phone) => phone.test(plain)) ? 'phone' : null;
}

/** تكلفة الوصول بعملة الحساب اللي يدفع. */
export const reachFor = (budgetMinor: bigint, priceMinor: bigint): number =>
  Number(budgetMinor / priceMinor);

/**
 * نصيب كل صانع محتوى: كل متفاعل له صوت واحد ينقسم بالتساوي على من تفاعل معهم ذاك اليوم.
 * النتيجة أجزاء من المليون ومجموعها كامل.
 */
export function creatorShares(
  engagements: readonly { readonly creator: string; readonly engager: string }[],
): Map<string, { ppm: number; engaged: number }> {
  const byEngager = new Map<string, Set<string>>();
  for (const { creator, engager } of engagements) {
    byEngager.set(engager, (byEngager.get(engager) ?? new Set()).add(creator));
  }
  const weight = new Map<string, { value: number; engaged: number }>();
  for (const creators of byEngager.values()) {
    for (const creator of creators) {
      const item = weight.get(creator) ?? { value: 0, engaged: 0 };
      weight.set(creator, { value: item.value + 1 / creators.size, engaged: item.engaged + 1 });
    }
  }
  const total = byEngager.size;
  const shares = [...weight]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([creator, item]) => ({
      creator,
      engaged: item.engaged,
      exact: total === 0 ? 0 : (item.value / total) * 1_000_000,
    }));
  const floors = shares.map((item) => Math.floor(item.exact));
  let left = (total === 0 ? 0 : 1_000_000) - floors.reduce((sum, value) => sum + value, 0);
  const order = shares
    .map((item, index) => ({ index, rest: item.exact - Math.floor(item.exact) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    floors[index] = (floors[index] ?? 0) + 1;
    left -= 1;
  }
  return new Map(
    shares.map((item, index) => [item.creator, { ppm: floors[index] ?? 0, engaged: item.engaged }]),
  );
}

export const NEWS_TOPICS = {
  market: 'الأسهم',
  company: 'الشركات',
  bank: 'البنوك',
  aviation: 'الطيران',
  property: 'العقار',
  auction: 'المزادات',
  event: 'الفعاليات',
  club: 'الأندية',
  city: 'المدينة',
} as const;
export type NewsTopicId = keyof typeof NEWS_TOPICS;
