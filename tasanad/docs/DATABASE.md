# قاعدة البيانات

PostgreSQL 16 (محليًا الآن؛ متوافقة مع Supabase لاحقًا). الترحيلات في `migrations/` وتُطبق بالترتيب عبر `node infrastructure/scripts/migrate.mjs [--test]` مع بصمة لكل ملف تمنع تعديل ترحيل مطبق.

| الملف | المحتوى |
|---|---|
| `0001_platform.sql` | المستخدمون، الجلسات، رموز التحقق، المنشآت، العضويات، الباقات ونسخ الأسعار، عروض الأسعار، الاشتراكات، فواتير ومدفوعات المنصة، إشعارات الدفع، التجهيز، الإعدادات، التكاليف، سجل التدقيق |
| `0002_operations.sql` | الفروع، المنتجات، الإضافات، الوصفات، المخزون، الأجهزة، الورديات، الطلبات، المدفوعات، المرتجعات، الفواتير، دليل الحسابات، القيود، المطبخ، العملاء، العمولات، المزامنة، أحداث البث |
| `0003_security.sql` | الأدوار والصلاحيات، سياسات العزل (RLS)، المشغلات، العدادات |
| `0004_refund_shift.sql` | ربط المرتجع بالوردية وبالإشعار الدائن، فهارس الأداء |
| `0005_staff.sql` | دعوات الموظفين (`staff_invitations`)، البريد اختياري للمستخدم (الموظف يُعرَّف بجواله)، غرض تحقق `ACCEPT_INVITE` |
| `0006_gift_cards.sql` | بطاقات الهدايا (`gift_cards`) وسجل حركاتها (`gift_card_transactions`)، ربط الدفعة بالبطاقة (`order_payments.gift_card_id`)، الجزء الراجع للبطاقة في المرتجع (`order_refunds.gift_card_amount`)، الإرسال المجدول في صندوق الرسائل (`send_after` وحالة `SCHEDULED`) |
| `0007_gift_card_ledger_append_only.sql` | مشغل يمنع تعديل حركات بطاقات الهدايا أو حذفها حتى من مالك الجداول |
| `0008_bookings.sql` | الحجوزات: إعدادات الحجز لكل منشأة، الموظفون القابلون للحجز وخدماتهم وأوقاتهم الخاصة، الإجازات، الحجوزات، وجدول الإشغال `booking_allocations` بقيد استبعاد يمنع التداخل. امتداد `btree_gist` |
| `0009_partners.sql` | برنامج الشركاء: الشركاء وحساب استلامهم، عداد الزيارات اليومي، الإحالات، سجل العمولات، طلبات السحب، واسترداد مدفوعات الاشتراك (`platform_refunds`) مع قيد أن المسترد لا يتجاوز المدفوع |
| `0010_cameras.sql` | الكاميرات: إعدادات كل منشأة (طول الطابور للتنبيه، معدل الخدمة)، الكاميرات (الحالة، بصمة الرمز الدائم ورمز الربط، منطقة الطابور وخط الدخول، آخر نبضة وصحة الاتصال)، أرقام كل دقيقة (`camera_stats`)، وسجل الأحداث (`camera_events`). **ما فيه أي عمود لصورة أو مقطع أو وجه أو هوية** |
| `0011_purchasing.sql` | الموردون وأصنافهم وسجل أسعارهم، أوامر الشراء وسطورها، الاستلامات وسطورها، فواتير الموردين، المرتجعات وسطورها، دفعات الموردين، العهد، المصروفات المتكررة، المصروفات، الميزانيات الشهرية، وسياسة الاعتماد لكل منشأة (`spend_settings`). ومعها نوع حركة المخزون `PURCHASE_RETURN`، وغرض الملف `SUPPLIER_INVOICE`، وفهرس سجل التدقيق لكل سجل (يُعرض منه سجل أمر الشراء) |

## الأدوار

| الدور | الاستخدام | العزل |
|---|---|---|
| `tasanad_owner` | الترحيلات فقط | مالك الجداول؛ العزل مفروض عليه أيضًا (FORCE) |
| `tasanad_app` | كل مسارات التاجر | `NOBYPASSRLS` — لا يرى إلا منشأة `app.tenant_id` المحددة داخل المعاملة |
| `tasanad_platform` | المصادقة، لوحة المؤسس، إشعارات الدفع، المهام الخلفية | `BYPASSRLS`، وبدون صلاحية تعديل أو حذف على السجلات المالية |

