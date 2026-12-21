# واجهة البرمجة — API

- الأساس: `/api` · الصيغة: JSON · الترميز: UTF-8
- المبالغ دائمًا **أعداد صحيحة بالهللة** (١ ريال = ١٠٠).
- التواريخ: ISO 8601. تاريخ العمل (`businessDate`) بتوقيت الرياض.
- اللغة: ترويسة `Accept-Language: ar|en` تحدد لغة رسالة الخطأ.

## المصادقة

| الطريقة | الاستخدام |
|---|---|
| كوكي `tsn_session` (HttpOnly, SameSite=Lax, Secure في الإنتاج) | التاجر وفريق تسنّد من المتصفح. أي طلب معدِّل يحتاج ترويسة `x-requested-with: tasanad` (حماية CSRF) |
| `Authorization: Device <token>` | أجهزة العرض والكاشير بعد الربط. الرمز يُعرض مرة واحدة عند الربط ولا يُخزن إلا بصمته |

الحارس العام يرفض افتراضيًا: كل مسار يحتاج تصريحًا صريحًا (عام / مستخدم مسجل / صلاحية / صلاحية منصة / نوع جهاز). الصلاحيات تُحسب في الخادم من العضوية، ولا يُقبل أي دور مرسل من الواجهة.

حالة المنشأة: المسارات التشغيلية تعمل فقط والمنشأة `ACTIVE` أو `GRACE`. التجهيز يعمل في `ONBOARDING`. عرض الاشتراك والتجديد يعملان حتى في `SUSPENDED`.

### `GET /api/auth/me`

```json
{
  "user": { "id": "…", "fullName": "…", "email": "…", "phone": "+9665…", "locale": "ar", "platformRole": null, "phoneVerified": true },
  "memberships": [{ "tenantId": "…", "role": "OWNER", "nameAr": "…", "nameEn": "…", "slug": "sahm", "status": "ACTIVE", "businessType": "CAFE", "isDemo": true }],
  "activeTenantId": "…",
  "active": { "tenantId": "…", "tenantStatus": "ACTIVE", "role": "OWNER", "permissions": ["orders.view", "pos.sell", "…"], "maxDiscountBp": 10000, "branchIds": null },
  "platformPermissions": []
}
```

- `active` يكون `null` إذا ما اختار المستخدم منشأة بعد (`POST /api/auth/switch-tenant`)، أو إذا أُوقفت عضويته في المنشأة النشطة.
- `user.email` قد يكون `null` لموظف انضم بدعوة (الجوال هو المعرّف، والبريد اختياري).
- `branchIds: null` = كل الفروع. `maxDiscountBp` بنقاط الأساس (١٠٠٠٠ = ١٠٠٪).
- `permissions` و`platformPermissions` **للعرض فقط** في الواجهة (إخفاء الأزرار)؛ الخادم يتحقق من كل طلب بشكل مستقل ولا يثق بها.

### رموز الجوال (توثيق الجوال فقط)

- `POST /api/auth/verify-otp` و`POST /api/auth/resend-otp`: `purpose` اختياري ولا يقبل إلا `VERIFY_PHONE` (غيره ٤٠٠ `VALIDATION_ERROR`). إعادة الإرسال ترد نفس الشكل `{expiresAt, resendAvailableAt}` في كل الحالات، ولا تُرسل رمزًا إلا لحساب ما توثّق جواله بعد؛ الحساب الموثّق يدخل بكلمة المرور.

### استعادة كلمة المرور

| الخطوة | الطلب | الرد |
|---|---|---|
| طلب الرمز | `POST /api/auth/password/forgot` `{identifier}` (جوال بأي صيغة سعودية أو بريد) | دائمًا `200 {ok:true, expiresInSec:300, resendAfterSec:45}` بعد ٤٠٠ مللي ثانية على الأقل، سواء الحساب موجود أو لا. الرمز (قالب `PASSWORD_RESET_OTP`) يروح لجوال الحساب فقط. الحد: ١٠ لكل عنوان كل ١٠ دقائق و٥ لكل معرّف بالساعة (٤٢٩) |
| تعيين كلمة المرور | `POST /api/auth/password/reset` `{identifier, code, password}` | `200 {ok:true, userId}` + كوكي جلسة جديدة. الأخطاء: `WEAK_PASSWORD` (قبل استهلاك محاولة)، `INVALID_CODE` مع `details.attemptsLeft`، `OTP_NOT_FOUND` (لا رمز فعّال أو المعرّف لا يطابق حسابًا)، `OTP_EXPIRED`، `OTP_LOCKED` (بعد ٥ محاولات: اطلب رمزًا جديدًا). الحد: ٢٠ لكل عنوان كل ١٠ دقائق و١٠ لكل معرّف بالساعة |

بعد التعيين: تنفك قفلة الحساب، يتوثق الجوال، تُلغى **كل** الجلسات السابقة، وتُرسل رسالة `PASSWORD_CHANGED`. حسابات فريق تسنّد ما تُستعاد بهذا المسار (ترد `OTP_NOT_FOUND` بدون إرسال رمز)؛ تُستعاد من الخادم: `node apps/api/dist/scripts/create-founder.js --email … --reset-password`.

### كلمة المرور والأجهزة (لصاحب الحساب)

- `POST /api/auth/password/change` `{currentPassword, newPassword}` ← `{ok:true, sessionsRevoked}`. الأخطاء: `WRONG_PASSWORD`، `SAME_PASSWORD`، `WEAK_PASSWORD`؛ ٥ محاولات لكل مستخدم كل ١٠ دقائق. تُلغى بقية الجلسات وتبقى الحالية، وتُرسل رسالة `PASSWORD_CHANGED`.
- `GET /api/auth/sessions` ← `[{id, createdAt, lastSeenAt, ip, userAgent, current}]`: الجلسات النشطة (الحالية أولًا ثم بآخر نشاط، آخر ٥٠). `lastSeenAt` يتحدث مرة كل ٥ دقائق على الأكثر.
- `DELETE /api/auth/sessions/:id` ← `{ok:true, current}`: خروج جهاز من أجهزة المستخدم نفسه (جلسة غيره ٤٠٤). إذا كانت الحالية يُمسح الكوكي.
- `POST /api/auth/sessions/revoke-others` ← `{ok:true, revoked}`.

### صندوق الرسائل التجريبي

`GET /api/dev/outbox` يرجع آخر ٥٠ رسالة ملتقطة (رموز التحقق وغيرها) فقط إذا `DEV_OUTBOX_ENABLED=true` وخارج الإنتاج؛ غير ذلك ٤٠٤. الخادم يرفض البدء في الإنتاج إذا كان مفعّلًا. صفحة `/dev/outbox` في الواجهة تعرضه للتطوير فقط، و`GET /api/public/config` يرجع `devOutbox: true|false` حتى تعرض الواجهة الرابط عند التفعيل فقط.

## شكل الخطأ

```json
{ "error": { "code": "REFUND_QTY", "message": "…", "messageAr": "الكمية أكبر من المتبقي", "messageEn": "Quantity exceeds refundable quantity", "details": {}, "requestId": "…" } }
```

| الحالة | المعنى |
|---|---|
| 400 | مدخلات غير صحيحة (`VALIDATION_FAILED` مع تفاصيل الحقول) |
| 401 | غير مسجل / جهاز ملغى / توقيع إشعار غير صالح |
| 403 | لا صلاحية، أو `TENANT_NOT_ACTIVE` |
| 404 | غير موجود — **ويُستخدم أيضًا لبيانات منشأة أخرى** حتى لا يُكشف وجودها |
| 409 | تعارض: تكرار بمحتوى مختلف، وردية مطلوبة، حالة لا تسمح |
| 429 | تجاوز حد الطلبات |

## منع التكرار

| العملية | المفتاح |
|---|---|
| إنشاء طلب الاشتراك والتجديد | ترويسة `Idempotency-Key` |
| بيع نقطة البيع والطلب الإلكتروني | `id` الطلب (UUID من الجهاز) + بصمة المحتوى. نفس المعرف ونفس المحتوى يرجع نفس النتيجة؛ محتوى مختلف ← 409 `IDEMPOTENCY_MISMATCH` |
| المرتجع، الوردية، حركة النقد، تسوية المخزون | `id` من الجهاز |
| إصدار بطاقة هدية | `id` البطاقة من الجهاز + بصمة المحتوى. الإعادة بنفس المحتوى ترجع نفس البطاقة **بدون الرمز**؛ محتوى مختلف ← 409 `IDEMPOTENCY_MISMATCH` |
| حركات رصيد البطاقة (استخدام، رد، فك حجز) | مفتاح لكل حركة في سجل الحركات (`UNIQUE (tenant_id, idempotency_key)`) |
| إشعارات الدفع | `(provider, event_id)` + حالة الدفعة نفسها |

## المزامنة دون إنترنت

`POST /api/pos/sync` يستقبل حتى ١٠٠ عملية `{ opId, kind: "order.create", payload }`. لكل عملية نتيجة:
- `APPLIED`: طُبقت (أو كانت مطبقة سابقًا بنفس المحتوى).
- `REJECTED`: خطأ دائم (مثل منتج محذوف) — تُحفظ للمراجعة في `GET /api/pos/sync/rejected` ولا تُعاد.
- `RETRY`: خطأ مؤقت — يعيد الجهاز المحاولة لاحقًا.

البيع دون إنترنت يُقبل حتى لو أُقفلت الوردية بعده، ويُعلَّم `createdOffline`.

## إشعارات الدفع

`POST /api/webhooks/payments/mock` — ترويسة `x-mock-signature: t=<unix>,v1=<hmac-sha256(secret, t.body)>`. يُرفض التوقيع الخاطئ أو الأقدم من ٥ دقائق. المبلغ والعملة يجب أن يطابقا الدفعة المسجلة. محاكي البوابة `POST /api/payments/mock/:ref/simulate` معطل في الإنتاج.

## الموظفون والدعوات

