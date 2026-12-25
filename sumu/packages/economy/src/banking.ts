/** البنوك (القسم 12): حدود البنك المركزي، ونموذج عملاء السوق، وضمان الودائع. */
import { unitOf, wave } from './noise.ts';

export interface BankTermsValue {
  readonly transferFlatMinor: bigint;
  readonly transferBps: number;
  /** سعر إصدار البطاقات من السعر المرجعي: 10000 = نفسه. */
  readonly cardFeeBps: number;
  /** ربح إضافي على الودائع عن كل 30 يوم، بنقاط الأساس. */
  readonly depositExtraBps: number;
  /** هامش البنك اليومي على التمويل بأجزاء المليون. */
  readonly loanMarginPpm: number;
}

export interface BankRange {
  readonly min: number;
  readonly max: number;
}

export interface BankPolicy {
  readonly range: Readonly<
    Record<
      'transferFlatMinor' | 'transferBps' | 'cardFeeBps' | 'depositExtraBps' | 'loanMarginPpm',
      BankRange
    >
  >;
  /** ساعات إعلان السعر قبل سريانه. */
  readonly noticeHours: number;
  /** نسبة ما يبقى سيولة من ودائع اللاعبين. */
  readonly reserveBps: number;
  /** أعلى تمويل قائم من مال البنك وودائع لاعبيه. */
  readonly lendingBps: number;
  /** أعلى تمويل لعميل واحد من مال البنك. */
  readonly singleBps: number;
  /** أقل مال للبنك من رأس مال التأسيس: تحته يتقيد، وتحت الحد الأدنى يُصفّى بعد المهلة. */
  readonly healthyBps: number;
  readonly criticalBps: number;
  readonly graceDays: number;
  readonly reviewMinutes: number;
  readonly maxBranches: number;
}

export const BANK_POLICY: BankPolicy = {
  range: {
    transferFlatMinor: { min: 0, max: 1_500 },
    transferBps: { min: 0, max: 50 },
    cardFeeBps: { min: 5_000, max: 15_000 },
    depositExtraBps: { min: 0, max: 150 },
    loanMarginPpm: { min: 0, max: 900 },
  },
  noticeHours: 1,
  reserveBps: 2_000,
  lendingBps: 8_000,
  singleBps: 1_500,
  healthyBps: 8_000,
  criticalBps: 3_000,
  graceDays: 3,
  reviewMinutes: 10,
  maxBranches: 5,
};

/* ---------- بطاقات البنوك (القسم 10) ---------- */

export const BANK_CARD_IDS = ['gold', 'signature'] as const;
export type BankCardId = (typeof BANK_CARD_IDS)[number];

export interface BankCardValue {
  readonly name: string;
  readonly cashbackBps: number;
  readonly maxDailyMinor: bigint;
  readonly minWealthMinor: bigint;
  /** موقوف الإصدار ما يطلع لعميل جديد، وبطاقات أصحابه تكمل. */
  readonly offered: boolean;
}

/** مقترح: أعلى استرجاع نقدي يسمح به البنك المركزي، ويدفعه البنك من ماله. */
export const MAX_CASHBACK_BPS = 150;

/** نطاق شروط البطاقة حول المرجع: الحد من نصفه لضعفه، والثروة من نصفها لثلاثة أضعافها. */
export const cardBounds = (reference: {
  readonly maxDailyMinor: string;
  readonly minWealthMinor: string;
}) => {
  const limit = BigInt(reference.maxDailyMinor);
  const wealth = BigInt(reference.minWealthMinor);
  return {
    cashbackBps: { min: 0, max: MAX_CASHBACK_BPS },
    maxDailyMinor: { min: limit / 2n, max: limit * 2n },
    minWealthMinor: { min: wealth / 2n, max: wealth * 3n },
  };
};

/** مقترح: بطاقات بنك المدى. أسهل شرطاً في الأولى، وأكرم مكافأة في الثانية. */
export const MADA_CARDS: Readonly<Record<BankCardId, BankCardValue>> = {
  gold: {
    name: 'الأفق',
    cashbackBps: 30,
    maxDailyMinor: 60_000_000n,
    minWealthMinor: 3_000_000n,
    offered: true,
  },
  signature: {
    name: 'الأفق الخاصة',
    cashbackBps: 120,
    maxDailyMinor: 8_000_000_000n,
    minWealthMinor: 200_000_000n,
    offered: true,
  },
};

/** افتتاح كل فرع أغلى من اللي قبله. */
export const bankBranchMinor = (existing: number, priceLevel: number): bigint =>
  BigInt(Math.round((350_000_000 + 200_000_000 * existing) * priceLevel));
export const TELLER_DAILY_MINOR = 45_000n;
export const BANK_BRANCH_DAILY_MINOR = 1_800_000n;
/** كم موظف يحتاجه كل ألف عميل. */
export const tellersNeeded = (customers: number): number => Math.max(4, Math.ceil(customers / 900));