كل معاملة تاجر تبدأ بـ `SELECT set_config('app.tenant_id', $1, true)` (صالحة لنهاية المعاملة فقط). بدون هذا لا يرجع أي صف.

## ضمانات على مستوى القاعدة

- **العزل:** ٧٧ جدولًا عليها `tenant_id = app_tenant()` مع `FORCE ROW LEVEL SECURITY`، وجدول `tenants` نفسه بسياسة `id = app_tenant()` (المجموع ٧٨). اختبار آلي يمر على **كل** جدول فيه عمود `tenant_id` ويتأكد أن العزل مفعّل ومفروض وله سياسة، فأي جدول جديد بدون عزل يُفشل الاختبارات. الاستثناءات جداول للمنصة فقط ليس لدور التطبيق أي صلاحية عليها، والاختبار يتحقق من ذلك: `platform_costs` (تكاليف التشغيل)، و`platform_refunds` و`partner_referrals` و`partner_commissions` (فيها `tenant_id` للربط فقط، ويقرؤها دور المنصة).
- **الدعوات:** دعوة معلّقة واحدة لكل رقم في المنشأة (فهرس فريد جزئي)، والرمز يُحفظ بصمة HMAC فقط (`token_hash`)، والدعوة المقبولة لازم فيها `accepted_by` و`accepted_at`.
- **مفاتيح مركبة:** `(tenant_id, x_id)` تمنع ربط سجل منشأة بسجل منشأة أخرى.
- **غير قابلة للتعديل:** `audit_logs`، `journal_entries`، `journal_lines`، `stock_movements`، `gift_card_transactions`، `plan_versions`، `partner_commissions`، `platform_refunds`، `camera_stats`، `camera_events`، `supplier_item_prices`، `purchase_receipt_lines`، `supplier_returns`، `supplier_return_lines`، `supplier_payments` — مشغلات ترفض UPDATE/DELETE حتى للمالك.
- **القيد المتوازن:** مشغل مؤجل يرفض أي قيد مجموع مدينه ≠ دائنه أو بدون سطور، عند إقفال المعاملة.
- **أرصدة المخزون:** `stock_levels` يتحدث تلقائيًا من `stock_movements`، وكل حركة لها مفتاح منع تكرار.
- **بطاقات الهدايا:** `CHECK (balance >= 0)` و`balance <= initial_amount`، والبطاقة الملغاة رصيدها صفر ولها وقت إلغاء. الرمز لا يُحفظ: `code_hash` (٣٢ بايت، فريد) و`code_last4` فقط. كل حركة على الرصيد سطر في `gift_card_transactions` بإشارة صحيحة حسب النوع (`ISSUE`/`REFUND`/`RELEASE` موجبة، `REDEEM`/`CANCEL` سالبة أو صفر)، والاستخدام والرد وفك الحجز مربوطة بطلب، ومفتاح منع تكرار فريد لكل منشأة. `order_payments`: طريقة `GIFT_CARD` ⟺ `gift_card_id` موجود. `order_refunds.gift_card_amount` بين صفر ومبلغ المرتجع.
- **الحجوزات — لا حجز مزدوج:** كل حجز وكل إجازة يشغلان الموظف بسطر في `booking_allocations`، وعليه قيد `booking_allocations_no_overlap`: `EXCLUDE USING gist (tenant_id WITH =, resource_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (released_at IS NULL)`. حجزان متزامنان لنفس الموظف ووقت متداخل: واحد ينجح والثاني يُرفض (`23P01` ← 409 `BOOKING_CONFLICT`) مهما كان مصدره (المتجر أو اللوحة). الفترة لا تشمل نهايتها، فالحجز الملاصق (ينتهي ١٠:٠٠ والتالي يبدأ ١٠:٠٠) مقبول. الإلغاء وعدم الحضور وإلغاء الإجازة تضع `released_at` فيرجع الوقت متاحًا والسجل يبقى (لا صلاحية حذف على الحجوزات والإجازات والإشغال). سطر إشغال نشط واحد لكل حجز أو إجازة (فهارس فريدة جزئية)، والسطر لحجز أو لإجازة لا للاثنين. أوقات الموظف الخاصة لا تتداخل في نفس اليوم (`EXCLUDE` على `int4range`). حجز المتجر لازم فيه جوال ولا يكون خارج أوقات العمل (`CHECK`)، وكل حالة نهائية لها وقتها (`cancelled_at` مع `cancelled_by_type`، `completed_at`، `no_show_at`).
- **الشركاء:** كود فريد لكل شريك وشريك واحد لكل مستخدم. إحالة واحدة لكل مستخدم (فهرس فريد)، والمرفوضة لازم فيها سبب، والمؤهلة لازم فيها منشأة ووقت تأهل ونهاية نافذة بعده ونسبة مثبّتة (`CHECK`). عمولة مكتسبة واحدة لكل دفعة (`partner_commissions_one_per_payment`) فحدث الدفع المكرر ما يكررها، والعكس قيد سالب مستقل لا تعديل. إشارة المبلغ حسب النوع (`EARNED` موجب، `REVERSED` سالب). طلب سحب مفتوح واحد لكل شريك (`partner_payouts_one_open`)، والطلب المحوّل لازم فيه مرجع التحويل ووقته ومن حوّله، والمرفوض لازم فيه سبب. الزيارات عداد يومي فقط (`partner_id`, `day`, `visits`) بلا عنوان ولا بصمة. كل الجداول لدور المنصة فقط (لا صلاحية لدور التطبيق)، ولا صلاحية حذف لأحد.
- **الكاميرات:** دقيقة وحدة لكل كاميرا (مفتاح `(camera_id, bucket_start)`)، والأرقام في حدود معقولة (الإطارات ١–١٨٠٠ للدقيقة). الدقيقة التي ما وصلت ما لها سطر. بصمة الرمز ٣٢ بايت وفريدة، والكاميرا المفكوك ربطها لازم بلا رمز ولا رمز ربط (قيد).
- **المشتريات:** الكمية المستلمة في سطر الأمر بين صفر والمطلوب (`CHECK`)، فما يصير استلام زائد حتى مع طلبين متزامنين، والصنف مرة وحدة في الأمر. الاستلام ما ينحذف، وما يتغير فيه إلا ربطه بفاتورة مرة وحدة (مشغّل). رقم فاتورة المورد (بعد التوحيد) فريد لكل مورد، والفاتورة ما تنحذف، واستحقاقها ما يسبق تاريخها. اسم المورد فريد في المنشأة. حالة أمر الشراء تفرض بياناتها: المُرسل فيه وقت وطريقة إرسال، والمقفل والملغى فيهما وقت وسبب.
- **المصروفات:** بعد القرار (اعتماد أو رفض أو إلغاء) ما يتعدّل المصروف ولا ينحذف، وقبله يتغير القرار فقط (مشغّل). المعتمد ما يكون المنشئ (`CHECK`). «من العهدة» يعني فيه عهدة، و«آجل» يعني فيه مورد وتاريخ استحقاق، والمرفوض فيه سبب، والضريبة أقل من المبلغ. المتكرر يولّد مصروفًا واحدًا لكل فترة (`UNIQUE (recurring_id, recurring_period)`)، ويومه ≤ ٢٨ لغير الأسبوعي. ميزانية وحدة لكل فرع وفئة، والإجمالي فئته `NULL` (`UNIQUE NULLS NOT DISTINCT`).
- **العهد:** تُسوّى مرة وحدة، وبعد التسوية ما تتعدّل ولا تنحذف (مشغّل). الفرق = المبلغ − المصروف منها (`CHECK`)، وطريقة التسوية موجودة فقط إذا الفرق مو صفر.
- **العدادات:** `next_tenant_counter(tenant, key)` تسلسل بدون فجوات لكل منشأة (الفواتير، القيود، أرقام الطلبات اليومية لكل فرع).
- **الفواتير:** تسلسل بدون فجوات + `previous_hash` + `hash` (SHA-256).
- **البث:** `outbox_events` يطلق `pg_notify('tsn_events')`.
- **الاشتراكات:** اشتراك نشط واحد لكل منشأة؛ طلب تجهيز واحد لكل اشتراك.

