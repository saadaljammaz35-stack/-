/**
 * محرك العمل الحر (القسمان 16 و17).
 *
 * الحالة تُحسب من لحظات الخادم فقط. لا يوجد عدّاد يعمل كل ثانية: أي سؤال عن الحالة يُجاب
 * بتسوية واحدة من آخر لحظة محفوظة إلى الآن.
 *
 * قواعد مثبتة هنا:
 *  - العادي ينتج حتى تمتلئ السعة ثم يتوقف، ولا تعويض عن فترة التوقف.
 *  - الدورة الجارية تكمل بشروط بدايتها، والتي بعدها بالشروط الجديدة (مقترح القسم 17).
 *  - الجمع يحوّل المكتمل فقط ويحتفظ بجزء الدورة المتبقي.
 *  - الجمع التلقائي يودع كل دورة لحظة اكتمالها، فلا تمتلئ السعة معه.
 */
import { divideRounded } from './money.ts';

export const FREELANCE = {
  basePayMinor: 5_000n,
  speed: { initialSec: 3_600, stepSec: 48, steps: 50 },
  storage: { initialSec: 14_400, stepSec: 1_440, steps: 50 },
  skill: { maxLevel: 100, maxFactor: 100 },
  equipment: { maxLevel: 75, maxFactor: 2 },
  hq: { minFactor: 1, maxFactor: 5 },
} as const;

/** المعاملات أعداد صحيحة من جزء بالمليون: ‎1_000_000n = ×1. */
export const FACTOR_ONE = 1_000_000n;

