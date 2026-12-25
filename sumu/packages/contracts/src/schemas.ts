import { z } from './zod.ts';
import { MODULE_IDS } from './modules.ts';
import { PAUSE_AREA_IDS } from './operations.ts';
import { HOME_WIDGETS, WALLPAPERS } from './phone.ts';

/** المبالغ نصوص عشرية صحيحة من الوحدة الصغرى. JSON لا يعرف bigint والأرقام العائمة ممنوعة. */
export const Minor = z.string().regex(/^-?\d{1,19}$/).meta({ id: 'Minor', description: 'مبلغ صحيح بالوحدة الصغرى (هللة) كنص عشري', example: '100000' });
export const PositiveMinor = z.string().regex(/^[1-9]\d{0,17}$/).meta({ id: 'PositiveMinor', description: 'مبلغ موجب بالوحدة الصغرى', example: '2000' });
export const Id = z.uuid();
export const Instant = z.iso.datetime().meta({ id: 'Instant', description: 'لحظة UTC من ساعة الخادم' });
export const Currency = z.enum(['SAR', 'AED', 'GBP']);
export const PublicNo = z.string().regex(/^\d{7}$/).meta({ description: 'الرقم العام للاعب داخل اللعبة' });

export const AVATARS = [
  'falcon', 'palm', 'dallah', 'tower', 'camel', 'tent', 'star', 'wave',
] as const;
export const AvatarKey = z.enum(AVATARS);

const cleanText = (min: number, max: number) =>
  z
    .string()
    .transform((value) => value.normalize('NFC').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(min).max(max));

export const Username = z
  .string()
  .transform((value) => value.trim().toLowerCase())
  .pipe(z.string().regex(/^[a-z][a-z0-9_]{2,19}$/))
  .meta({ description: 'حروف إنجليزية صغيرة وأرقام وشرطة سفلية، من 3 إلى 20' });
/** اسم الدخول عند تسجيل الدخول والاستعادة. الشكل لا يُفحص هنا حتى لا يكشف الرد شيئاً عن الحسابات. */
export const LoginName = z.string().transform((value) => value.trim().toLowerCase()).pipe(z.string().min(3).max(254));
export const Password = z.string().min(8).max(128);
export const DisplayName = cleanText(2, 40);
export const DeviceInfo = z.object({
  name: cleanText(1, 60),
  platform: z.enum(['ios', 'android', 'web', 'unknown']),
});

export const ErrorBody = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
      requestId: z.string(),
      details: z.record(z.string(), z.unknown()).optional(),
    }),
  })
  .meta({ id: 'Error' });

export const City = z
  .object({
    id: z.string(),
    name: z.string(),
    countryName: z.string(),
    currency: Currency,
    timeZone: z.string(),
    livingCostDailyMinor: Minor,
    opportunities: z.string(),
    startCity: z.boolean(),
  })
  .meta({ id: 'City' });

export const World = z
  .object({
    id: Id,
    kind: z.enum(['play', 'demo']),
    name: z.string(),
    day: z.number().int(),
    startedAt: Instant,
    expiresAt: Instant.nullable(),
  })
  .meta({ id: 'World' });

export const Character = z
  .object({
    id: Id,
    publicNo: PublicNo,
    displayName: z.string(),
    avatar: AvatarKey,
    storyAge: z.number().int(),
    difficulty: z.enum(['easy', 'medium', 'hard']),
    experience: z.number().int(),
    cityId: z.string(),
    searchable: z.boolean(),
    /** مركزه بين أول ثلاثة، والإطار اللي لابسه: نفس اللي يشوفه غيره. */
    honour: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable(),
    frame: z.string().nullable(),
    createdAt: Instant,
  })
  .meta({ id: 'Character' });

export const PlayerCard = z
  .object({
    publicNo: PublicNo,
    displayName: z.string(),
    avatar: AvatarKey,
    cityName: z.string(),
    /** مركزه بين أول ثلاثة بالثروة عالمياً. */
    honour: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable(),
    verified: z.boolean(),
    frame: z.string().nullable(),
  })
  .meta({ id: 'PlayerCard', description: 'أقل ما يكفي لتمييز لاعب عن غيره. لا هاتف ولا بيانات حساب.' });

