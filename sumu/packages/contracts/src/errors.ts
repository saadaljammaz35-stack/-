/**
 * رموز الأخطاء المفهومة. الخادم يرسل الرمز والمعاملات، والعبارة العربية هنا في مكان واحد.
 * لا تُضاف تفاصيل تقنية للاعب؛ معرّف التتبع يكفي للدعم.
 */
export const ERRORS = {
  VALIDATION: { status: 400, ar: 'فيه بيانات ناقصة أو غير صحيحة، راجعها وجرّب مرة ثانية' },
  UNAUTHENTICATED: { status: 401, ar: 'انتهت جلستك، سجّل دخولك من جديد' },
  BAD_CREDENTIALS: { status: 401, ar: 'اسم المستخدم أو كلمة المرور غير صحيحة' },
  BAD_RECOVERY_CODE: { status: 401, ar: 'اسم المستخدم أو رمز الاستعادة غير صحيح' },
  FORBIDDEN: { status: 403, ar: 'ما عندك صلاحية لهذا الإجراء' },
  ACCOUNT_SUSPENDED: { status: 403, ar: 'النظام أوقف حسابك. تقدر تعترض عن طريق الدعم' },
  NOT_FOUND: { status: 404, ar: 'ما لقينا اللي تدوّر عليه' },
  USERNAME_TAKEN: { status: 409, ar: 'اسم المستخدم مأخوذ، جرّب غيره' },
  WEAK_PASSWORD: { status: 400, ar: 'كلمة المرور سهلة التخمين، اختر أقوى منها' },
  NAME_NOT_ALLOWED: { status: 400, ar: 'هذا الاسم ما ينفع، اختر اسماً ثاني' },
  CHARACTER_EXISTS: { status: 409, ar: 'عندك شخصية بهذا العالم' },
  CHARACTER_REQUIRED: { status: 409, ar: 'أنشئ شخصيتك أول' },
  CITY_NOT_AVAILABLE: { status: 409, ar: 'هذي المدينة ما تنفع بداية للحين' },
  IDEMPOTENCY_KEY_REQUIRED: { status: 400, ar: 'الطلب ناقصه مرجع ثابت' },
  IDEMPOTENCY_CONFLICT: { status: 409, ar: 'هذا الطلب انرسل قبل ببيانات مختلفة' },
  INSUFFICIENT_FUNDS: { status: 409, ar: 'رصيدك ما يكفي' },
  QUOTE_EXPIRED: { status: 409, ar: 'انتهت صلاحية العرض. راجع العرض الجديد ووافق عليه' },
  QUOTE_CHANGED: { status: 409, ar: 'تغيّرت الرسوم. راجع العرض الجديد ووافق عليه' },
  QUOTE_USED: { status: 409, ar: 'هذا العرض انحسم من قبل' },
  SAME_ACCOUNT: { status: 400, ar: 'ما تقدر تحوّل لنفس الحساب' },
  RECIPIENT_UNAVAILABLE: { status: 409, ar: 'هذا المستفيد غير متاح للتحويل حالياً' },
  ACCOUNT_UNAVAILABLE: { status: 409, ar: 'الحساب مجمّد أو مغلق' },
  CURRENCY_MISMATCH: { status: 409, ar: 'عملة الحسابين مختلفة، والصرف ما انفتح للحين' },
  AMOUNT_TOO_SMALL: { status: 409, ar: 'المبلغ أقل من الحد الأدنى للتحويل' },
  LIMIT_PER_TRANSFER: { status: 409, ar: 'المبلغ فوق حد الحوالة الواحدة' },
  LIMIT_PER_DAY: { status: 409, ar: 'وصلت حد التحويل لليوم' },
  TASK_NOT_AVAILABLE: { status: 409, ar: 'هذي المهمة ما هي متاحة لك الحين' },
  TRIAL_USED: { status: 409, ar: 'التجربة المجانية تنفع مرة وحدة، واستعملتها من قبل' },
  MEMBERSHIP_ACTIVE: { status: 409, ar: 'عضويتك شغّالة الحين' },
  MEMBERS_ONLY: { status: 409, ar: 'هذي الميزة للمشتركين' },
  STORE_CLOSED: { status: 409, ar: 'الشراء مقفل الحين وما ينخصم منك شي' },
  NOTHING_READY: { status: 409, ar: 'ما كملت أي دورة للحين. انتظر أول دورة وارجع اجمعها' },
  PRICE_CHANGED: { status: 409, ar: 'تغيّر السعر. راجع السعر الجديد ووافق عليه' },
  LIMIT_REACHED: { status: 409, ar: 'وصلت الحد المسموح' },
  NOT_ELIGIBLE: { status: 409, ar: 'باقي عليك شروط ما اكتملت' },
  JOB_CLOSED: { status: 409, ar: 'امتلت المقاعد أو تقفّلت الفرصة' },
  APPLIED_BEFORE: { status: 409, ar: 'عندك طلب مفتوح على هذي الوظيفة' },
  TOO_SOON: { status: 409, ar: 'بدري شوي. انتظر المهلة وجرّب مرة ثانية' },
  STAGE_PASSED: { status: 409, ar: 'هذي الخطوة خلصت من قبل' },
  OFFER_EXPIRED: { status: 409, ar: 'انتهت مهلة العرض' },
  SHIFT_CLASH: { status: 409, ar: 'ورديتها تتعارض مع وظيفتك الحالية' },
  BUSY_STUDYING: { status: 409, ar: 'عندك دورة شغّالة. كمّلها وبعدها سجّل بالثانية' },
  CARD_FROZEN: { status: 409, ar: 'بطاقتك مجمّدة. فك التجميد من البطاقات وجرّب' },
  CARD_LIMIT: { status: 409, ar: 'وصلت حد البطاقة لليوم. ارفع الحد من البطاقات' },
  ACCOUNT_IN_USE: { status: 409, ar: 'الحساب عليه رصيد أو التزام. فضّه أول وبعدها أقفله' },
  SETTING_CONFLICT: { status: 409, ar: 'تغيّرت القيمة من شخص ثاني، حدّث الصفحة وراجعها' },
  RATE_LIMITED: { status: 429, ar: 'طلبات كثيرة ورا بعض. هدّ شوي وجرّب بعد لحظات' },
  INTERNAL: { status: 500, ar: 'صار خلل عندنا وما اكتمل الطلب. جرّب بعد شوي' },
  UNAVAILABLE: { status: 503, ar: 'الخدمة متوقفة للصيانة، ورصيدك محفوظ' },
} as const;

export type ErrorCode = keyof typeof ERRORS;

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERRORS, value);
}
