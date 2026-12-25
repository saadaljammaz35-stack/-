/**
 * المهن والدراسة والإنتاجية والراتب اليومي (الأقسام 13 و14 و15).
 *
 * الأسماء والأجور والمتطلبات مقترحة للمعايرة. المعتمد: الصرف 21:00 بالرياض، مدى إنتاجية الغياب
 * 30% إلى 90%، والوصول إلى 100% بالتفاعل الفعلي، وأن الإنتاجية وحدها لا تخصم أجراً متفقاً عليه.
 */
import { allocateByWeights, divideRounded } from './money.ts';

export const FIELDS = {
  retail: 'التجزئة والمبيعات',
  logistics: 'النقل والمستودعات',
  hospitality: 'الضيافة والمطاعم',
  tech: 'التقنية',
  finance: 'المالية والبنوك',
  health: 'الصحة',
  education: 'التعليم',
  engineering: 'الهندسة والتشغيل',
  media: 'الإعلام والتسويق',
  management: 'الإدارة',
} as const;
export type FieldId = keyof typeof FIELDS;
export const FIELD_IDS = Object.keys(FIELDS) as FieldId[];

export type EmploymentKind = 'full' | 'part' | 'flexible' | 'remote';

/** حصة الخبرة المنتقلة من أقوى مجال آخر (مقترح): الربع. */
export const TRANSFERABLE_BPS = 2_500;

/** خبرة اللاعب الفعلية في مجال: خبرته فيه زائد ربع أقوى خبرة عنده في غيره. */
export function effectiveExperience(
  points: Readonly<Partial<Record<FieldId, number>>>,
  field: FieldId,
): number {
  const own = points[field] ?? 0;
  const best = Math.max(0, ...FIELD_IDS.filter((id) => id !== field).map((id) => points[id] ?? 0));
  return own + Math.floor((best * TRANSFERABLE_BPS) / 10_000);
}

export interface CourseDef {
  readonly id: string;
  readonly name: string;
  readonly field: FieldId;
  readonly kind: 'course' | 'certificate' | 'degree';
  readonly hours: number;
  readonly priceMinor: bigint;
  /** نقاط خبرة تُضاف لمجالها عند الإكمال. */
  readonly experience: number;
  readonly requires?: string;
  readonly requiredExperience?: number;
}

const sar = (riyals: number) => BigInt(riyals) * 100n;
const course = (
  id: string,
  name: string,
  field: FieldId,
  kind: CourseDef['kind'],
  hours: number,
  riyals: number,
  experience: number,
  extra: Pick<CourseDef, 'requires' | 'requiredExperience'> = {},
): CourseDef => ({
  id,
  name,
  field,
  kind,
  hours,
  priceMinor: sar(riyals),
  experience,
  ...extra,
});

