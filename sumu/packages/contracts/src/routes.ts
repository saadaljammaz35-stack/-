import { z } from './zod.ts';
import { byId, cursor, Ok, route, type RouteDef } from './define.ts';
import { adminArenaRoutes, arenaRoutes } from './arena.ts';
import { economyRoutes } from './economy.ts';
import { bankingRoutes } from './banking.ts';
import { exchangeRoutes } from './exchange.ts';
import { AdminCase, AdminReport, justiceRoutes } from './justice.ts';
import { adminSocialRoutes, socialRoutes } from './social.ts';
import { adminStoreRoutes, storeRoutes } from './store.ts';
import { adminClubRoutes, clubRoutes } from './clubs.ts';
import { venturesRoutes } from './ventures.ts';
import { worldRoutes } from './world.ts';
import { incomeRoutes } from './income.ts';
import { paymentRoutes } from './payments.ts';
import { workRoutes } from './work-routes.ts';
import { adminOperationRoutes, phoneRoutes } from './extra-routes.ts';
import { HOME_WIDGETS, WALLPAPERS } from './phone.ts';
import * as s from './schemas.ts';

/**
 * جدول المسارات. منه يُبنى الخادم وعميل الجوال ولوحة الإدارة وملف OpenAPI.
 * `idempotent` = يلزم ترويسة Idempotency-Key، وإعادة الطلب نفسه تعيد النتيجة الأصلية.
 */
export type { RouteAuth, RouteDef } from './define.ts';

