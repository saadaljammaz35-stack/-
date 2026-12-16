/**
 * الكاميرات الذكية (القسم ٣٧): حالة الاتصال، التحقق من الأرقام المجمعة، وتلخيصها.
 *
 * القاعدة الأهم (سيناريو ٢١): الدقيقة التي ما وصلت أرقامها «لا بيانات» (null) — ليست صفرًا، ولا تُعبّأ
 * ولا تُقدّر من غيرها. الكاميرا غير المتصلة ما يظهر لها رقم «الآن».
 *
 * الخصوصية: لا يصل للنظام إلا أرقام مجمعة لكل دقيقة (عدد ومتوسطات). لا صور، لا مقاطع، لا وجوه، لا هوية.
 */
import { riyadhMidnight } from './bookings.js';

export const CAMERA_BUCKET_MS = 60_000;
/** بدون نبضة من خدمة التحليل لأكثر من هذا = غير متصلة */
export const CAMERA_OFFLINE_AFTER_MS = 90_000;
/** رقم «الآن» يُعرض فقط من دقيقة انتهت قبل أقل من هذا */
export const CAMERA_FRESH_MS = 3 * 60_000;
/** أقدم دقيقة تُقبل (بيانات مخزنة مؤقتًا في خدمة التحليل وقت انقطاع الشبكة) */
export const CAMERA_MAX_BACKFILL_MS = 24 * 3_600_000;
export const CAMERA_CLOCK_SKEW_MS = 5_000;
/** أقل تغطية لساعة حتى تدخل في ساعات الذروة واقتراح الموظفين */
export const CAMERA_PROFILE_MIN_MINUTES = 30;

export const CAMERA_LIMITS = {
  maxPeople: 500,
  /** ٣٠ إطارًا في الثانية كحد أعلى */
  maxFramesPerMinute: 1800,
  maxEntriesPerMinute: 1000,
  maxWaitSeconds: 4 * 3600,
  maxBucketsPerRequest: 120,
  maxCpuMsPerMinute: 600_000,
} as const;

export type CameraStatus = 'ACTIVE' | 'PAUSED' | 'REVOKED';
export type CameraConnection = 'NEVER' | 'ONLINE' | 'OFFLINE' | 'PAUSED' | 'REVOKED';
export type CameraSource = 'SYNTHETIC' | 'LIVE';