export const SessionInfo = z.object({
  id: Id,
  deviceName: z.string(),
  platform: z.string(),
  createdAt: Instant,
  lastSeenAt: Instant,
  current: z.boolean(),
});

export const Me = z
  .object({
    user: z.object({ id: Id, username: z.string().nullable(), origin: z.enum(['player', 'dev', 'demo']) }),
    world: World,
    character: Character.nullable(),
  })
  .meta({ id: 'Me' });

export const AuthResult = z
  .object({ token: z.string(), expiresAt: Instant, me: Me })
  .meta({ id: 'AuthResult' });

export const BankAccount = z
  .object({
    id: Id,
    bank: z.object({ code: z.string(), name: z.string() }),
    name: z.string(),
    type: z.enum(['current', 'savings']),
    accountNo: z.string(),
    last4: z.string().length(4),
    currency: Currency,
    ledgerMinor: Minor,
    heldMinor: Minor,
    availableMinor: Minor,
    primary: z.boolean(),
    status: z.enum(['open', 'frozen', 'closed']),
    openedAt: Instant,
  })
  .meta({ id: 'BankAccount', description: 'المتاح = الدفتري ناقص الحجوزات الفعالة' });

export const ENTRY_KINDS = [
  'opening',
  'task_reward',
  'transfer_in',
  'transfer_out',
  'transfer_fee',
  'salary',
  'rent_income',
  'property_purchase',
  'reversal',
  'compensation',
  // الدخل والوقت
  'freelance_income',
  'freelance_upgrade',
  'work_bonus',
  'end_of_service',
  'course_fee',
  'card_fee',
  'cashback',
  'savings_in',
  'savings_out',
  'deposit_open',
  'deposit_principal',
  'deposit_profit',
  'own_transfer',
  'refund',
  // الاقتصاد المترابط
  'market_purchase',
  'market_sale',
  'property_sale',
  'rent_paid',
  'maintenance',
  'construction',
  'company_capital',
  'company_payout',
  'dividend',
  'inventory_order',
  'inventory_sale',
  'shipping',
  'store_sales',
  'wages',
  'operating_cost',
  'government_fee',
  'auction_purchase',
  'auction_sale',
  'auction_fee',
  // توسعة العالم
  'loan_in',
  'loan_payment',
  'late_fee',
  'loan_out',
  'loan_return',
  'insurance_payout',
  'stock_buy',
  'stock_sell',
  'currency_out',
  'currency_in',
  'flight_ticket',
  'flight_sales',
  'vehicle_purchase',
  'vehicle_sale',
  'vehicle_income',
  'vehicle_cost',
  'city_service',
  'fine',
  'support_payment',
  'settlement_in',
  'settlement_out',
  'bank_fee',
  // المنافسة والمجتمع
  'prize',
  'club_expense',
  'club_income',
  'referral_reward',
  'ad_income',
  'ad_spend',
] as const;
export const EntryKind = z.enum(ENTRY_KINDS);

export const StatementEntry = z
  .object({
    id: z.string(),
    kind: EntryKind,
    /** اسم الطرف الآخر أو وصف المصدر كما يراه صاحب الحساب. */
    subject: z.string().nullable(),
    amountMinor: Minor,
    currency: Currency,
    balanceAfterMinor: Minor,
    accountId: Id,
    reference: z.string(),
    transferId: Id.nullable(),
    occurredAt: Instant,
    postedAt: Instant,
  })
  .meta({ id: 'StatementEntry' });

export const Page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

export const StatementEntryDetails = StatementEntry.extend({
  account: z.object({ name: z.string(), last4: z.string(), bankName: z.string() }),
  counterparty: z.object({ displayName: z.string(), publicNo: PublicNo }).nullable(),
  reversedByReference: z.string().nullable(),
  reversalOfReference: z.string().nullable(),
});