الموظفون بلا حد وبدون رسوم في كل الباقات. كل التحقق في الخادم؛ الواجهة تخفي ما لا يخص المستخدم فقط.

### إدارة الفريق (`staff.view` للعرض، `staff.manage` للتعديل)

`POST /api/staff/invitations`

```json
{ "phone": "05XXXXXXXX", "fullName": "…", "role": "CASHIER", "jobTitle": "…", "branchIds": ["…"], "maxDiscountBp": 500, "granted": ["pos.refund"], "revoked": ["customers.view"] }
```

- `role` أي دور ما عدا `OWNER`. `branchIds: null` أو `[]` = كل الفروع (والفروع الجديدة). `maxDiscountBp: null` = حد الدور الافتراضي. `granted`/`revoked` فرق عن صلاحيات الدور.
- يرجع `{ id, expiresAt, link }`. **الرابط يظهر مرة وحدة**: القاعدة تحفظ بصمته فقط (HMAC)، صالح ٧ أيام ولمرة واحدة. تُكتب رسالة `STAFF_INVITE` في صندوق الإرسال (الإرسال الفعلي عبر SMS: BLOCKED_EXTERNAL)، والمدير يرسل الرابط بنفسه من الواجهة (نسخ أو واتساب).
- الأخطاء: `PERMISSION_ESCALATION` (403، `details.permissions` = الصلاحيات الزائدة)، `DISCOUNT_ABOVE_YOURS` (403)، `BRANCH_SCOPE` (403)، `UNKNOWN_BRANCH` (400)، `INVALID_PHONE` (400)، `ALREADY_MEMBER` و`MEMBER_DISABLED` و`INVITE_PENDING` (409)، `RATE_LIMITED` (429؛ ٥٠ دعوة يوميًا لكل منشأة).

| المسار | الوصف |
|---|---|
| `GET /api/staff` | `{ members, invitations }`. العضو: الدور، المسمى، الفروع، حد الخصم الفعلي و`customDiscount`، `granted`/`revoked`، الصلاحيات الفعلية، الحالة، `isSelf`. مدير الفرع يرى موظفي فروعه ومن له كل الفروع فقط |
| `POST /api/staff/invitations/:id/resend` | رابط جديد (القديم يتوقف فورًا) وصلاحية ٧ أيام جديدة. مرة كل دقيقة، وحد ٥ إرسالات للدعوة (`RESEND_LIMIT`) |
| `DELETE /api/staff/invitations/:id` | إلغاء الدعوة |
| `PUT /api/staff/:id` | جسم جزئي بنفس حقول الدعوة (بدون الجوال والاسم). إرسال `granted` أو `revoked` يستبدل الاثنين معًا؛ تغيير `role` بدونهما يبدأ من صلاحيات الدور الجديد ويرجع حد الخصم للافتراضي |
| `POST /api/staff/:id/disable` · `POST /api/staff/:id/enable` | الإيقاف يقطع الوصول من الطلب التالي (الجلسة تتحقق من العضوية في كل طلب) ويمنع الدخول للمنشأة؛ السجلات تبقى |

لا يعدّل المستخدم عضويته هو (`CANNOT_EDIT_SELF`)، ولا عضوية صاحب المنشأة (`OWNER_PROTECTED`)، ولا عضوًا صلاحياته أوسع منه (`MEMBER_ABOVE_YOU`)، ولا موظفًا خارج فروعه (`BRANCH_SCOPE`). كل تغيير يُسجل في سجل التدقيق (قبل/بعد).

### صفحة الدعوة (عامة، بحد طلبات لكل عنوان)

| المسار | الوصف |
|---|---|
| `GET /api/invitations/:token` | `{ tenantName, fullName, role, roleLabel, jobTitle, phoneMasked: "05•••••678", expiresAt, accountExists, signedInAsInvitee }`. الرقم الكامل لا يظهر. رابط غير صالح أو منتهي أو مستخدم أو ملغى ← 400 `INVITE_INVALID` |
| `POST /api/invitations/:token/otp` | رمز تحقق على جوال الدعوة، للرقم الجديد فقط (رقم له حساب ← 409 `LOGIN_REQUIRED`) |
| `POST /api/invitations/:token/accept` | رقم جديد: `{ code, fullName, password, email? }` ← حساب موثق الجوال + عضوية + جلسة (كوكي). رمز خطأ ← 400 `INVALID_CODE` مع `details.attemptsLeft`. رقم له حساب: `{}` **بجلسة صاحب الرقم نفسه فقط** ← عضوية وتحويل الجلسة للمنشأة؛ بدون جلسة ← 409 `LOGIN_REQUIRED`؛ جلسة حساب آخر ← 403 `INVITE_OTHER_ACCOUNT`. رمز الدعوة وحده لا يفتح دخولًا لحساب موجود |

## بطاقات الهدايا

البطاقة بمبلغ ثابت أو مخصص (١ – ٥٬٠٠٠ ريال)، تُستخدم في **كل فروع المنشأة** وعلى أكثر من مرة حتى يخلص الرصيد، ولا تنتهي صلاحيتها.

- **الرمز:** ١٦ خانة بصيغة `XXXX-XXXX-XXXX-XXXX` (٨٠ بت عشوائية من ٣٢ حرفًا ورقمًا بدون I وL وO وU). يُقبل بأحرف صغيرة وبدون شرطات أو مسافات، و`O` تُقرأ `0` و`I`/`L` تُقرأ `1`. القاعدة تحفظ بصمته وآخر ٤ خانات فقط، فالرمز **يظهر مرة واحدة** عند الإصدار أو الاستبدال، ويُرسل دائمًا في **جسم الطلب** لا في الرابط.
- **الصلاحيات:** `giftcards.sell` للبيع، `giftcards.view` للعرض، `giftcards.manage` للإهداء والإلغاء واستبدال الرمز (وتشمل البيع والعرض). مدير الفرع يرى بطاقات فرعه فقط، والبطاقة نفسها تنفع في كل الفروع.

### الإصدار — `POST /api/gift-cards`

```json
{ "id": "<uuid من الجهاز>", "branchId": "…", "amount": 10000, "design": "RAMADAN",
  "senderName": "…", "recipientName": "…", "recipientPhone": "05XXXXXXXX", "message": "…", "sendAt": "2026-12-20T09:00:00+03:00",
  "payment": { "method": "CASH", "tendered": 10500, "reference": null } }
```

- `design`: `CLASSIC` · `RAMADAN` · `EID_FITR` · `EID_ADHA` · `NATIONAL_DAY` · `FOUNDING_DAY` · `GRADUATION` · `WEDDING` · `BIRTHDAY` · `PERSONAL`.
- `payment.method`: `CASH` (يحتاج وردية مفتوحة في الفرع؛ `tendered` اختياري لحساب الباقي) · `CARD_TERMINAL` · `BANK_TRANSFER` · `COMPLIMENTARY` (إهداء من المنشأة، بصلاحية `giftcards.manage` فقط).
- `sendAt` يحتاج `recipientPhone`، ويكون بين الآن وسنة. الرسالة (فيها رابط البطاقة) تُكتب في صندوق الإرسال مجدولة، أو فورًا إذا فيه جوال بدون موعد. **الإرسال الفعلي عبر واتساب غير مربوط (BLOCKED_EXTERNAL)**؛ `GET /api/public/config` يرجع `messaging: { whatsappConnected: false }` فتقول الواجهة ذلك صراحة، والمشتري يرسل الرابط بنفسه (نسخ أو مشاركة).
- يرجع تفاصيل البطاقة مع `code` و`link` (صفحة المستلم) و`change` (الباقي) و`replayed`.
- القيد: مدين الصندوق ١٠٠٠ / الشبكة ١٠١٠ / البنك ١٠٣٠ (أو مصروف التسويق ٦٧٠٠ للإهداء)، ودائن التزامات بطاقات الهدايا ٢٢٠٠. **البيع التزام لا إيراد، ولا فاتورة ضريبية عند البيع**؛ الإيراد والضريبة عند الاستخدام.
- الأخطاء: `GIFT_AMOUNT_RANGE` و`INVALID_PHONE` و`RECIPIENT_PHONE_REQUIRED` و`INVALID_SEND_AT` و`TENDERED_TOO_LOW` (400)، `SHIFT_REQUIRED` و`IDEMPOTENCY_MISMATCH` (409)، `FORBIDDEN` (403).

### الاستخدام

| المكان | كيف |
|---|---|
| نقطة البيع — `POST /api/orders` | دفعة `{ "method": "GIFT_CARD", "amount": 1400, "giftCardCode": "…" }` ومعها دفعات أخرى للباقي. بطاقة وحدة لكل طلب (`ONE_GIFT_CARD`). **يحتاج اتصالًا:** البيع دون إنترنت ببطاقة هدية مرفوض (`GIFT_CARD_ONLINE_ONLY`) والكاشير يعطّل الخيار بدون اتصال. النتيجة فيها `giftCard: { last4, balance }` |
| المتجر — `POST /api/store/:slug/orders` | `giftCard: { code, amount }`. إذا غطّت البطاقة الطلب كاملًا: `paymentMethod: "GIFT_CARD"` والمبلغ = الإجمالي. وإلا المبلغ أقل من الإجمالي والباقي `ONLINE_GATEWAY` أو `PAY_AT_PICKUP`. عدم التطابق ← 400 `GIFT_CARD_AMOUNT` مع `details.total` |