export const COURSES: readonly CourseDef[] = [
  course('customer_basics', 'أساسيات خدمة العملاء', 'retail', 'course', 1, 0, 1),
  course('barista', 'إعداد القهوة المختصة', 'hospitality', 'course', 1, 0, 1),
  course('it_basics', 'أساسيات الدعم الفني', 'tech', 'course', 2, 0, 1),
  course('office', 'المهارات المكتبية', 'management', 'course', 2, 0, 1),
  course('retail_mgmt', 'إدارة المتاجر', 'retail', 'certificate', 12, 1_800, 3, {
    requires: 'customer_basics',
  }),
  course('forklift', 'رخصة تشغيل الرافعات', 'logistics', 'certificate', 6, 600, 2),
  course('supply_chain', 'سلاسل الإمداد', 'logistics', 'certificate', 24, 3_500, 4),
  course('culinary', 'فنون الطهي', 'hospitality', 'certificate', 12, 1_500, 3),
  course('hotel', 'إدارة الفنادق', 'hospitality', 'certificate', 24, 4_200, 4),
  course('frontend', 'تطوير الواجهات', 'tech', 'certificate', 18, 2_400, 4, {
    requires: 'it_basics',
  }),
  course('backend', 'هندسة الخوادم', 'tech', 'certificate', 24, 3_800, 5, {
    requires: 'frontend',
  }),
  course('cloud', 'معماري حلول سحابية', 'tech', 'certificate', 36, 9_000, 6, {
    requires: 'backend',
  }),
  course('accounting', 'دبلوم المحاسبة', 'finance', 'degree', 36, 4_500, 5),
  course('analysis', 'التحليل المالي', 'finance', 'certificate', 24, 6_500, 5, {
    requires: 'accounting',
  }),
  course('chartered', 'المحلل المعتمد', 'finance', 'degree', 72, 18_000, 10, {
    requires: 'analysis',
  }),
  course('nursing', 'دبلوم التمريض', 'health', 'degree', 48, 6_000, 6),
  course('pharmacy', 'بكالوريوس الصيدلة', 'health', 'degree', 72, 14_000, 8),
  course('medicine', 'بكالوريوس الطب', 'health', 'degree', 120, 40_000, 15, {
    requires: 'nursing',
  }),
  course('teaching', 'دبلوم التربية', 'education', 'degree', 36, 3_800, 5),
  course('electrical', 'فني كهرباء معتمد', 'engineering', 'certificate', 12, 1_600, 3),
  course('engineering', 'بكالوريوس الهندسة', 'engineering', 'degree', 72, 15_000, 10),
  course('design', 'تصميم الهوية البصرية', 'media', 'certificate', 12, 1_900, 3),
  course('marketing', 'التسويق الرقمي', 'media', 'certificate', 24, 4_000, 5),
  course('hr', 'الموارد البشرية', 'management', 'certificate', 18, 2_800, 4, {
    requires: 'office',
  }),
  course('projects', 'إدارة المشاريع الاحترافية', 'management', 'certificate', 36, 8_500, 6),
  course('leadership', 'القيادة التنفيذية', 'management', 'degree', 96, 45_000, 12, {
    requires: 'projects',
    requiredExperience: 30,
  }),
];

export const courseOf = (id: string): CourseDef | undefined =>
  COURSES.find((item) => item.id === id);

export interface JobTemplate {
  readonly code: string;
  readonly title: string;
  readonly employer: string;
  readonly cityId: string;
  readonly field: FieldId;
  readonly kind: EmploymentKind;
  /** ساعات الوردية بتوقيت مدينة العمل، [من، إلى). المرن وعن بُعد بلا تعارض مع وردية محددة. */
  readonly shift: readonly [number, number];
  readonly wageMinor: bigint;
  readonly allowanceMinor: bigint;
  readonly experience: number;
  readonly course?: string;
  readonly seats: number;
}

const job = (
  code: string,
  title: string,
  employer: string,
  field: FieldId,
  wage: number,
  experience: number,
  extra: Partial<
    Pick<JobTemplate, 'cityId' | 'kind' | 'shift' | 'course' | 'seats'> & { allowance: number }
  > = {},
): JobTemplate => ({
  code,
  title,
  employer,
  cityId: extra.cityId ?? 'riyadh',
  field,
  kind: extra.kind ?? 'full',
  shift: extra.shift ?? [8, 16],
  wageMinor: sar(wage),
  allowanceMinor: sar(extra.allowance ?? 0),
  experience,
  ...(extra.course === undefined ? {} : { course: extra.course }),
  seats: extra.seats ?? 400,
});