export const Beneficiary = z
  .object({
    id: Id,
    nickname: z.string().nullable(),
    player: PlayerCard,
    account: z.object({ last4: z.string(), bankName: z.string(), currency: Currency }),
    available: z.boolean(),
    createdAt: Instant,
    lastUsedAt: Instant.nullable(),
  })
  .meta({ id: 'Beneficiary' });

export const Party = z.object({
  displayName: z.string(),
  publicNo: PublicNo,
  avatar: AvatarKey,
  bankName: z.string(),
  accountLast4: z.string(),
});

export const TransferQuote = z
  .object({
    id: Id,
    from: Party,
    to: Party,
    currency: Currency,
    amountMinor: Minor,
    feeMinor: Minor,
    totalDebitMinor: Minor,
    receiveMinor: Minor,
    balanceBeforeMinor: Minor,
    balanceAfterMinor: Minor,
    settlesAt: z.literal('instant'),
    expiresAt: Instant,
    createdAt: Instant,
  })
  .meta({ id: 'TransferQuote', description: 'عرض تكلفة فقط. لا يحرّك مالاً ولا يحجزه.' });

export const Transfer = z
  .object({
    id: Id,
    direction: z.enum(['sent', 'received']),
    status: z.enum(['posted', 'rejected']),
    reference: z.string(),
    from: Party,
    to: Party,
    currency: Currency,
    amountMinor: Minor,
    /** الرسوم والخصم يراهما المرسل فقط. */
    feeMinor: Minor.nullable(),
    totalDebitMinor: Minor.nullable(),
    rejectionCode: z.string().nullable(),
    /** حركة هذا الطرف في كشف حسابه، ليفتحها «عرض العملية». */
    entryId: z.string().nullable(),
    createdAt: Instant,
    postedAt: Instant.nullable(),
  })
  .meta({ id: 'Transfer' });

export const ShipmentOption = z.object({
  id: z.string(),
  code: z.string(),
  orderNo: z.string(),
  destination: z.string(),
  items: z.string(),
});

export const Task = z
  .object({
    id: Id,
    code: z.string(),
    title: z.string(),
    summary: z.string(),
    rewardMinor: Minor,
    currency: Currency,
    status: z.enum(['available', 'accepted', 'completed']),
    attempts: z.number().int(),
    order: z.object({ orderNo: z.string(), destination: z.string(), items: z.string() }),
    options: z.array(ShipmentOption),
    completedAt: Instant.nullable(),
    rewardEntryId: z.string().nullable(),
  })
  .meta({ id: 'Task' });

export const TaskOutcome = z
  .object({
    correct: z.boolean(),
    /** فروق الشحنة المختارة عن الطلب، لتشرح الواجهة سبب الخطأ. */
    differences: z.array(
      z.object({ field: z.enum(['orderNo', 'destination', 'items']), expected: z.string(), chosen: z.string() }),
    ),
    task: Task,
    reward: z
      .object({ amountMinor: Minor, currency: Currency, entryId: z.string(), balanceMinor: Minor, firstTime: z.boolean() })
      .nullable(),
  })
  .meta({ id: 'TaskOutcome' });

export const NOTIFICATION_KINDS = [
  'welcome', 'task_reward', 'transfer_in', 'transfer_out', 'security',
  'salary', 'salary_partial', 'freelance_full', 'job_offer', 'course_done', 'goal_reached', 'deposit_matured', 'membership_ended',
  'order_arrived', 'sold', 'rent_in', 'offer_in', 'offer_accepted', 'offer_rejected', 'partner_invite', 'company_active', 'company_trouble', 'employee_joined', 'dividend', 'outbid', 'auction_won', 'auction_sold', 'auction_unsold', 'construction_done', 'construction_update',
  'loan_due', 'loan_late', 'loan_closed', 'bank_opened', 'insured', 'trade_filled', 'stock_alert', 'shares_allotted', 'flight_landed', 'flight_cancelled', 'service_done', 'service_refused', 'case_update', 'fine',
  'contest_soon', 'prize', 'new_follower', 'post_reply', 'post_like', 'message', 'match_result', 'club_offer', 'club_unpaid', 'referral', 'system',
  'schedule_missed', 'company_paid', 'work_offer', 'work_note', 'staff_request', 'wanted_filled', 'wanted_ended',
] as const;
export const Notification = z
  .object({
    id: Id,
    kind: z.enum(NOTIFICATION_KINDS),
    subject: z.string().nullable(),
    amountMinor: Minor.nullable(),
    currency: Currency.nullable(),
    link: z
      .discriminatedUnion('type', [
        z.object({ type: z.literal('entry'), id: z.string() }),
        z.object({ type: z.literal('transfer'), id: Id }),
        z.object({ type: z.literal('tasks') }),
        z.object({ type: z.literal('sessions') }),
        /** شاشة وحدة بعينها، ومورد داخلها إن وُجد. */
        z.object({ type: z.literal('module'), id: z.enum(MODULE_IDS), ref: z.string().max(80).optional() }),
      ])
      .nullable(),
    readAt: Instant.nullable(),
    createdAt: Instant,
  })
  .meta({ id: 'Notification' });