- الخصم **تحديث مشروط واحد** (`… WHERE balance >= المبلغ`) فلا يُصرف نفس الرصيد مرتين حتى من جهازين في اللحظة نفسها، والقاعدة تفرض `balance >= 0`. رصيد ناقص ← 409 `GIFT_CARD_INSUFFICIENT` مع `details.balance`؛ بطاقة ملغاة ← 409 `GIFT_CARD_INACTIVE`؛ رمز غير معروف ← 404 `GIFT_CARD_NOT_FOUND`؛ صيغة خاطئة ← 400 `INVALID_GIFT_CODE`.
- الاستخدام يحوّل الالتزام لإيراد: في قيد البيع يحل حساب ٢٢٠٠ مدينًا محل الصندوق للجزء المدفوع بالبطاقة.
- **الحجز في الطلب الإلكتروني:** إذا ما اكتمل دفع الباقي (بوابة أو دفع عند الاستلام) يبقى مبلغ البطاقة محجوزًا على الطلب، ويرجع للبطاقة (`RELEASE`) عند إلغاء الطلب أو انتهاء مهلة الدفع. `POST /api/orders/:id/collect` يحصّل الباقي المعلّق فقط عند الاستلام (يحتاج وردية مفتوحة للمحصّل في فرع الطلب). `POST /api/orders/:id/cancel` يقبل طلبًا غير مدفوع، أو مدفوعًا جزئيًا ببطاقة هدية فقط، ويرجع الحجز.
- **المرتجع:** ما دُفع بالبطاقة يرجع للبطاقة أولًا (`REFUND`) ولا يتحول نقدًا؛ الرد لبطاقة ملغاة مرفوض (409). تفاصيل الطلب تعرض `payments[].giftCardLast4` و`refunds[].giftCardAmount`.

### الإدارة

| المسار | الوصف |
|---|---|
| `GET /api/gift-cards?page&pageSize&status&search` | `{ items, total, page, pageSize, summary }`. البحث بآخر ٤ خانات أو اسم المُهدي أو المستلم أو جواله (كما يكتبه التاجر: `05…` أو `+966…` أو بأرقام عربية). `summary: { outstanding, held, ledger, matches, active }`: رصيد حساب ٢٢٠٠ مقابل الأرصدة القائمة + المحجوز؛ `null` لمن صلاحيته محصورة بفروع |
| `POST /api/gift-cards/lookup` | `{ code }` ← `{ id, last4, balance, initialAmount, status, design, recipientName, held }`. `balance` هو القابل للصرف. حد ٣٠ محاولة كل ١٠ دقائق لكل مستخدم |
| `GET /api/gift-cards/:id` | التفاصيل وكشف الحركات (`ISSUE` · `REDEEM` · `REFUND` · `RELEASE` · `CANCEL`) مع الطلب والفرع والموظف والرصيد بعد كل حركة |
| `POST /api/gift-cards/:id/cancel` | `{ reason, refundMethod?, branchId?, reference? }`. المتبقي في بطاقة مباعة يُرد للمشتري (`REFUND_METHOD_REQUIRED`؛ النقد يحتاج فرعًا `BRANCH_REQUIRED` ووردية مفتوحة)، وفي المهداة يُعكس مصروف التسويق. بطاقة عليها حجز ← 409 `GIFT_CARD_HAS_HOLDS`. تُلغى رسالتها المجدولة إن لم تُرسل |
| `POST /api/gift-cards/:id/replace-code` | رمز جديد يظهر مرة واحدة، والقديم يتوقف فورًا، والرصيد كما هو |

### صفحة المستلم وفحص المتجر (عامة)

| المسار | الوصف |
|---|---|
| `POST /api/gift/view` | `{ code }` ← آخر ٤ خانات والقيمة والرصيد والحالة والتصميم والمُهدي والمستلم والرسالة وتاريخ الإصدار، واسم المتجر وألوانه و`storeSlug` و`demo` و`storeOpen`، والرمز منسقًا. **بدون** جوال المستلم أو الحركات أو أي بيانات أخرى للمنشأة. حد ٣٠ كل ١٠ دقائق لكل عنوان |
| `POST /api/store/:slug/gift-cards/check` | `{ code }` ← `{ last4, balance }` لبطاقة **هذا المتجر فقط** (بطاقة منشأة ثانية ← 404). حد ١٥ كل ١٠ دقائق لكل عنوان |

صفحة `/gift/:code` في الواجهة ترسل الرمز في جسم الطلب، وترويساتها `Referrer-Policy: no-referrer` و`Cache-Control: no-store` و`X-Robots-Tag: noindex, nofollow` (ومثلها `/invite/:token`).

## الحجوزات

مواعيد الخدمات عند موظف محدد (صالونات، عيادات، مغاسل…). الطاولات لاحقًا على نفس البنية.

- **الصلاحيات:** `bookings.manage` (صاحب المنشأة، المدير العام، مدير الفرع، الاستقبال؛ ليست للكاشير) لكل مسارات اللوحة. تعديل سياسة الحجز `PUT /api/bookings/settings` يحتاج `settings.manage`. مدير الفرع يرى ويعدّل حجوزات وموظفي فروعه فقط.
- **لا حجز مزدوج:** يضمنه قيد استبعاد في قاعدة البيانات (انظر [DATABASE.md](DATABASE.md))، لا فحص في الكود فقط. التداخل ← 409 `BOOKING_CONFLICT` «هذا الموعد انحجز للتو، اختر وقتًا ثانيًا». الحجز الملاصق مقبول.
- **الأوقات:** بتوقيت الرياض. الموظف يعمل بأوقات الفرع أو بأوقات خاصة (أكثر من فترة في اليوم = استراحة بينها؛ نهاية `1440` = منتصف الليل). الخدمة القابلة للحجز منتج نوعه `SERVICE` فعّال وله `durationMinutes` (٥–٧٢٠).
- **السعر والدفع:** السعر يُنسخ من الخدمة وقت الحجز، والدفع في المحل؛ لا عربون ولا دفع إلكتروني للحجز حاليًا، ولا ربط تلقائي بفاتورة نقطة البيع.

### سياسة الحجز — `GET|PUT /api/bookings/settings`

`{ onlineEnabled, slotIntervalMin, minLeadMin, maxDaysAhead, cancelCutoffMin, reminderMin }`. الافتراضي: متاح من المتجر، فاصل ١٥ دقيقة (`5|10|15|20|30|60`)، أقل مدة قبل الموعد ٦٠ دقيقة، أبعد موعد ٦٠ يوم، إلغاء العميل من الرابط حتى قبل الموعد بساعتين، تذكير قبل يوم (`null` = بدون).

### الموظفون والإجازات

| المسار | الوصف |
|---|---|
| `GET /api/bookings/resources?branchId` | `{ resources: [{ id, branchId, branchName, nameAr, nameEn, customHours, onlineBookable, active, sort, serviceIds, hours: [{ weekday, startMin, endMin }], blocks: [{ id, startsAt, endsAt, reason }], upcomingCount }], services: { [branchId]: [{ id, nameAr, nameEn, durationMinutes, price }] } }`. الإجازات القادمة فقط |
| `POST /api/bookings/resources` · `PUT /api/bookings/resources/:id` | `{ branchId, nameAr, nameEn?, onlineBookable, active, sort?, serviceIds, hours: [...] \| null }`. `hours: null` = أوقات الفرع. الفرع لا يتغير بعد الإنشاء (`BRANCH_IMMUTABLE`). خدمة غير قابلة للحجز ← `SERVICE_NOT_BOOKABLE`. فترتان متداخلتان في يوم أو نهاية قبل البداية ← `INVALID_HOURS`. إيقاف موظف عنده حجوزات قادمة ← 409 `HAS_UPCOMING_BOOKINGS` مع `details.count` |
| `POST /api/bookings/resources/:id/blocks` | `{ startsAt, endsAt, reason? }` إجازة (يوم كامل = من منتصف الليل لمنتصف ليل اليوم اللي بعد آخر يوم). فيها حجوزات ← 409 `BLOCK_CONFLICT` مع العدد؛ تتداخل مع إجازة ← 409 `BLOCK_OVERLAP`؛ فترة في الماضي ← `INVALID_PERIOD` |
| `POST /api/bookings/blocks/:id/remove` | إلغاء الإجازة: تبقى في السجل ويرجع الوقت متاحًا |

### الحجوزات في اللوحة

| المسار | الوصف |
|---|---|
| `GET /api/bookings/day?branchId&date` | جدول يوم: `{ date, branch, resources: [{ id, nameAr, nameEn, active, onlineBookable, windows: [{ startsAt, endsAt }], serviceIds }], bookings, blocks, services }`. `windows` أوقات العمل الفعلية لذاك اليوم |
| `GET /api/bookings/availability?branchId&serviceId&resourceId?&date` | `{ date, slots: [ISO], durationMinutes }` للموظفين: بلا حد «أقل مدة قبل الموعد»، ويقبل حتى ٣٠ دقيقة للخلف (عميل حضر بدون موعد)، وحتى ٣٦٥ يوم قدام. بدون `resourceId` = اتحاد أوقات كل من يقدّم الخدمة |
| `GET /api/bookings?page&pageSize&branchId&status&from&to&search` | `{ items, total, page, pageSize }`. البحث بالاسم أو الجوال (كما يكتبه التاجر) أو رقم الحجز |
| `POST /api/bookings` | `{ id, branchId, serviceId, resourceId \| null, startsAt, customer: { name, phone? }, notes?, internalNote?, allowOutsideHours? }`. `id` مفتاح منع التكرار (UUID): نفس الطلب مرة ثانية يرجع نفس الحجز مع `replayed: true`، ونفس `id` بمحتوى مختلف ← 409 `IDEMPOTENCY_MISMATCH`. `resourceId: null` = أي موظف متاح (الأقل حجوزات في اليوم أولًا). `allowOutsideHours` للموظفين فقط ومع موظف محدد: يتجاوز أوقات العمل، **والتداخل يبقى ممنوعًا**. الوقت على مضاعفات ٥ دقائق، من ٣٠ دقيقة للخلف إلى ٣٦٥ يوم. النتيجة فيها `manageToken` (يظهر مرة واحدة) |
| `GET /api/bookings/:id` | التفاصيل مع `manageUrl` (رابط العميل، لإرساله يدويًا ما دام مزود الرسائل غير مربوط) |
| `POST /api/bookings/:id/reschedule` | `{ startsAt, resourceId?, allowOutsideHours? }`. للحجز المؤكد فقط. يلغي التذكير القديم ويجدول الجديد |
| `POST /api/bookings/:id/check-in` | حضور: من قبل الموعد بساعتين (`TOO_EARLY`) |
| `POST /api/bookings/:id/complete` | إنهاء: من قبل الموعد بساعتين، من مؤكد أو حاضر |
| `POST /api/bookings/:id/no-show` | لم يحضر: بعد بداية الموعد فقط (`NOT_STARTED`)، وليس بعد الحضور. يحرر الوقت |
| `POST /api/bookings/:id/cancel` | `{ reason }` (٣ أحرف على الأقل). يحرر الوقت ويلغي التذكير |