## الجداول

العمود الثالث: هل عليه عزل منشآت (RLS).

| المجال | الجداول | RLS |
|---|---|---|
| الهوية | `users`, `sessions`, `otp_codes` | لا (دور المنصة فقط) |
| المنشأة | `tenants`, `memberships`, `staff_invitations`, `branches`, `branch_hours`, `warehouses`, `tenant_counters` | نعم |
| الاشتراك | `plans`, `plan_versions`, `pricing_quotes` | لا (قراءة عامة) |
| | `subscriptions`, `subscription_items`, `platform_invoices`, `platform_payments` | نعم |
| | `payment_events`, `api_idempotency` | لا |
| التجهيز | `onboarding_requests`, `onboarding_tasks`, `onboarding_history`, `stored_files`, `product_import_batches` | نعم |
| الكتالوج | `categories`, `products`, `product_variants`, `branch_products`, `modifier_groups`, `modifier_options`, `product_modifier_groups`, `recipes`, `recipe_lines` | نعم |
| المخزون | `inventory_items`, `stock_movements`, `stock_levels` | نعم |
| التشغيل | `devices`, `device_pairings`, `cashier_shifts`, `cash_movements`, `kitchen_tickets`, `customers` | نعم |
| الطلبات | `orders`, `order_items`, `order_item_modifiers`, `order_payments`, `order_refunds`, `order_events`, `sync_operations` | نعم |
| المالية | `invoices`, `accounts`, `journal_entries`, `journal_lines`, `merchant_commissions` | نعم |
| بطاقات الهدايا | `gift_cards`, `gift_card_transactions` | نعم |
| الكاميرات | `camera_settings`, `cameras`, `camera_stats`, `camera_events` | نعم |
| المشتريات | `spend_settings`, `suppliers`, `supplier_items`, `supplier_item_prices`, `purchase_orders`, `purchase_order_lines`, `purchase_receipts`, `purchase_receipt_lines`, `supplier_invoices`, `supplier_returns`, `supplier_return_lines`, `supplier_payments` | نعم |
| المصروفات | `expenses`, `recurring_expenses`, `cash_advances`, `expense_budgets` | نعم |
| الحجوزات | `booking_settings`, `booking_resources`, `booking_resource_services`, `booking_resource_hours`, `booking_blocks`, `bookings`, `booking_allocations` | نعم |
| الشركاء | `partners`, `partner_visit_days`, `partner_referrals`, `partner_commissions`, `partner_payouts`, `platform_refunds` | لا (دور المنصة فقط، بلا صلاحية لدور التطبيق) |
| النظام | `audit_logs`, `notification_outbox`, `outbox_events` | نعم |
| | `system_settings`, `system_settings_history`, `business_types`, `platform_costs`, `schema_migrations` | لا |