/** فرص جهات النظام. فرص شركات اللاعبين تُنشر من لوحة الشركة. */
export const JOBS: readonly JobTemplate[] = [
  job('retail_helper', 'مساعد متجر', 'متجر الحي', 'retail', 250, 0),
  job('seller', 'بائع', 'متجر الحي', 'retail', 390, 3),
  job('cashier', 'أمين صندوق', 'أسواق الواحة', 'retail', 520, 8),
  job('shift_lead', 'مشرف وردية', 'أسواق الواحة', 'retail', 1_250, 16, {
    course: 'customer_basics',
    seats: 120,
  }),
  job('store_manager', 'مدير متجر', 'أسواق الواحة', 'retail', 3_200, 30, {
    course: 'retail_mgmt',
    allowance: 80,
    seats: 60,
  }),
  job('area_manager', 'مدير منطقة', 'أسواق الواحة', 'retail', 9_500, 60, {
    course: 'retail_mgmt',
    allowance: 150,
    seats: 15,
  }),
  job('warehouse', 'عامل مستودع', 'مستودعات الرمال', 'logistics', 280, 0),
  job('courier', 'مندوب توصيل', 'مرسول سمو', 'logistics', 180, 0, {
    kind: 'part',
    shift: [17, 22],
  }),
  job('forklift', 'مشغّل رافعة', 'مستودعات الرمال', 'logistics', 480, 6, { course: 'forklift' }),
  job('dispatcher', 'منسق شحنات', 'مرسول سمو', 'logistics', 1_100, 14, { seats: 150 }),
  job('logistics_manager', 'مدير لوجستي', 'مستودعات الرمال', 'logistics', 5_200, 38, {
    course: 'supply_chain',
    allowance: 100,
    seats: 30,
  }),
  job('barista', 'باريستا', 'قهوة الغروب', 'hospitality', 200, 0, {
    kind: 'part',
    shift: [17, 23],
    course: 'barista',
  }),
  job('waiter', 'مضيف مطعم', 'مطعم الديرة', 'hospitality', 270, 0),
  job('chef', 'طاهٍ', 'مطعم الديرة', 'hospitality', 1_000, 12, { course: 'culinary', seats: 100 }),
  job('hotel_manager', 'مدير فندق', 'فندق النخيل', 'hospitality', 6_000, 40, {
    course: 'hotel',
    allowance: 120,
    seats: 20,
  }),
  job('it_support', 'دعم فني', 'تقنيات نجد', 'tech', 450, 0, { course: 'it_basics' }),
  job('web_dev', 'مطور واجهات', 'تقنيات نجد', 'tech', 1_200, 8, {
    kind: 'remote',
    course: 'frontend',
    seats: 200,
  }),
  job('backend_dev', 'مهندس خوادم', 'تقنيات نجد', 'tech', 2_800, 20, {
    course: 'backend',
    seats: 100,
  }),
  job('architect', 'مهندس حلول', 'سحابة طويق', 'tech', 10_500, 45, {
    course: 'cloud',
    allowance: 150,
    seats: 25,
  }),
  job('cto', 'رئيس التقنية', 'سحابة طويق', 'tech', 34_000, 85, {
    course: 'leadership',
    allowance: 300,
    seats: 4,
  }),
  job('junior_accountant', 'محاسب مبتدئ', 'مكتب ميزان', 'finance', 620, 0, {
    course: 'accounting',
  }),
  job('teller', 'موظف خدمة بنكية', 'بنك سمو', 'finance', 680, 6, {
    course: 'accounting',
    seats: 150,
  }),
  job('analyst', 'محلل مالي', 'بنك سمو', 'finance', 2_500, 18, { course: 'analysis', seats: 80 }),
  job('risk_manager', 'مدير مخاطر', 'بنك سمو', 'finance', 11_000, 45, {
    course: 'chartered',
    allowance: 150,
    seats: 12,
  }),
  job('cfo', 'رئيس مالي', 'مجموعة الهضبة', 'finance', 40_000, 90, {
    course: 'leadership',
    allowance: 300,
    seats: 3,
  }),
  job('clinic_desk', 'موظف استقبال عيادة', 'عيادات العافية', 'health', 340, 0),
  job('nurse', 'ممرض', 'مستشفى العارض', 'health', 920, 4, { course: 'nursing' }),
  job('pharmacist', 'صيدلي', 'صيدليات الشفاء', 'health', 1_800, 10, {
    course: 'pharmacy',
    seats: 120,
  }),
  job('physician', 'طبيب', 'مستشفى العارض', 'health', 5_600, 20, {
    course: 'medicine',
    allowance: 150,
    seats: 50,
  }),
  job('tutor', 'مدرس خصوصي', 'منصة فهيم', 'education', 300, 0, { kind: 'flexible' }),
  job('teacher', 'معلم', 'مدارس المنار', 'education', 1_000, 6, { course: 'teaching' }),
  job('principal', 'مدير مدرسة', 'مدارس المنار', 'education', 6_500, 40, {
    course: 'teaching',
    allowance: 100,
    seats: 20,
  }),
  job('maintenance', 'عامل صيانة', 'صيانة الدار', 'engineering', 260, 0),
  job('electrician', 'فني كهرباء', 'صيانة الدار', 'engineering', 640, 6, { course: 'electrical' }),
  job('project_engineer', 'مهندس مشروع', 'مقاولات الراسية', 'engineering', 3_200, 18, {
    course: 'engineering',
    allowance: 80,
    seats: 80,
  }),
  job('operations_director', 'مدير تشغيل', 'مقاولات الراسية', 'engineering', 18_000, 60, {
    course: 'engineering',
    allowance: 200,
    seats: 8,
  }),
  job('writer', 'كاتب محتوى', 'دار الحكاية', 'media', 320, 0, { kind: 'remote' }),
  job('designer', 'مصمم هوية', 'دار الحكاية', 'media', 950, 8, {
    kind: 'remote',
    course: 'design',
    seats: 150,
  }),
  job('marketing_manager', 'مدير تسويق', 'وكالة الصدى', 'media', 4_800, 30, {
    course: 'marketing',
    allowance: 100,
    seats: 30,
  }),
  job('coordinator', 'منسق إداري', 'مجموعة الهضبة', 'management', 420, 0, { course: 'office' }),
  job('hr_specialist', 'أخصائي موارد بشرية', 'مجموعة الهضبة', 'management', 1_400, 12, {
    course: 'hr',
    seats: 90,
  }),
  job('project_manager', 'مدير مشاريع', 'مجموعة الهضبة', 'management', 5_400, 30, {
    course: 'projects',
    allowance: 120,
    seats: 30,
  }),
  job('ceo', 'رئيس تنفيذي', 'مجموعة الهضبة', 'management', 75_000, 120, {
    course: 'leadership',
    allowance: 500,
    seats: 2,
  }),
  job('port_clerk', 'منسق ميناء', 'ميناء العروس', 'logistics', 460, 2, { cityId: 'jeddah' }),
  job('guide', 'مرشد سياحي', 'رحلات الساحل', 'hospitality', 430, 0, { cityId: 'jeddah' }),
  job('hotel_front', 'موظف استقبال فندقي', 'فندق المرسى', 'hospitality', 560, 6, {
    cityId: 'jeddah',
  }),
  job('plant_operator', 'مشغّل محطة', 'طاقة الشرقية', 'engineering', 700, 4, { cityId: 'dammam' }),
  job('safety_officer', 'مسؤول سلامة', 'طاقة الشرقية', 'engineering', 1_900, 14, {
    cityId: 'dammam',
    course: 'electrical',
    seats: 80,
  }),
  job('field_engineer', 'مهندس حقول', 'طاقة الشرقية', 'engineering', 5_800, 28, {
    cityId: 'dammam',
    course: 'engineering',
    allowance: 200,
    seats: 30,
  }),
];