الحجز المنتهي (مكتمل، ملغي، لم يحضر) لا يقبل أي إجراء ← 409 `BOOKING_CLOSED`.

### الحجز من المتجر (عام)

| المسار | الوصف |
|---|---|
| `GET /api/store/:slug/booking?branchId` | `{ today, lastDate, slotIntervalMin, minLeadMin, cancelCutoffMin, services: [{ id, nameAr, nameEn, durationMinutes, price, resourceIds }], resources: [{ id, nameAr, nameEn }] }` — الموظفون الظاهرون للعملاء فقط. الحجز موقوف ← 409 `BOOKING_DISABLED` |
| `GET /api/store/:slug/booking/availability?branchId&serviceId&resourceId?&date` | الأوقات حسب سياسة المنشأة (الفاصل، أقل مدة قبل الموعد، أبعد يوم) |
| `POST /api/store/:slug/bookings` | `{ id, branchId, serviceId, resourceId \| null, startsAt, customer: { name, phone }, notes? }`. الجوال **مطلوب** (`PHONE_REQUIRED`/`INVALID_PHONE`)، والوقت لازم يكون من الأوقات المعروضة (`INVALID_TIME`/`TIME_NOT_ALLOWED`). حد ٣ حجوزات قادمة لنفس الجوال في المنشأة (`TOO_MANY_BOOKINGS`). النتيجة: ملخص الحجز و`manageToken` |
| `GET /api/booking/:token` | صفحة العميل: رقم الحجز والحالة والخدمة والموظف والوقت والمدة والسعر والفرع وعنوانه وموقعه واسم المتجر وألوانه و`canCancel` و`cancelCutoffMin`. **بدون** الجوال والملاحظات والملاحظة الداخلية والرمز نفسه |
| `POST /api/booking/:token/cancel` | إلغاء العميل حتى قبل الموعد بـ `cancelCutoffMin` (`CANCEL_WINDOW_CLOSED`)، وليس بعد الحضور |

حدود الطلبات لكل عنوان: الخيارات والأوقات ١٢٠ في الدقيقة، الإنشاء ١٠ كل ١٠ دقائق، عرض صفحة الحجز ٦٠ في الدقيقة، الإلغاء ١٠ كل ١٠ دقائق. صفحة `/booking/:token` في الواجهة: `Referrer-Policy: no-referrer` و`noindex, nofollow`.

### الرسائل

`BOOKING_CONFIRMED` و`BOOKING_RESCHEDULED` و`BOOKING_CANCELLED` و`BOOKING_REMINDER` (مجدولة قبل الموعد بـ `reminderMin`) تُحفظ في صندوق الرسائل لحجز فيه جوال. **الإرسال الفعلي متوقف حتى ربط مزود الرسائل** ([INTEGRATIONS.md](INTEGRATIONS.md))، والواجهة تقول ذلك صراحة بدل أن تعد العميل برسالة. `GET /api/public/config` يرجع `messaging: { whatsappConnected, smsConnected }`.

## برنامج الشركاء

- **الشروط** من إعدادات المؤسس `partners.program`: `{ rateBp: 1000, durationMonths: 12, minPayout: 10000, holdDays: 30, includeOneTimeFees: false }`. `GET /api/partners/program` يرجعها مع `cookieDays: 60`.
- **الإحالة:** صفحة `/r/CODE` في الواجهة ترسل `POST /api/partners/visits { code }` بترويسة `x-requested-with: tasanad` (بدونها 403 حتى لو المسار عام)، فيضع الخادم كوكي `tsn_ref` (HttpOnly، SameSite=Lax، ٦٠ يومًا، آخر نقرة) ويرجع `{ valid }`. الزيارة تنعد مرة لكل متصفح لنفس الكود، وما تنعد لصاحب الرابط ولا فوق ٣٠ بالساعة من عنوان واحد. لا يُحفظ عنوان IP.
- **التسجيل:** `POST /api/auth/register` يقبل `referralCode` اختياريًا (حروف وأرقام، يتجاهل المسافات والشرطات وحالة الأحرف). الكود المكتوب له الأولوية على الكوكي، والكود غير الموجود أو لشريك موقوف ← 400 `INVALID_REFERRAL_CODE` بدون إنشاء الحساب. `POST /api/quotes` يقبل `referralCode` بنفس التحقق، و`POST /api/checkouts` يربط الإحالة بالمنشأة.
- **التأهل والعمولة:** عند أول دفعة ناجحة تصير الإحالة `QUALIFIED` وتُثبَّت عليها النسبة والمدة. كل دفعة اشتراك (أول مرة وتجديد) داخل ١٢ شهرًا من التأهل تعطي عمولة = النسبة × المبلغ قبل الضريبة (بدون الرسوم لمرة واحدة افتراضيًا)، متاحة بعد `holdDays`. حدث دفع مكرر ما يكرر العمولة (قيد فريد لكل دفعة). الإحالة الذاتية والعميل القائم ← `REJECTED` بسببها (`SELF_REFERRAL`، `EXISTING_CUSTOMER`).
- **بوابة الشريك:** `GET /api/partners/me` يرجع `{ partner: null, program, canJoin, blockedReason }` لمن لم ينضم (`STAFF` أو `PHONE_NOT_VERIFIED`)، أو `{ partner: { code, link, status, statusReason, joinedAt, payoutAccount: { ibanMasked, name, updatedAt } | null }, program, stats: { visits, signups, subscribers, conversionRate }, balances: { pending, available, inProgress, paid, earned, reversed }, canRequestPayout, referrals, ledger, payouts }`. الإحالات برقم تسلسلي بدون بيانات التاجر، والآيبان مقنّع.
- `POST /api/partners/join { acceptTerms: true }` ← `{ code, link, created }` (الانضمام مرة ثانية يرجع نفس الكود). فريق تسنّد ← 409 `STAFF_NOT_ELIGIBLE`؛ جوال غير موثّق ← 400 `PHONE_NOT_VERIFIED`.
- `PUT /api/partners/me/payout-account { iban, name, password }`: آيبان سعودي صحيح (`INVALID_IBAN`) وكلمة المرور الحالية (`WRONG_PASSWORD`)، ٥ محاولات كل ١٥ دقيقة. يرسل تنبيه واتساب `PARTNER_PAYOUT_ACCOUNT_CHANGED`.
- `POST /api/partners/me/payouts { amount? }` (بدون مبلغ = كل المتاح): `PARTNER_SUSPENDED` · `PAYOUT_ACCOUNT_REQUIRED` · `PAYOUT_IN_PROGRESS` (طلب مفتوح واحد) · `BELOW_MIN_PAYOUT` · `INSUFFICIENT_BALANCE`.
- **لوحة المؤسس:** `GET /api/os/partners?search&status` (القائمة والمجاميع)، `GET /api/os/partners/:id` (الآيبان كامل وأسماء المنشآت المحالة)، `POST /api/os/partners/:id/status { status, reason }`، `GET /api/os/partner-payouts?status=OPEN|REQUESTED|APPROVED|PAID|REJECTED` (مع `covered` و`accountRecentlyChanged`)، ثم `approve` ← `paid { transferRef }`، أو `reject { reason }` في أي مرحلة قبل التحويل. حالة غير مناسبة ← 409 `PAYOUT_STATE`؛ رصيد نقص بعد الطلب ← 409 `BALANCE_CHANGED`؛ الشريك نفسه ← 403. الرفض والتحويل يرسلان واتساب للشريك.

### استرداد اشتراك — `POST /api/os/payments/:id/refund`

`{ amount, reason }` (كامل أو جزئي، أكثر من مرة حتى المبلغ المدفوع: `REFUND_EXCEEDS_PAID`، `PAYMENT_NOT_REFUNDABLE`). للمحاكي فقط: دفعة من مزود حقيقي ← 409 `REFUND_PROVIDER_NOT_CONNECTED`. يحدّث حالة الدفعة والفاتورة (`PARTIALLY_REFUNDED`/`REFUNDED`)، ويعكس عمولة الشريك بنسبته (`partnerCommissionReversed`)، ولا يغيّر الاشتراك.

## الكاميرات