const coreRoutes = {
  health: route({
    method: 'GET', path: '/v1/health', auth: 'none', summary: 'حالة الخدمة',
    response: z.object({ ok: z.boolean(), serverTime: s.Instant, apiVersion: z.string() }),
  }),
  startOptions: route({
    method: 'GET', path: '/v1/start-options', auth: 'none', summary: 'المدن والصور الرمزية المتاحة قبل إنشاء الشخصية',
    response: z.object({ cities: z.array(s.City), avatars: z.array(s.AvatarKey) }),
  }),

  register: route({
    method: 'POST', path: '/v1/auth/register', auth: 'none', summary: 'إنشاء حساب لاعب. رمز الاستعادة يظهر مرة واحدة',
    body: z.object({ username: s.Username, password: s.Password, device: s.DeviceInfo }),
    response: s.AuthResult.extend({ recoveryCode: z.string() }),
    errors: ['USERNAME_TAKEN', 'WEAK_PASSWORD', 'RATE_LIMITED'],
  }),
  login: route({
    method: 'POST', path: '/v1/auth/login', auth: 'none', summary: 'تسجيل الدخول',
    body: z.object({ username: s.LoginName, password: z.string().min(1).max(128), device: s.DeviceInfo }),
    response: s.AuthResult,
    errors: ['BAD_CREDENTIALS', 'ACCOUNT_SUSPENDED', 'RATE_LIMITED'],
  }),
  recover: route({
    method: 'POST', path: '/v1/auth/recover', auth: 'none', summary: 'تعيين كلمة مرور جديدة برمز الاستعادة. يلغي كل الجلسات ويصدر رمزاً جديداً',
    body: z.object({ username: s.LoginName, recoveryCode: z.string().min(8).max(64), newPassword: s.Password, device: s.DeviceInfo }),
    response: s.AuthResult.extend({ recoveryCode: z.string() }),
    errors: ['BAD_RECOVERY_CODE', 'WEAK_PASSWORD', 'RATE_LIMITED'],
  }),
  startDemo: route({
    method: 'POST', path: '/v1/demo/sessions', auth: 'none', summary: 'عالم عرض معزول وخاص بالزائر، بالقيم الظاهرة في الصور المعتمدة',
    body: z.object({ device: s.DeviceInfo }),
    response: s.AuthResult,
    errors: ['RATE_LIMITED'],
  }),
  logout: route({ method: 'POST', path: '/v1/auth/logout', auth: 'user', summary: 'إنهاء الجلسة الحالية', response: Ok }),
  sessions: route({
    method: 'GET', path: '/v1/auth/sessions', auth: 'user', summary: 'الأجهزة المسجلة',
    response: z.object({ sessions: z.array(s.SessionInfo) }),
  }),
  revokeSession: route({
    method: 'DELETE', path: '/v1/auth/sessions/{id}', auth: 'user', summary: 'تسجيل خروج جهاز', params: byId, response: Ok, errors: ['NOT_FOUND'],
  }),
  changePassword: route({
    method: 'POST', path: '/v1/auth/password', auth: 'user', summary: 'تغيير كلمة المرور. يخرج بقية الأجهزة',
    body: z.object({ currentPassword: z.string().min(1).max(128), newPassword: s.Password }),
    response: Ok, errors: ['BAD_CREDENTIALS', 'WEAK_PASSWORD'],
  }),
  newRecoveryCode: route({
    method: 'POST', path: '/v1/auth/recovery-code', auth: 'user', summary: 'إصدار رمز استعادة جديد بكلمة المرور. الرمز القديم يتعطل فوراً',
    body: z.object({ password: z.string().min(1).max(128) }),
    response: z.object({ recoveryCode: z.string() }), errors: ['BAD_CREDENTIALS', 'RATE_LIMITED'],
  }),
  deleteAccount: route({
    method: 'POST', path: '/v1/auth/delete-account', auth: 'user', summary: 'حذف البيانات الشخصية مع بقاء تاريخ الدفتر بلا هوية',
    body: z.object({ password: z.string().min(1).max(128), confirm: z.literal('احذف حسابي') }),
    response: Ok, errors: ['BAD_CREDENTIALS'],
  }),

  me: route({ method: 'GET', path: '/v1/me', auth: 'user', summary: 'المستخدم وعالمه وشخصيته إن وُجدت', response: s.Me }),
  createCharacter: route({
    method: 'POST', path: '/v1/characters', auth: 'user', idempotent: true, summary: 'إنشاء الشخصية مع حساب جارٍ وبطاقة مجانية ورصيد صفر',
    body: z.object({ displayName: s.DisplayName, avatar: s.AvatarKey, cityId: z.string().max(40), difficulty: z.enum(['easy', 'medium', 'hard']).default('medium') }),
    response: s.Me,
    errors: ['CHARACTER_EXISTS', 'CITY_NOT_AVAILABLE', 'NAME_NOT_ALLOWED'],
  }),
  home: route({ method: 'GET', path: '/v1/me/home', auth: 'player', summary: 'لقطة الرئيسية بالوقت الموثوق', response: s.Home }),
  updateProfile: route({
    method: 'PATCH', path: '/v1/me/profile', auth: 'player', summary: 'تعديل الاسم المستعار والصورة والظهور في البحث',
    body: z.object({ displayName: s.DisplayName, avatar: s.AvatarKey, searchable: z.boolean() }).partial(),
    response: s.Me, errors: ['NAME_NOT_ALLOWED'],
  }),
  updatePhone: route({
    method: 'PATCH', path: '/v1/me/phone', auth: 'player', summary: 'ترتيب التطبيقات والخصوصية والتنبيهات. layout = null يعيد الترتيب المعتمد',
    body: z
      .object({
        layout: s.PhoneLayoutSchema.nullable(),
        hideBalances: z.boolean(),
        haptics: z.boolean(),
        sounds: z.boolean(),
        notifyTransfers: z.boolean(),
        notifyRewards: z.boolean(),
        welcomeDone: z.boolean(),
        lockScreen: z.boolean(),
        wallpaper: z.enum(WALLPAPERS).nullable(),
        widgets: z.array(z.enum(HOME_WIDGETS)).max(HOME_WIDGETS.length).nullable(),
      })
      .partial(),
    response: s.PhoneSettings,
  }),
  events: route({
    method: 'GET', path: '/v1/me/events', auth: 'player', summary: 'الأحداث بعد رقم تسلسلي، أو طلب لقطة جديدة إذا طال الانقطاع',
    query: z.object({ after: z.coerce.number().int().min(0) }),
    response: z.object({ events: z.array(s.PlayerEvent), lastSeq: z.number().int(), resync: z.boolean() }),
  }),

  searchPlayers: route({
    method: 'GET', path: '/v1/players/search', auth: 'player', summary: 'بحث بالاسم العام أو رقم اللاعب مع احترام الحظر والخصوصية',
    query: z.object({ q: z.string().trim().min(1).max(40) }),
    response: z.object({ players: z.array(s.PlayerCard.extend({ beneficiaryId: s.Id.nullable() })) }),
    errors: ['RATE_LIMITED'],
  }),
  blocks: route({ method: 'GET', path: '/v1/blocks', auth: 'player', summary: 'المحظورون', response: z.object({ players: z.array(s.PlayerCard) }) }),
  block: route({
    method: 'POST', path: '/v1/blocks', auth: 'player', summary: 'حظر لاعب', body: z.object({ publicNo: s.PublicNo }), response: Ok, errors: ['NOT_FOUND'],
  }),
  unblock: route({
    method: 'DELETE', path: '/v1/blocks/{publicNo}', auth: 'player', summary: 'إلغاء الحظر', params: z.object({ publicNo: s.PublicNo }), response: Ok,
  }),

  bankAccounts: route({
    method: 'GET', path: '/v1/bank/accounts', auth: 'player', summary: 'حسابات اللاعب بالدفتري والمحجوز والمتاح',
    response: z.object({ accounts: z.array(s.BankAccount), asOf: s.Instant }),
  }),
  bankTransactions: route({
    method: 'GET', path: '/v1/bank/transactions', auth: 'player', summary: 'حركات الحسابات بالتصفية والمؤشر، الأحدث أولاً',
    query: cursor.extend({
      accountId: s.Id.optional(),
      direction: z.enum(['in', 'out']).optional(),
      kind: s.EntryKind.optional(),
    }),
    response: s.Page(s.StatementEntry),
  }),
  bankTransaction: route({
    method: 'GET', path: '/v1/bank/transactions/{id}', auth: 'player', summary: 'تفاصيل حركة تخص اللاعب',
    params: z.object({ id: z.string().regex(/^\d{1,19}$/) }), response: s.StatementEntryDetails, errors: ['NOT_FOUND'],
  }),

  beneficiaries: route({ method: 'GET', path: '/v1/beneficiaries', auth: 'player', summary: 'المستفيدون، الأحدث استعمالاً أولاً', response: z.object({ beneficiaries: z.array(s.Beneficiary) }) }),
  addBeneficiary: route({
    method: 'POST', path: '/v1/beneficiaries', auth: 'player', summary: 'حفظ مستفيد بالرقم العام',
    body: z.object({ publicNo: s.PublicNo, nickname: s.DisplayName.nullable().default(null) }),
    response: s.Beneficiary, errors: ['NOT_FOUND', 'SAME_ACCOUNT', 'RECIPIENT_UNAVAILABLE'],
  }),
  renameBeneficiary: route({
    method: 'PATCH', path: '/v1/beneficiaries/{id}', auth: 'player', summary: 'تعديل الاسم المستعار للمستفيد',
    params: byId, body: z.object({ nickname: s.DisplayName.nullable() }), response: s.Beneficiary, errors: ['NOT_FOUND'],
  }),
  removeBeneficiary: route({
    method: 'DELETE', path: '/v1/beneficiaries/{id}', auth: 'player', summary: 'حذف الرابط دون مسح السجل', params: byId, response: Ok, errors: ['NOT_FOUND'],
  }),

  quoteTransfer: route({
    method: 'POST', path: '/v1/transfers/quote', auth: 'player', summary: 'عرض تكلفة التحويل. لا يحرّك المال',
    body: z.object({ fromAccountId: s.Id, beneficiaryId: s.Id, amountMinor: s.PositiveMinor, currency: s.Currency }),
    response: s.TransferQuote,
    errors: ['INSUFFICIENT_FUNDS', 'RECIPIENT_UNAVAILABLE', 'LIMIT_PER_TRANSFER', 'LIMIT_PER_DAY', 'ACCOUNT_UNAVAILABLE', 'CURRENCY_MISMATCH', 'SAME_ACCOUNT', 'NOT_FOUND'],
  }),
  confirmTransfer: route({
    method: 'POST', path: '/v1/transfers', auth: 'player', idempotent: true, summary: 'تأكيد عرض. المفتاح نفسه يعيد النتيجة الأصلية',
    body: z.object({ quoteId: s.Id }),
    response: s.Transfer,
    errors: ['INSUFFICIENT_FUNDS', 'QUOTE_EXPIRED', 'QUOTE_CHANGED', 'QUOTE_USED', 'IDEMPOTENCY_CONFLICT', 'RECIPIENT_UNAVAILABLE', 'LIMIT_PER_DAY', 'NOT_FOUND'],
  }),
  transfers: route({ method: 'GET', path: '/v1/transfers', auth: 'player', summary: 'سجل الحوالات المرسلة والمستلمة', query: cursor, response: s.Page(s.Transfer) }),
  transferByKey: route({
    method: 'GET', path: '/v1/transfers/by-key/{key}', auth: 'player', summary: 'استعلام آمن بمرجع الطلب إذا ضاع الرد',
    params: z.object({ key: s.Id }),
    response: z.object({ state: z.enum(['posted', 'rejected', 'unknown']), transfer: s.Transfer.nullable() }),
  }),
  transfer: route({ method: 'GET', path: '/v1/transfers/{id}', auth: 'player', summary: 'إيصال لطرفي الحوالة فقط', params: byId, response: s.Transfer, errors: ['NOT_FOUND'] }),

  tasks: route({ method: 'GET', path: '/v1/tasks', auth: 'player', summary: 'المهام المتاحة والمكتملة', response: z.object({ tasks: z.array(s.Task) }) }),
  acceptTask: route({
    method: 'POST', path: '/v1/tasks/{id}/accept', auth: 'player', summary: 'قبول مهمة بلا تكلفة', params: byId, response: s.Task, errors: ['NOT_FOUND', 'TASK_NOT_AVAILABLE'],
  }),
  submitTask: route({
    method: 'POST', path: '/v1/tasks/{id}/submit', auth: 'player', summary: 'تسليم قرار اللاعب. المكافأة تُحسب في الخادم وتُصرف مرة واحدة',
    params: byId, body: z.object({ optionId: z.string().min(1).max(40) }), response: s.TaskOutcome, errors: ['NOT_FOUND', 'TASK_NOT_AVAILABLE'],
  }),

  notifications: route({ method: 'GET', path: '/v1/notifications', auth: 'player', summary: 'الوارد', query: cursor, response: s.Page(s.Notification).extend({ unread: z.number().int() }) }),
  readNotifications: route({
    method: 'POST', path: '/v1/notifications/read', auth: 'player', summary: 'تعليم كمقروء. بلا معرّفات يعلّم الكل',
    body: z.object({ ids: z.array(s.Id).max(100).optional() }), response: z.object({ unread: z.number().int() }),
  }),
} as const satisfies Record<string, RouteDef>;

