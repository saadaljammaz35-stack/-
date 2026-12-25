/** نصوص المتجر والجواهر والإنجازات ودعوة الأصدقاء (القسم 28). */
import { counted } from '../lib/format.ts';

type Names<K extends string> = Readonly<Record<K, string>>;
const GEMS = { one: 'جوهرة', two: 'جوهرتين', few: 'جواهر', many: 'جوهرة' };
const FRIENDS = { one: 'صديق واحد', two: 'صديقين', few: 'أصدقاء', many: 'صديق' };

export const storeStrings = {
  store: {
    title: 'متجر سُمُوّ',
    gems: 'جواهرك',
    gemsOf: (n: number) => counted(n, GEMS),
    earn: 'اكسب جواهر',
    history: 'سجل الجواهر',
    promise: 'كل اللي هنا شكل وبس. ما يزيد دخلك ولا ترتيبك، والجواهر تنكسب باللعب وما تنباع.',
    kinds: {
      frame: 'إطارات',
      card: 'بطاقات',
      theme: 'ثيمات',
      icons: 'أيقونات',
    } as Names<'frame' | 'card' | 'theme' | 'icons'>,
    withTier: (tier: string) => `مع ${tier}`,
    owned: 'عندك',
    equipped: 'تلبسه الحين',
    usable: 'متاح لك',
    preview: 'كذا يطلع شكله',
    price: 'السعر',
    after: 'يبقى لك',
    buy: (price: string) => `خذه بـ${price}`,
    bought: 'صار من مقتنياتك',
    missing: (n: number) => `ينقصك ${counted(n, GEMS)}`,
    equip: 'البسه',
    worn: 'تغيّر الشكل',
    unequip: 'رجّع الشكل الأصلي',
    unworn: 'رجع الشكل الأصلي',
    refund: 'رجّعه واسترد جواهرك',
    refundHint: (left: string) => `تقدر ترجعه خلال ${left}، مرة وحدة لكل شكل.`,
    refunded: 'رجعت جواهرك',
    seeTiers: 'شف الباقات',
    original: 'الشكل الأصلي',

    goalsTitle: 'الأهداف والإنجازات',
    daily: 'أهداف اليوم',
    resets: (left: string) => `تتجدد بعد ${left}`,
    achievements: 'الإنجازات',
    claim: 'استلم',
    claimed: 'استلمتها',
    got: (n: number) => `وصلتك ${counted(n, GEMS)}`,
    progress: (have: string, need: string) => `${have} من ${need}`,
    ready: 'جاهزة',

    gemsTitle: 'سجل الجواهر',
    noGems: 'ما كسبت جواهر للحين',
    noGemsBody: 'كمّل أهداف اليوم وتوصلك أول جواهرك.',
    balanceAfter: (n: number) => `الرصيد ${n}`,

    referral: 'ادعُ أصدقاءك',
    referralBody: (reward: string) => `لك ${reward} ولصديقك مثلها`,
    code: 'رمز دعوتك',
    codeHint: 'هو نفسه رقمك في اللعبة.',
    share: 'أرسله لصديقك',
    shareText: (code: string) =>
      `تعال العب معي سُمُوّ، ابدأ من الصفر وابنِ إمبراطوريتك. رمز دعوتي: ${code}`,
    how: (need: string, reward: string) =>
      `صديقك يدخل رمزك في أول أيامه، ولما يكسب ${need} من شغله توصل كل واحد منكم ${reward}.`,
    friends: 'اللي انضموا برمزك',
    count: (n: number, max: number) => `كسبت من ${counted(n, FRIENDS)}، والحد ${max}`,
    noFriends: 'ما انضم أحد برمزك للحين',
    friendState: {
      waiting: 'يكمّل الشرط',
      rewarded: 'وصلت المكافأة',
      capped: 'وصلت الحد الأعلى',
    } as Names<'waiting' | 'rewarded' | 'capped'>,
    enter: 'عندك رمز صديق؟',
    enterHint: (when: string) => `تقدر تدخله لين ${when}`,
    enterLabel: 'رقم صديقك، 7 خانات',
    enterAction: 'أدخل الرمز',
    entered: 'انربطت دعوتك بصديقك',
    invitedBy: 'اللي دعاك',
  },
} as const;