- **الصلاحيات:** `cameras.view` للعرض، و`cameras.manage` للإضافة والتعديل والإيقاف وفك الربط والإعدادات. مدير الفرع يشوف كاميرات فروعه فقط، والمنشأة لازم تكون `ACTIVE` أو `GRACE`.
- `POST /api/cameras { branchId, name }` ← الكاميرا ورمز ربط يُعرض مرة (`XXXX-XXXX`، ٣٠ دقيقة). العدد محدود بعدد الكاميرات في الاشتراك (الكاميرا المفكوك ربطها ما تنحسب)، والحد يُفرض حتى مع الطلبات المتزامنة: 409 `CAMERA_LIMIT_REACHED`.
- `PATCH /api/cameras/:id { name?, queueZone?, entryLine? }`: المنطقة `{x,y,w,h}` والخط `{x1,y1,x2,y2}` بالنسبة المئوية من الصورة (`null` يمسح). المنطقة لازم داخل الصورة وعرضها وطولها ٥٪ على الأقل (`INVALID_ZONE`)، والخط طوله ٥٪ على الأقل (`INVALID_LINE`). «الداخل» يمين اتجاه الخط من النقطة ١ إلى ٢.
- `POST /api/cameras/:id/pairing-code` رمز ربط جديد (يبطل الرمز الدائم السابق عند استخدامه). `POST …/pause` و`…/resume`. `DELETE /api/cameras/:id` فك الربط: الرمز يبطل فورًا والأرقام السابقة تبقى. أي تعديل على كاميرا مفكوك ربطها: 409 `CAMERA_REVOKED`.
- `GET /api/cameras/:id?date=YYYY-MM-DD` (يوم بتوقيت الرياض): الحالة وسبب الانقطاع، رقم «الآن» (فقط إذا متصلة وآخر دقيقة خلال ٣ دقائق)، ملخص اليوم، ٢٤ ساعة (الساعة بلا دقائق مسجلة ترجع `minutes: 0` وبقية أرقامها `null`، مو صفر)، سجل اليوم، وصحة الاتصال. `GET /api/cameras/:id/insights?days=7|14|28`: معدل كل ساعة، الذروة، واقتراح عدد الموظفين إذا ضُبط معدل الخدمة. `GET /api/cameras/compare?from&to` مقارنة الكاميرات والفروع (`INVALID_RANGE`).
- `PUT /api/cameras/settings { queueAlertLength, servicePerStaffHour }`: طول الطابور الذي يرسل تنبيهًا (٢–١٠٠، أو `null`)، وعدد من يخدمهم الموظف بالساعة (١–٥٠٠، أو `null`).
- **خدمة التحليل** (بدون جلسة):
  - `POST /api/cameras/agent/pair { code }` ← `{ cameraId, name, branchName, token }`. الرمز المؤقت يُستخدم مرة وحدة (`INVALID_CODE`)، وحد ١٠ محاولات كل ١٠ دقائق لكل عنوان.
  - `GET /api/cameras/agent/config` و`POST /api/cameras/agent/ingest` بترويسة `Authorization: Camera <token>` (٤٣ حرفًا)، وحد ٣٠ طلبًا بالدقيقة لكل رمز. الرمز غير الصالح أو المفكوك: 401. المنشأة الموقوفة: 403.
  - `ingest`: `{ source: "LIVE"|"SYNTHETIC", heartbeat: { at, streamUp, fps, latencyMs, droppedFrames, reconnects }, buckets: [{ start, frames, peopleAvg, peopleMax, queueAvg, queueMax, entries, waitSeconds, cpuMs }] }`. **مخطط صارم**: أي حقل آخر يرفض الطلب كله، وأكبر من ٣٢ ك.ب: 413 `PAYLOAD_TOO_LARGE`. حتى ١٢٠ دقيقة في الطلب، كل دقيقة منتهية وبعد أول ربط وخلال ٢٤ ساعة، والمكرر يُتجاهل (`duplicates`) ولا يُعدّل. فرق ساعة جهاز التحليل عن الخادم أكثر من دقيقتين: `CLOCK_SKEW` (مع `serverTime`). التحليل موقوف: 409 `ANALYSIS_PAUSED`. `SYNTHETIC` في الإنتاج: `SYNTHETIC_NOT_ALLOWED`. الرد فيه `config` (الحالة والمنطقة والخط) فتسري التغييرات على الخدمة من الدقيقة التالية.
- **لوحة المؤسس:** `GET /api/os/cameras` عدد الكاميرات حسب الحالة، والدقائق والإطارات وزمن المعالج مفصولة بين الاصطناعي والحقيقي (خادم فقط، بلا صفحة بعد).

## الموردون والمشتريات والمستحقات

- **الصلاحيات** (تُحسب في الخادم من العضوية):

  | الصلاحية | تسمح بـ |
  |---|---|
  | أي صلاحية مشتريات | العرض، وتُفحص في الخدمة: المستلم يشوف الأمر اللي يستلمه، والمحاسب يشوف من يدفع لهم |
  | `purchasing.manage` | الموردون وأسعارهم، وأوامر الشراء، والإرسال، والإلغاء، والإقفال، والمرتجع |
  | `purchasing.approve` | الاعتماد والرفض |
  | `purchasing.receive` | الاستلام |
  | `purchasing.pay` | الفواتير والدفعات |

  مدير الفرع يشوف ويستلم أوامر فروعه فقط.
- **الكميات** بعبوة الشراء، بثلاث خانات عشرية حدًا أقصى. `packSize` = كم وحدة مخزون في العبوة (كرتون = ١٢٬٠٠٠ مل). المبالغ بالهللة كالعادة.
- **الموردون:**
  - `POST /api/suppliers` يرفض:
    - الاسم المكرر: `SUPPLIER_EXISTS`.
    - الرقم الضريبي إذا مو ١٥ رقم يبدأ وينتهي بـ ٣: `INVALID_VAT_NUMBER`.
    - السجل التجاري إذا مو ١٠ أرقام: `INVALID_CR`.
    - الجوال غير المفهوم: `INVALID_PHONE`. الجوال يُحفظ بصيغة دولية.
  - `PUT /api/suppliers/:id/items { itemId, packLabel, packSize, unitPrice, leadTimeDays?, supplierSku?, preferred?, active? }` يضيف صنفًا للمورد أو يحدّثه. كل تغيّر سعر يُحفظ في سجل إلحاقي: `GET /api/suppliers/items/:supplierItemId/prices`.
  - `GET /api/suppliers/compare/:itemId` يرتب العروض بسعر وحدة المخزون، مع `aboveBestBp` (الفرق عن الأرخص) وآخر شراء وتقييم كل مورد.
  - التقييم من الاستلامات الفعلية فقط: الجودة، والالتزام بالموعد، ونسبة القبول. بدون استلامات يرجع `null`، ما فيه رقم مفترض.
  - `GET /api/suppliers/:id/statement` كشف الحساب: الاستلامات، والمصروفات الآجلة، والمرتجعات، والدفعات، والرصيد المتراكم.
- **أوامر الشراء:**
  - الإنشاء: `POST /api/purchase-orders { id, branchId, supplierId, expectedDate?, notes?, lines: [{ itemId, quantity, unitPrice?, packLabel?, packSize? }] }`.
    - `id` يولّده العميل. إعادة نفس الطلب ترجع نفس الأمر، ونفس المعرّف بمحتوى مختلف: `IDEMPOTENCY_MISMATCH`.
    - السعر الفارغ يُؤخذ من قائمة المورد (`LINE_PRICE_REQUIRED` إذا ما عنده سعر للصنف).
  - `PUT` للمسودة فقط (`PO_NOT_EDITABLE`).
  - `POST …/submit`: صاحب المنشأة، أو مبلغ ضمن حد الاعتماد التلقائي، يصير `APPROVED` مباشرة. غير ذلك `PENDING_APPROVAL`.
  - `POST …/approve` يرفض اعتماد الأمر لمنشئه (`SELF_APPROVAL`) وما فوق حد الدور (`APPROVAL_LIMIT`). `POST …/reject { note }` يرجّع الأمر مسودة بملاحظة المعتمد.
  - `POST …/send { via: PRINT|WHATSAPP|EMAIL|PHONE|OTHER }` **يسجل فقط** كيف وصل الأمر للمورد. تسنّد ما ترسل للمورد بنفسها ما دام مزود الرسائل غير مربوط.
  - `POST …/cancel { reason }` قبل أي استلام (`PO_HAS_RECEIPTS`). `POST …/close { reason }` يقفل أمرًا مستلمًا جزئيًا ما بيكمل.
- **الاستلام:** `POST /api/purchase-orders/:id/receipts { id, deliveryRef?, qualityRating?, note?, lines: [{ poLineId, quantity, rejectedQuantity?, rejectReason?, unitPrice?, note? }] }`.
  - مسموح والأمر `APPROVED` أو `SENT` أو `PARTIALLY_RECEIVED` (`PO_NOT_RECEIVABLE`).
  - في معاملة واحدة:
    - حركات المخزون بوحدته الأساسية.
    - متوسط التكلفة المرجّح.
    - القيد: مدين المخزون ١٢٠٠ وضريبة المدخلات ١٣٠٠ إذا المنشأة مسجلة، دائن الذمم الدائنة ٢٠٠٠.
    - حالة الأمر.
  - الاستلام فوق المتبقي يُرفض (`OVER_RECEIPT`) بقيد في القاعدة أيضًا، فطلبان متزامنان لنفس المتبقي: واحد ينجح والثاني ٤٠٩.
- **المرتجع:** `POST /api/purchase-receipts/:id/returns { id, reason, lines: [{ receiptLineId, quantity }] }` يخرج من المخزون بتكلفة الشراء ويعكس القيد.
  - ما يتجاوز المستلم ناقص ما أُرجع (`OVER_RETURN`).
  - ولا الموجود في المخزون (`INSUFFICIENT_STOCK`).
- **المستحقات:**
  - `GET /api/payables/summary`: الأرصدة، والمتأخر، والمستحق هذا الأسبوع، وأعمار الديون (حالي، ١–٣٠، ٣١–٦٠، ٦١–٩٠، أكثر). وفيه مطابقة حساب ٢٠٠٠ مع مجموع أرصدة الموردين (`reconciliation.difference` المفروض صفر).
  - `POST /api/payables/invoices { id, supplierId, invoiceNo, invoiceDate, dueDate?, supplierTotal, receiptIds, fileId?, note? }` يربط استلامات المورد غير المفوترة. الاستحقاق الافتراضي = تاريخ الفاتورة + مدة السداد. أخطاء الربط:
    - `RECEIPT_OTHER_SUPPLIER`: الاستلام لمورد ثاني.
    - `RECEIPT_ALREADY_INVOICED`: الاستلام مربوط بفاتورة قبل.
    - `DUPLICATE_INVOICE`: رقم الفاتورة (بعد التوحيد) مسجل لنفس المورد.
  - الفرق بين إجمالي المورد والمستلم يظهر في `variance`. صورة الفاتورة تُرفع أولًا: `POST /api/payables/invoice-files { fileName, contentBase64 }`.
  - `POST /api/payables/payments { id, supplierId, amount, method: CASH|BANK_TRANSFER, branchId?, shiftId?, reference?, note? }`:
    - ما يتجاوز المستحق (`OVERPAYMENT`)، حتى مع دفعتين متزامنتين.
    - الدفع من درج وردية مفتوحة نقدي فقط (`SHIFT_REQUIRES_CASH`)، ولنفس الفرع، وما يتجاوز النقد المتوقع (`INSUFFICIENT_CASH`). يُسجَّل حركة صرف في الوردية.
    - القيد: مدين ٢٠٠٠، دائن الصندوق أو البنك.