/** منطقة في الصورة بنسب مئوية صحيحة (٠–١٠٠) — إعدادات تحليل، لا صورة. */
export interface CameraZone {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** خط الدخول: من (x1,y1) إلى (x2,y2) بنسب مئوية. الداخل هو يمين الخط للماشي من نقطته الأولى للثانية. */
export interface CameraLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const pct = (v: number) => Number.isInteger(v) && v >= 0 && v <= 100;

export function isValidZone(z: CameraZone): boolean {
  return pct(z.x) && pct(z.y) && pct(z.w) && pct(z.h) && z.w >= 5 && z.h >= 5 && z.x + z.w <= 100 && z.y + z.h <= 100;
}

export function isValidLine(l: CameraLine): boolean {
  return pct(l.x1) && pct(l.y1) && pct(l.x2) && pct(l.y2) && Math.hypot(l.x2 - l.x1, l.y2 - l.y1) >= 5;
}

export function cameraConnection(c: { status: CameraStatus; lastSeenAt: number | null; streamUp: boolean }, now: number): CameraConnection {
  if (c.status === 'REVOKED') return 'REVOKED';
  if (c.status === 'PAUSED') return 'PAUSED';
  if (c.lastSeenAt === null) return 'NEVER';
  if (!c.streamUp || now - c.lastSeenAt > CAMERA_OFFLINE_AFTER_MS) return 'OFFLINE';
  return 'ONLINE';
}

/**
 * أرقام دقيقة واحدة من خدمة التحليل.
 * - الطابور ووقت الانتظار null إذا ما حُددت منطقة طابور، والداخلون null إذا ما حُدد خط دخول.
 * - وقت الانتظار null أيضًا إذا ما خرج أحد من الطابور في نافذة القياس (ما نقدّره من فراغ).
 */
export interface CameraBucket {
  start: number;
  frames: number;
  peopleAvg: number;
  peopleMax: number;
  queueAvg: number | null;
  queueMax: number | null;
  entries: number | null;
  waitSeconds: number | null;
}

export type BucketProblem = 'NOT_ALIGNED' | 'NOT_FINISHED' | 'TOO_OLD' | 'BEFORE_PAIRING' | 'NO_FRAMES' | 'OUT_OF_RANGE' | 'INCONSISTENT';

export function floorMinute(ms: number): number {
  return Math.floor(ms / CAMERA_BUCKET_MS) * CAMERA_BUCKET_MS;
}

const nonNegInt = (v: number, max: number) => Number.isInteger(v) && v >= 0 && v <= max;
const nonNeg = (v: number, max: number) => Number.isFinite(v) && v >= 0 && v <= max;

/**
 * يتحقق من دقيقة قبل حفظها. الدقيقة لازم تكون انتهت، وبعد أول ربط للكاميرا (ما فيه أرقام قبل وجودها)،
 * وأرقامها متسقة (المتوسط ≤ الأعلى، والطابور جزء من الموجودين).
 */
export function checkBucket(b: CameraBucket, ctx: { now: number; firstPairedAt: number }): BucketProblem | null {
  if (!Number.isInteger(b.start) || b.start % CAMERA_BUCKET_MS !== 0) return 'NOT_ALIGNED';
  if (b.start + CAMERA_BUCKET_MS > ctx.now + CAMERA_CLOCK_SKEW_MS) return 'NOT_FINISHED';
  if (b.start < ctx.now - CAMERA_MAX_BACKFILL_MS) return 'TOO_OLD';
  if (b.start < floorMinute(ctx.firstPairedAt)) return 'BEFORE_PAIRING';
  if (!Number.isInteger(b.frames) || b.frames < 1) return 'NO_FRAMES';
  const L = CAMERA_LIMITS;
  if (!nonNegInt(b.frames, L.maxFramesPerMinute) || !nonNegInt(b.peopleMax, L.maxPeople) || !nonNeg(b.peopleAvg, L.maxPeople)) return 'OUT_OF_RANGE';
  if (b.entries !== null && !nonNegInt(b.entries, L.maxEntriesPerMinute)) return 'OUT_OF_RANGE';
  if (b.waitSeconds !== null && !nonNegInt(b.waitSeconds, L.maxWaitSeconds)) return 'OUT_OF_RANGE';
  if ((b.queueAvg === null) !== (b.queueMax === null)) return 'INCONSISTENT';
  if (b.queueMax !== null && (!nonNegInt(b.queueMax, L.maxPeople) || !nonNeg(b.queueAvg ?? -1, L.maxPeople))) return 'OUT_OF_RANGE';
  if (b.peopleAvg > b.peopleMax) return 'INCONSISTENT';
  if (b.queueMax !== null && b.queueAvg !== null && (b.queueAvg > b.queueMax || b.queueMax > b.peopleMax)) return 'INCONSISTENT';
  if (b.waitSeconds !== null && b.queueMax === null) return 'INCONSISTENT';
  return null;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round1 = (v: number) => Math.round(v * 10) / 10;

export interface CameraHour {
  hour: number;
  /** عدد الدقائق التي وصلت أرقامها في هذي الساعة (٠ = لا بيانات) */
  minutes: number;
  peopleAvg: number | null;
  peopleMax: number | null;
  queueAvg: number | null;
  entries: number | null;
  waitSeconds: number | null;
}

interface Acc {
  minutes: number;
  peopleSum: number;
  peopleMax: number;
  queueSum: number;
  queueN: number;
  queueMax: number;
  entries: number;
  entriesN: number;
  waitSum: number;
  waitN: number;
}

const emptyAcc = (): Acc => ({ minutes: 0, peopleSum: 0, peopleMax: 0, queueSum: 0, queueN: 0, queueMax: 0, entries: 0, entriesN: 0, waitSum: 0, waitN: 0 });

function addTo(a: Acc, b: CameraBucket): void {
  a.minutes++;
  a.peopleSum += b.peopleAvg;
  a.peopleMax = Math.max(a.peopleMax, b.peopleMax);
  if (b.queueAvg !== null && b.queueMax !== null) {
    a.queueSum += b.queueAvg;
    a.queueN++;
    a.queueMax = Math.max(a.queueMax, b.queueMax);
  }
  if (b.entries !== null) {
    a.entries += b.entries;
    a.entriesN++;
  }
  if (b.waitSeconds !== null) {
    a.waitSum += b.waitSeconds;
    a.waitN++;
  }
}

/** ٢٤ ساعة بتوقيت الرياض لليوم المحدد. الساعة بدون أرقام: كل قيمها null. */
export function hourlyStats(buckets: readonly CameraBucket[], date: string): CameraHour[] {
  const day0 = riyadhMidnight(date);
  const acc = Array.from({ length: 24 }, emptyAcc);
  for (const b of buckets) {
    const h = Math.floor((b.start - day0) / 3_600_000);
    if (h >= 0 && h < 24) addTo(acc[h]!, b);
  }
  return acc.map((a, hour) => ({
    hour,
    minutes: a.minutes,
    peopleAvg: a.minutes ? round2(a.peopleSum / a.minutes) : null,
    peopleMax: a.minutes ? a.peopleMax : null,
    queueAvg: a.queueN ? round2(a.queueSum / a.queueN) : null,
    entries: a.entriesN ? a.entries : null,
    waitSeconds: a.waitN ? Math.round(a.waitSum / a.waitN) : null,
  }));
}

export interface CameraSummary {
  minutes: number;
  entries: number | null;
  peopleAvg: number | null;
  peopleMax: number | null;
  queueMax: number | null;
  waitSeconds: number | null;
  firstAt: number | null;
  lastAt: number | null;
}

export function summarizeBuckets(buckets: readonly CameraBucket[]): CameraSummary {
  const a = emptyAcc();
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  for (const b of buckets) {
    addTo(a, b);
    firstAt = firstAt === null ? b.start : Math.min(firstAt, b.start);
    lastAt = lastAt === null ? b.start : Math.max(lastAt, b.start);
  }
  return {
    minutes: a.minutes,
    entries: a.entriesN ? a.entries : null,
    peopleAvg: a.minutes ? round2(a.peopleSum / a.minutes) : null,
    peopleMax: a.minutes ? a.peopleMax : null,
    queueMax: a.queueN ? a.queueMax : null,
    waitSeconds: a.waitN ? Math.round(a.waitSum / a.waitN) : null,
    firstAt,
    lastAt,
  };
}

/** رقم «الآن»: من آخر دقيقة فقط، وبشرط أن الكاميرا متصلة والدقيقة حديثة. غير ذلك null. */
export function currentReading(latest: CameraBucket | null, connection: CameraConnection, now: number): { people: number; queue: number | null; at: number } | null {
  if (connection !== 'ONLINE' || !latest) return null;
  if (now - (latest.start + CAMERA_BUCKET_MS) > CAMERA_FRESH_MS) return null;
  return { people: Math.round(latest.peopleAvg), queue: latest.queueAvg === null ? null : Math.round(latest.queueAvg), at: latest.start };
}

export interface CameraHourProfile {
  hour: number;
  /** دقائق مرصودة لهذي الساعة في كل الأيام */
  minutes: number;
  /** عدد الأيام التي فيها أرقام لهذي الساعة */
  days: number;
  peopleAvg: number | null;
  /** معدل الداخلين بالساعة من الدقائق المرصودة فقط (null إذا التغطية أقل من نصف ساعة أو ما فيه خط دخول) */
  arrivalsPerHour: number | null;
}

/** متوسط كل ساعة من ساعات اليوم عبر عدة أيام (بتوقيت الرياض). */
export function hourProfile(buckets: readonly CameraBucket[]): CameraHourProfile[] {
  const acc = Array.from({ length: 24 }, () => ({ a: emptyAcc(), days: new Set<number>() }));
  for (const b of buckets) {
    const local = b.start + 3 * 3_600_000;
    const hour = new Date(local).getUTCHours();
    const day = Math.floor(local / 86_400_000);
    const slot = acc[hour]!;
    addTo(slot.a, b);
    slot.days.add(day);
  }
  return acc.map(({ a, days }, hour) => ({
    hour,
    minutes: a.minutes,
    days: days.size,
    peopleAvg: a.minutes ? round2(a.peopleSum / a.minutes) : null,
    arrivalsPerHour: a.entriesN >= CAMERA_PROFILE_MIN_MINUTES ? round1((a.entries / a.entriesN) * 60) : null,
  }));
}

/** أعلى ساعات الازدحام (بمتوسط الموجودين) من الساعات التي تغطيتها نصف ساعة فأكثر. */
export function peakHours(profile: readonly CameraHourProfile[], top = 3): { hour: number; peopleAvg: number }[] {
  return profile
    .filter((p) => p.minutes >= CAMERA_PROFILE_MIN_MINUTES && p.peopleAvg !== null && p.peopleAvg > 0)
    .map((p) => ({ hour: p.hour, peopleAvg: p.peopleAvg! }))
    .sort((a, b) => b.peopleAvg - a.peopleAvg || a.hour - b.hour)
    .slice(0, top);
}

/**
 * اقتراح عدد الموظفين لكل ساعة: معدل الداخلين بالساعة ÷ عدد العملاء اللي يخدمهم الموظف الواحد بالساعة
 * (يحدده التاجر)، مقربًا للأعلى. الساعة بدون أرقام كافية: null (بدون اقتراح).
 */
export function staffingPlan(profile: readonly CameraHourProfile[], servicePerStaffHour: number): { hour: number; arrivalsPerHour: number | null; staff: number | null }[] {
  if (!Number.isInteger(servicePerStaffHour) || servicePerStaffHour < 1) throw new Error('servicePerStaffHour must be a positive integer');
  return profile.map((p) => ({
    hour: p.hour,
    arrivalsPerHour: p.arrivalsPerHour,
    staff: p.arrivalsPerHour === null ? null : p.arrivalsPerHour <= 0 ? 0 : Math.ceil(p.arrivalsPerHour / servicePerStaffHour),
  }));
}

/** تنبيه الطابور: آخر `consecutive` دقائق متتالية (بدون فجوة) كلها طابورها ≥ الحد. */
export function queueAlertDue(recent: readonly { start: number; queueMax: number | null }[], threshold: number, consecutive = 3): boolean {
  const last = [...recent].sort((a, b) => b.start - a.start).slice(0, consecutive);
  if (last.length < consecutive) return false;
  for (let i = 0; i < last.length; i++) {
    const q = last[i]!.queueMax;
    if (q === null || q < threshold) return false;
    if (i > 0 && last[i - 1]!.start - last[i]!.start !== CAMERA_BUCKET_MS) return false;
  }
  return true;
}