export const ModuleIdSchema = z.enum(MODULE_IDS);
export const PhoneLayoutSchema = z.object({
  apps: z.array(ModuleIdSchema).max(MODULE_IDS.length),
  other: z.array(ModuleIdSchema).max(MODULE_IDS.length),
  removed: z.array(ModuleIdSchema).max(MODULE_IDS.length).default([]),
});

export const PhoneSettings = z
  .object({
    layout: z.object({ apps: z.array(ModuleIdSchema), other: z.array(ModuleIdSchema) }),
    customized: z.boolean(),
    hideBalances: z.boolean(),
    haptics: z.boolean(),
    sounds: z.boolean(),
    notifyTransfers: z.boolean(),
    notifyRewards: z.boolean(),
    welcomeDone: z.boolean(),
    /** شاشة قفل اللعبة. اختيارية ومقفولة أصلاً. */
    lockScreen: z.boolean(),
    /** null = بلا خلفية، وهو الشكل الأصلي. */
    wallpaper: z.enum(WALLPAPERS).nullable(),
    /** بطاقات الرئيسية الظاهرة بترتيبها. */
    widgets: z.array(z.enum(HOME_WIDGETS)),
    /** شكل الجوال الشغّال الحين. null = الشكل الأصلي. */
    looks: z.object({
      card: z.string().nullable(),
      theme: z.string().nullable(),
      icons: z.string().nullable(),
    }),
  })
  .meta({ id: 'PhoneSettings' });

export const Home = z
  .object({
    serverTime: Instant,
    lastSeq: z.number().int(),
    world: World,
    city: City,
    character: Character,
    account: BankAccount,
    job: z.object({ title: z.string(), employer: z.string(), dailyWageMinor: Minor, currency: Currency }).nullable(),
    nextSalary: z.object({ amountMinor: Minor, currency: Currency, at: Instant }).nullable(),
    /** أقرب رحلة محجوزة أو شغّالة، للعد التنازلي في الرئيسية. */
    trip: z.object({ id: Id, to: z.string(), mode: z.string(), departsAt: Instant, arrivesAt: Instant }).nullable(),
    task: z.object({ id: Id, title: z.string(), rewardMinor: Minor, currency: Currency, status: Task.shape.status }).nullable(),
    freelance: z
      .object({ readyMinor: Minor, perHourMinor: Minor, currency: Currency, full: z.boolean(), fullAt: Instant.nullable(), cycleEndsAt: Instant.nullable(), usedPpm: z.number() })
      .nullable(),
    member: z.enum(['silver', 'gold', 'diamond']).nullable(),
    /** أقرب فعالية جوائز: عدها التنازلي، أو بابها المفتوح الحين. */
    contest: z.object({ id: Id, name: z.string(), startsAt: Instant, closesAt: Instant, endsAt: Instant, poolMinor: Minor, currency: Currency, joined: z.boolean() }).nullable(),
    unreadNotifications: z.number().int(),
    unreadMessages: z.number().int(),
    /** وحدات موقفة مؤقتاً. القراءة والاعتراض والإلغاء تبقى مفتوحة. */
    paused: z.array(z.object({ area: z.enum(PAUSE_AREA_IDS), name: z.string(), modules: z.array(ModuleIdSchema), note: z.string(), since: Instant })),
    phone: PhoneSettings,
    modules: z.array(z.object({ id: ModuleIdSchema, status: z.enum(['live', 'preview', 'hidden']) })),
  })
  .meta({ id: 'Home', description: 'لقطة الرئيسية. لا تعيد السجل الكامل.' });