## دليل الحسابات الافتراضي (لكل منشأة عند التسليم)

| الرمز | الحساب |
|---|---|
| 1000 | الصندوق النقدي |
| 1010 | مستحقات أجهزة الشبكة (مدى/بطاقات) |
| 1020 | مستحقات بوابة الدفع الإلكتروني |
| 1030 | البنك |
| 1200 | المخزون |
| 1300 | ضريبة القيمة المضافة — مدخلات (مشتريات ومصروفات المنشأة المسجلة) |
| 1400 | العهد والسلف |
| 2000 | الذمم الدائنة (الموردون) |
| 2100 | ضريبة القيمة المضافة — مخرجات |
| 2200 | التزامات بطاقات الهدايا |
| 2300 | مستحقات منصة تسنّد (العمولات) |
| 3000 | رأس المال وجاري المالك (الأرصدة الافتتاحية) |
| 4000 | إيرادات المبيعات |
| 4200 | مردودات المبيعات |
| 5000 | تكلفة البضاعة المباعة |
| 5100 | التالف والهدر |
| 6100–6600، 6800 | المصروفات حسب الفئة: الإيجار، الرواتب، الكهرباء والمياه، الإنترنت، الصيانة، الاشتراكات والرسوم، أخرى (`EXPENSE_CATEGORIES` في `packages/domain/src/expenses.ts`) |
| 6700 | التسويق (بطاقات الهدايا المهداة من المنشأة) |

هذه أبرز الحسابات؛ القائمة الكاملة (أصول، التزامات، حقوق ملكية، إيرادات، مصروفات) في `packages/domain/src/accounting.ts` (`DEFAULT_CHART`).

## النسخ الاحتياطي

```bash
pnpm db:backup                                   # backups/tasanad-tasanad-<UTC>.dump + .sha256
pnpm db:restore-verify backups/<file>.dump --compare tasanad
```

الاستعادة تتم دائمًا في قاعدة جديدة منفصلة (`tasanad_restore_<time>`) وتُحذف بعد التحقق إلا مع `--keep`. انظر `DEPLOYMENT.md` لجدولة النسخ.