export const adminRoutes = {
  adminLogin: route({
    method: 'POST', path: '/admin/v1/login', auth: 'none', summary: 'دخول الإدارة',
    body: z.object({ username: s.Username, password: z.string().min(1).max(128) }),
    response: z.object({ token: z.string(), expiresAt: s.Instant, admin: s.AdminMe }), errors: ['BAD_CREDENTIALS', 'RATE_LIMITED'],
  }),
  adminLogout: route({ method: 'POST', path: '/admin/v1/logout', auth: 'admin', summary: 'خروج الإدارة', response: Ok }),
  adminMe: route({ method: 'GET', path: '/admin/v1/me', auth: 'admin', summary: 'المشرف وصلاحياته', response: s.AdminMe }),
  adminOverview: route({ method: 'GET', path: '/admin/v1/overview', auth: 'admin', summary: 'حالة الخوادم والمهام والدفتر', response: s.AdminOverview }),
  adminEconomy: route({
    method: 'GET', path: '/admin/v1/economy', auth: 'admin', summary: 'مصادر العملة ومصارفها والعرض النقدي، يوم بيوم من الدفتر',
    query: z.object({ days: z.coerce.number().int().min(1).max(90).default(7), currency: s.Currency.default('SAR') }), response: s.AdminEconomy,
  }),
  adminLedgerCheck: route({ method: 'POST', path: '/admin/v1/ledger/check', auth: 'admin', summary: 'مطابقة الأرصدة المخزنة مع القيود الآن', response: s.LedgerCheck }),
  adminTransactions: route({
    method: 'GET', path: '/admin/v1/ledger/transactions', auth: 'admin', summary: 'بحث المعاملات بالمرجع أو الأحدث',
    query: cursor.extend({ reference: z.string().trim().max(40).optional(), kind: z.string().max(40).optional() }), response: s.Page(s.AdminTransaction),
  }),
  adminJobs: route({
    method: 'GET', path: '/admin/v1/jobs', auth: 'admin', summary: 'المهام المجدولة وأعمارها',
    query: z.object({ status: z.enum(['queued', 'running', 'done', 'dead']).optional() }), response: z.object({ jobs: z.array(s.AdminJob) }),
  }),
  adminRetryJob: route({
    method: 'POST', path: '/admin/v1/jobs/{id}/retry', auth: 'admin', summary: 'إعادة جدولة مهمة متوقفة', params: byId, body: z.object({ reason: z.string().trim().min(5).max(300) }), response: Ok, errors: ['NOT_FOUND', 'FORBIDDEN'],
  }),
  adminPlayers: route({
    method: 'GET', path: '/admin/v1/players', auth: 'admin', summary: 'بحث اللاعبين بالمعرّف العام أو الاسم',
    query: z.object({ q: z.string().trim().max(40).default('') }), response: z.object({ players: z.array(s.AdminPlayer) }),
  }),
  adminPlayer: route({
    method: 'GET', path: '/admin/v1/players/{publicNo}', auth: 'admin', summary: 'ملف لاعب بخط زمني. الأرصدة لصلاحية المال فقط', params: z.object({ publicNo: s.PublicNo }), response: s.AdminPlayerDetails, errors: ['NOT_FOUND'],
  }),
  adminSuspend: route({
    method: 'POST', path: '/admin/v1/players/{publicNo}/status', auth: 'admin', summary: 'إيقاف أو تفعيل بسبب مسجل', params: z.object({ publicNo: s.PublicNo }),
    body: z.object({ status: z.enum(['active', 'suspended']), reason: z.string().trim().min(5).max(300) }), response: Ok, errors: ['NOT_FOUND', 'FORBIDDEN'],
  }),
  adminCompensate: route({
    method: 'POST', path: '/admin/v1/players/{publicNo}/compensations', auth: 'admin', idempotent: true, summary: 'قيد تعويض معلل مرتبط ببلاغ. لا تعديل مباشر للرصيد', params: z.object({ publicNo: s.PublicNo }),
    body: z.object({ amountMinor: s.PositiveMinor, ticket: z.string().trim().min(3).max(60), reason: z.string().trim().min(10).max(300) }),
    /** فوق حد المشرف الواحد ينتظر اعتماد مشرف ثاني، ويرجع رقم الطلب بدل المرجع. */
    response: z.object({ reference: z.string().nullable(), approvalId: s.Id.nullable() }), errors: ['NOT_FOUND', 'FORBIDDEN', 'LIMIT_PER_TRANSFER'],
  }),
  adminSettings: route({ method: 'GET', path: '/admin/v1/settings', auth: 'admin', summary: 'إعدادات التوازن بإصداراتها', response: z.object({ settings: z.array(s.AdminSetting) }) }),
  adminChangeSetting: route({
    method: 'POST', path: '/admin/v1/settings/{key}', auth: 'admin', summary: 'إصدار جديد لإعداد مقترح بسبب وموعد سريان', params: z.object({ key: z.string().max(80) }),
    body: z.object({ value: z.unknown(), expectedVersion: z.number().int(), effectiveFrom: s.Instant.nullable().default(null), reason: z.string().trim().min(10).max(300) }),
    response: s.AdminSetting, errors: ['FORBIDDEN', 'SETTING_CONFLICT', 'APPROVAL_PENDING', 'VALIDATION', 'NOT_FOUND'],
  }),
  adminBanks: route({ method: 'GET', path: '/admin/v1/banks', auth: 'admin', summary: 'البنوك بأرقامها المجمعة وقيودها', response: z.object({ items: z.array(s.AdminBank) }) }),
  adminOrderBank: route({
    method: 'POST', path: '/admin/v1/banks/{id}/orders', auth: 'admin', summary: 'قرار البنك المركزي: تقييد نشاط أو رفعه أو تصفية، بسبب مسجل', params: byId,
    body: z.discriminatedUnion('action', [
      z.object({ action: z.literal('restrict'), activity: z.enum(['lending', 'deposits', 'accounts']), reason: z.string().trim().min(10).max(300) }),
      z.object({ action: z.literal('lift'), activity: z.enum(['lending', 'deposits', 'accounts']), reason: z.string().trim().min(10).max(300) }),
      z.object({ action: z.literal('liquidate'), reason: z.string().trim().min(10).max(300) }),
    ]),
    response: Ok, errors: ['NOT_FOUND', 'FORBIDDEN', 'BANK_UNAVAILABLE'],
  }),
  adminExchange: route({ method: 'GET', path: '/admin/v1/exchange', auth: 'admin', summary: 'حالة الأسهم وبلاغات التداول المشتبه', response: s.AdminExchange }),
  adminOrderStock: route({
    method: 'POST', path: '/admin/v1/stocks/{id}/orders', auth: 'admin', summary: 'إيقاف تداول سهم أو استئنافه بسبب مسجل ومعلن', params: byId,
    body: z.object({ action: z.enum(['halt', 'resume']), reason: z.string().trim().min(10).max(300) }),
    response: Ok, errors: ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED'],
  }),
  adminCloseStockFlag: route({
    method: 'POST', path: '/admin/v1/stock-flags/{id}/close', auth: 'admin', summary: 'نتيجة مراجعة بلاغ تداول. التأكيد يرفع الملف للمحكمة الجزائية، وما يعاقب أحداً من نفسه', params: byId,
    body: z.object({ outcome: z.enum(['cleared', 'confirmed']), note: z.string().trim().min(10).max(300) }),
    response: Ok, errors: ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED'],
  }),
  adminReports: route({
    method: 'GET', path: '/admin/v1/reports', auth: 'admin', summary: 'البلاغات. الحساس يظهر لصاحب صلاحيته فقط',
    query: z.object({ status: z.enum(['open', 'closed']).optional() }), response: z.object({ items: z.array(AdminReport) }),
  }),
  adminDecideReport: route({
    method: 'POST', path: '/admin/v1/reports/{id}/decide', auth: 'admin', summary: 'قرار بلاغ بسبب مكتوب، والإيقاف مؤقت بمدة', params: byId,
    body: z.object({
      action: z.enum(['dismiss', 'warning', 'suspension', 'removal', 'case']),
      note: z.string().trim().min(10).max(400),
      days: z.number().int().min(1).max(30).optional(),
      valueMinor: s.PositiveMinor.optional(),
    }),
    response: Ok, errors: ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED', 'VALIDATION'],
  }),
  ...adminArenaRoutes,
  ...adminSocialRoutes,
  ...adminClubRoutes,
  ...adminStoreRoutes,
  ...adminOperationRoutes,
  adminCases: route({ method: 'GET', path: '/admin/v1/cases', auth: 'admin', summary: 'القضايا وأحكامها للاطلاع', response: z.object({ items: z.array(AdminCase) }) }),
  adminAudit: route({ method: 'GET', path: '/admin/v1/audit', auth: 'admin', summary: 'سجل الإدارة', query: cursor, response: s.Page(s.AuditEntry) }),
} as const satisfies Record<string, RouteDef>;