export const PLAYER_EVENTS = [
  'balance', 'notification', 'task', 'profile', 'phone',
  'freelance', 'career', 'study', 'cards', 'savings', 'membership',
  'market', 'company', 'property', 'auction',
  'banking', 'stocks', 'travel', 'garage', 'government', 'court',
  'contest', 'social', 'message', 'club', 'store',
] as const;
export const PlayerEvent = z
  .object({ seq: z.number().int(), type: z.enum(PLAYER_EVENTS), at: Instant })
  .meta({ id: 'PlayerEvent', description: 'إشارة تحديث بلا مبالغ. العميل يعيد طلب المورد المتأثر.' });

/* ---------- الإدارة ---------- */

export const ADMIN_ROLES = ['owner', 'finance', 'support', 'content', 'events', 'auditor'] as const;
export const AdminRole = z.enum(ADMIN_ROLES);

export const AdminMe = z.object({ id: Id, username: z.string(), name: z.string(), roles: z.array(AdminRole), permissions: z.array(z.string()) }).meta({ id: 'AdminMe' });

export const MoneySupply = z.object({
  currency: Currency,
  issuedMinor: Minor,
  playersMinor: Minor,
  systemMinor: Minor,
  imbalanceMinor: Minor,
});

export const AdminOverview = z
  .object({
    serverTime: Instant,
    database: z.object({ ok: z.boolean(), latencyMs: z.number() }),
    players: z.object({ total: z.number().int(), last24h: z.number().int(), activeSessions: z.number().int() }),
    transfers24h: z.object({ posted: z.number().int(), rejected: z.number().int(), volumeMinor: Minor }),
    jobs: z.object({
      queued: z.number().int(),
      running: z.number().int(),
      dead: z.number().int(),
      oldestDueSeconds: z.number().int().nullable(),
      workerSeenAt: Instant.nullable(),
    }),
    holds: z.object({ active: z.number().int(), stale: z.number().int() }),
    demoWorlds: z.number().int(),
    moneySupply: z.array(MoneySupply),
    lastReconciliation: z
      .object({ at: Instant, accounts: z.number().int(), drifted: z.number().int(), unbalanced: z.number().int() })
      .nullable(),
  })
  .meta({ id: 'AdminOverview' });

export const AdminEconomy = z
  .object({
    currency: Currency,
    days: z.array(z.object({ day: z.string(), supplyMinor: Minor, activePlayers: z.number().int() })),
    /** صافي كل نوع حركة على اللاعبين وشركاتهم وأنديتهم: موجب دخل عليهم، وسالب طلع منهم. */
    flows: z.array(z.object({ kind: z.string(), entries: z.number().int(), netMinor: Minor })),
    /** متوسط الجوائز المعتمدة لليوم بالريال، للمقارنة مع الدخل العادي. */
    prizesPerDayMinor: Minor,
  })
  .meta({ id: 'AdminEconomy' });

export const LedgerCheck = z
  .object({
    checkedAt: Instant,
    accounts: z.number().int(),
    transactions: z.number().int(),
    drifted: z.array(z.object({ accountId: Id, kind: z.string(), storedMinor: Minor, computedMinor: Minor })),
    unbalanced: z.array(z.object({ transactionId: Id, reference: z.string(), currency: Currency, sumMinor: Minor })),
    moneySupply: z.array(MoneySupply),
  })
  .meta({ id: 'LedgerCheck' });

export const AdminPlayer = z.object({
  publicNo: PublicNo,
  displayName: z.string(),
  worldKind: z.enum(['play', 'demo']),
  status: z.enum(['active', 'suspended', 'deleted']),
  origin: z.enum(['player', 'dev', 'demo']),
  createdAt: Instant,
  lastSeenAt: Instant.nullable(),
});

