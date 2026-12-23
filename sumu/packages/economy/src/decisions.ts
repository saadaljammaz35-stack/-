/**
 * أسئلة قرارات قصيرة تُولَّد من أرقام، للمقابلات ومهام الدوام. الجواب يبقى في الخادم.
 * كل سؤال له جواب واحد صحيح وخياران قريبان، ويُحل بحساب بسيط لا بالتخمين.
 */
import type { FieldId } from './careers.ts';
import { formatMinor } from './money.ts';

export interface Decision {
  readonly prompt: string;
  readonly options: string[];
  readonly answer: number;
}

/** يعيد عدداً من 0 إلى n-1. الخادم يمرر مولّده الآمن، والاختبار يمرر بذرة ثابتة. */
export type Pick = (n: number) => number;

const money = (minor: number) => `${formatMinor(BigInt(minor), 'SAR', { decimals: 'auto' })} ر.س`;

function shuffled(pick: Pick, prompt: string, right: string, wrong: readonly string[]): Decision {
  const others = [...new Set(wrong)].filter((item) => item !== right).slice(0, 2);
  const options = [...others];
  const answer = pick(options.length + 1);
  options.splice(answer, 0, right);
  return { prompt, options, answer };
}

type Maker = (pick: Pick) => Decision;

const change: Maker = (pick) => {
  const price = (12 + pick(76)) * 100 + pick(4) * 25;
  const paid = price < 5_000 ? 5_000 : 10_000;
  const rest = paid - price;
  return shuffled(
    pick,
    `الفاتورة ${money(price)} والعميل دفع ${money(paid)}. كم ترجّع له؟`,
    money(rest),
    [money(rest + 1_000), money(rest + 500), money(Math.max(25, rest - 500))],
  );
};

const discount: Maker = (pick) => {
  const price = (20 + pick(60)) * 1_000;
  const percent = [10, 15, 20, 25][pick(4)] ?? 10;
  const after = price - (price * percent) / 100;
  return shuffled(
    pick,
    `سعر المنتج ${money(price)} وعليه خصم ${percent}%. كم يدفع العميل؟`,
    money(after),
    [money((price * percent) / 100), money(price - percent * 100), money(after + 1_000)],
  );
};

const route: Maker = (pick) => {
  const base = 18 + pick(12);
  const a = { km: base, wait: 14 + pick(6) };
  const b = { km: base + 6, wait: 1 + pick(4) };
  const c = { km: base + 3, wait: 13 + pick(5) };
  const minutes = ({ km, wait }: typeof a) => km + wait;
  const label = (name: string, { km, wait }: typeof a) =>
    `${name}: ${km} دقيقة قيادة و${wait} دقائق انتظار`;
  const list = [label('الطريق الأول', a), label('الطريق الثاني', b), label('الطريق الثالث', c)];
  const times = [minutes(a), minutes(b), minutes(c)];
  return {
    prompt: 'عندك توصيلة مستعجلة. أي طريق يوصلها أسرع؟',
    options: list,
    answer: times.indexOf(Math.min(...times)),
  };
};

const stock: Maker = (pick) => {
  const perDay = 6 + pick(9);
  const days = 4 + pick(5);
  const left = perDay * days;
  return shuffled(
    pick,
    `باقي ${left} قطعة وتبيعون ${perDay} باليوم. كم يوم يكفي المخزون؟`,
    `${days} أيام`,
    [`${days + 2} أيام`, `${Math.max(1, days - 2)} أيام`],
  );
};

const margin: Maker = (pick) => {
  const cost = (15 + pick(30)) * 100;
  const price = cost + (5 + pick(15)) * 100;
  const count = 10 + pick(4) * 5;
  const profit = (price - cost) * count;
  return shuffled(
    pick,
    `تكلفة القطعة ${money(cost)} وتبيعها بـ${money(price)}. بعت ${count} قطعة. كم مجمل ربحك؟`,
    money(profit),
    [money(price * count), money(profit + (price - cost) * 5)],
  );
};

const average: Maker = (pick) => {
  const base = 40 + pick(40);
  const values = [base - 6, base, base + 6];
  return shuffled(
    pick,
    `مبيعات ثلاث أيام: ${values[0]} و${values[1]} و${values[2]}. كم المتوسط؟`,
    String(base),
    [String(base + 6), String(base - 3)],
  );
};

const dose: Maker = (pick) => {
  const every = [6, 8, 12][pick(3)] ?? 8;
  const days = 3 + pick(5);
  const total = (24 / every) * days;
  return shuffled(pick, `جرعة كل ${every} ساعات لمدة ${days} أيام. كم حبة تصرف؟`, `${total} حبة`, [
    `${total + days} حبة`,
    `${Math.max(1, total - days)} حبة`,
  ]);
};

const urgency: Maker = (pick) => {
  const cases = [
    ['عميل نظامه متوقف بالكامل', 'طلب تغيير لون في التقرير', 'سؤال عن موعد التحديث الجاي'],
    ['تسرّب ماء عند لوحة كهرباء', 'لمبة ممر مطفية', 'باب يصدر صوت'],
    ['موعد تسليم اليوم وناقصه توقيع', 'اجتماع الأسبوع الجاي', 'ترتيب ملفات السنة الماضية'],
  ] as const;
  const [first, ...rest] = cases[pick(cases.length)] ?? cases[0];
  return shuffled(pick, 'وصلتك ثلاث طلبات بنفس اللحظة. بأيها تبدأ؟', first, rest);
};

const workload: Maker = (pick) => {
  const people = 3 + pick(4);
  const each = 4 + pick(5);
  return shuffled(
    pick,
    `عندك ${people * each} مهمة و${people} موظفين. كم مهمة لكل واحد؟`,
    `${each} مهام`,
    [`${each + 2} مهام`, `${each - 2} مهام`],
  );
};

const BY_FIELD: Readonly<Record<FieldId, readonly Maker[]>> = {
  retail: [change, discount, stock],
  logistics: [route, stock, workload],
  hospitality: [change, stock, workload],
  tech: [urgency, average, workload],
  finance: [margin, average, discount],
  health: [dose, urgency, stock],
  education: [average, workload, dose],
  engineering: [urgency, workload, stock],
  media: [average, discount, margin],
  management: [workload, margin, urgency],
};

export function makeDecision(field: FieldId, pick: Pick): Decision {
  const makers = BY_FIELD[field];
  const maker = makers[pick(makers.length)] ?? change;
  return maker(pick);
}
