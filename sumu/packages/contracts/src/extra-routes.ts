import { z } from './zod.ts';
import { byId, Ok, route, type RouteDef } from './define.ts';
import { GOOD_CATEGORIES } from '@sumu/economy';
import { PAUSE_AREA_IDS } from './operations.ts';
import { MAX_NOTE_LENGTH } from './phone.ts';
import { Currency, Id, Instant, Minor, PositiveMinor } from './schemas.ts';

const int = z.number().int();

/* ---------- الملاحظات ---------- */

/** نص حر بأسطره. يشيل الحروف المخفية بس، وما يلمس التنسيق اللي كتبه صاحبه. */
const NoteBody = z
  .string()
  .transform((value) =>
    value
      .normalize('NFC')
      .replace(/[\u200b\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
      .replace(/\r\n?/g, '\n')
      .trim(),
  )
  .pipe(z.string().min(1).max(MAX_NOTE_LENGTH));

export const Note = z
  .object({ id: Id, body: z.string(), pinned: z.boolean(), updatedAt: Instant })
  .meta({ id: 'Note' });

/* ---------- طلبات الشراء ---------- */

export const Wanted = z
  .object({
    id: Id,
    reference: z.string(),
    goodId: z.string(),
    title: z.string(),
    unit: z.string(),
    category: z.enum(Object.keys(GOOD_CATEGORIES) as [string, ...string[]]),
    buyer: z.string(),
    buyerKind: z.enum(['character', 'company']),
    quantity: int,
    left: int,
    unitMinor: Minor,
    currency: Currency,
    cityName: z.string(),
    /** سعر متاجر المدينة اليوم للمقارنة. */
    marketMinor: Minor,
    note: z.string(),
    status: z.enum(['open', 'filled', 'cancelled', 'expired']),
    mine: z.boolean(),
    expiresAt: Instant,
    createdAt: Instant,
  })
  .meta({ id: 'Wanted', description: 'طلب شراء من لاعب أو شركة، وثمنه محجوز' });

/** بضاعة يقدر اللاعب يبيعها لهذا الطلب: مقتنياته، أو مخزون فرع يديره. */
export const WantedSource = z.object({
  kind: z.enum(['belonging', 'stock']),
  assetId: Id,
  companyId: Id.nullable(),
  label: z.string(),
  free: int,
});

/* ---------- الإيقاف المؤقت ---------- */

const AdminPause = z.object({
  id: Id,
  area: z.enum(PAUSE_AREA_IDS),
  name: z.string(),
  note: z.string(),
  reason: z.string(),
  startedBy: z.string(),
  startedAt: Instant,
  endedBy: z.string().nullable(),
  endedAt: Instant.nullable(),
});

/* ---------- المراجعة الثانية ---------- */

export const Approval = z
  .object({
    id: Id,
    kind: z.enum(['compensation', 'setting']),
    target: z.string(),
    /** سطر واحد يشرح القرار بالأرقام. */
    summary: z.string(),
    from: z.unknown(),
    to: z.unknown(),
    reason: z.string(),
    requestedBy: z.string(),
    requestedAt: Instant,
    status: z.enum(['pending', 'approved', 'rejected']),
    decidedBy: z.string().nullable(),
    decidedAt: Instant.nullable(),
    decisionNote: z.string().nullable(),
    mine: z.boolean(),
    /** يقدر هذا المشرف يعتمده الحين. */
    canApprove: z.boolean(),
    /** لو ما فيه مشرف ثاني بنفس الصلاحية: متى يقدر صاحب الطلب يعتمده بنفسه. */
    selfFrom: Instant.nullable(),
  })
  .meta({ id: 'Approval' });

export const phoneRoutes = {
  notes: route({
    method: 'GET',
    path: '/v1/notes',
    auth: 'player',
    summary: 'ملاحظات اللاعب الخاصة. ما يشوفها غيره',
    response: z.object({ items: z.array(Note), max: int }),
  }),
  addNote: route({
    method: 'POST',
    path: '/v1/notes',
    auth: 'player',
    idempotent: true,
    summary: 'ملاحظة جديدة',
    body: z.object({ body: NoteBody, pinned: z.boolean().default(false) }),
    response: Note,
    errors: ['LIMIT_REACHED'],
  }),
  editNote: route({
    method: 'PATCH',
    path: '/v1/notes/{id}',
    auth: 'player',
    summary: 'تعديل ملاحظة أو تثبيتها',
    params: byId,
    body: z.object({ body: NoteBody, pinned: z.boolean() }).partial(),
    response: Note,
  }),
  deleteNote: route({
    method: 'DELETE',
    path: '/v1/notes/{id}',
    auth: 'player',
    summary: 'حذف ملاحظة نهائياً',
    params: byId,
    response: Ok,
  }),
  wantedList: route({
    method: 'GET',
    path: '/v1/wanted',
    auth: 'player',
    summary: 'طلبات الشراء المفتوحة وطلباتي',
    query: z.object({ goodId: z.string().max(40).optional() }),
    response: z.object({ items: z.array(Wanted), mine: z.array(Wanted), feeBps: int }),
  }),
  wanted: route({
    method: 'GET',
    path: '/v1/wanted/{id}',
    auth: 'player',
    summary: 'طلب شراء وما عندك له من بضاعة',
    params: byId,
    response: z.object({ item: Wanted, sources: z.array(WantedSource), feeBps: int }),
  }),
  addWanted: route({
    method: 'POST',
    path: '/v1/wanted',
    auth: 'player',
    idempotent: true,
    summary: 'طلب شراء بسعر تحدده، وثمنه ينحجز لين يكتمل أو ينتهي',
    body: z.object({
      goodId: z.string().max(40),
      quantity: int.min(1).max(100_000),
      unitMinor: PositiveMinor,
      days: int.min(1).max(7),
      note: z
        .string()
        .transform((value) => value.replace(/\s+/g, ' ').trim())
        .pipe(z.string().max(120))
        .default(''),
      companyId: Id.optional(),
      branchId: Id.optional(),
    }),
    response: Wanted,
    errors: ['INSUFFICIENT_FUNDS', 'NOT_SUITABLE', 'LIMIT_REACHED', 'CONTENT_PRIVATE'],
  }),
  fillWanted: route({
    method: 'POST',
    path: '/v1/wanted/{id}/fill',
    auth: 'player',
    idempotent: true,
    summary: 'بيع بضاعتك لطلب شراء: البضاعة والمال ينتقلون بنفس اللحظة',
    params: byId,
    body: z.object({
      kind: z.enum(['belonging', 'stock']),
      assetId: Id,
      quantity: int.min(1).max(100_000),
      unitMinor: PositiveMinor,
      companyId: Id.optional(),
    }),
    response: z.object({ item: Wanted, receivedMinor: Minor, currency: Currency }),
    errors: ['SOLD_OUT', 'NO_STOCK', 'PRICE_CHANGED', 'OWN_LISTING', 'NOT_SUITABLE'],
  }),
  cancelWanted: route({
    method: 'DELETE',
    path: '/v1/wanted/{id}',
    auth: 'player',
    summary: 'إلغاء طلب شراء ويرجع الباقي من ثمنه المحجوز',
    params: byId,
    response: Ok,
    errors: ['STAGE_PASSED'],
  }),
} as const satisfies Record<string, RouteDef>;

export const adminOperationRoutes = {
  adminPauses: route({
    method: 'GET',
    path: '/admin/v1/pauses',
    auth: 'admin',
    summary: 'الوحدات القابلة للإيقاف والموقوف منها وسجلها',
    response: z.object({
      areas: z.array(z.object({ id: z.enum(PAUSE_AREA_IDS), name: z.string() })),
      active: z.array(AdminPause),
      past: z.array(AdminPause),
    }),
  }),
  adminPause: route({
    method: 'POST',
    path: '/admin/v1/pauses',
    auth: 'admin',
    summary: 'إيقاف مؤقت لوحدة معطلة. القراءة والاعتراض والإلغاء والمواعيد تبقى شغالة',
    body: z.object({
      area: z.enum(PAUSE_AREA_IDS),
      note: z.string().trim().min(5).max(300),
      reason: z.string().trim().min(10).max(300),
    }),
    response: Ok,
    errors: ['FORBIDDEN', 'STAGE_PASSED'],
  }),
  adminResume: route({
    method: 'POST',
    path: '/admin/v1/pauses/{id}/end',
    auth: 'admin',
    summary: 'رجوع الوحدة للعمل',
    params: byId,
    body: z.object({ reason: z.string().trim().min(5).max(300) }),
    response: Ok,
    errors: ['FORBIDDEN', 'STAGE_PASSED'],
  }),
  adminApprovals: route({
    method: 'GET',
    path: '/admin/v1/approvals',
    auth: 'admin',
    summary: 'قرارات كبيرة تنتظر مشرف ثاني، وآخر ما انحسم',
    response: z.object({ items: z.array(Approval) }),
  }),
  adminDecideApproval: route({
    method: 'POST',
    path: '/admin/v1/approvals/{id}/decide',
    auth: 'admin',
    summary: 'اعتماد قرار كبير أو رفضه. صاحب الطلب ما يعتمده بنفسه وفيه مشرف ثاني',
    params: byId,
    body: z.object({ approve: z.boolean(), note: z.string().trim().min(5).max(300) }),
    response: Approval,
    errors: ['FORBIDDEN', 'STAGE_PASSED', 'SETTING_CONFLICT', 'NOT_FOUND'],
  }),
  adminMarket: route({
    method: 'GET',
    path: '/admin/v1/market',
    auth: 'admin',
    summary: 'سوق المدينة: أسعار ومخزون وبيع وعروض، مجمّعة بدون أسماء',
    query: z.object({ cityId: z.string().max(40).default('riyadh') }),
    response: z.object({
      cities: z.array(z.object({ id: z.string(), name: z.string() })),
      cityId: z.string(),
      currency: Currency,
      goods: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          category: z.string(),
          priceMinor: Minor,
          wholesaleMinor: Minor,
          changeBps: int,
          /** فروع لاعبين عندها مخزون منه. */
          sellers: int,
          stockUnits: int,
          transitUnits: int,
          soldUnits: int,
          soldMinor: Minor,
          missedUnits: int,
          listings: int,
          wanted: int,
        }),
      ),
    }),
  }),
} as const satisfies Record<string, RouteDef>;

export type NoteDto = z.output<typeof Note>;
export type WantedDto = z.output<typeof Wanted>;
export type WantedSourceDto = z.output<typeof WantedSource>;
export type ApprovalDto = z.output<typeof Approval>;