export const playerRoutes = {
  ...coreRoutes,
  ...incomeRoutes,
  ...paymentRoutes,
  ...workRoutes,
  ...phoneRoutes,
  ...economyRoutes,
  ...worldRoutes,
  ...bankingRoutes,
  ...exchangeRoutes,
  ...venturesRoutes,
  ...justiceRoutes,
  ...arenaRoutes,
  ...socialRoutes,
  ...clubRoutes,
  ...storeRoutes,
} as const satisfies Record<
  string,
  RouteDef
>;
export const routes = { ...playerRoutes, ...adminRoutes } as const;
export type RouteName = keyof typeof routes;
export type PlayerRouteName = keyof typeof playerRoutes;
export type AdminRouteName = keyof typeof adminRoutes;

type Part<R, K extends string> = R extends { readonly [P in K]: infer S extends z.ZodType } ? S : never;
type InputField<R, K extends 'params' | 'query' | 'body'> = [Part<R, K>] extends [never]
  ? unknown
  : { readonly [P in K]: z.input<Part<R, K>> };
type ParsedField<R, K extends 'params' | 'query' | 'body'> = [Part<R, K>] extends [never]
  ? unknown
  : { readonly [P in K]: z.output<Part<R, K>> };

/** ما يرسله العميل. */
export type RouteInput<N extends RouteName> = InputField<(typeof routes)[N], 'params'> &
  InputField<(typeof routes)[N], 'query'> &
  InputField<(typeof routes)[N], 'body'>;
/** ما يصل للمعالج بعد التحقق. */
export type RouteParsed<N extends RouteName> = ParsedField<(typeof routes)[N], 'params'> &
  ParsedField<(typeof routes)[N], 'query'> &
  ParsedField<(typeof routes)[N], 'body'>;
export type RouteOutput<N extends RouteName> = z.output<(typeof routes)[N]['response']>;
