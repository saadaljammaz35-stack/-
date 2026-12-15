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

## ملاحظات على الطلبات والمتجر

- `GET /api/orders?search=` يبحث في رقم الطلب واسم العميل وجواله. الجوال محفوظ `+9665XXXXXXXX`، فالبحث يقبله كما يكتبه التاجر (`05…`، `+966…`، `00966…`، بأرقام عربية، أو جزء منه ٤ أرقام فأكثر). `%` و`_` تُعامل كنص لا كأحرف بدل.
- `GET /api/store/:slug` يرجع `vatRegistered` و`pricesIncludeVat` و`vatRateBp`، فيعرض المتجر نفس الإجمالي والضريبة التي يحسبها الخادم. **الخادم يعيد الحساب دائمًا** ولا يثق بأي مبلغ من الواجهة.

## المسارات

> مولّدة من مصدر وحدات التحكم (`*.controller.ts`).

| الوحدة | الطريقة | المسار | الوصول |
|---|---|---|---|
| core | GET | `/api/health` | عام |
| auth | POST | `/api/auth/register` | عام |
| auth | POST | `/api/auth/verify-otp` | عام |
| auth | POST | `/api/auth/resend-otp` | عام |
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

**عدد المسارات: 118**