/** ورديتان تتعارضان إذا تقاطعت ساعاتهما. المرن وعن بُعد ينجزان في أي وقت. */
export function shiftsClash(
  a: { readonly kind: EmploymentKind; readonly shift: readonly [number, number] },
  b: { readonly kind: EmploymentKind; readonly shift: readonly [number, number] },
): boolean {
  // دوام كامل مرن أو عن بُعد يأخذ يوم اللاعب، فلا يجتمع اثنان منه.
  const loose = (kind: EmploymentKind) => kind === 'flexible' || kind === 'remote';
  if (loose(a.kind) && loose(b.kind)) return true;
  if (loose(a.kind) || loose(b.kind)) return false;
  return a.shift[0] < b.shift[1] && b.shift[0] < a.shift[1];
}

/* ---------- الإنتاجية ---------- */

const PPM = 1_000_000;

/** أوزان القسم 14 بالمئة. */
export const PRODUCTIVITY_WEIGHTS = {
  skill: 25,
  commitment: 20,
  manager: 10,
  training: 15,
  equipment: 10,
  satisfaction: 20,
} as const;
export type ProductivityFactors = Readonly<Record<keyof typeof PRODUCTIVITY_WEIGHTS, number>>;

const unit = (value: number) => Math.min(1, Math.max(0, value));