export const AdminPlayerDetails = AdminPlayer.extend({
  /** null لمن لا يملك صلاحية المال. */
  accounts: z.array(BankAccount).nullable(),
  timeline: z.array(z.object({ at: Instant, type: z.string(), title: z.string(), reference: z.string().nullable() })),
});

export const AdminTransaction = z.object({
  id: Id,
  reference: z.string(),
  kind: z.string(),
  worldKind: z.enum(['play', 'demo']),
  occurredAt: Instant,
  postedAt: Instant,
  reversalOf: z.string().nullable(),
  reversedBy: z.string().nullable(),
  postings: z.array(
    z.object({ accountKind: z.string(), owner: z.string().nullable(), amountMinor: Minor, currency: Currency, balanceAfterMinor: Minor }),
  ),
});

export const AdminJob = z.object({
  id: Id,
  kind: z.string(),
  status: z.enum(['queued', 'running', 'done', 'dead']),
  dedupeKey: z.string(),
  runAt: Instant,
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  finishedAt: Instant.nullable(),
});

/** بنك كما تشوفه الرقابة: أرقام مجمعة بدون كشف أي عميل. */
export const AdminExchange = z
  .object({
    stocks: z.array(
      z.object({
        id: Id,
        code: z.string(),
        name: z.string(),
        exchange: z.string(),
        currency: Currency,
        status: z.enum(['offering', 'listed', 'halted', 'delisted', 'cancelled']),
        playerOwned: z.boolean(),
        lastMinor: Minor,
        changeBps: z.number().int(),
        playerVolume: z.string(),
        systemVolume: z.string(),
        openOrders: z.number().int(),
        haltReason: z.string().nullable(),
        tickedAt: Instant,
      }),
    ),
    flags: z.array(
      z.object({
        id: Id,
        code: z.string(),
        name: z.string(),
        currency: Currency,
        kind: z.enum(['circular', 'linked']),
        parties: z.array(z.string()),
        shares: z.string(),
        valueMinor: Minor,
        trades: z.number().int(),
        status: z.enum(['open', 'cleared', 'confirmed']),
        note: z.string().nullable(),
        createdAt: Instant,
      }),
    ),
  })
  .meta({ id: 'AdminExchange' });

export const AdminBank = z.object({
  id: Id,
  name: z.string(),
  kind: z.enum(['system', 'private', 'player']),
  status: z.enum(['open', 'restricted', 'closed']),
  founder: z.object({ name: z.string(), publicNo: PublicNo }).nullable(),
  ownMinor: Minor,
  capitalMinor: Minor,
  depositsMinor: Minor,
  accounts: z.number().int(),
  lentMinor: Minor,
  badMinor: Minor,
  lendingLimitMinor: Minor,
  restrictions: z.array(
    z.object({
      activity: z.enum(['lending', 'deposits', 'accounts']),
      reason: z.string(),
      byRule: z.boolean(),
      since: Instant,
      reviewing: z.boolean(),
    }),
  ),
  openedAt: Instant,
});

export const AdminSetting = z.object({
  key: z.string(),
  label: z.string(),
  status: z.enum(['approved', 'proposed']),
  source: z.string(),
  version: z.number().int(),
  value: z.unknown(),
  effectiveFrom: Instant,
  scheduled: z.object({ version: z.number().int(), value: z.unknown(), effectiveFrom: Instant }).nullable(),
  /** تغيير واسع ينتظر مشرف ثاني. */
  pending: z.object({ id: Id, value: z.unknown(), by: z.string(), at: Instant }).nullable(),
  history: z.array(
    z.object({ version: z.number().int(), value: z.unknown(), effectiveFrom: Instant, by: z.string().nullable(), reason: z.string().nullable() }),
  ),
});

export const AuditEntry = z.object({
  id: z.string(),
  at: Instant,
  admin: z.string().nullable(),
  action: z.string(),
  target: z.string().nullable(),
  reason: z.string().nullable(),
  details: z.record(z.string(), z.unknown()),
});
