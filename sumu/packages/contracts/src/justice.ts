import { z } from './zod.ts';
import { byId, Ok, route } from './define.ts';
import { Currency, Id, Instant, Minor, PositiveMinor, PublicNo } from './schemas.ts';

/** عقود المحاكم والبلاغات (القسم 24). */

const Text = (max: number) => z.string().trim().max(max);
const Note = z.string().trim().min(10).max(500);
const Side = z.enum(['plaintiff', 'defendant']);
const Court = z.enum(['commercial', 'labour', 'property', 'finance', 'criminal']);
const Claim = z.enum([
  'wages',
  'rent',
  'shipment',
  'hidden_accident',
  'double_transfer',
  'late_fee',
  'building_delay',
  'fine_review',
  'conduct',
]);

/** سجل يقدر اللاعب يبدأ منه دعوى الحين، بعد التحقق من علاقته به. */
export const CaseGround = z
  .object({
    claim: Claim,
    claimName: z.string(),
    court: Court,
    courtName: z.string(),
    subjectId: Id,
    title: z.string(),
    against: z.string(),
    asks: z.string(),
    /** سقف المطالبة. الحكم من الوقائع وقد يكون أقل. */
    askedMinor: Minor,
    currency: Currency,
    companyId: Id.nullable(),
    at: Instant,
    needs: z.array(z.string()),
  })
  .meta({ id: 'CaseGround' });

export const CaseCard = z
  .object({
    id: Id,
    reference: z.string(),
    court: Court,
    courtName: z.string(),
    claim: Claim,
    claimName: z.string(),
    title: z.string(),
    side: Side,
    /** الشركة التي يمثلها اللاعب في القضية، إن كانت هي الطرف. */
    companyId: Id.nullable(),
    plaintiff: z.string(),
    defendant: z.string(),
    status: z.enum([
      'reply',
      'hearing',
      'judged',
      'appeal',
      'enforcing',
      'closed',
      'settled',
      'withdrawn',
    ]),
    nextAt: Instant.nullable(),
    currency: Currency,
    askedMinor: Minor,
    awardMinor: Minor.nullable(),
    paidMinor: Minor,
    createdAt: Instant,
    closedAt: Instant.nullable(),
    /** الدور على اللاعب الحين. */
    myTurn: z.boolean(),
  })
  .meta({ id: 'CaseCard' });

export const CaseVerdict = z
  .object({
    level: z.number().int(),
    courtName: z.string(),
    outcome: z.enum(['granted', 'partial', 'refused']),
    awardMinor: Minor,
    reasons: z.array(z.string()),
    penalty: z
      .object({
        fineMinor: Minor,
        tradeBanDays: z.number().int(),
        custodyHours: z.number().int(),
      })
      .nullable(),
    at: Instant,
  })
  .meta({ id: 'CaseVerdict' });

export const CaseDetails = CaseCard.extend({
  asks: z.string(),
  statement: z.string(),
  reply: z.string().nullable(),
  admitted: z.boolean(),
  needs: z.array(z.string()),
  evidence: z.array(
    z.object({
      id: Id,
      side: z.enum(['plaintiff', 'defendant', 'court']),
      kind: z.string(),
      title: z.string(),
      detail: z.string(),
      at: Instant,
    }),
  ),
  verdicts: z.array(CaseVerdict),
  appealNote: z.string().nullable(),
  appealedBy: Side.nullable(),
  settlement: z
    .object({
      id: Id,
      by: Side,
      amountMinor: Minor,
      note: z.string(),
      status: z.enum(['open', 'accepted', 'declined', 'expired']),
      at: Instant,
    })
    .nullable(),
  timeline: z.array(z.object({ body: z.string(), at: Instant })),
  closeReason: z.string().nullable(),
  payBy: Instant.nullable(),
  can: z.object({
    reply: z.boolean(),
    evidence: z.boolean(),
    settle: z.boolean(),
    answerSettlement: z.boolean(),
    accept: z.boolean(),
    appeal: z.boolean(),
    pay: z.boolean(),
    withdraw: z.boolean(),
  }),
}).meta({ id: 'CaseDetails' });

export const CaseRecord = z
  .object({ kind: z.string(), id: Id, title: z.string(), detail: z.string(), at: Instant })
  .meta({ id: 'CaseRecord', description: 'سجل يملك اللاعب حق إضافته لملف القضية' });