/** إنتاجية الغياب بجزء من المليون: 30% زائد 60 نقطة مضروبة في المتوسط الموزون، فمداها 30%–90%. */
export function awayProductivityPpm(factors: ProductivityFactors): number {
  let weighted = 0;
  for (const [key, weight] of Object.entries(PRODUCTIVITY_WEIGHTS)) {
    weighted += unit(factors[key as keyof ProductivityFactors]) * weight;
  }
  return Math.round(300_000 + 6_000 * weighted);
}

/** كل مهمة دوام صحيحة تساوي نصف ساعة عمل فعلي بإنتاجية 100%. فتح الشاشة وحده لا يُحسب. */
export const ACTIVE_MINUTES_PER_TASK = 30;
export const WORK_TASKS_PER_PERIOD = 6;
/** مكافأة أداء لكل مهمة صحيحة: 2% من الأجر اليومي (مقترح)، فأقصاها 12%. */
export const TASK_BONUS_BPS = 200;

export function periodProductivityPpm(
  awayPpm: number,
  shiftMinutes: number,
  activeMinutes: number,
): number {
  const active = Math.min(shiftMinutes, Math.max(0, activeMinutes));
  if (shiftMinutes <= 0) return awayPpm;
  return Math.round((active * PPM + (shiftMinutes - active) * awayPpm) / shiftMinutes);
}

/* ---------- الراتب ---------- */

/** نصيب العقد من فترة يوم كامل: أول وآخر يوم يُحسبان بجزء الوقت داخل الفترة نصف المفتوحة. */
export function proratedMinor(fullMinor: bigint, workedMs: number, periodMs: number): bigint {
  if (workedMs <= 0) return 0n;
  if (workedMs >= periodMs) return fullMinor;
  return divideRounded(fullMinor * BigInt(workedMs), BigInt(periodMs), 'HALF_UP');
}

export interface PayrollSplit {
  /** المدفوع لكل مستحق بترتيب الإدخال. */
  readonly paid: readonly bigint[];
  readonly shortfall: readonly bigint[];
}

/** توزيع المتاح على الرواتب بنسبة الاستحقاق، والهللات الباقية لأكبر البواقي (القسم 15). */
export function splitPayroll(availableMinor: bigint, dues: readonly bigint[]): PayrollSplit {
  const total = dues.reduce((sum, due) => sum + due, 0n);
  if (total === 0n) return { paid: dues.map(() => 0n), shortfall: dues.map(() => 0n) };
  const paid =
    availableMinor >= total
      ? [...dues]
      : allocateByWeights(availableMinor > 0n ? availableMinor : 0n, dues);
  return { paid, shortfall: dues.map((due, index) => due - (paid[index] ?? 0n)) };
}

/** مكافأة نهاية الخدمة (مقترح): أجر يوم عن كل عشرة أيام مكتملة. */
export function endOfServiceMinor(dailyWageMinor: bigint, completedDays: number): bigint {
  return dailyWageMinor * BigInt(Math.floor(completedDays / 10));
}

/** أعلى أجر يقبله صاحب العمل عند التفاوض (مقترح): 3% زائد 1% عن كل 5 نقاط فوق المطلوب، حتى 12%. */
export function negotiatedWageMinor(
  wageMinor: bigint,
  experience: number,
  required: number,
): bigint {
  const percent = Math.min(12, 3 + Math.max(0, Math.floor((experience - required) / 5)));
  return divideRounded(wageMinor * BigInt(100 + percent), 100n, 'HALF_UP');
}