function assertStep(value: number, max: number, name: string): void {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${name} must be an integer between 0 and ${max}`);
  }
}

export function cycleSeconds(speedUpgrades: number): number {
  assertStep(speedUpgrades, FREELANCE.speed.steps, 'speedUpgrades');
  return FREELANCE.speed.initialSec - FREELANCE.speed.stepSec * speedUpgrades;
}

export function capacitySeconds(storageUpgrades: number): number {
  assertStep(storageUpgrades, FREELANCE.storage.steps, 'storageUpgrades');
  return FREELANCE.storage.initialSec + FREELANCE.storage.stepSec * storageUpgrades;
}

/** مقترح: نمو خطي من ×1 عند المستوى صفر إلى ×100 عند المستوى 100. */
export function skillFactor(level: number): bigint {
  assertStep(level, FREELANCE.skill.maxLevel, 'skillLevel');
  const span = BigInt(FREELANCE.skill.maxFactor - 1) * FACTOR_ONE;
  return FACTOR_ONE + (span * BigInt(level)) / BigInt(FREELANCE.skill.maxLevel);
}

/** مقترح: نمو خطي من ×1 إلى ×2 عند المستوى 75. */
export function equipmentFactor(level: number): bigint {
  assertStep(level, FREELANCE.equipment.maxLevel, 'equipmentLevel');
  const span = BigInt(FREELANCE.equipment.maxFactor - 1) * FACTOR_ONE;
  return FACTOR_ONE + (span * BigInt(level)) / BigInt(FREELANCE.equipment.maxLevel);
}

/** معامل المقر = 1 + 4 × الدرجة الموزونة (0..1 بجزء من المليون). بلا مقر يعود إلى ×1. */
export function hqFactor(scorePpm: bigint | null): bigint {
  if (scorePpm === null) return FACTOR_ONE;
  if (scorePpm < 0n || scorePpm > FACTOR_ONE) throw new RangeError('score must be within 0..1');
  return FACTOR_ONE + BigInt(FREELANCE.hq.maxFactor - FREELANCE.hq.minFactor) * scorePpm;
}

export interface Factors {
  readonly skill: bigint;
  readonly equipment: bigint;
  readonly hq: bigint;
}

/** ربح الدورة بالهللات، ويُقرَّب مرة واحدة إلى أقرب هللة عند الاستحقاق. */
export function cyclePayMinor({ skill, equipment, hq }: Factors): bigint {
  return divideRounded(
    FREELANCE.basePayMinor * skill * equipment * hq,
    FACTOR_ONE * FACTOR_ONE * FACTOR_ONE,
    'HALF_UP',
  );
}

/** الدخل اليومي المحتمل مع جمع متواصل. تقدير للعرض وليس وعداً. */
export function potentialDailyPayMinor(payMinor: bigint, cycleSec: number): bigint {
  return divideRounded(payMinor * 86_400n, BigInt(cycleSec), 'DOWN');
}

export interface CycleTerms {
  readonly cycleMs: number;
  readonly payMinor: bigint;
}

export interface FreelanceState {
  /** لحظة آخر تسوية (مللي ثانية UTC). */
  readonly settledAtMs: number;
  /** شروط الدورة الجارية كما كانت عند بدايتها. */
  readonly current: CycleTerms;
  /** ما انقضى من الدورة الجارية. */
  readonly progressMs: number;
  /** الزمن الذي تشغله الدورات المكتملة غير المجموعة من السعة. */
  readonly storedMs: number;
  readonly readyMinor: bigint;
  readonly readyCycles: number;
}

export interface SettleInput {
  readonly untilMs: number;
  /** شروط الدورات التي تبدأ بعد الجارية. */
  readonly next: CycleTerms;
  readonly capacityMs: number;
  readonly autoCollect: boolean;
}

export interface SettleResult {
  readonly state: FreelanceState;
  readonly autoMinor: bigint;
  readonly autoCycles: number;
  /** زمن توقف فيه الإنتاج لامتلاء السعة. لا يُعوَّض. */
  readonly idleMs: number;
}

export function startFreelance(atMs: number, terms: CycleTerms): FreelanceState {
  return {
    settledAtMs: atMs,
    current: terms,
    progressMs: 0,
    storedMs: 0,
    readyMinor: 0n,
    readyCycles: 0,
  };
}

/** يسوّي الإنتاج من آخر لحظة محفوظة إلى `untilMs` بدفعة حساب واحدة. */
export function settleFreelance(state: FreelanceState, input: SettleInput): SettleResult {
  const { untilMs, next, capacityMs, autoCollect } = input;
  const elapsed = untilMs - state.settledAtMs;
  // ساعة الخادم لا ترجع للخلف؛ إن حدث فرق بسيط بين الأجهزة نعيد الحالة كما هي.
  if (elapsed <= 0) return { state, autoMinor: 0n, autoCycles: 0, idleMs: 0 };

  const room = autoCollect ? elapsed : Math.max(0, capacityMs - state.storedMs - state.progressMs);
  let time = Math.min(elapsed, room);
  const idleMs = elapsed - time;

  // الدورة التي لم تبدأ بعد تأخذ الشروط الجديدة، والجارية تكمل بشروط بدايتها.
  let current = state.progressMs === 0 ? next : state.current;
  let progressMs = state.progressMs;
  let cycles = 0;
  let pay = 0n;
  let occupied = 0;

  const toFinish = current.cycleMs - progressMs;
  if (time >= toFinish) {
    time -= toFinish;
    cycles += 1;
    pay += current.payMinor;
    occupied += current.cycleMs;
    progressMs = 0;
    current = next;
    const more = Math.floor(time / next.cycleMs);
    cycles += more;
    pay += next.payMinor * BigInt(more);
    occupied += next.cycleMs * more;
    time -= next.cycleMs * more;
  }
  progressMs += time;

  return {
    state: {
      settledAtMs: untilMs,
      current,
      progressMs,
      storedMs: autoCollect ? state.storedMs : state.storedMs + occupied,
      readyMinor: autoCollect ? state.readyMinor : state.readyMinor + pay,
      readyCycles: autoCollect ? state.readyCycles : state.readyCycles + cycles,
    },
    autoMinor: autoCollect ? pay : 0n,
    autoCycles: autoCollect ? cycles : 0,
    idleMs,
  };
}

/** يجمع كل المكتمل ويحرر زمنه من السعة. جزء الدورة الجارية يبقى. */
export function collectFreelance(state: FreelanceState): {
  readonly state: FreelanceState;
  readonly collectedMinor: bigint;
  readonly collectedCycles: number;
} {
  return {
    state: { ...state, storedMs: 0, readyMinor: 0n, readyCycles: 0 },
    collectedMinor: state.readyMinor,
    collectedCycles: state.readyCycles,
  };
}

/** لحظة امتلاء السعة إن استمر الإنتاج يدوياً، أو null إذا امتلأت. */
export function storageFullAtMs(state: FreelanceState, capacityMs: number): number | null {
  const room = capacityMs - state.storedMs - state.progressMs;
  return room <= 0 ? null : state.settledAtMs + room;
}

/* ---------- أسعار الترقيات (مقترحة للمعايرة) ---------- */

export type UpgradeKind = 'speed' | 'storage' | 'skill' | 'equipment';
export const UPGRADE_KINDS = ['speed', 'storage', 'skill', 'equipment'] as const;

export const UPGRADE_LIMITS: Readonly<Record<UpgradeKind, number>> = {
  speed: FREELANCE.speed.steps,
  storage: FREELANCE.storage.steps,
  skill: FREELANCE.skill.maxLevel,
  equipment: FREELANCE.equipment.maxLevel,
};

/** سعر الترقية رقم n بالريال = a·n + b·n². منحنى تدريجي بلا كسور، وقيمه في جدول الإعدادات. */
export interface UpgradePrices {
  readonly speed: readonly [number, number];
  readonly storage: readonly [number, number];
  readonly skill: readonly [number, number];
  readonly equipment: readonly [number, number];
}

/** سعر الوصول إلى `level` من المستوى الذي قبله، أو null إذا وصل الحد المعتمد. */
export function upgradePriceMinor(
  prices: UpgradePrices,
  kind: UpgradeKind,
  level: number,
): bigint | null {
  if (level < 1 || level > UPGRADE_LIMITS[kind]) return null;
  const [a, b] = prices[kind];
  return BigInt(a * level + b * level * level) * 100n;
}