## المصروفات

- **الصلاحيات:**

  | الصلاحية | تسمح بـ |
  |---|---|
  | `expenses.view` أو `expenses.approve` أو `expenses.manage` | يشوف كل مصروفات فروعه |
  | `expenses.create` | التسجيل |
  | `expenses.approve` | الاعتماد والرفض |
  | `expenses.manage` | العهد والمتكرر والميزانيات |
  | `settings.manage` | تعديل حدود الاعتماد |
  | `reports.profit` | نقطة التعادل |

  - **بدون صلاحيات المصروفات**: المستخدم يشوف مصروفاته وعهده هو فقط.
  - **صاحب العهدة المفتوحة** يسجل مصروفات «من العهدة» ويرفع صورها حتى بدون `expenses.create`.
- `POST /api/expenses { id, branchId, category, description, amount, vat, expenseDate, paymentMethod: CASH|BANK|PETTY_CASH|PAYABLE, supplierId?, payee?, advanceId?, dueDate?, emergency?, fileId?, confirmDuplicate? }`:
  - `amount` شامل الضريبة، و`vat` الضريبة القابلة للاسترداد منه:
    - المنشأة غير المسجلة: `VAT_NOT_REGISTERED`.
    - أعلى من الضريبة الممكنة داخل المبلغ: `INVALID_VAT`.
  - التاريخ ما يكون بعد اليوم ولا أقدم من سنة (`INVALID_EXPENSE_DATE`).
  - `PETTY_CASH` يحتاج عهدة مفتوحة في نفس الفرع (`ADVANCE_REQUIRED`، `ADVANCE_SETTLED`، `ADVANCE_OTHER_BRANCH`).
  - `PAYABLE` يحتاج موردًا (`SUPPLIER_REQUIRED`)، ويدخل مستحقاته باستحقاق = التاريخ + مدة السداد.
  - **التكرار:** يرجع ٤٠٩ `POSSIBLE_DUPLICATE` مع `details.duplicate` (المصروف المشابه وسببه `SIMILAR` أو `SAME_FILE`) في حالتين:
    - نفس المبلغ خلال ٣ أيام، لنفس المورد أو نفس المستفيد، أو لنفس الفئة إذا ما فيه مورد ولا مستفيد.
    - نفس صورة الفاتورة.

    إعادة الإرسال بنفس `id` و`confirmDuplicate: true` تسجّله، ويبقى `duplicateOf` للمراجعة.
  - الرد فيه `status`: `APPROVED` (صاحب المنشأة أو ضمن الحد التلقائي، و`approvalMode` يقول أيهما) أو `PENDING_APPROVAL`.
- `POST /api/expenses/:id/approve`:
  - يرفض المنشئ نفسه (`SELF_APPROVAL`، وقيد في القاعدة)، وما فوق حد الدور (`APPROVAL_LIMIT`).
  - يرحّل القيد: مدين حساب الفئة (الصافي) وضريبة المدخلات، دائن الصندوق أو البنك أو العهد ١٤٠٠ أو الذمم ٢٠٠٠.
- `POST …/reject { reason }`. `POST …/cancel` لمنشئه والمصروف معلق. بعد القرار ما يتعدّل المصروف (`EXPENSE_DECIDED`، ومشغّل في القاعدة).
- **صورة الفاتورة:** `POST /api/expenses/receipt-files { fileName, contentBase64 }` يرجع `{ fileId, duplicate }`.
  - PDF أو PNG أو JPEG حتى ٥ م.ب، والنوع من محتوى الملف لا من اسمه.
  - `GET /api/expenses/:id/file` يعرضها داخل المتصفح (`no-store`) لمن يشوف المصروف.
- **العهد:**
  - `POST /api/expenses/advances { id, branchId, holderId, amount, fundedFrom: CASH|BANK, purpose }`: الموظف لازم عضو نشط له وصول للفرع (`HOLDER_NOT_MEMBER`، `HOLDER_OTHER_BRANCH`). القيد مدين ١٤٠٠، دائن الصندوق أو البنك.
  - `GET /api/expenses/advance-holders?branchId=` يرجع `{ userId, fullName, role }` فقط.
  - `POST /api/expenses/advances/:id/settle { method? }`:
    - ما يتسوّى وعليه مصروف معلق (`ADVANCE_HAS_PENDING`)، ويتسوّى مرة وحدة.
    - الفرق = المبلغ − المعتمد منه: موجب يرجعه الموظف، سالب تعوّضه المنشأة، صفر بدون قيد.
    - `method` مطلوب إذا الفرق مو صفر (`SETTLE_METHOD_REQUIRED`).
- **المتكرر:**
  - `POST /api/expenses/recurring { branchId, category, description, amount, vat?, paymentMethod: CASH|BANK|PAYABLE, supplierId?, dueDays?, frequency: WEEKLY|MONTHLY|QUARTERLY|YEARLY, nextDate, endDate?, payee? }`.
    - `nextDate` اليوم أو بعده، ويومه ≤ ٢٨ لغير الأسبوعي (`INVALID_NEXT_DATE`).
  - `PUT /api/expenses/recurring/:id` يعدل المرسل فقط، ومنه `active`.
  - العامل الخلفي يولّده كل ٥ دقائق، مرة لكل فترة.
- **الميزانيات:**
  - `GET /api/expenses/budgets?month=YYYY-MM` لكل ميزانية: المصروف، والمتبقي، والنسبة، و`level: OK|WARN|OVER`.
  - `PUT /api/expenses/budgets { branchId, category|null, monthlyAmount }` يضيف أو يعدّل (`null` = إجمالي الفرع). `DELETE /api/expenses/budgets/:id`.
  - العبور لمستوى جديد يرسل تنبيهًا لصاحب المنشأة مرة واحدة (يُلتقط في صندوق التطوير ولا يُرسل).
- **التقارير:**
  - `GET /api/expenses/report?month&branchId`: الإجمالي ومصروفات الدرج والطارئ والمعلق، والفئات مع الشهر السابق ونسبة التغير، وآخر ٦ أشهر، وطرق الدفع، وأكثر الجهات صرفًا.
  - `GET /api/expenses/break-even?from&to&branchId`: المبيعات والتكاليف المتغيرة والثابتة من الدفتر، وهامش المساهمة، ونقطة التعادل. الحالة `OK` أو `NO_SALES` أو `NEGATIVE_MARGIN`، وبدون رقم في الحالتين الأخيرتين. الافتراضي الشهر الماضي.
- **الإعدادات:**
  - `GET|PUT /api/expenses/settings { expenseLimits, purchaseLimits, expenseAutoApproveMax, purchaseAutoApproveMax, budgetWarnBp }`:
    - الحدود `{ الدور: هللات }` لأي دور غير صاحب المنشأة. الدور بلا حد = بلا سقف.
    - `budgetWarnBp` بين ١٠٠٠ و٩٩٠٠.
  - القراءة لمن عنده `settings.manage` أو `expenses.approve` أو `expenses.manage` أو `purchasing.approve`.

## ملاحظات على الطلبات والمتجر

- `GET /api/orders?search=` يبحث في رقم الطلب واسم العميل وجواله. الجوال محفوظ `+9665XXXXXXXX`، فالبحث يقبله كما يكتبه التاجر (`05…`، `+966…`، `00966…`، بأرقام عربية، أو جزء منه ٤ أرقام فأكثر). `%` و`_` تُعامل كنص لا كأحرف بدل.
- `PUT /api/catalog/products/:id`: الحقل غير المرسل يبقى كما هو (المدة، الوصف، الترتيب، البيع بالوزن، صنف المخزون…)، و`null` المرسل صراحة يمسحه. قبل هذا كان التعديل الجزئي يمسح الحقول غير المرسلة.
- `GET /api/store/:slug` يرجع `bookingEnabled` (فيه موظف ظاهر للعملاء يقدّم خدمة)، و`vatRegistered` و`pricesIncludeVat` و`vatRateBp`، فيعرض المتجر نفس الإجمالي والضريبة التي يحسبها الخادم. **الخادم يعيد الحساب دائمًا** ولا يثق بأي مبلغ من الواجهة.

## المسارات

> مولّدة من مصدر وحدات التحكم (`*.controller.ts`).