const Category = z.enum([
  'market',
  'unpaid',
  'abuse',
  'spam',
  'exploit',
  'impersonation',
  'privacy',
  'safety',
]);
export const Report = z
  .object({
    id: Id,
    reference: z.string(),
    track: z.enum(['world', 'platform']),
    category: Category,
    categoryName: z.string(),
    target: z.string(),
    note: z.string(),
    status: z.enum(['investigating', 'review', 'dismissed', 'acted']),
    decision: z.string().nullable(),
    canAppeal: z.boolean(),
    createdAt: Instant,
    closedAt: Instant.nullable(),
  })
  .meta({ id: 'Report' });

export const JusticeRestriction = z.object({
  id: Id,
  kind: z.enum(['travel', 'trade', 'custody']),
  reason: z.string(),
  startsAt: Instant,
  endsAt: Instant,
  caseId: Id.nullable(),
});

/** بلاغ كما يراه المشرف. الحساس يصل لصاحب صلاحيته فقط. */
export const AdminReport = z
  .object({
    id: Id,
    reference: z.string(),
    track: z.enum(['world', 'platform']),
    category: Category,
    categoryName: z.string(),
    sensitive: z.boolean(),
    reporter: z.object({ publicNo: PublicNo, name: z.string() }),
    target: z.object({
      kind: z.enum(['character', 'company']),
      name: z.string(),
      publicNo: PublicNo.nullable(),
    }),
    refKind: z.string().nullable(),
    /** نص المحتوى المبلّغ عنه، إن كان محتوى. */
    content: z.string().nullable(),
    note: z.string(),
    appealNote: z.string().nullable(),
    findings: z.array(z.string()),
    status: z.enum(['investigating', 'review', 'dismissed', 'acted']),
    decision: z.string().nullable(),
    action: z.enum(['none', 'warning', 'suspension', 'removal', 'case']).nullable(),
    /** بلاغات سابقة ثبتت على الطرف نفسه. */
    priors: z.number().int(),
    createdAt: Instant,
  })
  .meta({ id: 'AdminReport' });

export const AdminCase = z
  .object({
    id: Id,
    reference: z.string(),
    courtName: z.string(),
    claimName: z.string(),
    title: z.string(),
    plaintiff: z.string(),
    defendant: z.string(),
    status: CaseCard.shape.status,
    currency: Currency,
    askedMinor: Minor,
    awardMinor: Minor.nullable(),
    paidMinor: Minor,
    nextAt: Instant.nullable(),
    createdAt: Instant,
  })
  .meta({ id: 'AdminCase' });

const caseErrors = ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED'] as const;