export interface BankFacts {
  readonly ownMinor: bigint;
  readonly branches: number;
  readonly tellers: number;
  readonly reputationPpm: number;
  readonly terms: BankTermsValue;
}

export interface BankDay {
  readonly customers: number;
  readonly retailDeposits: bigint;
  readonly retailLoans: bigint;
  readonly loanIncome: bigint;
  readonly feeIncome: bigint;
  readonly depositCost: bigint;
  readonly loanLosses: bigint;
  readonly runningCost: bigint;
  readonly netMinor: bigint;
  readonly reputationPpm: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** أساس ربح التمويل وتكلفة الودائع اليومي لعملاء السوق، بأجزاء المليون. */
const RETAIL_LOAN_PPM = 1_900;
const RETAIL_DEPOSIT_PPM = 700;

/**
 * يوم واحد لعملاء السوق (محاكاة معلنة، وليسوا لاعبين). السعر العالي يرفع ربح الواحد ويقلل العدد،
 * والموظفون القليلون ينزلون السمعة، والتمويل محدود بمال البنك وودائعه.
 */
export function bankDay(facts: BankFacts, day: number, seed: string): BankDay {
  const { terms } = facts;
  const mood = 1 + 0.06 * wave(`${seed}:mood`, day);
  const reputation = facts.reputationPpm / 1_000_000;
  const feePull =
    1.12 -
    0.02 * (Number(terms.transferFlatMinor) / 100) -
    0.004 * terms.transferBps -
    0.18 * (terms.cardFeeBps / 10_000 - 1);
  const depositPull = 0.85 + terms.depositExtraBps / 260;
  const reach = 5_200 * Math.pow(Math.max(1, facts.branches), 0.82);
  const customers = Math.max(
    0,
    Math.round(reach * (0.35 + 0.9 * reputation) * clamp(feePull, 0.3, 1.2) * mood),
  );
  const needed = tellersNeeded(customers);
  const service = clamp(facts.tellers / needed, 0.25, 1);
  const served = Math.round(customers * (0.45 + 0.55 * service));
  const own = Number(facts.ownMinor > 0n ? facts.ownMinor : 0n);
  const deposits = Math.min(served * 4_200_000 * depositPull, own * 6);
  const demand = clamp(1.3 - terms.loanMarginPpm / 1_300, 0.2, 1.3);
  const loans = Math.min(deposits * 0.8 + own * 0.35, served * 3_400_000 * demand);
  const loanIncome = (loans * (RETAIL_LOAN_PPM + terms.loanMarginPpm)) / 1_000_000;
  const depositCost =
    (deposits * (RETAIL_DEPOSIT_PPM + (terms.depositExtraBps * 100) / 30)) / 1_000_000;
  const feeIncome =
    served *
    (12 +
      0.35 * Number(terms.transferFlatMinor) +
      9 * terms.transferBps +
      40 * (terms.cardFeeBps / 10_000));
  const bad = 160 + 160 * unitOf(`${seed}:bad:${String(day)}`) + terms.loanMarginPpm * 0.3;
  const loanLosses = (loans * bad) / 1_000_000;
  const runningCost =
    Number(TELLER_DAILY_MINOR) * facts.tellers + Number(BANK_BRANCH_DAILY_MINOR) * facts.branches;
  const whole = (value: number) => BigInt(Math.round(value));
  const parts = {
    loanIncome: whole(loanIncome),
    feeIncome: whole(feeIncome),
    depositCost: whole(depositCost),
    loanLosses: whole(loanLosses),
    runningCost: whole(runningCost),
  };
  const drift = (service - 0.8) * 9_000 + (clamp(feePull, 0.3, 1.2) - 0.95) * 6_000;
  return {
    customers: served,
    retailDeposits: whole(deposits),
    retailLoans: whole(loans),
    ...parts,
    netMinor:
      parts.loanIncome + parts.feeIncome - parts.depositCost - parts.loanLosses - parts.runningCost,
    reputationPpm: Math.round(clamp(facts.reputationPpm + drift, 50_000, 950_000)),
  };
}

/** الضمان لكل مودع في كل بنك على مجموع ودائعه كلها، والباقي مطالبة على ناتج التصفية. */
export function insuredPart(
  totalMinor: bigint,
  coverageMinor: bigint,
): { readonly insuredMinor: bigint; readonly claimMinor: bigint } {
  const insuredMinor = totalMinor < coverageMinor ? totalMinor : coverageMinor;
  return { insuredMinor, claimMinor: totalMinor - insuredMinor };
}

/** نصيب المطالبات من ناتج التصفية. الضامن يحل محل من عوضه بنفس النسبة. */
export function estateRatioPpm(estateMinor: bigint, depositsMinor: bigint): number {
  if (depositsMinor <= 0n || estateMinor >= depositsMinor) return 1_000_000;
  return estateMinor <= 0n ? 0 : Number((estateMinor * 1_000_000n) / depositsMinor);
}