| الوحدة | الطريقة | المسار | الوصول |
|---|---|---|---|
| core | GET | `/api/health` | عام |
| auth | POST | `/api/auth/register` | عام |
| auth | POST | `/api/auth/verify-otp` | عام |
| auth | POST | `/api/auth/resend-otp` | عام |
| auth | POST | `/api/auth/password/forgot` | عام |
| auth | POST | `/api/auth/password/reset` | عام |
| auth | POST | `/api/auth/password/change` | مستخدم مسجل |
| auth | GET | `/api/auth/sessions` | مستخدم مسجل |
| auth | POST | `/api/auth/sessions/revoke-others` | مستخدم مسجل |
| auth | DELETE | `/api/auth/sessions/:id` | مستخدم مسجل (جلساته فقط) |
| auth | POST | `/api/auth/login` | عام |
| auth | POST | `/api/auth/logout` | مستخدم مسجل |
| auth | GET | `/api/auth/me` | مستخدم مسجل |
| auth | POST | `/api/auth/switch-tenant` | مستخدم مسجل |
| billing | GET | `/api/plans` | عام |
| billing | GET | `/api/public/config` | عام |
| billing | POST | `/api/quotes` | عام |
| billing | POST | `/api/checkouts` | مستخدم مسجل |
| billing | GET | `/api/billing/subscription` | صلاحية: settings.manage، حالة المنشأة: ACTIVE, GRACE, SUSPENDED |
| billing | POST | `/api/billing/renewals` | صلاحية: settings.manage، حالة المنشأة: ACTIVE, GRACE, SUSPENDED |
| billing | GET | `/api/checkouts/:id` | مستخدم مسجل |
| billing | POST | `/api/webhooks/payments/mock` | عام |
| billing | POST | `/api/payments/mock/:ref/simulate` | عام |
| billing | GET | `/api/payments/mock/:ref` | عام |
| bookings | GET | `/api/bookings/settings` | صلاحية: bookings.manage |
| bookings | PUT | `/api/bookings/settings` | صلاحية: settings.manage |
| bookings | GET | `/api/bookings/resources` | صلاحية: bookings.manage |
| bookings | POST | `/api/bookings/resources` | صلاحية: bookings.manage |
| bookings | PUT | `/api/bookings/resources/:id` | صلاحية: bookings.manage |
| bookings | POST | `/api/bookings/resources/:id/blocks` | صلاحية: bookings.manage |
| bookings | POST | `/api/bookings/blocks/:id/remove` | صلاحية: bookings.manage |
| bookings | GET | `/api/bookings/day` | صلاحية: bookings.manage |
| bookings | GET | `/api/bookings/availability` | صلاحية: bookings.manage |
| bookings | GET | `/api/bookings` | صلاحية: bookings.manage |
| bookings | POST | `/api/bookings` | صلاحية: bookings.manage |
| bookings | GET | `/api/bookings/:id` | صلاحية: bookings.manage |
| bookings | POST | `/api/bookings/:id/reschedule` | صلاحية: bookings.manage |
| bookings | POST | `/api/bookings/:id/check-in` | صلاحية: bookings.manage |
| bookings | POST | `/api/bookings/:id/complete` | صلاحية: bookings.manage |
| bookings | POST | `/api/bookings/:id/no-show` | صلاحية: bookings.manage |
| bookings | POST | `/api/bookings/:id/cancel` | صلاحية: bookings.manage |
| bookings | GET | `/api/store/:slug/booking` | عام (حد طلبات لكل عنوان) |
| bookings | GET | `/api/store/:slug/booking/availability` | عام (حد طلبات لكل عنوان) |
| bookings | POST | `/api/store/:slug/bookings` | عام (حد طلبات لكل عنوان) |
| bookings | GET | `/api/booking/:token` | عام (حد طلبات لكل عنوان) |
| bookings | POST | `/api/booking/:token/cancel` | عام (حد طلبات لكل عنوان) |
| catalog | GET | `/api/catalog/categories` | صلاحية: catalog.view |
| catalog | POST | `/api/catalog/categories` | صلاحية: catalog.manage |
| catalog | PUT | `/api/catalog/categories/:id` | صلاحية: catalog.manage |
| catalog | GET | `/api/catalog/products` | صلاحية: catalog.view |
| catalog | GET | `/api/catalog/products/:id` | صلاحية: catalog.view |
| catalog | POST | `/api/catalog/products` | صلاحية: catalog.manage |
| catalog | PUT | `/api/catalog/products/:id` | صلاحية: catalog.manage |
| catalog | PUT | `/api/catalog/products/:id/branches/:branchId` | صلاحية: catalog.manage |
| catalog | PUT | `/api/catalog/products/:id/recipe` | صلاحية: catalog.manage |
| catalog | GET | `/api/catalog/modifier-groups` | صلاحية: catalog.view |
| catalog | POST | `/api/catalog/modifier-groups` | صلاحية: catalog.manage |
| catalog | PUT | `/api/catalog/modifier-groups/:id` | صلاحية: catalog.manage |
| catalog | GET | `/api/catalog/inventory` | صلاحية: inventory.view |
| catalog | POST | `/api/catalog/inventory` | صلاحية: inventory.manage |
| catalog | PUT | `/api/catalog/inventory/:id` | صلاحية: inventory.manage |
| catalog | GET | `/api/catalog/inventory/:id/movements` | صلاحية: inventory.view |
| catalog | POST | `/api/catalog/inventory/adjustments` | صلاحية: inventory.manage |
| catalog | GET | `/api/catalog/capacity` | صلاحية: inventory.view |
| dev | GET | `/api/dev/outbox` | عام |
| devices | GET | `/api/devices` | صلاحية: devices.manage |
| devices | POST | `/api/devices/pairings` | صلاحية: devices.manage |
| devices | POST | `/api/devices/pair` | عام |
| devices | GET | `/api/devices/me` | جهاز: POS, KDS, PICKUP_DISPLAY, CUSTOMER_DISPLAY, MENU_SCREEN, KIOSK |
| devices | DELETE | `/api/devices/:id` | صلاحية: devices.manage |
| cameras | GET | `/api/cameras` | صلاحية: cameras.view |
| cameras | GET | `/api/cameras/compare` | صلاحية: cameras.view |
| cameras | PUT | `/api/cameras/settings` | صلاحية: cameras.manage |
| cameras | POST | `/api/cameras` | صلاحية: cameras.manage |
| cameras | GET | `/api/cameras/:id` | صلاحية: cameras.view |
| cameras | GET | `/api/cameras/:id/insights` | صلاحية: cameras.view |
| cameras | PATCH | `/api/cameras/:id` | صلاحية: cameras.manage |
| cameras | POST | `/api/cameras/:id/pairing-code` | صلاحية: cameras.manage |
| cameras | POST | `/api/cameras/:id/pause` | صلاحية: cameras.manage |
| cameras | POST | `/api/cameras/:id/resume` | صلاحية: cameras.manage |
| cameras | DELETE | `/api/cameras/:id` | صلاحية: cameras.manage |
| cameras | POST | `/api/cameras/agent/pair` | عام (رمز ربط مؤقت) |
| cameras | GET | `/api/cameras/agent/config` | رمز الكاميرا (`Authorization: Camera …`) |
| cameras | POST | `/api/cameras/agent/ingest` | رمز الكاميرا (`Authorization: Camera …`) |
| cameras | GET | `/api/os/cameras` | فريق تسنّد: os.overview |
| expenses | GET | `/api/expenses` | صلاحية (في الخدمة): عرض المصروفات، أو مصروفات المستخدم نفسه |
| expenses | POST | `/api/expenses` | صلاحية (في الخدمة): expenses.create، أو صاحب العهدة للصرف منها |
| expenses | POST | `/api/expenses/receipt-files` | صلاحية (في الخدمة): expenses.create، أو صاحب عهدة مفتوحة |
| expenses | GET | `/api/expenses/report` | صلاحية (في الخدمة): expenses.view أو expenses.approve أو expenses.manage |
| expenses | GET | `/api/expenses/break-even` | صلاحية: reports.profit |
| expenses | GET | `/api/expenses/advances` | صلاحية (في الخدمة): عرض المصروفات، أو عهد المستخدم نفسه |
| expenses | POST | `/api/expenses/advances` | صلاحية: expenses.manage |
| expenses | GET | `/api/expenses/advance-holders` | صلاحية: expenses.manage |
| expenses | GET | `/api/expenses/advances/:id` | صلاحية (في الخدمة): عرض المصروفات، أو صاحب العهدة |
| expenses | POST | `/api/expenses/advances/:id/settle` | صلاحية: expenses.manage |
| expenses | GET | `/api/expenses/recurring` | صلاحية (في الخدمة): expenses.view أو expenses.approve أو expenses.manage |
| expenses | POST | `/api/expenses/recurring` | صلاحية: expenses.manage |
| expenses | PUT | `/api/expenses/recurring/:id` | صلاحية: expenses.manage |
| expenses | GET | `/api/expenses/budgets` | صلاحية (في الخدمة): expenses.view أو expenses.approve أو expenses.manage |
| expenses | PUT | `/api/expenses/budgets` | صلاحية: expenses.manage |
| expenses | DELETE | `/api/expenses/budgets/:id` | صلاحية: expenses.manage |
| expenses | GET | `/api/expenses/settings` | صلاحية (في الخدمة): settings.manage أو expenses.approve أو expenses.manage أو purchasing.approve |
| expenses | PUT | `/api/expenses/settings` | صلاحية: settings.manage |
| expenses | GET | `/api/expenses/:id` | صلاحية (في الخدمة): عرض المصروفات، أو منشئ المصروف |
| expenses | GET | `/api/expenses/:id/file` | صلاحية (في الخدمة): عرض المصروفات، أو منشئ المصروف |
| expenses | POST | `/api/expenses/:id/approve` | صلاحية: expenses.approve |
| expenses | POST | `/api/expenses/:id/reject` | صلاحية: expenses.approve |
| expenses | POST | `/api/expenses/:id/cancel` | صلاحية (في الخدمة): منشئ المصروف والمصروف معلق |
| gift-cards | POST | `/api/gift-cards` | صلاحية (في الخدمة): giftcards.sell أو giftcards.manage؛ الإهداء giftcards.manage |
| gift-cards | GET | `/api/gift-cards` | صلاحية (في الخدمة): giftcards.view أو giftcards.manage |
| gift-cards | POST | `/api/gift-cards/lookup` | صلاحية (في الخدمة): pos.sell أو giftcards.sell/view/manage |
| gift-cards | GET | `/api/gift-cards/:id` | صلاحية (في الخدمة): giftcards.view أو giftcards.manage |
| gift-cards | POST | `/api/gift-cards/:id/cancel` | صلاحية: giftcards.manage |
| gift-cards | POST | `/api/gift-cards/:id/replace-code` | صلاحية: giftcards.manage |
| gift-cards | POST | `/api/gift/view` | عام (حد طلبات لكل عنوان) |
| gift-cards | POST | `/api/store/:slug/gift-cards/check` | عام (حد طلبات لكل عنوان) |
| kitchen | GET | `/api/kitchen/board` | صلاحية: kitchen.operate، جهاز: KDS |
| kitchen | POST | `/api/kitchen/tickets/:id` | صلاحية: kitchen.operate، جهاز: KDS |
| kitchen | GET | `/api/pickup/board` | صلاحية: orders.view، جهاز: PICKUP_DISPLAY, KDS, POS, CUSTOMER_DISPLAY |
| onboarding | GET | `/api/onboarding` | صلاحية: settings.manage، حالة المنشأة: ONBOARDING, ACTIVE, GRACE |
| onboarding | PUT | `/api/onboarding/business` | صلاحية: settings.manage، حالة المنشأة: ONBOARDING |
| onboarding | PUT | `/api/onboarding/branches` | صلاحية: settings.manage، حالة المنشأة: ONBOARDING |
| onboarding | POST | `/api/onboarding/files` | صلاحية: settings.manage، حالة المنشأة: ONBOARDING |
| onboarding | POST | `/api/onboarding/submit` | صلاحية: settings.manage، حالة المنشأة: ONBOARDING |
| orders | POST | `/api/orders` | صلاحية: pos.sell |
| orders | GET | `/api/orders` | صلاحية: orders.view |
| orders | GET | `/api/orders/:id` | صلاحية: orders.view |
| orders | POST | `/api/orders/:id/refunds` | صلاحية: pos.refund |
| orders | POST | `/api/orders/:id/status` | صلاحية: orders.manage |
| orders | POST | `/api/orders/:id/handover` | صلاحية: pos.sell |
| orders | POST | `/api/orders/:id/cancel` | صلاحية: pos.cancel_order |
| orders | POST | `/api/orders/:id/collect` | صلاحية: pos.sell |
| orders | GET | `/api/store/:slug` | عام |
| orders | GET | `/api/store/:slug/menu` | عام |
| orders | POST | `/api/store/:slug/orders` | عام |
| orders | GET | `/api/track/:token` | عام |
| orders | POST | `/api/track/:token/arrived` | عام |
| os | GET | `/api/os/overview` | فريق تسنّد: os.overview |
| os | GET | `/api/os/merchants` | فريق تسنّد: os.merchants.view |
| os | GET | `/api/os/merchants/:id` | فريق تسنّد: os.merchants.view |
| os | POST | `/api/os/merchants/:id/status` | فريق تسنّد: os.merchants.manage |
| os | GET | `/api/os/onboarding` | فريق تسنّد: os.onboarding.manage |
| os | GET | `/api/os/onboarding/:id` | فريق تسنّد: os.onboarding.manage |
| os | POST | `/api/os/onboarding/:id/transition` | فريق تسنّد: os.onboarding.manage |
| os | POST | `/api/os/onboarding/:id/tasks/:key` | فريق تسنّد: os.onboarding.manage |
| os | PUT | `/api/os/onboarding/:id/notes` | فريق تسنّد: os.onboarding.manage |
| os | POST | `/api/os/onboarding/:id/import/:batchId` | فريق تسنّد: os.onboarding.manage |
| os | POST | `/api/os/onboarding/:id/deliver` | فريق تسنّد: os.onboarding.deliver |
| os | GET | `/api/os/settings` | فريق تسنّد: os.settings.manage |
| os | PUT | `/api/os/settings/:key` | فريق تسنّد: os.settings.manage |
| os | GET | `/api/os/pricing` | فريق تسنّد: os.finance.view |
| os | POST | `/api/os/pricing` | فريق تسنّد: os.pricing.manage |
| os | GET | `/api/os/profitability` | فريق تسنّد: os.finance.view |
| os | POST | `/api/os/costs` | فريق تسنّد: os.finance.manage |
| os | GET | `/api/os/notifications` | فريق تسنّد: os.system.view |
| os | GET | `/api/os/audit` | فريق تسنّد: os.system.view |
| os | POST | `/api/os/lifecycle/run` | فريق تسنّد: os.system.view |
| os | POST | `/api/os/payments/:id/refund` | فريق تسنّد: os.payments.refund |
| partners | GET | `/api/partners/program` | عام |
| partners | POST | `/api/partners/visits` | عام (ترويسة `x-requested-with` إلزامية) |
| partners | GET | `/api/partners/me` | مستخدم مسجل |
| partners | POST | `/api/partners/join` | مستخدم مسجل |
| partners | PUT | `/api/partners/me/payout-account` | مستخدم مسجل |
| partners | POST | `/api/partners/me/payouts` | مستخدم مسجل |
| partners | GET | `/api/os/partners` | فريق تسنّد: os.partners.view |
| partners | GET | `/api/os/partners/:id` | فريق تسنّد: os.partners.view |
| partners | POST | `/api/os/partners/:id/status` | فريق تسنّد: os.partners.manage |
| partners | GET | `/api/os/partner-payouts` | فريق تسنّد: os.partners.view |
| partners | POST | `/api/os/partner-payouts/:id/approve` | فريق تسنّد: os.partners.manage |
| partners | POST | `/api/os/partner-payouts/:id/reject` | فريق تسنّد: os.partners.manage |
| partners | POST | `/api/os/partner-payouts/:id/paid` | فريق تسنّد: os.partners.manage |
| pos | GET | `/api/pos/menu` | صلاحية: pos.sell |
| pos | GET | `/api/pos/shifts/current` | صلاحية: pos.shift_manage |
| pos | GET | `/api/pos/shifts` | صلاحية: pos.shift_approve |
| pos | GET | `/api/pos/shifts/:id` | صلاحية: pos.shift_manage |
| pos | POST | `/api/pos/shifts` | صلاحية: pos.shift_manage |
| pos | POST | `/api/pos/shifts/:id/cash` | صلاحية: pos.shift_manage |
| pos | POST | `/api/pos/shifts/:id/close` | صلاحية: pos.shift_manage |
| pos | POST | `/api/pos/shifts/:id/approve` | صلاحية: pos.shift_approve |
| pos | POST | `/api/pos/sync` | صلاحية: pos.sell |
| pos | GET | `/api/pos/sync/rejected` | صلاحية: orders.manage |
| purchasing | GET | `/api/suppliers` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | POST | `/api/suppliers` | صلاحية: purchasing.manage |
| purchasing | GET | `/api/suppliers/compare/:itemId` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | GET | `/api/suppliers/items/:supplierItemId/prices` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | GET | `/api/suppliers/:id` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | PUT | `/api/suppliers/:id` | صلاحية: purchasing.manage |
| purchasing | PUT | `/api/suppliers/:id/items` | صلاحية: purchasing.manage |
| purchasing | GET | `/api/suppliers/:id/statement` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | GET | `/api/purchase-orders` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | POST | `/api/purchase-orders` | صلاحية: purchasing.manage |
| purchasing | GET | `/api/purchase-orders/:id` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | PUT | `/api/purchase-orders/:id` | صلاحية: purchasing.manage |
| purchasing | POST | `/api/purchase-orders/:id/submit` | صلاحية: purchasing.manage |
| purchasing | POST | `/api/purchase-orders/:id/approve` | صلاحية: purchasing.approve |
| purchasing | POST | `/api/purchase-orders/:id/reject` | صلاحية: purchasing.approve |
| purchasing | POST | `/api/purchase-orders/:id/send` | صلاحية: purchasing.manage |
| purchasing | POST | `/api/purchase-orders/:id/cancel` | صلاحية: purchasing.manage |
| purchasing | POST | `/api/purchase-orders/:id/close` | صلاحية: purchasing.manage |
| purchasing | POST | `/api/purchase-orders/:id/receipts` | صلاحية: purchasing.receive |
| purchasing | GET | `/api/purchase-receipts` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | POST | `/api/purchase-receipts/:id/returns` | صلاحية: purchasing.manage |
| purchasing | GET | `/api/payables/summary` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | GET | `/api/payables/invoices` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | POST | `/api/payables/invoices` | صلاحية: purchasing.pay |
| purchasing | POST | `/api/payables/invoice-files` | صلاحية: purchasing.pay |
| purchasing | GET | `/api/payables/invoices/:id` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | PUT | `/api/payables/invoices/:id` | صلاحية: purchasing.pay |
| purchasing | GET | `/api/payables/invoices/:id/file` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | GET | `/api/payables/payments` | صلاحية (في الخدمة): أي صلاحية مشتريات |
| purchasing | POST | `/api/payables/payments` | صلاحية: purchasing.pay |
| purchasing | GET | `/api/payables/open-shifts` | صلاحية: purchasing.pay |
| realtime | SSE | `/api/realtime/stream` | صلاحية: orders.view، جهاز: POS, KDS, PICKUP_DISPLAY, CUSTOMER_DISPLAY, MENU_SCREEN, KIOSK |
| reports | GET | `/api/dashboard` | صلاحية: عضوية |
| reports | GET | `/api/reports/overview` | صلاحية: reports.sales |
| reports | GET | `/api/reports/inventory` | صلاحية: inventory.view |
| reports | GET | `/api/accounting/trial-balance` | صلاحية: accounting.view |
| reports | GET | `/api/accounting/income-statement` | صلاحية: accounting.view |
| reports | GET | `/api/accounting/journal` | صلاحية: accounting.view |
| staff | GET | `/api/staff` | صلاحية: staff.view |
| staff | POST | `/api/staff/invitations` | صلاحية: staff.manage |
| staff | POST | `/api/staff/invitations/:id/resend` | صلاحية: staff.manage |
| staff | DELETE | `/api/staff/invitations/:id` | صلاحية: staff.manage |
| staff | PUT | `/api/staff/:id` | صلاحية: staff.manage |
| staff | POST | `/api/staff/:id/disable` | صلاحية: staff.manage |
| staff | POST | `/api/staff/:id/enable` | صلاحية: staff.manage |
| staff | GET | `/api/invitations/:token` | عام |
| staff | POST | `/api/invitations/:token/otp` | عام |
| staff | POST | `/api/invitations/:token/accept` | عام (حساب موجود: جلسة صاحب الرقم) |

**عدد المسارات: 229**