export const justiceRoutes = {
  justice: route({
    method: 'GET',
    path: '/v1/justice',
    auth: 'player',
    summary: 'قضاياي، وما أقدر أرفع عليه دعوى، وبلاغاتي، والقيود السارية علي',
    response: z.object({
      cases: z.array(CaseCard),
      grounds: z.array(CaseGround),
      reports: z.array(Report),
      restrictions: z.array(JusticeRestriction),
    }),
  }),
  caseGround: route({
    method: 'GET',
    path: '/v1/justice/grounds/{claim}/{id}',
    auth: 'player',
    summary: 'هل أقدر أرفع دعوى على هذا السجل؟ يتحقق من العلاقة والمهلة',
    params: z.object({ claim: Claim, id: Id }),
    query: z.object({ companyId: Id.optional() }),
    response: CaseGround,
    errors: ['NOT_FOUND', 'CASE_EXISTS'],
  }),
  fileCase: route({
    method: 'POST',
    path: '/v1/justice/cases',
    auth: 'player',
    summary: 'رفع دعوى من سجل فعلي. تتسجل برقم ويتبلغ الطرف الثاني',
    idempotent: true,
    body: z.object({
      claim: Claim,
      subjectId: Id,
      companyId: Id.optional(),
      statement: Note,
    }),
    response: CaseDetails,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'CASE_EXISTS', 'LIMIT_REACHED', 'OWN_SIDE'],
  }),
  courtCase: route({
    method: 'GET',
    path: '/v1/justice/cases/{id}',
    auth: 'player',
    summary: 'ملف القضية كاملاً لطرفيها فقط',
    params: byId,
    response: CaseDetails,
    errors: ['NOT_FOUND'],
  }),
  caseRecords: route({
    method: 'GET',
    path: '/v1/justice/cases/{id}/records',
    auth: 'player',
    summary: 'سجلاتي التي تنفع دليلاً في هذه القضية',
    params: byId,
    response: z.object({ items: z.array(CaseRecord) }),
    errors: ['NOT_FOUND'],
  }),
  addEvidence: route({
    method: 'POST',
    path: '/v1/justice/cases/{id}/evidence',
    auth: 'player',
    summary: 'إضافة دليل من سجلاتي. يُرفض أي سجل ما لي حق فيه',
    idempotent: true,
    params: byId,
    body: z.object({ kind: Text(40), refId: Id }),
    response: CaseDetails,
    errors: [...caseErrors, 'LIMIT_REACHED'],
  }),
  replyCase: route({
    method: 'POST',
    path: '/v1/justice/cases/{id}/reply',
    auth: 'player',
    summary: 'رد المدعى عليه: إقرار أو اعتراض',
    idempotent: true,
    params: byId,
    body: z.object({ admit: z.boolean(), note: Note }),
    response: CaseDetails,
    errors: [...caseErrors],
  }),
  offerSettlement: route({
    method: 'POST',
    path: '/v1/justice/cases/{id}/settlements',
    auth: 'player',
    summary: 'عرض صلح بمبلغ محدد',
    idempotent: true,
    params: byId,
    body: z.object({ amountMinor: PositiveMinor, note: Note }),
    response: CaseDetails,
    errors: [...caseErrors, 'OUT_OF_RANGE'],
  }),
  answerSettlement: route({
    method: 'POST',
    path: '/v1/justice/cases/{id}/settlements/{settlementId}/answer',
    auth: 'player',
    summary: 'قبول الصلح بمبلغه المعروض، والدفع يتم بنفس اللحظة، أو رفضه',
    idempotent: true,
    params: z.object({ id: Id, settlementId: Id }),
    body: z.object({ accept: z.boolean(), amountMinor: PositiveMinor }),
    response: CaseDetails,
    errors: [...caseErrors, 'INSUFFICIENT_FUNDS', 'OTHER_FUNDS', 'PRICE_CHANGED'],
  }),
  acceptVerdict: route({
    method: 'POST',
    path: '/v1/justice/cases/{id}/accept',
    auth: 'player',
    summary: 'الرضا بالحكم بدون استئناف',
    idempotent: true,
    params: byId,
    response: CaseDetails,
    errors: [...caseErrors],
  }),
  appealVerdict: route({
    method: 'POST',
    path: '/v1/justice/cases/{id}/appeal',
    auth: 'player',
    summary: 'استئناف الحكم مرة وحدة خلال المهلة',
    idempotent: true,
    params: byId,
    body: z.object({ note: Note }),
    response: CaseDetails,
    errors: [...caseErrors],
  }),
  payVerdict: route({
    method: 'POST',
    path: '/v1/justice/cases/{id}/pay',
    auth: 'player',
    summary: 'سداد المتبقي من الحكم قبل التنفيذ',
    idempotent: true,
    params: byId,
    body: z.object({ amountMinor: PositiveMinor }),
    response: CaseDetails,
    errors: [...caseErrors, 'INSUFFICIENT_FUNDS', 'PRICE_CHANGED'],
  }),
  withdrawCase: route({
    method: 'POST',
    path: '/v1/justice/cases/{id}/withdraw',
    auth: 'player',
    summary: 'تنازل المدعي قبل الحكم',
    idempotent: true,
    params: byId,
    response: Ok,
    errors: [...caseErrors],
  }),
  fileReport: route({
    method: 'POST',
    path: '/v1/justice/reports',
    auth: 'player',
    summary: 'بلاغ عن لاعب أو شركة. البلاغ ما يعاقب أحد من نفسه',
    idempotent: true,
    body: z.object({
      category: Category,
      target: z.union([
        z.object({ kind: z.literal('character'), publicNo: PublicNo }),
        z.object({ kind: z.literal('company'), id: Id }),
      ]),
      ref: z.object({ kind: Text(30), id: Id }).optional(),
      note: Note,
    }),
    response: Report,
    errors: ['NOT_FOUND', 'CASE_EXISTS', 'OWN_SIDE', 'RATE_LIMITED'],
  }),
  appealReport: route({
    method: 'POST',
    path: '/v1/justice/reports/{id}/appeal',
    auth: 'player',
    summary: 'طلب مراجعة قرار الحفظ مرة وحدة',
    params: byId,
    body: z.object({ note: Note }),
    response: Report,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
} as const;

export type CaseGroundDto = z.output<typeof CaseGround>;
export type CaseCardDto = z.output<typeof CaseCard>;
export type CaseDetailsDto = z.output<typeof CaseDetails>;
export type CaseVerdictDto = z.output<typeof CaseVerdict>;
export type CaseRecordDto = z.output<typeof CaseRecord>;
export type ReportDto = z.output<typeof Report>;
export type AdminReportDto = z.output<typeof AdminReport>;
export type AdminCaseDto = z.output<typeof AdminCase>;
